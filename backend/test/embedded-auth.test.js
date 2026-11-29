// The auth service running beside the API (services/embeddedAuth.js), as in production: `npm test`.
// Without a binary it checks the fallback to Node's own sign-in. With AUTH_SERVICE_BINARY (the native binary CI builds,
// or a .jar), it starts the real service and signs a member up, in and out through the API.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import jwt from 'jsonwebtoken';

const binary = process.env.AUTH_SERVICE_BINARY;
const real = Boolean(binary && fs.existsSync(binary));
Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: process.env.MONGODB_TEST_URI?.replace(/\/[^/]*$/, '/arcella_embedded_test') || 'mongodb://127.0.0.1:27017/arcella_embedded_test',
  CLIENT_URL: 'http://localhost:5173',
  AUTH_SERVICE_URL: '',
  AUTH_SERVICE_EMBEDDED: 'true',
  AUTH_SERVICE_PORT: process.env.AUTH_SERVICE_PORT || '18081',
  AUTH_SERVICE_BINARY: real ? binary : `${process.cwd()}/bin/does-not-exist`,
  PWNED_PASSWORD_CHECK: 'false',
  RESEND_API_KEY: '',
  SMTP_HOST: '',
  GITHUB_REPO: '',
});

const { env } = await import('../src/config/env.js');
const { startEmbeddedAuth, stopEmbeddedAuth } = await import('../src/services/embeddedAuth.js');
const { default: mongoose } = await import('mongoose');

const CSRF = 'embedded-test-csrf-0123456789abcdefghij';
let server;
let base;
let jar = '';

/** One browser: keeps the session cookies between calls, sends the CSRF header. */
async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body && { 'Content-Type': 'application/json' }), Cookie: [`arcella_csrf=${CSRF}`, jar].filter(Boolean).join('; '), 'X-CSRF-Token': CSRF, 'User-Agent': 'Embedded test browser' },
    body: body && JSON.stringify(body),
  });
  const set = res.headers.getSetCookie().map((line) => line.split(';')[0]);
  if (set.length) {
    const cookies = new Map(jar.split('; ').filter(Boolean).map((pair) => [pair.split('=')[0], pair]));
    for (const pair of set) pair.endsWith('=') ? cookies.delete(pair.slice(0, -1)) : cookies.set(pair.split('=')[0], pair);
    jar = [...cookies.values()].join('; ');
  }
  const text = await res.text();
  return { status: res.status, body: text.startsWith('{') ? JSON.parse(text) : text };
}

before(async () => {
  if (!real) return;
  await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 4000 });
  await mongoose.connection.dropDatabase();
});

after(async () => {
  stopEmbeddedAuth();
  server?.close();
  if (real) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('falls back to Node sign-in when the auth service binary is missing', { skip: real && 'a binary was given' }, async () => {
  assert.equal(await startEmbeddedAuth(), false);
  assert.equal(env.authServiceUrl, '');
  assert.equal(env.internalAuthSecret, '');
});

test('runs sign-in through the auth service started beside the API', { skip: !real && 'set AUTH_SERVICE_BINARY to the native binary or a .jar', timeout: 180_000 }, async () => {
  const started = Date.now();
  assert.equal(await startEmbeddedAuth(), true, 'the service became ready');
  console.log(`# auth service ready in ${Date.now() - started} ms`);
  assert.equal(env.authServiceUrl, `http://127.0.0.1:${env.authServicePort}`);
  assert.ok(env.internalAuthSecret.length >= 32);

  // Only this machine can reach it, and only with the API's signature.
  const unsigned = await fetch(`${env.authServiceUrl}/internal/auth/keys`);
  assert.equal(unsigned.status, 401);

  const { default: app } = await import('../src/app.js');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  assert.deepEqual((await call('GET', '/auth/options')).body, { google: false, refresh: true });

  const email = `embedded.${Date.now().toString(36)}@test.arcella`;
  const password = 'Gentle-Orbit-Lantern-58';
  const registered = await call('POST', '/auth/register', { name: 'Side Car', email, password, type: 'student', acceptTerms: true });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  assert.equal(registered.body.verify, true);
  const verified = await call('POST', '/auth/verify-email', { email, code: registered.body.devCode });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.match(jar, /arcella_at=/);
  assert.match(jar, /arcella_rt=/);

  const me = await call('GET', '/auth/me');
  assert.deepEqual([me.status, me.body.user.email], [200, email]);
  // The access token is the service's (RS256), checked by the API with the service's public key.
  const access = jar.match(/arcella_at=([^;]+)/)[1];
  assert.equal(jwt.decode(access, { complete: true }).header.alg, 'RS256');

  const refreshed = await call('POST', '/auth/refresh');
  assert.equal(refreshed.status, 200);
  assert.notEqual(jar.match(/arcella_at=([^;]+)/)[1], access);

  const wrong = await call('POST', '/auth/login', { identifier: email, password: 'Not-The-Password-1' });
  assert.deepEqual([wrong.status, wrong.body.message], [401, 'Wrong email, username or password']);

  assert.equal((await call('POST', '/auth/logout')).status, 200);
  assert.equal((await call('GET', '/auth/me')).status, 401);
  const again = await call('POST', '/auth/login', { identifier: email, password });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal((await call('GET', '/auth/me')).status, 200);
});
