// Node in auth-service mode (AUTH_SERVICE_URL set) against a stand-in for the Spring Boot service: `npm test`.
// The stand-in checks every request's signature like the real service, signs access tokens with its own RSA key and
// can be told to be slow, broken or wrong, so Node's side of the integration is tested on its own. The two services
// together are tested by the browser suite (e2e) and the Spring Boot suite.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import jwt from 'jsonwebtoken';

const SECRET = 'node-test-internal-secret-0123456789abcdef';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: otherKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'stand-in-key';
const requests = [];
let behaviour = {};

/** The stand-in's answers, by path. */
const routes = {
  'GET /internal/auth/keys': () => [200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] }],
  'POST /internal/auth/login': (body) => (body.password === 'Right-Password-1' ? [200, { session: sessionFor(body) }] : [401, { message: 'Wrong email, username or password' }]),
  'POST /internal/auth/refresh': (body) => (body.refreshToken === 'refresh-1' ? [200, sessionFor(body, 'refresh-2')] : [401, { message: 'Your session has expired, please log in again', code: 'session_expired' }]),
  'POST /internal/auth/logout': (body) => [200, { signedOut: [body.sid] }],
  'POST /internal/auth/google/start': (body) => [200, { url: `https://accounts.google.test/authorize?state=s-${body.intent}` }],
  'POST /internal/auth/google/callback': (body) => (body.code === 'good' ? [200, { result: { session: sessionFor(body) }, linked: false, next: '/settings' }] : [404, { message: 'No account yet', code: 'no_account' }]),
};

let target = {};
function sessionFor(body, refreshToken = 'refresh-1') {
  return { accessToken: accessToken(), accessExpiresAt: Date.now() + 600_000, refreshToken, refreshExpiresAt: Date.now() + 86_400_000, sid: target.sid, userId: target.userId, newDevice: false, signedOut: [] };
}

const accessToken = (options = {}) =>
  jwt.sign({ sid: target.sid }, options.key ?? privateKey, { algorithm: 'RS256', keyid: KID, subject: target.userId, issuer: 'arcella-auth', audience: options.audience ?? 'arcella-api', expiresIn: options.expiresIn ?? '10m' });

const standIn = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const expected = crypto.createHmac('sha256', SECRET).update(`${req.headers['x-arcella-timestamp']}\n${req.method}\n${req.url}\n${crypto.createHash('sha256').update(raw).digest('hex')}`).digest('hex');
    const signed = req.headers['x-arcella-signature'] === expected && Math.abs(Date.now() - Number(req.headers['x-arcella-timestamp'])) < 60_000;
    const body = raw ? JSON.parse(raw) : {};
    requests.push({ path: `${req.method} ${req.url}`, body, signed, requestId: req.headers['x-request-id'] });
    const reply = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(typeof data === 'string' ? data : JSON.stringify(data));
    };
    if (!signed) return reply(401, { message: 'Not allowed' });
    const special = behaviour[`${req.method} ${req.url}`];
    if (special === 'slow') return setTimeout(() => reply(200, { ok: true }), 6000);
    if (special === 'broken') return reply(500, { message: 'stack trace with secrets' });
    if (special === 'garbage') return reply(200, '<html>not json</html>');
    const handler = routes[`${req.method} ${req.url}`];
    if (!handler) return reply(404, { message: 'Not found' });
    reply(...handler(body));
  });
});
await new Promise((resolve) => standIn.listen(0, resolve));

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: process.env.MONGODB_TEST_URI?.replace(/\/[^/]*$/, '/arcella_authsvc_test') || 'mongodb://127.0.0.1:27017/arcella_authsvc_test',
  CLIENT_URL: 'http://localhost:5173',
  AUTH_SERVICE_URL: `http://127.0.0.1:${standIn.address().port}`,
  INTERNAL_AUTH_SECRET: SECRET,
  // Shorter than the stand-in's 'slow' answer (6 s), so giving up on a slow service is tested without a long wait.
  AUTH_SERVICE_TIMEOUT_MS: '3000',
  GOOGLE_SIGN_IN: 'true',
  RESEND_API_KEY: '',
  SMTP_HOST: '',
  GITHUB_REPO: '',
});

const { default: mongoose } = await import('mongoose');
const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Device } = await import('../src/models/Device.js');

const CSRF = 'node-test-csrf-0123456789abcdefghijklmn';
let server;
let base;

