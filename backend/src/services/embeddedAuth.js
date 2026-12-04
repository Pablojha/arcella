import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';
import { env } from '../config/env.js';

/**
 * Runs the Spring Boot auth service as a second process beside this API. In production it is the native binary that
 * scripts/fetch-auth-service.mjs downloads.
 *
 * - It listens on 127.0.0.1 only, so nothing outside this server can reach it, and every call to it is still signed.
 * - It gets only the settings it needs, never the API's own secrets (JWT_SECRET, Cloudinary keys and so on).
 * - Its shared secret and token-signing key are made fresh at each start and kept in memory. After a restart, members'
 *   10-minute access tokens stop working and are renewed at once from their refresh tokens, which live in the database.
 * - If it stops, it is started again, waiting longer after each failure. If it can't start at all, the API keeps
 *   Node's own sign-in, so members can always sign in.
 */
const READY_TIMEOUT_MS = Number(process.env.AUTH_SERVICE_READY_TIMEOUT_MS) || 90_000;
const HEALTHY_AFTER_MS = 5 * 60_000;
const MAX_WAIT_MS = 30_000;
// Passed on as they are: the system basics, and Google's addresses when a test points them at a stand-in.
// Token lifetimes too (JWT_ACCESS_MINUTES, REFRESH_DAYS): unset in production, so the service's defaults apply; the
// Android test shortens the access token to see the app renew it.
const PASSED_THROUGH = ['PATH', 'HOME', 'TZ', 'LANG', 'SYSTEMROOT', 'TEMP', 'TMP', 'GOOGLE_AUTHORIZATION_URI', 'GOOGLE_TOKEN_URI', 'GOOGLE_JWKS_URI', 'GOOGLE_ISSUERS', 'JWT_ACCESS_MINUTES', 'REFRESH_DAYS'];

let child = null;
let secrets = null;
let stopping = false;
let cannotRun = false;
let failures = 0;
let restartTimer = null;

function log(level, message, details = {}) {
  const line = JSON.stringify({ level, service: 'arcella-api', category: 'embedded_auth', message, ...details });
  if (level === 'error') console.error(line);
  else console.log(line);
}

/** The API's mail settings under the service's names: SMTP, or Resend through its SMTP server, or none. */
function mailSettings() {
  if (env.smtp.host) return { MAIL_HOST: env.smtp.host, MAIL_PORT: String(env.smtp.port), MAIL_USERNAME: env.smtp.user ?? '', MAIL_PASSWORD: env.smtp.pass ?? '' };
  if (env.resendKey) return { MAIL_HOST: 'smtp.resend.com', MAIL_PORT: '587', MAIL_USERNAME: 'resend', MAIL_PASSWORD: env.resendKey };
  return {};
}

/** Everything the service is told: the API's database, admins, mail and Google settings, and this start's secrets. */
function settings() {
  const e = process.env;
  const site = env.clientUrls.find((url) => url.startsWith('https://')) ?? env.clientUrls[0];
  return {
    ...Object.fromEntries(PASSED_THROUGH.filter((key) => e[key]).map((key) => [key, e[key]])),
    // Production never shows codes on screen; elsewhere they come back in responses when there is no mail server.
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
    ...mailSettings(),
    PWNED_PASSWORD_CHECK: e.PWNED_PASSWORD_CHECK ?? 'true',
    GOOGLE_CLIENT_ID: e.GOOGLE_CLIENT_ID ?? '',
    GOOGLE_CLIENT_SECRET: e.GOOGLE_CLIENT_SECRET ?? '',
    GOOGLE_REDIRECT_URI: e.GOOGLE_REDIRECT_URI || `${site}/api/auth/google/callback`,
  };
}

/**
 * The command: the native binary, or `java -jar` for a .jar on a developer's machine. Lookups use IPv4 only: the
 * database is reached over IPv4, and the binary's resolver fails a whole lookup if a DNS server errors on the IPv6 part.
 */
function command() {
  const options = [`-Xmx${process.env.AUTH_SERVICE_HEAP || '160m'}`, '-Djava.net.preferIPv4Stack=true'];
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
    // It couldn't be run at all (missing, not executable, wrong system), so trying again won't help.
    if (!child?.pid) {
      cannotRun = true;
      child = null;
    }
  });

  child.on('exit', (code, signal) => {
    child = null;
    if (stopping || cannotRun) return;
    // A run that lasted a while starts the waiting over; repeated quick failures wait longer each time.
    failures = Date.now() - started > HEALTHY_AFTER_MS ? 1 : failures + 1;
    const wait = Math.min(MAX_WAIT_MS, 1000 * 2 ** (failures - 1));
    log('error', 'the auth service stopped; restarting', { code, signal, restartInMs: wait });
    restartTimer = setTimeout(launch, wait);
    restartTimer.unref();
  });
}

/** True once the service's readiness check passes (its database is reachable); false if it can't run or takes too long. */
async function ready() {
  const until = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < until && !cannotRun) {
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

/** Stops the service, when the API shuts down or gives up on it. */
export function stopEmbeddedAuth() {
  stopping = true;
  clearTimeout(restartTimer);
  child?.kill('SIGTERM');
}

function stopWithTheApi() {
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => {
      stopEmbeddedAuth();
      process.exit(0);
    });
  }
  process.once('exit', stopEmbeddedAuth);
}

/** Starts the service and points the API at it. True once it is ready; false if the API should keep Node's sign-in. */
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
  if (await ready()) {
    log('info', 'auth service ready', { ms: Date.now() - started });
    stopWithTheApi();
    return true;
  }
  log('error', 'auth service did not become ready; using Node sign-in', { waitedMs: Date.now() - started });
  stopEmbeddedAuth();
  env.authServiceUrl = '';
  env.internalAuthSecret = '';
  return false;
}
