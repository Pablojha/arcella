// Runs after `npm install`. When the API will run the auth service beside itself (production, as on Render, or
// AUTH_SERVICE_EMBEDDED=true), downloads the service's native Linux binary built by CI from this exact source
// (auth-service-version.mjs) into bin/, and checks its SHA-256. Anywhere else (development, tests) it does nothing.
//
// If CI is still building that version it waits (up to AUTH_SERVICE_FETCH_WAIT_MIN minutes, default 25); if the binary
// never appears, the install fails, so the host keeps the version that is already running instead of deploying an API
// without its sign-in service.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authServiceVersion } from './auth-service-version.mjs';

const e = process.env;
const embedded = !e.AUTH_SERVICE_URL && (e.AUTH_SERVICE_EMBEDDED ? e.AUTH_SERVICE_EMBEDDED === 'true' : e.NODE_ENV === 'production');
const say = (message) => console.log(`[auth-service] ${message}`);

if (!embedded || e.AUTH_SERVICE_BINARY) process.exit(0);
if (process.platform !== 'linux' || process.arch !== 'x64') {
  say(`no binary for ${process.platform}-${process.arch}; set AUTH_SERVICE_BINARY (a .jar works) to run the service here`);
  process.exit(0);
}

let version;
try {
  version = authServiceVersion();
} catch (error) {
  // The service's source isn't in this checkout (a host that copies only backend/): deploy without it rather than
  // blocking every deploy. The API then keeps Node's own sign-in and logs why.
  say(`can't read the service's source (${error.code ?? error.message}); the API will use Node sign-in`);
  process.exit(0);
}
const repo = e.AUTH_SERVICE_REPO || 'Pablojha/arcella';
const url = `https://github.com/${repo}/releases/download/auth-service-builds/arcella-auth-${version}-linux-x64`;
const dir = fileURLToPath(new URL('../bin/', import.meta.url));
const target = path.join(dir, 'arcella-auth');
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function text(address) {
  const response = await fetch(address, { signal: AbortSignal.timeout(30_000) });
  return response.ok ? (await response.text()).trim().split(/\s+/)[0] : null;
}

const waitUntil = Date.now() + (Number(e.AUTH_SERVICE_FETCH_WAIT_MIN) || 25) * 60_000;
let expected = await text(`${url}.sha256`).catch(() => null);
while (!expected && Date.now() < waitUntil) {
  say(`binary ${version} isn't published yet (CI may still be building it); checking again in 30 s`);
  await new Promise((resolve) => setTimeout(resolve, 30_000));
  expected = await text(`${url}.sha256`).catch(() => null);
}
if (!expected) {
  console.error(`[auth-service] binary ${version} was never published at ${url}; failing the install so the running version stays`);
  process.exit(1);
}

fs.mkdirSync(dir, { recursive: true });
if (fs.existsSync(target) && sha256(target) === expected) {
  say(`binary ${version} already in place`);
  process.exit(0);
}
const response = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
if (!response.ok) {
  console.error(`[auth-service] download failed (${response.status}) from ${url}`);
  process.exit(1);
}
const partial = `${target}.download`;
fs.writeFileSync(partial, Buffer.from(await response.arrayBuffer()));
const actual = sha256(partial);
if (actual !== expected) {
  fs.rmSync(partial, { force: true });
  console.error(`[auth-service] checksum mismatch for ${version}: expected ${expected}, got ${actual}`);
  process.exit(1);
}
fs.chmodSync(partial, 0o755);
fs.renameSync(partial, target);
say(`binary ${version} installed (${(fs.statSync(target).size / 1e6).toFixed(0)} MB)`);