async function call(method, path, { body, cookie, csrf = true, redirect = 'follow' } = {}) {
  const res = await fetch(base + path, {
    method,
    redirect,
    headers: { ...(body && { 'Content-Type': 'application/json' }), Cookie: [`arcella_csrf=${CSRF}`, cookie].filter(Boolean).join('; '), ...(csrf && { 'X-CSRF-Token': CSRF }), 'User-Agent': 'Node test browser' },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text.startsWith('{') ? JSON.parse(text) : text, cookies: res.headers.getSetCookie(), location: res.headers.get('location') };
}
const cookie = (reply, name) => reply.cookies.find((line) => line.startsWith(`${name}=`));

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 4000 });
  await mongoose.connection.dropDatabase();
  const user = await User.create({ name: 'Remote Member', email: 'remote@test.arcella', password: 'unused-by-node', emailVerified: true });
  const device = await Device.create({ user: user._id, agent: 'Node test browser' });
  target = { userId: String(user._id), sid: String(device._id) };
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  server?.close();
  standIn.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('forwards sign-in to the auth service, signed, and turns its session into HttpOnly cookies', async () => {
  const wrong = await call('POST', '/auth/login', { body: { identifier: 'remote@test.arcella', password: 'nope-nope-1' } });
  assert.deepEqual([wrong.status, wrong.body.message], [401, 'Wrong email, username or password']);
  const login = await call('POST', '/auth/login', { body: { identifier: 'remote@test.arcella', password: 'Right-Password-1' } });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.email, 'remote@test.arcella');
  assert.equal(JSON.stringify(login.body).includes('refresh-1'), false, 'no tokens in the body');
  assert.match(cookie(login, 'arcella_at'), /HttpOnly/i);
  assert.match(cookie(login, 'arcella_rt'), /HttpOnly/i);
  assert.match(cookie(login, 'arcella_rt'), /Path=\/api\/auth/i);
  assert.match(cookie(login, 'arcella_rt'), /SameSite=Strict/i);

  const sent = requests.find((request) => request.path === 'POST /internal/auth/login' && request.body.password === 'Right-Password-1');
  assert.equal(sent.signed, true);
  assert.deepEqual([sent.body.identifier, sent.body.client.agent], ['remote@test.arcella', 'Node test browser']);
  assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
});

// Before any other test has fetched the service's keys, so this request has to ask for them.
test('a service that can’t give its keys (starting or restarting) answers “try again”, never “signed out”', async () => {
  behaviour = { 'GET /internal/auth/keys': 'broken' };
  const reply = await call('GET', '/auth/me', { cookie: `arcella_at=${accessToken()}` });
  behaviour = {};
  assert.deepEqual([reply.status, reply.body.message], [503, 'Sign-in is unavailable for a moment. Please try again shortly.']);
  assert.equal(reply.cookies.some((line) => /^arcella_(at|rt)=;/.test(line)), false, 'the session cookies are kept');
});

test('checks access tokens with the service’s public key: wrong key, audience or expiry is refused', async () => {
  await call('GET', '/auth/me', { cookie: `arcella_at=${accessToken()}` }).then((reply) => assert.equal(reply.status, 200));
  const forgedOrNotSessions = [
    accessToken({ key: otherKey }),
    accessToken({ audience: 'someone-else' }),
    accessToken({ expiresIn: '-1m' }),
    // Node-style sessions: signed with anything but the API's own secret, not tied to a device, or a ticket.
    jwt.sign({ id: target.userId, sid: target.sid }, 'not-the-api-secret'),
    jwt.sign({ id: target.userId }, 'dev-only-secret'),
    jwt.sign({ id: target.userId, sid: target.sid, purpose: 'socket' }, 'dev-only-secret'),
    jwt.sign({ id: target.userId, purpose: 'two_factor' }, 'dev-only-secret'),
  ];
  for (const forged of forgedOrNotSessions) {
    assert.equal((await call('GET', '/auth/me', { cookie: `arcella_at=${forged}` })).status, 401);
  }
  // Signing a device out ends its access token at once, even before it expires.
  const token = accessToken();
  await Device.deleteOne({ _id: target.sid });
  assert.equal((await call('GET', '/auth/me', { cookie: `arcella_at=${token}` })).status, 401);
  target.sid = String((await Device.create({ user: target.userId, agent: 'Node test browser' }))._id);
});

test('refreshes with the refresh cookie, and signs the browser out when the service refuses', async () => {
  const fresh = await call('POST', '/auth/refresh', { cookie: 'arcella_rt=refresh-1' });
  assert.equal(fresh.status, 200);
  assert.match(cookie(fresh, 'arcella_rt'), /^arcella_rt=refresh-2/);
  const refused = await call('POST', '/auth/refresh', { cookie: 'arcella_rt=stolen-token' });
  assert.equal(refused.status, 401);
  assert.ok(refused.cookies.some((line) => line.startsWith('arcella_at=;')), 'cookies cleared');
  assert.equal((await call('POST', '/auth/refresh', { cookie: 'arcella_rt=refresh-1', csrf: false })).status, 403, 'CSRF still applies');
  // A service that can't answer right now (an update starting) leaves the session alone.
  behaviour = { 'POST /internal/auth/refresh': 'broken' };
  const busy = await call('POST', '/auth/refresh', { cookie: 'arcella_rt=refresh-1' });
  behaviour = {};
  assert.equal(busy.status, 503);
  assert.equal(busy.cookies.some((line) => /^arcella_(at|rt)=;/.test(line)), false, 'the session cookies are kept');
});

