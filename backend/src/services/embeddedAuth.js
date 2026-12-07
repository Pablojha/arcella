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
 * - If it stops, it is started again, waiting longer after each failure.
 * - If it can't run at all (missing, not executable), the API uses Node's own sign-in, so members can always sign in.
 * - If it is only slow to start, the API starts serving after 90 seconds with the service still in charge. Switching to
 *   Node's sign-in then would sign out every member, because their sessions belong to the service. Until it is ready,
 *   sign-in steps answer "try again shortly" and members stay signed in. Only a service still not ready after 10
 *   minutes is given up on, as a last resort, so members can at least sign in again.
 */
const READY_TIMEOUT_MS = Number(process.env.AUTH_SERVICE_READY_TIMEOUT_MS) || 90_000;
const GIVE_UP_MS = Number(process.env.AUTH_SERVICE_GIVE_UP_MS) || 10 * 60_000;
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
  // A Node stand-in, as in the tests.
  if (env.authServiceBinary.endsWith('.mjs')) return [process.execPath, [env.authServiceBinary]];
  return [env.authServiceBinary, options];
}

function launch() {
  const [file, args] = command();
  const started = Date.now();
  const proc = spawn(file, args, { env: settings(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child = proc;
  for (const stream of [proc.stdout, proc.stderr]) readline.createInterface({ input: stream }).on('line', (line) => console.log(`[auth] ${line}`));

  proc.on('error', (error) => {
    log('error', 'could not start the auth service', { error: error.code ?? error.message });
    // It couldn't be run at all (missing, not executable, wrong system), so trying again won't help.
    if (!proc.pid) {
      cannotRun = true;
      if (child === proc) child = null;
    }
  });

  proc.on('exit', (code, signal) => {
    // One that was stopped on purpose is no longer `child`, and is never restarted, even if a new start has begun.
    if (child !== proc) return;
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

/** True once the service's readiness check passes (its database is reachable); false if it can't run, is stopped or takes longer than `ms`. */
async function ready(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until && !cannotRun && !stopping) {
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
  child = null;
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

/** Stops the service and leaves sign-in to Node. */
function fallBack(message, details) {
  log('error', `${message}; using Node sign-in`, details);
  stopEmbeddedAuth();
  env.authServiceUrl = '';
  env.internalAuthSecret = '';
}

/**
 * Starts the service and points the API at it. True when the service runs sign-in (ready, or still starting after
 * READY_TIMEOUT_MS); false if the API should use Node's sign-in.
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
    stopWithTheApi();
    return true;
  }
  if (cannotRun) {
    fallBack('the auth service could not run', { waitedMs: Date.now() - started });
    return false;
  }
  log('error', 'the auth service is slow to start; serving anyway, members stay signed in', { waitedMs: Date.now() - started });
  stopWithTheApi();
  ready(GIVE_UP_MS - (Date.now() - started)).then((isReady) => {
    if (isReady) log('info', 'auth service ready', { ms: Date.now() - started });
    else if (!stopping) fallBack('the auth service did not become ready', { waitedMs: Date.now() - started });
  });
  return true;
}
