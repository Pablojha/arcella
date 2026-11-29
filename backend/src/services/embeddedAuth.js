import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';
import { env } from '../config/env.js';

/**
 * Runs the Spring Boot auth service as a process beside this API (production, where it is a native binary from
 * scripts/fetch-auth-service.mjs). It shares the API's server and database but nothing else:
 *
 * - It listens on 127.0.0.1 only, so it is never reachable from outside, and calls to it are still signed.
 * - It gets only the settings it needs, never the API's whole environment (no JWT_SECRET, Cloudinary keys, ...).
 * - Its shared secret and token-signing key are made fresh when the API starts and kept in memory only. A restart of
 *   the whole API therefore changes the key: members' 10-minute access tokens stop working and are renewed at once from
 *   their refresh tokens, which are stored in the database and survive.
 * - If it stops, it is restarted (waiting longer after each failure). If it can't start at all, the API keeps Node's own
 *   sign-in rather than leaving members unable to sign in.
 */
const READY_TIMEOUT_MS = Number(process.env.AUTH_SERVICE_READY_TIMEOUT_MS) || 90_000;
const HEALTHY_RESET_MS = 5 * 60_000;
const log = (level, message, extra = {}) => console[level === 'error' ? 'error' : 'log'](JSON.stringify({ level, service: 'arcella-api', category: 'embedded_auth', message, ...extra }));

let child = null;
let stopping = false;
let failures = 0;
let secrets = null;
let restartTimer = null;
let cannotRun = false;

/** What the service is told: the API's own database, admins, mail and Google settings, under the service's names. */
function settings() {
  const e = process.env;
  const mail = env.smtp.host
    ? { MAIL_HOST: env.smtp.host, MAIL_PORT: String(env.smtp.port), MAIL_USERNAME: env.smtp.user ?? '', MAIL_PASSWORD: env.smtp.pass ?? '' }
    : env.resendKey
      ? { MAIL_HOST: 'smtp.resend.com', MAIL_PORT: '587', MAIL_USERNAME: 'resend', MAIL_PASSWORD: env.resendKey }
      : {};
  const site = env.clientUrls.find((url) => url.startsWith('https://')) ?? env.clientUrls[0];
  // The system basics, plus Google's addresses when a test points them at a stand-in (production uses Google's own).
  const passThrough = Object.fromEntries(
    ['PATH', 'HOME', 'TZ', 'LANG', 'SYSTEMROOT', 'TEMP', 'TMP', 'GOOGLE_AUTHORIZATION_URI', 'GOOGLE_TOKEN_URI', 'GOOGLE_JWKS_URI', 'GOOGLE_ISSUERS'].filter((key) => e[key]).map((key) => [key, e[key]]),
  );
  return {
    ...passThrough,
    // Production never shows codes on screen; elsewhere (tests, local) codes come back in responses without a mail server.
    SPRING_PROFILES_ACTIVE: env.isProd ? 'prod' : 'dev',
    SERVER_ADDRESS: '127.0.0.1',
    SERVER_PORT: String(env.authServicePort),
    MONGODB_URI: env.mongoUri,
    INTERNAL_AUTH_SECRET: secrets.internal,
    JWT_PRIVATE_KEY: secrets.signingKey,
    JWT_ISSUER: env.jwtIssuer,
    JWT_AUDIENCE: env.jwtAudience,
    ADMIN_EMAIL: env.adminEmails.join(','),
    MAIL_FROM: env.mailFrom,
    ...mail,
    PWNED_PASSWORD_CHECK: e.PWNED_PASSWORD_CHECK ?? 'true',
    GOOGLE_CLIENT_ID: e.GOOGLE_CLIENT_ID ?? '',
    GOOGLE_CLIENT_SECRET: e.GOOGLE_CLIENT_SECRET ?? '',
    GOOGLE_REDIRECT_URI: e.GOOGLE_REDIRECT_URI || `${site}/api/auth/google/callback`,
  };
}

/**
 * The command: the native binary itself, or `java -jar` for a .jar (handy on a developer's machine). Addresses are
 * looked up over IPv4 only: the database is reached over IPv4, and the binary's own resolver (musl) fails a whole
 * lookup when a DNS server answers the unused IPv6 half with an error (seen with some resolvers).
 */
function command() {
  const heap = process.env.AUTH_SERVICE_HEAP || '160m';
  const options = [`-Xmx${heap}`, '-Djava.net.preferIPv4Stack=true'];
  if (env.authServiceBinary.endsWith('.jar')) return ['java', ['-Xss512k', '-XX:+UseSerialGC', ...options, '-jar', env.authServiceBinary]];
  return [env.authServiceBinary, options];
}

function launch() {
  const [file, args] = command();
  const started = Date.now();
  child = spawn(file, args, { env: settings(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  for (const stream of [child.stdout, child.stderr]) readline.createInterface({ input: stream }).on('line', (line) => console.log(`[auth] ${line}`));
  child.on('error', (error) => {
    log('error', 'could not start the auth service', { error: error.code ?? error.message });
    // The file couldn't be run at all (missing, not executable, wrong system): retrying won't help.
    if (!child?.pid) {
      cannotRun = true;
      child = null;
    }
  });
  child.on('exit', (code, signal) => {
    child = null;
    if (stopping || cannotRun) return;
    failures = Date.now() - started > HEALTHY_RESET_MS ? 1 : failures + 1;
    const wait = Math.min(30_000, 1000 * 2 ** (failures - 1));
    log('error', 'the auth service stopped; restarting', { code, signal, restartInMs: wait });
    restartTimer = setTimeout(launch, wait);
    restartTimer.unref();
  });
}

/** True once the service answers its readiness check (database reachable), false if it exits or takes too long. */
async function ready(timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (cannotRun) return false;
    try {
      const response = await fetch(`${env.authServiceUrl}/actuator/health/readiness`, { signal: AbortSignal.timeout(2000) });
      if (response.ok && (await response.json()).status === 'UP') return true;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

/** Stops the service (when the API shuts down). */
export function stopEmbeddedAuth() {
  stopping = true;
  clearTimeout(restartTimer);
  child?.kill('SIGTERM');
}

/**
 * Starts the service and points the API at it. Resolves true when it is ready; false (Node's own sign-in stays on)
 * when there is no binary or it doesn't become ready.
 */
export async function startEmbeddedAuth() {
  if (!fs.existsSync(env.authServiceBinary)) {
    log('error', 'auth service binary not found; using Node sign-in', { path: env.authServiceBinary });
    return false;
  }
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  secrets = { internal: crypto.randomBytes(48).toString('base64url'), signingKey: privateKey };
  stopping = false;
  cannotRun = false;
  env.authServiceUrl = `http://127.0.0.1:${env.authServicePort}`;
  env.internalAuthSecret = secrets.internal;
  const started = Date.now();
  launch();
  if (await ready(READY_TIMEOUT_MS)) {
    log('info', 'auth service ready', { ms: Date.now() - started });
    for (const event of ['SIGTERM', 'SIGINT']) {
      process.once(event, () => {
        stopEmbeddedAuth();
        process.exit(0);
      });
    }
    process.once('exit', stopEmbeddedAuth);
    return true;
  }
  log('error', 'auth service did not become ready; using Node sign-in', { waitedMs: Date.now() - started });
  stopEmbeddedAuth();
  env.authServiceUrl = '';
  env.internalAuthSecret = '';
  return false;
}