test('session renewals have their own, higher limit, so a campus renewing at once can still sign in', async () => {
  // More renewals from one address than the sign-in limit (30 per 15 minutes here) allows attempts.
  for (let i = 0; i < 35; i += 1) assert.equal((await call('POST', '/auth/refresh', { cookie: 'arcella_rt=unknown-token' })).status, 401);
  const login = await call('POST', '/auth/login', { body: { identifier: 'remote@test.arcella', password: 'Right-Password-1' } });
  assert.equal(login.status, 200, 'sign-in attempts are counted apart from renewals');
});

test('fails safely when the service is slow, broken, unreadable or rejects Node’s signature', async () => {
  for (const mode of ['slow', 'broken', 'garbage']) {
    behaviour = { 'POST /internal/auth/login': mode };
    const reply = await call('POST', '/auth/login', { body: { identifier: 'remote@test.arcella', password: 'Right-Password-1' } });
    assert.deepEqual([reply.status, reply.body.message], [503, 'Sign-in is unavailable for a moment. Please try again shortly.'], mode);
    assert.equal(JSON.stringify(reply.body).includes('stack trace'), false);
  }
  behaviour = {};
  const original = process.env.INTERNAL_AUTH_SECRET;
  const { env } = await import('../src/config/env.js');
  env.internalAuthSecret = 'a-wrong-secret-that-is-long-enough-0123';
  assert.equal((await call('POST', '/auth/login', { body: { identifier: 'remote@test.arcella', password: 'Right-Password-1' } })).status, 503);
  env.internalAuthSecret = original;
});

test('runs Google sign-in through redirects that always end on an Arcella page', async () => {
  const start = await call('GET', '/auth/google?intent=signup&terms=1&next=/settings', { redirect: 'manual' });
  assert.deepEqual([start.status, start.location], [302, 'https://accounts.google.test/authorize?state=s-signup']);
  assert.equal(requests.at(-1).body.acceptTerms, true);
  const linkSignedOut = await call('GET', '/auth/google?intent=link', { redirect: 'manual' });
  assert.equal(linkSignedOut.location, 'http://localhost:5173/login');

  const cancelled = await call('GET', '/auth/google/callback?error=access_denied', { redirect: 'manual' });
  assert.equal(cancelled.location, 'http://localhost:5173/login?google=cancelled');
  const done = await call('GET', '/auth/google/callback?code=good&state=s', { redirect: 'manual' });
  assert.equal(done.location, 'http://localhost:5173/settings');
  assert.match(cookie(done, 'arcella_at'), /HttpOnly/i);
  const noAccount = await call('GET', '/auth/google/callback?code=unknown&state=s', { redirect: 'manual' });
  assert.equal(noAccount.location, 'http://localhost:5173/register?google=no_account');
});

test('signs out through the service and clears the cookies', async () => {
  const out = await call('POST', '/auth/logout', { cookie: `arcella_at=${accessToken()}; arcella_rt=refresh-1` });
  assert.equal(out.status, 200);
  assert.deepEqual(requests.at(-1).body, { refreshToken: 'refresh-1', sid: target.sid });
  assert.ok(out.cookies.some((line) => line.startsWith('arcella_rt=;')));
});

test('keeps sessions Node signed before the switch working, so turning the service on signs nobody out', async () => {
  // A session from Node's own sign-in (the API's secret, tied to a device), as members hold when the service starts.
  const legacy = jwt.sign({ id: target.userId, sid: target.sid }, 'dev-only-secret', { expiresIn: '30d' });
  const me = await call('GET', '/auth/me', { cookie: `arcella_at=${legacy}` });
  assert.deepEqual([me.status, me.body.user?.email], [200, 'remote@test.arcella']);
  // Signing out ends it through the service like any other device; the ended device's session stops working.
  const out = await call('POST', '/auth/logout', { cookie: `arcella_at=${legacy}` });
  assert.equal(out.status, 200);
  assert.deepEqual(requests.at(-1).body, { sid: target.sid });
  await Device.deleteOne({ _id: target.sid });
  assert.equal((await call('GET', '/auth/me', { cookie: `arcella_at=${legacy}` })).status, 401);
  target.sid = String((await Device.create({ user: target.userId, agent: 'Node test browser' }))._id);
});
