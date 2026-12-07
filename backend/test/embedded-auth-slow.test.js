// The auth service beside the API when it is slow to start (services/embeddedAuth.js): `npm test`. A Node stand-in plays
// the service, ready after a delay or never. Members' sessions belong to the service, so switching to Node's sign-in
// would sign them all out: a slow start must keep the service in charge, and only one that never gets ready is given up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/arcella_embedded_slow_test',
  CLIENT_URL: 'http://localhost:5173',
  AUTH_SERVICE_URL: '',
  AUTH_SERVICE_EMBEDDED: 'true',
  AUTH_SERVICE_PORT: '18083',
  AUTH_SERVICE_READY_TIMEOUT_MS: '1500',
  AUTH_SERVICE_GIVE_UP_MS: '6000',
  AUTH_SERVICE_TIMEOUT_MS: '3000',
  GITHUB_REPO: '',
});

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'arcella-auth-stand-in-'));

/** A stand-in service that answers its readiness check with UP only `delay` ms after it starts. */
function standIn(name, delay) {
  const file = path.join(folder, `${name}.mjs`);
  fs.writeFileSync(
    file,
    `import http from 'node:http';
const readyAt = Date.now() + ${delay};
http.createServer((req, res) => {
  const up = Date.now() >= readyAt;
  res.writeHead(up ? 200 : 503, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(req.url === '/actuator/health/readiness' ? { status: up ? 'UP' : 'OUT_OF_SERVICE' } : { keys: [] }));
}).listen(Number(process.env.SERVER_PORT), process.env.SERVER_ADDRESS);
`,
  );
  return file;
}

const { env } = await import('../src/config/env.js');
const { startEmbeddedAuth, stopEmbeddedAuth } = await import('../src/services/embeddedAuth.js');
const { authService } = await import('../src/services/authService.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

after(() => {
  stopEmbeddedAuth();
  fs.rmSync(folder, { recursive: true, force: true });
});

test('a slow start keeps the service in charge, so nobody is signed out', { timeout: 20_000 }, async () => {
  env.authServiceBinary = standIn('slow', 3500);
  assert.equal(await startEmbeddedAuth(), true, 'the API serves with the service in charge');
  assert.equal(env.authServiceUrl, `http://127.0.0.1:${env.authServicePort}`);
  assert.ok(env.internalAuthSecret.length >= 32);

  // Until it is ready, sign-in steps answer "try again shortly" (503), which never signs a member out.
  await assert.rejects(authService.get('/keys'), (error) => error.status === 503);

  // It becomes ready, and the API keeps it past the give-up time.
  await sleep(6500);
  assert.equal(env.authServiceUrl, `http://127.0.0.1:${env.authServicePort}`, 'still the service, not Node');
  stopEmbeddedAuth();
});

test('a service that never gets ready is given up on, so members can sign in again', { timeout: 20_000 }, async () => {
  env.authServicePort = 18084; // its own port, so the first stand-in can't answer for it
  env.authServiceBinary = standIn('stuck', 'Infinity');
  assert.equal(await startEmbeddedAuth(), true);
  assert.notEqual(env.authServiceUrl, '');
  const until = Date.now() + 10_000;
  while (env.authServiceUrl && Date.now() < until) await sleep(200);
  assert.equal(env.authServiceUrl, '', "Node's sign-in after the give-up time");
  assert.equal(env.internalAuthSecret, '');
});

test('a service that cannot run at all leaves sign-in to Node at once', async () => {
  env.authServiceBinary = path.join(folder, 'missing-binary');
  assert.equal(await startEmbeddedAuth(), false);
  assert.equal(env.authServiceUrl, '');
});
