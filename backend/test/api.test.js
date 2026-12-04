// End-to-end API tests: `npm test`. Uses a separate database (MONGODB_TEST_URI, default arcella_test)
// and a temporary upload folder; email and Cloudinary are switched off so nothing leaves the machine.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017/arcella_test',
  ADMIN_EMAIL: 'admin@test.arcella,boss@test.arcella',
  AUTH_RATE_LIMIT: '1000',
  CLIENT_URL: 'http://localhost:5173',
  UPLOAD_DIR: await fs.mkdtemp(path.join(os.tmpdir(), 'arcella-uploads-')),
  RESEND_API_KEY: '',
  SMTP_HOST: '',
  CLOUDINARY_CLOUD_NAME: '',
  GIPHY_API_KEY: '',
  GITHUB_REPO: '',
});
// A stand-in for the Claude API, so the AI features are tested end to end without a real key or any cost. It
// records each request and answers like the Messages API: JSON for structured outputs, text otherwise, and a refusal
// when the prompt says REFUSE.
const claudeRequests = [];
const claudeStub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const body = JSON.parse(raw);
    claudeRequests.push({ path: req.url, headers: req.headers, body });
    const prompt = JSON.stringify(body.messages);
    const schema = body.output_config?.format?.schema?.properties ?? {};
    const answer = 'fit' in schema
      ? { fit: 72, matched: ['Revit'], missing: ['Site experience'], advice: 'Lead with your housing studio project.' }
      : 'strengths' in schema
        ? { summary: 'Clear and well organised.', strengths: ['Strong studio projects'], improvements: ['Add measurable outcomes'] }
        : null;
    const refused = prompt.includes('REFUSE');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      id: 'msg_stub', type: 'message', role: 'assistant', model: body.model,
      content: refused ? [] : [{ type: 'text', text: answer ? JSON.stringify(answer) : 'A clearer version of your words.' }],
      stop_reason: refused ? 'refusal' : 'end_turn', stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    }));
  });
});
await new Promise((resolve) => claudeStub.listen(0, resolve));
Object.assign(process.env, { ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: `http://127.0.0.1:${claudeStub.address().port}` });

const { default: webpush } = await import('web-push');
const vapid = webpush.generateVAPIDKeys();
Object.assign(process.env, { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey });

// A stand-in for Google, for the Android app's notifications: it signs the server in only with a request signed by
// the service account's key, and takes notifications like Firebase Cloud Messaging's HTTP v1 API, answering 404
// UNREGISTERED for an app that was uninstalled (tokens starting "gone").
const firebaseKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const firebaseRequests = [];
let firebaseArrived = null;
const firebaseStub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/token') {
      const [head, claims, signature] = new URLSearchParams(raw).get('assertion').split('.');
      const signed = crypto.verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), firebaseKeys.publicKey, Buffer.from(signature, 'base64url'));
      const { scope } = JSON.parse(Buffer.from(claims, 'base64url'));
      if (!signed || scope !== 'https://www.googleapis.com/auth/firebase.messaging') return res.writeHead(401).end('{}');
      return res.end(JSON.stringify({ access_token: 'stub-access', expires_in: 3600 }));
    }
    const { message } = JSON.parse(raw);
    firebaseRequests.push({ path: req.url, authorization: req.headers.authorization, message });
    if (message.token.startsWith('gone')) return res.writeHead(404).end(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }));
    res.end(JSON.stringify({ name: 'projects/arcella-test/messages/1' }));
    firebaseArrived?.();
  });
});
await new Promise((resolve) => firebaseStub.listen(0, '127.0.0.1', resolve));
const firebaseUrl = `http://127.0.0.1:${firebaseStub.address().port}`;
const firebaseAccount = { project_id: 'arcella-test', client_email: 'push@arcella-test.iam.gserviceaccount.com', private_key: firebaseKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: `${firebaseUrl}/token` };
Object.assign(process.env, { FCM_API_URL: firebaseUrl, FCM_SERVICE_ACCOUNT: Buffer.from(JSON.stringify(firebaseAccount)).toString('base64') });

const { default: mongoose } = await import('mongoose');
const { io } = await import('socket.io-client');
const { default: app } = await import('../src/app.js');
const { seedColleges } = await import('../src/seed/colleges.js');
const { startRealtime } = await import('../src/services/realtime.js');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const file = (name, type) => new File([name.endsWith('.pdf') ? Buffer.from('%PDF-1.4\n%%EOF') : PNG], name, { type });
const people = {};
let server;
let base;

// Sessions are HttpOnly cookies, and every change needs the CSRF header matching the CSRF cookie (as the app sends).
const CSRF = 'test-csrf-token-0123456789abcdefghijkl';

/**
 * Calls the API like the browser app: with the CSRF cookie and header, and the session cookie for `token`. A
 * response that signs someone in comes back with `token`, the session cookie to send next time; a raw token (a
 * ticket, an old token) is sent as the session cookie as it is.
 */
async function call(method, url, { token, body, form, status = [200, 201], headers: extra = {} } = {}) {
  const session = token && (token.includes('arcella_at=') ? token : `arcella_at=${token}`);
  const headers = { ...extra, Cookie: [`arcella_csrf=${CSRF}`, session].filter(Boolean).join('; '), 'X-CSRF-Token': CSRF };
  let payload;
  if (form) {
    payload = new FormData();
    for (const [key, value] of Object.entries(form)) for (const item of [].concat(value)) payload.append(key, item);
  } else if (body) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(base + url, { method, headers, body: payload });
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  assert.ok([].concat(status).includes(res.status), `${method} ${url} → ${res.status} ${JSON.stringify(data.message ?? '')}`);
  const cookies = res.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).filter((cookie) => /^arcella_(at|rt)=./.test(cookie));
  if (cookies.length && data && typeof data === 'object' && !Buffer.isBuffer(data)) data.token = cookies.join('; ');
  return data;
}

/** Signs up and confirms the email with the code (shown as devCode because tests send no email). */
const join = async (key, name, type, email = `${key}@test.arcella`) => {
  const step = await call('POST', '/auth/register', { body: { name, email, password: 'password123', type, acceptTerms: true } });
  people[key] = await call('POST', '/auth/verify-email', { body: { email, code: step.devCode } });
  return people[key];
};
const tokenOf = (key) => people[key].token;

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 4000 }).catch(() => {
    throw new Error(`MongoDB is not reachable at ${process.env.MONGODB_URI}. Start it or set MONGODB_TEST_URI.`);
  });
  await mongoose.connection.dropDatabase();
  await seedColleges();
  server = app.listen(0);
  startRealtime(server);
  base = `http://127.0.0.1:${server.address().port}/api`;
});

/** A connected real-time socket for a signed-in member. */
async function socketOf(key) {
  // The socket can't carry the session cookie, so it opens with a 60-second ticket, as the app does.
  const { ticket } = await call('GET', '/auth/socket-ticket', { token: tokenOf(key) });
  const socket = io(base.replace('/api', ''), { auth: { token: ticket }, transports: ['websocket'] });
  await new Promise((resolve, reject) => socket.once('connect', resolve).once('connect_error', reject));
  return socket;
}
const next = (socket, event) => new Promise((resolve) => socket.once(event, resolve));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A browser's push subscription (fresh P-256 keys and auth secret) that can read what is pushed to it (RFC 8291). */
function pushDevice(endpoint) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const secret = crypto.randomBytes(16);
  const hkdf = (ikm, salt, info, length) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, length));
  const read = (body) => {
    const salt = body.subarray(0, 16);
    const senderKey = body.subarray(21, 21 + body[20]);
    const sealed = body.subarray(21 + body[20]);
    const ikm = hkdf(ecdh.computeSecret(senderKey), secret, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), senderKey]), 32);
    const decipher = crypto.createDecipheriv('aes-128-gcm', hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    decipher.setAuthTag(sealed.subarray(-16));
    const padded = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
    return JSON.parse(padded.subarray(0, padded.lastIndexOf(2)).toString());
  };
  return { subscription: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: secret.toString('base64url') } }, read };
}

after(async () => {
  server?.close();
  claudeStub.close();
  firebaseStub.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await fs.rm(process.env.UPLOAD_DIR, { recursive: true, force: true });
});

test('confirms new emails with a one-time code before signing in', async () => {
  const step = await call('POST', '/auth/register', { body: { name: 'Dana Iyer', email: 'dana@test.arcella', password: 'password123', type: 'student', acceptTerms: true } });
  assert.equal(step.verify, true);
  assert.equal('token' in step, false);
  const again = await call('POST', '/auth/login', { body: { email: 'dana@test.arcella', password: 'password123' } });
  assert.equal(again.verify, true);
  const wrong = await call('POST', '/auth/verify-email', { body: { email: 'dana@test.arcella', code: '000000' }, status: 400 });
  assert.match(wrong.message, /4 attempts left/);
  await call('POST', '/auth/resend-code', { body: { email: 'dana@test.arcella' }, status: 429 });
  const session = await call('POST', '/auth/verify-email', { body: { email: 'dana@test.arcella', code: step.devCode } });
  assert.equal(session.user.emailVerified, true);
  await call('POST', '/auth/verify-email', { body: { email: 'dana@test.arcella', code: step.devCode }, status: 400 });
  assert.ok((await call('POST', '/auth/login', { body: { email: 'dana@test.arcella', password: 'password123' } })).token);
});

test('registers members, keeps passwords private and grants admin by email', async () => {
  const admin = await join('admin', 'Site Admin', 'faculty', 'admin@test.arcella');
  assert.equal(admin.user.isAdmin, true);
  const asha = await join('asha', 'Asha Rao', 'student');
  await join('bilal', 'Bilal Khan', 'student');
  await join('chitra', 'Chitra Menon', 'alumni');
  assert.equal('password' in asha.user, false);
  const bad = await call('POST', '/auth/register', { body: { name: 'A', email: 'nope', password: '1', type: 'student' }, status: 400 });
  assert.match(bad.message, /Name must be at least 2 characters/);
  const profile = await call('GET', `/users/${asha.user.username}`, { token: tokenOf('bilal') });
  assert.equal('email' in profile.user, false);
});

test('gives admin rights only once the admin email is proven with a code', async () => {
  const users = mongoose.connection.collection('users');
  const details = { name: 'Boss Admin', email: 'boss@test.arcella', password: 'password123', type: 'faculty' };
  const refused = await call('POST', '/auth/register', { body: details, status: 400 });
  assert.equal(refused.message, 'Please accept the Terms of Use and Privacy Policy');
  const step = await call('POST', '/auth/register', { body: { ...details, acceptTerms: true } });
  assert.equal('token' in step, false);
  const stored = await users.findOne({ email: 'boss@test.arcella' });
  assert.deepEqual([stored.isAdmin, stored.termsAcceptedAt instanceof Date], [false, true]);
  const session = await call('POST', '/auth/verify-email', { body: { email: 'boss@test.arcella', code: step.devCode } });
  assert.equal(session.user.isAdmin, true);
});

test('upgrades old bcrypt passwords to Argon2id at sign-in, without signing anyone out', async () => {
  const { default: bcrypt } = await import('bcryptjs');
  const users = mongoose.connection.collection('users');
  assert.match((await users.findOne({ email: 'chitra@test.arcella' })).password, /^\$argon2id\$v=19\$m=19456,p=1,t=2\$/);
  await users.updateOne({ email: 'chitra@test.arcella' }, { $set: { password: await bcrypt.hash('password123', 10) } });
  await call('POST', '/auth/login', { body: { email: 'chitra@test.arcella', password: 'not-the-password' }, status: 401 });
  assert.ok((await call('POST', '/auth/login', { body: { email: 'chitra@test.arcella', password: 'password123' } })).token);
  assert.match((await users.findOne({ email: 'chitra@test.arcella' })).password, /^\$argon2id\$/);
  await call('GET', '/auth/me', { token: tokenOf('chitra') });
  assert.ok((await call('POST', '/auth/login', { body: { email: 'chitra@test.arcella', password: 'password123' } })).token);
});

test('connects members and shares posts with likes and comments', async () => {
  await call('POST', `/connections/${people.bilal.user._id}`, { token: tokenOf('asha') });
  assert.equal((await call('POST', `/connections/${people.asha.user._id}/accept`, { token: tokenOf('bilal') })).status, 'connected');
  const post = await call('POST', '/posts', { token: tokenOf('asha'), form: { text: 'First jury done!', images: [file('a.png', 'image/png')], aspect: '0.5' } });
  assert.equal(post.aspect, 0.8);
  const feed = await call('GET', '/posts?scope=network', { token: tokenOf('bilal') });
  assert.equal(feed.items[0]._id, post._id);
  assert.equal('likes' in feed.items[0], false);
  assert.deepEqual(await call('POST', `/posts/${post._id}/like`, { token: tokenOf('bilal') }), { liked: true, likesCount: 1 });
  await call('POST', `/posts/${post._id}/like`, { token: tokenOf('chitra') });
  // "Liked by" names a connection over a more recent stranger, and never the viewer.
  assert.equal((await call('GET', `/posts/${post._id}`, { token: tokenOf('asha') })).likedBy.name, 'Bilal Khan');
  assert.equal((await call('GET', `/posts/${post._id}`, { token: tokenOf('bilal') })).likedBy.name, 'Chitra Menon');
  await call('POST', `/posts/${post._id}/comments`, { token: tokenOf('bilal'), body: { text: 'Congrats!' } });
  await call('DELETE', `/posts/${post._id}`, { token: tokenOf('bilal'), status: 403 });
  people.asha.post = post;
});

test('replies to comments in one-level threads, likes them and deletes a thread at once', async () => {
  const { post } = people.asha;
  const [first] = (await call('GET', `/posts/${post._id}/comments`, { token: tokenOf('asha') })).items;
  const reply = await call('POST', `/posts/${post._id}/comments`, { token: tokenOf('asha'), body: { text: 'Thank you!', parent: first._id } });
  assert.equal(reply.parent, first._id);
  assert.equal(reply.replyTo.name, 'Bilal Khan');
  // A reply to a reply joins the same thread and answers the reply's author.
  const nested = await call('POST', `/posts/${post._id}/comments`, { token: tokenOf('chitra'), body: { text: 'Agreed', parent: reply._id } });
  assert.equal(nested.parent, first._id);
  assert.equal(nested.replyTo.name, 'Asha Rao');
  assert.deepEqual(await call('POST', `/posts/${post._id}/comments/${first._id}/like`, { token: tokenOf('asha') }), { liked: true, likesCount: 1 });
  const listed = (await call('GET', `/posts/${post._id}/comments`, { token: tokenOf('bilal') })).items;
  assert.deepEqual(listed.map((comment) => [comment.text, comment.likesCount, comment.liked]), [['Congrats!', 1, false], ['Thank you!', 0, false], ['Agreed', 0, false]]);
  assert.equal('likes' in listed[0], false);
  const notes = (await call('GET', '/notifications', { token: tokenOf('bilal') })).items.map((note) => note.type);
  assert.ok(notes.includes('reply') && notes.includes('comment_like'));
  assert.equal((await call('GET', `/posts/${post._id}`, { token: tokenOf('asha') })).commentsCount, 3);
  await call('DELETE', `/posts/${post._id}/comments/${first._id}`, { token: tokenOf('chitra'), status: 403 });
  assert.deepEqual(await call('DELETE', `/posts/${post._id}/comments/${first._id}`, { token: tokenOf('bilal') }), { removed: 3 });
  assert.equal((await call('GET', `/posts/${post._id}`, { token: tokenOf('asha') })).commentsCount, 0);
  assert.equal((await call('GET', `/posts/${post._id}/comments`, { token: tokenOf('asha') })).items.length, 0);
});

test('chats with photos, GIFs and voice notes, live and in pages', async () => {
  const { asha, bilal } = people;
  const [ashaLive, bilalLive] = await Promise.all([socketOf('asha'), socketOf('bilal')]);
  const thread = `/messages/${bilal.user._id}`;
  const arrived = next(bilalLive, 'message:new');
  const hello = await call('POST', thread, { token: asha.token, body: { text: 'Hi Bilal 👋' } });
  assert.equal((await arrived)._id, hello._id);
  const typing = next(bilalLive, 'typing');
  ashaLive.emit('typing', { to: bilal.user._id, typing: true });
  assert.deepEqual(await typing, { from: asha.user._id, typing: true });

  await call('POST', thread, { token: asha.token, body: {}, status: 400 });
  await call('POST', thread, { token: asha.token, body: { gif: { url: 'https://example.com/x.gif', width: 200, height: 200 } }, status: 400 });
  const gif = await call('POST', thread, { token: asha.token, body: { gif: { url: 'https://media2.giphy.com/media/abc/200w.webp', width: 200, height: 150 } } });
  assert.deepEqual([gif.gif.width, gif.text], [200, undefined]);
  const photo = await call('POST', `${thread}/attachments`, { token: asha.token, form: { kind: 'image', width: 800, height: 600, file: file('room.png', 'image/png') } });
  assert.match(photo.media.url, /^\/uploads\/messages\/.+\.png$/);
  const voice = await call('POST', `${thread}/attachments`, { token: asha.token, form: { kind: 'voice', duration: 3.2, waveform: '[0.1,0.8,0.4]', file: new File([Buffer.from('audio')], 'voice.webm', { type: 'audio/webm' }) } });
  assert.deepEqual([voice.voice.duration, voice.voice.waveform], [3.2, [0.1, 0.8, 0.4]]);
  await call('POST', `${thread}/attachments`, { token: asha.token, form: { kind: 'video', file: file('clip.png', 'image/png') }, status: 400 });
  assert.equal((await call('GET', '/gifs', { token: asha.token, status: 503 })).message, "GIFs aren't available right now");

  for (let i = 0; i < 30; i += 1) await call('POST', i % 2 ? thread : `/messages/${asha.user._id}`, { token: i % 2 ? asha.token : bilal.token, body: { text: `Line ${i}` } });
  const seen = next(ashaLive, 'message:seen');
  const latest = await call('GET', `/messages/${asha.user._id}`, { token: bilal.token });
  assert.equal((await seen).by, bilal.user._id);
  assert.deepEqual([latest.items.length, latest.hasMore, latest.presence.online], [30, true, true]);
  const older = await call('GET', `/messages/${asha.user._id}?before=${latest.items[0]._id}`, { token: bilal.token });
  assert.deepEqual(older.items.map((message) => message.text ?? Object.keys(message).find((key) => ['gif', 'media', 'voice'].includes(key))), ['Hi Bilal 👋', 'gif', 'media', 'voice']);
  assert.equal(older.hasMore, false);
  ashaLive.disconnect();
  bilalLive.disconnect();
});

test('reacts to messages with one emoji per person, live', async () => {
  const { asha, bilal, chitra } = people;
  const bilalLive = await socketOf('bilal');
  const message = await call('POST', `/messages/${bilal.user._id}`, { token: asha.token, body: { text: 'Jury went well!' } });
  const url = `/messages/reactions/${message._id}`;
  const react = async (key, emoji) => (await call('PUT', url, { token: tokenOf(key), body: { emoji } })).reactions.map((reaction) => [reaction.user, reaction.emoji]);
  const previewFor = async (key, otherKey) => (await call('GET', '/messages', { token: tokenOf(key) })).items.find((item) => item.user._id === people[otherKey].user._id).reaction;
  const update = next(bilalLive, 'message:update');
  assert.deepEqual(await react('bilal', '❤️'), [[bilal.user._id, '❤️']]);
  assert.equal((await update).reactions[0].emoji, '❤️');
  assert.deepEqual(await react('bilal', '😂'), [[bilal.user._id, '😂']]);
  await react('asha', '👍🏽');
  const preview = await previewFor('bilal', 'asha');
  assert.deepEqual([preview.by, preview.emoji, preview.author], [asha.user._id, '👍🏽', asha.user._id]);
  assert.deepEqual(await react('asha', '👍🏽'), [[bilal.user._id, '😂']]);
  assert.equal((await previewFor('asha', 'bilal')).emoji, '😂');
  await call('PUT', url, { token: bilal.token, body: { emoji: 'abc' }, status: 400 });
  await call('PUT', url, { token: chitra.token, body: { emoji: '❤️' }, status: 404 });
  bilalLive.disconnect();
});

test('pins up to three chats and hides chats only for yourself', async () => {
  const { asha, bilal } = people;
  await join('esha', 'Esha Patel', 'student');
  const state = (other, body, status) => call('PATCH', `/messages/${people[other].user._id}/state`, { token: asha.token, body, status });
  const listed = async (query = '') => (await call('GET', `/messages${query}`, { token: asha.token })).items;
  for (const other of ['bilal', 'chitra', 'admin']) assert.equal((await state(other, { pinned: true })).pinned, true);
  assert.equal((await state('esha', { pinned: true }, 400)).message, 'You can pin up to 3 chats. Unpin one to pin this.');
  assert.deepEqual([(await listed())[0].user._id, (await listed())[0].pinned], [bilal.user._id, true]);

  assert.deepEqual(await state('bilal', { hidden: true }), { pinned: false, hidden: true });
  await call('POST', `/messages/${asha.user._id}`, { token: bilal.token, body: { text: 'Still there?' } });
  assert.equal((await listed()).some((item) => item.user._id === bilal.user._id), false);
  assert.deepEqual((await listed('?hidden=1')).map((item) => item.user._id), [bilal.user._id]);
  assert.equal((await call('GET', '/notifications/badges', { token: asha.token })).messages, 0);
  assert.ok((await call('GET', '/messages', { token: bilal.token })).items.some((item) => item.user._id === asha.user._id));

  assert.deepEqual(await state('bilal', { hidden: false, pinned: true }), { pinned: true, hidden: false });
  assert.deepEqual((await call('GET', `/messages/${bilal.user._id}`, { token: asha.token })).chat, { pinned: true, hidden: false });
  for (const other of ['chitra', 'admin']) await state(other, { pinned: false });
});

test('pushes messages and reactions to other devices, never into the chat being read, privately for hidden chats', async () => {
  const { asha, bilal } = people;
  const requests = [];
  let arrived = null;
  const service = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
      res.writeHead(req.url === '/gone' ? 410 : 201).end();
      requests.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      if (req.url !== '/gone') arrived?.();
    });
  });
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${service.address().port}`;
  const phone = pushDevice(`${origin}/phone`);
  const expectPush = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No push arrived')), 3000);
      arrived = () => {
        clearTimeout(timer);
        arrived = null;
        const { headers, body } = requests.at(-1);
        resolve({ headers, alert: phone.read(body) });
      };
    });
  const expectQuiet = async () => {
    const before = requests.length;
    await pause(400);
    assert.equal(requests.length, before, 'expected no push');
  };
  const send = (text) => call('POST', `/messages/${bilal.user._id}`, { token: asha.token, body: { text } });

  assert.equal((await call('GET', '/push/key')).key, vapid.publicKey);
  await call('POST', '/push/subscriptions', { token: bilal.token, body: { endpoint: 'https://evil.example.com/hook', keys: phone.subscription.keys }, status: 400 });
  await call('POST', '/push/subscriptions', { token: bilal.token, body: phone.subscription });
  await call('POST', '/push/subscriptions', { token: bilal.token, body: pushDevice(`${origin}/gone`).subscription });

  // A message: the sender's name and words, grouped per chat, opening that chat; a device the service forgot is dropped.
  let pushed = expectPush();
  await send('Are you coming to the crit?');
  const { headers, alert } = await pushed;
  assert.deepEqual([alert.title, alert.body, alert.url, alert.tag, alert.user.name], ['Asha Rao', 'Are you coming to the crit?', `/messages/${asha.user._id}`, `chat-${asha.user._id}`, 'Asha Rao']);
  assert.ok(alert.badge >= 1);
  assert.deepEqual([headers.ttl, headers.urgency, headers.topic], ['86400', 'high', `chat-${asha.user._id}`]);
  pushed = expectPush();
  await call('POST', `/messages/${bilal.user._id}/attachments`, { token: asha.token, form: { kind: 'image', width: 800, height: 600, file: file('site.png', 'image/png') } });
  assert.equal((await pushed).alert.body, '📷 Sent a photo');
  assert.equal(requests.filter((request) => request.path === '/gone').length, 1);

  // Reading that chat: nothing at all. Elsewhere in the app on the phone: a banner instead of a push. App hidden: a push.
  const bilalLive = await socketOf('bilal');
  const noAlert = () => assert.fail('no banner expected while reading the chat');
  bilalLive.on('message:alert', noAlert);
  await bilalLive.emitWithAck('presence', { visible: true, chat: asha.user._id, endpoint: phone.subscription.endpoint });
  await send('See you there');
  await expectQuiet();
  bilalLive.off('message:alert', noAlert);
  await bilalLive.emitWithAck('presence', { visible: true, chat: null, endpoint: phone.subscription.endpoint });
  const banner = next(bilalLive, 'message:alert');
  await send('Bring the model');
  assert.deepEqual([(await banner).title, (await banner).body], ['Asha Rao', 'Bring the model']);
  await expectQuiet();
  await bilalLive.emitWithAck('presence', { visible: false, chat: asha.user._id, endpoint: phone.subscription.endpoint });
  pushed = expectPush();
  await send('Leaving now');
  assert.equal((await pushed).alert.body, 'Leaving now');

  // Reactions reach the author of the message; nobody is pushed about their own messages.
  const mine = await call('POST', `/messages/${asha.user._id}`, { token: bilal.token, body: { text: 'Ok!' } });
  await expectQuiet();
  pushed = expectPush();
  await call('PUT', `/messages/reactions/${mine._id}`, { token: asha.token, body: { emoji: '🔥' } });
  assert.deepEqual([(await pushed).alert.title, (await pushed).alert.body], ['Asha Rao', 'Asha reacted 🔥 to your message']);

  // A hidden chat only says "New message", and its reactions stay quiet.
  await call('PATCH', `/messages/${asha.user._id}/state`, { token: bilal.token, body: { hidden: true } });
  pushed = expectPush();
  await send('Did you see this?');
  const hidden = (await pushed).alert;
  assert.deepEqual([hidden.title, hidden.body, hidden.user, hidden.icon], ['Arcella', 'New message', undefined, undefined]);
  await call('PUT', `/messages/reactions/${mine._id}`, { token: asha.token, body: { emoji: '😮' } });
  await expectQuiet();
  await call('PATCH', `/messages/${asha.user._id}/state`, { token: bilal.token, body: { hidden: false } });

  // Signing out forgets the device.
  await call('DELETE', '/push/subscriptions', { token: bilal.token, body: { endpoint: phone.subscription.endpoint } });
  await send('Anyone?');
  await expectQuiet();
  bilalLive.disconnect();
  service.close();
});

test('pushes to the Android app through Firebase, never while it is on screen, and forgets an uninstalled app', async () => {
  const { asha, bilal } = people;
  const app = `app-${crypto.randomBytes(48).toString('base64url')}:APA91b`;
  const gone = `gone-${crypto.randomBytes(24).toString('base64url')}`;
  const send = (text) => call('POST', `/messages/${bilal.user._id}`, { token: asha.token, body: { text } });
  const expectNotification = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No notification reached Firebase')), 3000);
      firebaseArrived = () => {
        clearTimeout(timer);
        firebaseArrived = null;
        resolve(firebaseRequests.filter((request) => request.message.token === app).at(-1));
      };
    });
  const expectQuiet = async () => {
    const before = firebaseRequests.length;
    await pause(400);
    assert.equal(firebaseRequests.length, before, 'expected no notification');
  };
  const appsOf = (prefix) => mongoose.connection.collection('pushsubscriptions').countDocuments({ endpoint: { $regex: `^fcm:${prefix}` } });

  assert.equal((await call('GET', '/push/key')).app, true);
  await call('POST', '/push/apps', { token: bilal.token, body: { token: 'not a token!' }, status: 400 });
  await call('POST', '/push/apps', { body: { token: app }, status: 401 });
  await call('POST', '/push/apps', { token: bilal.token, body: { token: app } });
  await call('POST', '/push/apps', { token: bilal.token, body: { token: gone } });

  // The sender's name and words, one notification per chat, opening that chat; Firebase's data values are all text.
  let pushed = expectNotification();
  await send('Studio at 9?');
  const { path: sentTo, authorization, message } = await pushed;
  assert.equal(sentTo, '/v1/projects/arcella-test/messages:send');
  assert.equal(authorization, 'Bearer stub-access');
  assert.deepEqual([message.notification.title, message.notification.body, message.data.url], ['Asha Rao', 'Studio at 9?', `/messages/${asha.user._id}`]);
  assert.deepEqual([message.android.collapse_key, message.android.notification.tag, message.android.notification.channel_id], [`chat-${asha.user._id}`, `chat-${asha.user._id}`, 'messages']);
  assert.ok(Object.values(message.data).every((value) => typeof value === 'string'));
  for (let tries = 0; tries < 20 && (await appsOf('gone')); tries += 1) await pause(50);
  assert.equal(await appsOf('gone'), 0, 'the uninstalled app is forgotten');

  // With the app on screen, a banner instead; in the background, a notification again.
  const bilalLive = await socketOf('bilal');
  await bilalLive.emitWithAck('presence', { visible: true, chat: null, endpoint: `fcm:${app}` });
  const banner = next(bilalLive, 'message:alert');
  await send('Bring the model');
  assert.equal((await banner).body, 'Bring the model');
  await expectQuiet();
  await bilalLive.emitWithAck('presence', { visible: false, chat: null, endpoint: `fcm:${app}` });
  pushed = expectNotification();
  await send('Leaving now');
  assert.equal((await pushed).message.notification.body, 'Leaving now');

  // Turning notifications off (or signing out) forgets the app on that phone; only its owner can remove it.
  await call('DELETE', '/push/apps', { token: asha.token, body: { token: app } });
  assert.equal(await appsOf('app-'), 1);
  await call('DELETE', '/push/apps', { token: bilal.token, body: { token: app } });
  assert.equal(await appsOf('app-'), 0);
  await send('Anyone?');
  await expectQuiet();
  bilalLive.disconnect();
});

test('verifies a college by email code with limited attempts', async () => {
  const [iitr] = (await call('GET', '/colleges?q=roorkee', { token: tokenOf('asha') })).items;
  people.iitr = iitr;
  await call('POST', '/verification/email/send', { token: tokenOf('asha'), body: { college: iitr._id, role: 'student', batch: 2022, email: 'asha@gmail.com' }, status: 400 });
  const sent = await call('POST', '/verification/email/send', { token: tokenOf('asha'), body: { college: iitr._id, role: 'student', batch: 2022, email: 'asha@ar.iitr.ac.in' } });
  const wrong = await call('POST', '/verification/email/confirm', { token: tokenOf('asha'), body: { code: '000000' }, status: 400 });
  assert.match(wrong.message, /4 attempts left/);
  const { user } = await call('POST', '/verification/email/confirm', { token: tokenOf('asha'), body: { code: sent.devCode } });
  assert.equal(user.verified, true);
  assert.deepEqual(user.memberships.map((entry) => [entry.college.short, entry.role, entry.batch, entry.verified, entry.primary]), [['IIT Roorkee', 'student', 2022, true, true]]);
  await call('POST', '/verification/email/send', { token: tokenOf('asha'), body: { college: iitr._id, role: 'student', batch: 2022, email: 'asha.k@ar.iitr.ac.in' }, status: 400 });
});

test('reviews an uploaded document and deletes it after review', async () => {
  await call('POST', '/verification/document', { token: tokenOf('bilal'), form: { college: people.iitr._id, role: 'student', batch: 2022, docType: 'id_card', document: file('id.pdf', 'application/pdf') } });
  const { items } = await call('GET', '/verification/queue', { token: tokenOf('admin') });
  assert.equal(items.length, 1);
  await call('GET', `/verification/${items[0]._id}/document`, { token: tokenOf('chitra'), status: 403 });
  await call('POST', `/verification/${items[0]._id}/review`, { token: tokenOf('admin'), body: { decision: 'approve' } });
  await call('GET', `/verification/${items[0]._id}/document`, { token: tokenOf('admin'), status: 410 });
  const group = await call('POST', '/posts', { token: tokenOf('bilal'), body: { text: 'Studio swap?', college: people.iitr._id } });
  await call('GET', `/posts/${group._id}`, { token: tokenOf('chitra'), status: 403 });
  people.bilal.group = group;
});

test('posts a video, saves privately and reposts with or without words', async () => {
  const { asha, bilal } = people;
  const video = (name) => new File([Buffer.from('not really a video')], name, { type: 'video/mp4' });
  const clip = await call('POST', '/posts', { token: asha.token, form: { text: 'Model walkthrough', video: video('walk.mp4') } });
  assert.match(clip.video, /^\/uploads\/posts\/.+\.mp4$/);
  await call('POST', '/posts', { token: asha.token, form: { video: file('clip.png', 'image/png') }, status: 400 });
  await call('POST', '/posts', { token: asha.token, form: { images: [file('a.png', 'image/png')], video: video('b.mp4') }, status: 400 });

  assert.deepEqual(await call('POST', `/posts/${clip._id}/save`, { token: bilal.token }), { saved: true });
  const saved = await call('GET', '/posts?saved=1', { token: bilal.token });
  assert.deepEqual(saved.items.map((post) => [post._id, post.saved, 'saves' in post]), [[clip._id, true, false]]);
  assert.equal((await call('GET', `/posts/${clip._id}`, { token: asha.token })).saved, false);

  assert.deepEqual(await call('POST', `/posts/${clip._id}/repost`, { token: bilal.token }), { repostsCount: 1 });
  await call('POST', `/posts/${clip._id}/repost`, { token: bilal.token, status: 409 });
  await call('POST', `/posts/${clip._id}/repost`, { token: bilal.token, body: { text: 'Brilliant detailing' } });
  await call('POST', `/posts/${bilal.group._id}/repost`, { token: bilal.token, status: 400 });
  const [quote, plain] = (await call('GET', `/posts?author=${bilal.user._id}`, { token: asha.token })).items;
  assert.equal(quote.text, 'Brilliant detailing');
  assert.equal(plain.repostOf._id, clip._id);
  assert.equal(plain.repostOf.repostsCount, 2);
  assert.equal((await call('GET', `/posts/${clip._id}`, { token: bilal.token })).reposted, true);
  assert.ok((await call('GET', '/notifications', { token: asha.token })).items.some((note) => note.type === 'repost'));

  assert.deepEqual((await call('GET', '/posts?video=1', { token: bilal.token })).items.map((post) => post._id), [clip._id]);
  assert.deepEqual(await call('DELETE', `/posts/${clip._id}/repost`, { token: bilal.token }), { repostsCount: 1 });
  assert.deepEqual(await call('POST', `/posts/${quote._id}/repost`, { token: bilal.token }), { repostsCount: 2 });
  await call('DELETE', `/posts/${clip._id}`, { token: asha.token });
  const left = (await call('GET', `/posts?author=${bilal.user._id}`, { token: asha.token })).items;
  assert.deepEqual(left.map((post) => [post.text, post.repostOf]), [['Brilliant detailing', null]]);
  assert.deepEqual((await call('GET', '/posts?saved=1', { token: bilal.token })).items, []);
});

test('runs a college with an admin and co-admin, and a group chat for its members', async () => {
  const { asha, bilal, chitra, iitr } = people;
  const roles = `/colleges/${iitr._id}/roles`;
  await call('PATCH', roles, { token: asha.token, body: { role: 'admin', user: asha.user._id }, status: 403 });
  assert.equal((await call('PATCH', roles, { token: tokenOf('admin'), body: { role: 'admin', user: asha.user._id } })).admin._id, asha.user._id);
  await call('PATCH', roles, { token: tokenOf('admin'), body: { role: 'coAdmin', user: chitra.user._id }, status: 400 });
  assert.equal((await call('PATCH', roles, { token: asha.token, body: { role: 'coAdmin', user: bilal.user._id } })).coAdmin._id, bilal.user._id);
  await call('PATCH', roles, { token: bilal.token, body: { role: 'coAdmin', user: null }, status: 403 });
  assert.equal((await call('GET', `/colleges/${iitr._id}`, { token: bilal.token })).moderator, true);
  assert.deepEqual((await call('GET', '/auth/me', { token: asha.token })).user.moderates.map((college) => college._id), [iitr._id]);
  assert.ok((await call('GET', '/notifications', { token: bilal.token })).items.some((note) => note.type === 'college_role'));

  const chat = `/colleges/${iitr._id}/chat`;
  const hello = await call('POST', chat, { token: bilal.token, body: { text: 'Studio at 9?' } });
  const spam = await call('POST', chat, { token: asha.token, body: { text: 'Buy followers now' } });
  await call('GET', chat, { token: chitra.token, status: 403 });
  assert.deepEqual((await call('GET', `${chat}?after=${spam._id}`, { token: bilal.token })).items, []);
  const seen = await call('GET', chat, { token: tokenOf('admin') });
  assert.deepEqual(seen.items.map((message) => message.text), ['Studio at 9?', 'Buy followers now']);
  await call('DELETE', `${chat}/${spam._id}`, { token: chitra.token, status: 403 });
  await call('DELETE', `${chat}/${hello._id}`, { token: asha.token });
  await call('POST', '/reports', { token: bilal.token, body: { type: 'chat', target: spam._id, reason: 'spam' } });
  const report = (await call('GET', '/admin/reports', { token: tokenOf('admin') })).items.find((item) => item.type === 'chat');
  assert.equal(report.content.text, 'Buy followers now');
  await call('POST', `/admin/reports/${report._id}/resolve`, { token: tokenOf('admin'), body: { action: 'remove' } });
  assert.deepEqual((await call('GET', chat, { token: bilal.token })).items, []);
});

test('group chats take GIFs, photos, voice notes and reactions, live like direct messages', async () => {
  const { asha, bilal, chitra, iitr } = people;
  const chat = `/colleges/${iitr._id}/chat`;
  const [ashaLive, bilalLive, chitraLive] = await Promise.all([socketOf('asha'), socketOf('bilal'), socketOf('chitra')]);
  assert.deepEqual(await Promise.all([ashaLive, bilalLive, chitraLive].map((socket) => socket.emitWithAck('group:join', { college: iitr._id }))), [true, true, false]);

  const announced = next(ashaLive, 'group:new');
  const gif = await call('POST', chat, { token: bilal.token, body: { gif: { url: 'https://media2.giphy.com/media/abc/200w.webp', width: 200, height: 150 } } });
  assert.deepEqual(await announced, { college: iitr._id, _id: gif._id });
  await call('POST', chat, { token: bilal.token, body: {}, status: 400 });
  const photo = await call('POST', `${chat}/attachments`, { token: asha.token, form: { kind: 'image', width: 800, height: 600, file: file('model.png', 'image/png') } });
  assert.match(photo.media.url, /^\/uploads\/groups\/.+\.png$/);
  const voice = await call('POST', `${chat}/attachments`, { token: bilal.token, form: { kind: 'voice', duration: 2.5, waveform: '[0.2,0.9]', file: new File([Buffer.from('audio')], 'voice.webm', { type: 'audio/webm' }) } });
  assert.deepEqual(voice.voice.waveform, [0.2, 0.9]);
  await call('POST', `${chat}/attachments`, { token: chitra.token, form: { kind: 'image', width: 10, height: 10, file: file('x.png', 'image/png') }, status: 403 });

  const typing = next(ashaLive, 'group:typing');
  bilalLive.emit('group:typing', { college: iitr._id, typing: true });
  const typed = await typing;
  assert.deepEqual([typed.college, typed.user.name, typed.typing], [iitr._id, 'Bilal Khan', true]);

  const reaction = `${chat}/${photo._id}/reaction`;
  const updated = next(ashaLive, 'group:update');
  const { reactions } = await call('PUT', reaction, { token: bilal.token, body: { emoji: '🔥' } });
  assert.deepEqual(reactions.map((item) => [item.user.name, item.emoji]), [['Bilal Khan', '🔥']]);
  assert.equal((await updated).reactions[0].emoji, '🔥');
  assert.deepEqual((await call('PUT', reaction, { token: bilal.token, body: { emoji: '🔥' } })).reactions, []);
  await call('PUT', reaction, { token: chitra.token, body: { emoji: '🔥' }, status: 403 });
  const kinds = (await call('GET', chat, { token: asha.token })).items.map((message) => Object.keys(message).find((key) => ['gif', 'media', 'voice'].includes(key)));
  assert.deepEqual(kinds.slice(-3), ['gif', 'media', 'voice']);

  const removed = next(bilalLive, 'group:remove');
  await call('DELETE', `${chat}/${photo._id}`, { token: asha.token });
  assert.equal((await removed)._id, photo._id);
  [ashaLive, bilalLive, chitraLive].forEach((socket) => socket.disconnect());
});

test('lets members list several colleges and verify each one to join its group', async () => {
  const { asha, bilal, iitr } = people;
  const [spa] = (await call('GET', `/colleges?q=${encodeURIComponent('SPA Delhi')}`, { token: bilal.token })).items;
  const added = await call('POST', '/users/me/memberships', { token: bilal.token, body: { college: spa._id, role: 'student', level: 'postgraduate', degree: 'M.Arch', batch: 2026, graduation: 2028 } });
  const entry = added.user.memberships.find((item) => item._id === added.membership);
  assert.deepEqual([entry.college.name, entry.verified, added.user.college._id], [spa.name, false, iitr._id]);
  await call('POST', '/users/me/memberships', { token: bilal.token, body: { college: spa._id, role: 'alumni', level: 'postgraduate', batch: 2020 }, status: 409 });
  await call('POST', '/users/me/memberships', { token: bilal.token, body: { college: spa._id, role: 'student', batch: 2026 }, status: 400 });
  await call('GET', `/colleges/${spa._id}/chat`, { token: bilal.token, status: 403 });

  const sent = await call('POST', '/verification/email/send', { token: bilal.token, body: { college: spa._id, role: 'student', level: 'postgraduate', degree: 'M.Arch', batch: 2026, email: 'bilal@spa.ac.in' } });
  const { user } = await call('POST', '/verification/email/confirm', { token: bilal.token, body: { code: sent.devCode } });
  assert.deepEqual(
    user.memberships.map((item) => [item.college.short, item.level ?? null, item.degree, item.verified, item.primary]),
    [['IIT Roorkee', null, undefined, true, true], ['SPA Delhi', 'postgraduate', 'M.Arch', true, false]],
  );
  await call('GET', `/colleges/${spa._id}/chat`, { token: bilal.token });
  await call('GET', `/colleges/${iitr._id}/chat`, { token: bilal.token });
  const { groups } = await call('GET', `/colleges/${spa._id}/members`, { token: bilal.token });
  assert.deepEqual(groups.map((group) => [group.title, group.members.map((member) => [member.name, member.level, member.degree])]), [['Batch 2026', [['Bilal Khan', 'postgraduate', 'M.Arch']]]]);
  await call('POST', '/verification/email/send', { token: bilal.token, body: { college: spa._id, role: 'student', level: 'postgraduate', batch: 2026, email: 'bilal@spa.ac.in' }, status: 400 });

  const start = new Date(Date.now() + 86_400_000).toISOString();
  const event = await call('POST', '/events', { token: bilal.token, form: { title: 'M.Arch jury', type: 'jury', start, venue: 'Studio 4', collegeOnly: 'true', college: spa._id } });
  assert.equal(event.college, spa._id);
  await call('GET', `/events/${event._id}`, { token: asha.token, status: 403 });
  await call('POST', '/events', { token: asha.token, form: { title: 'Not mine', type: 'jury', start, venue: 'Hall', collegeOnly: 'true', college: spa._id }, status: 403 });

  const spaEntry = user.memberships.find((item) => item.college._id === spa._id);
  await call('PUT', `/users/me/memberships/${spaEntry._id}`, { token: bilal.token, body: { role: 'student', level: 'postgraduate', batch: 2025 }, status: 400 });
  const edited = await call('PUT', `/users/me/memberships/${spaEntry._id}`, { token: bilal.token, body: { role: 'alumni', level: 'postgraduate', degree: 'M.Arch (Urban Design)', batch: 2026, graduation: 2028 } });
  assert.equal(edited.user.memberships.find((item) => item._id === spaEntry._id).degree, 'M.Arch (Urban Design)');
  const switched = await call('POST', `/users/me/memberships/${spaEntry._id}/primary`, { token: bilal.token });
  assert.deepEqual([switched.user.college._id, switched.user.batch, switched.user.type], [spa._id, 2026, 'alumni']);

  const left = await call('DELETE', `/users/me/memberships/${spaEntry._id}`, { token: bilal.token });
  assert.deepEqual([left.user.college._id, left.user.memberships.length, left.user.type], [iitr._id, 1, 'student']);
  await call('GET', `/colleges/${spa._id}/chat`, { token: bilal.token, status: 403 });
  assert.equal((await call('GET', `/colleges/${iitr._id}`, { token: bilal.token })).moderator, true);
});

test('gives members verified before several colleges were allowed a membership for their college', async () => {
  const { default: User } = await import('../src/models/User.js');
  const { migrateMemberships } = await import('../src/services/membership.js');
  const legacy = await User.create({ name: 'Early Member', email: 'early@test.arcella', password: 'password123', college: people.iitr._id, collegeRole: 'alumni', batch: 2015, verified: true });
  assert.equal(await migrateMemberships(), 1);
  assert.equal(await migrateMemberships(), 0);
  const [entry] = (await User.findById(legacy._id).lean()).memberships;
  assert.deepEqual([String(entry.college), entry.role, entry.batch, entry.verified, entry.primary, Boolean(entry._id)], [people.iitr._id, 'alumni', 2015, true, true, true]);
  await User.deleteOne({ _id: legacy._id });
});

test('marks posts Important once a day and notifies the right people', async () => {
  const { asha, bilal, iitr } = people;
  const important = async (key) => (await call('GET', '/notifications', { token: people[key].token })).items.filter((note) => note.type === 'important').length;
  const alert = await call('POST', '/posts', { token: bilal.token, body: { text: 'Jury moved to Friday', important: true } });
  assert.equal(alert.important, true);
  await call('POST', '/posts', { token: bilal.token, body: { text: 'Another alert', important: true }, status: 429 });
  assert.deepEqual([await important('asha'), await important('chitra')], [1, 0]);
  await call('POST', '/posts', { token: tokenOf('admin'), body: { text: 'Maintenance tonight', important: true } });
  assert.deepEqual([await important('asha'), await important('chitra')], [2, 1]);
  for (const text of ['Studio closed today', 'Studio open again']) await call('POST', '/posts', { token: asha.token, body: { text, college: iitr._id, important: true } });
  assert.deepEqual([await important('bilal'), await important('chitra')], [3, 1]);
});

test('resets a forgotten password with a code and signs out older sessions', async () => {
  const email = 'asha@test.arcella';
  const { devCode } = await call('POST', '/auth/forgot', { body: { email } });
  assert.deepEqual(await call('POST', '/auth/forgot', { body: { email: 'nobody@test.arcella' } }), { ok: true });
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const session = await call('POST', '/auth/reset', { body: { email, code: devCode, password: 'newpassword1' } });
  await call('GET', '/auth/me', { token: tokenOf('asha'), status: 401 });
  await call('POST', '/auth/reset', { body: { email, code: devCode, password: 'another12' }, status: 400 });
  people.asha.token = session.token;
  await call('POST', '/auth/login', { body: { email, password: 'newpassword1' } });
});

test('blocks members everywhere and lets people report content', async () => {
  const { asha, chitra } = people;
  assert.deepEqual(await call('POST', `/users/${chitra.user._id}/block`, { token: asha.token }), { blocked: true });
  await call('POST', `/connections/${asha.user._id}`, { token: chitra.token, status: 403 });
  const feed = await call('GET', '/posts', { token: chitra.token });
  assert.equal(feed.items.some((post) => post.author._id === asha.user._id), false);
  await call('GET', `/users/${asha.user.username}`, { token: chitra.token, status: 404 });
  assert.deepEqual(await call('POST', `/users/${chitra.user._id}/block`, { token: asha.token }), { blocked: false });

  await call('POST', '/reports', { token: chitra.token, body: { type: 'post', target: asha.post._id, reason: 'spam' } });
  const reports = await call('GET', '/admin/reports', { token: tokenOf('admin') });
  assert.equal(reports.items[0].content.text, 'First jury done!');
  await call('POST', `/admin/reports/${reports.items[0]._id}/resolve`, { token: tokenOf('admin'), body: { action: 'remove' } });
  await call('GET', `/posts/${asha.post._id}`, { token: asha.token, status: 404 });
});

test('takes job applications with a private resume through a hiring pipeline', async () => {
  const { asha, bilal, chitra } = people;
  const firm = await call('POST', '/firms', { token: bilal.token, form: { name: 'Pipeline Studio', city: 'Pune' } });
  // "I work here" is self-declared, so it doesn't let anyone post roles in the firm's name.
  await call('POST', `/firms/${firm._id}/work`, { token: asha.token });
  await call('POST', '/jobs', { token: asha.token, body: { title: 'Fake role', type: 'internship', firm: firm._id }, status: 403 });
  assert.equal((await call('GET', '/firms?mine=true', { token: asha.token })).items.length, 0);

  const job = await call('POST', '/jobs', { token: bilal.token, body: { title: 'Design intern', type: 'internship', firm: firm._id, workplace: 'hybrid', experience: 'fresher' } });
  assert.equal(job.company, 'Pipeline Studio');
  assert.equal(job.remote, false);
  assert.ok((await call('GET', '/jobs?workplace=hybrid&experience=fresher', { token: asha.token })).items.some((item) => item._id === job._id));
  assert.ok(!(await call('GET', '/jobs?workplace=remote', { token: asha.token })).items.some((item) => item._id === job._id));

  assert.equal((await call('POST', `/jobs/${job._id}/save`, { token: asha.token })).saved, true);
  assert.equal((await call('GET', `/jobs/${job._id}`, { token: asha.token })).saved, true);
  assert.deepEqual((await call('GET', '/jobs?saved=true', { token: asha.token })).items.map((item) => item._id), [job._id]);

  await call('POST', `/jobs/${job._id}/applications`, { token: asha.token, form: { note: 'Hello' }, status: 400 });
  await call('POST', `/jobs/${job._id}/applications`, { token: asha.token, form: { resume: file('cv.exe', 'application/octet-stream') }, status: 400 });
  const application = await call('POST', `/jobs/${job._id}/applications`, { token: asha.token, form: { note: 'I love section drawings', resume: file('asha-cv.pdf', 'application/pdf') } });
  assert.equal(application.status, 'applied');
  assert.equal('data' in application.resume, false);
  await call('POST', `/jobs/${job._id}/applications`, { token: asha.token, form: { resume: file('asha-cv.pdf', 'application/pdf') }, status: 409 });
  await call('POST', `/jobs/${job._id}/applications`, { token: bilal.token, form: { resume: file('cv.pdf', 'application/pdf') }, status: 400 });
  assert.ok((await call('GET', '/notifications', { token: bilal.token })).items.some((note) => note.type === 'application' && note.link === `/jobs/${job._id}/applicants`));

  // Only the people hiring see applicants and the resume; the applicant sees their own.
  await call('GET', `/jobs/${job._id}/applications`, { token: asha.token, status: 403 });
  const pipeline = await call('GET', `/jobs/${job._id}/applications`, { token: bilal.token });
  assert.equal(pipeline.items[0].applicant.name, 'Asha Rao');
  assert.equal(pipeline.counts.applied, 1);
  await call('GET', `/jobs/applications/${application._id}/resume`, { token: chitra.token, status: 403 });
  const resume = await call('GET', `/jobs/applications/${application._id}/resume`, { token: bilal.token });
  assert.ok(resume.toString().startsWith('%PDF'));
  await call('GET', `/jobs/applications/${application._id}/resume`, { token: asha.token });

  await call('PATCH', `/jobs/applications/${application._id}`, { token: asha.token, body: { status: 'offered' }, status: 403 });
  await call('PATCH', `/jobs/applications/${application._id}`, { token: bilal.token, body: { status: 'interview' }, status: 400 });
  await call('PATCH', `/jobs/applications/${application._id}`, { token: bilal.token, body: { status: 'interview', interviewAt: '2030-01-15T10:30:00.000Z', interviewNote: 'Bring your portfolio' } });
  const mine = await call('GET', '/jobs/applications', { token: asha.token });
  assert.equal(mine.items[0].status, 'interview');
  assert.equal(mine.items[0].job.title, 'Design intern');
  assert.deepEqual(mine.items[0].history.map((step) => step.status), ['applied', 'interview']);
  assert.ok((await call('GET', '/notifications', { token: asha.token })).items.some((note) => note.type === 'application_status' && /Interview scheduled/.test(note.text)));

  await call('POST', `/jobs/applications/${application._id}/withdraw`, { token: asha.token });
  await call('PATCH', `/jobs/applications/${application._id}`, { token: bilal.token, body: { status: 'shortlisted' }, status: 409 });
  assert.equal((await call('GET', `/jobs/${job._id}`, { token: bilal.token })).applicationsCount, 0);

  // Editing and closing: only the people hiring; a closed role takes no applications.
  await call('PATCH', `/jobs/${job._id}`, { token: asha.token, body: { closed: true }, status: 403 });
  await call('PATCH', `/jobs/${job._id}`, { token: bilal.token, body: { closed: true, workplace: 'remote' } });
  const closed = await call('GET', `/jobs/${job._id}`, { token: asha.token });
  assert.equal(closed.remote, true);
  await call('POST', `/jobs/${job._id}/applications`, { token: asha.token, form: { resume: file('asha-cv.pdf', 'application/pdf') }, status: 404 });
  assert.ok((await call('GET', '/jobs?hiring=true', { token: bilal.token })).items.some((item) => item._id === job._id));

  const external = await call('POST', '/jobs', { token: chitra.token, body: { title: 'Site architect', type: 'full-time', company: 'Elsewhere', applyLink: 'jobs@elsewhere.in' } });
  await call('POST', `/jobs/${external._id}/applications`, { token: asha.token, form: { resume: file('asha-cv.pdf', 'application/pdf') }, status: 400 });

  await call('DELETE', `/jobs/${job._id}`, { token: bilal.token });
  assert.equal((await call('GET', '/jobs/applications', { token: asha.token })).items.length, 0);
});

test('lists signed-in devices, signs them out one by one or all at once, and alerts on new ones', async () => {
  const first = await join('devon', 'Devon Shah', 'student');
  const login = (agent) => call('POST', '/auth/login', { body: { email: 'devon@test.arcella', password: 'password123' }, headers: { 'User-Agent': agent } });
  const tablet = await login('Mozilla/5.0 (iPad) Safari/605');
  const alerts = (await call('GET', '/notifications', { token: tablet.token })).items.filter((note) => note.type === 'new_login');
  assert.equal(alerts.length, 1);
  const laptop = await login('Mozilla/5.0 (iPad) Safari/605');
  assert.equal((await call('GET', '/notifications', { token: laptop.token })).items.filter((note) => note.type === 'new_login').length, 1, 'a known device is not new');

  const { items } = await call('GET', '/auth/devices', { token: tablet.token });
  assert.equal(items.length, 3);
  assert.equal(items.filter((device) => device.current).length, 1);
  const firstDevice = items.find((device) => !device.current && device.agent === 'node');
  await call('DELETE', `/auth/devices/${firstDevice._id}`, { token: tablet.token });
  await call('GET', '/auth/me', { token: first.token, status: 401 });

  // Tokens from before devices existed are signed out by "sign out other devices" too.
  const { default: jwt } = await import('jsonwebtoken');
  const legacy = jwt.sign({ id: first.user._id }, 'dev-only-secret', { algorithm: 'HS256', expiresIn: '1d' });
  await call('GET', '/auth/me', { token: legacy });
  const kept = await call('POST', '/auth/devices/sign-out-others', { token: tablet.token });
  await Promise.all([legacy, laptop.token].map((token) => call('GET', '/auth/me', { token, status: 401 })));
  await call('GET', '/auth/me', { token: kept.token });
  assert.equal((await call('GET', '/auth/devices', { token: kept.token })).items.length, 1);

  await call('POST', '/auth/logout', { token: kept.token });
  await call('GET', '/auth/me', { token: kept.token, status: 401 });
});

test('locks an account after repeated wrong passwords and shows the attempts in its history', async () => {
  const { token } = await join('locky', 'Lakshmi Iyer', 'student');
  for (let attempt = 0; attempt < 5; attempt += 1) await call('POST', '/auth/login', { body: { email: 'locky@test.arcella', password: 'wrong-password' }, status: 401 });
  const locked = await call('POST', '/auth/login', { body: { email: 'locky@test.arcella', password: 'password123' }, status: 429 });
  assert.match(locked.message, /Too many failed sign-ins/);
  const { items } = await call('GET', '/auth/history', { token });
  assert.deepEqual(items.slice(0, 2).map((event) => event.reason), ['locked', 'password']);
  assert.equal(items.at(-1).ok, true);
  await call('GET', '/auth/history', { status: 401 });
});

test('turns on two-factor sign-in with an authenticator app and one-time recovery codes', async () => {
  const { _codeAt } = await import('../src/services/totp.js');
  const step = () => Math.floor(Date.now() / 30_000);
  const { token } = await join('tara', 'Tara Bose', 'student');
  const { secret, url } = await call('POST', '/auth/2fa/setup', { token });
  assert.match(url, /^otpauth:\/\/totp\/Arcella%3Atara%40test\.arcella\?secret=/);
  await call('POST', '/auth/2fa/enable', { token, body: { code: _codeAt(secret, step() + 5) }, status: 400 });
  const enableCode = _codeAt(secret, step());
  const { recoveryCodes } = await call('POST', '/auth/2fa/enable', { token, body: { code: enableCode } });
  assert.equal(recoveryCodes.length, 8);
  const me = await call('GET', '/auth/me', { token });
  assert.equal(me.user.twoFactor.enabled, true);
  assert.ok(!JSON.stringify(me).includes(secret), 'the secret never leaves the server again');

  const credentials = { email: 'tara@test.arcella', password: 'password123' };
  const pending = await call('POST', '/auth/login', { body: credentials });
  assert.equal(pending.twoFactor, true);
  assert.equal('token' in pending, false);
  await call('POST', '/auth/2fa/login', { body: { ticket: pending.ticket, code: enableCode }, status: 401 });
  const session = await call('POST', '/auth/2fa/login', { body: { ticket: pending.ticket, code: _codeAt(secret, step() + 1) } });
  assert.ok(session.token);
  // A ticket is only good for the second step, never as a session.
  await call('GET', '/auth/me', { token: pending.ticket, status: 401 });

  const again = await call('POST', '/auth/login', { body: credentials });
  await call('POST', '/auth/2fa/login', { body: { ticket: again.ticket, code: recoveryCodes[0].toUpperCase() } });
  await call('POST', '/auth/2fa/login', { body: { ticket: again.ticket, code: recoveryCodes[0] }, status: 401 });

  await call('POST', '/auth/2fa/disable', { token, body: { password: 'nope-nope', code: recoveryCodes[1] }, status: 400 });
  await call('POST', '/auth/2fa/disable', { token, body: { password: 'password123', code: recoveryCodes[1] } });
  assert.ok((await call('POST', '/auth/login', { body: credentials })).token);
});

test('gives staff roles only the permissions they carry, suspends and bans accounts, and logs every action', async () => {
  const { admin, asha, bilal } = people;
  const sam = await join('sam', 'Sam Paul', 'student');
  const me = (token) => call('GET', '/auth/me', { token }).then((data) => data.user);
  assert.equal((await me(admin.token)).role, 'super_admin');
  assert.deepEqual((await me(sam.token)).permissions, []);
  await call('GET', '/admin/stats', { token: sam.token, status: 403 });

  // Support reads; it can't moderate, see the audit log or hand out roles.
  await call('PATCH', `/admin/users/${bilal.user._id}/role`, { token: admin.token, body: { role: 'support' } });
  await call('GET', '/admin/stats', { token: bilal.token });
  await call('GET', '/admin/users', { token: bilal.token });
  await call('GET', '/admin/audit', { token: bilal.token, status: 403 });
  await call('POST', `/admin/users/${sam.user._id}/status`, { token: bilal.token, body: { status: 'suspended', days: 1, reason: 'spam' }, status: 403 });
  await call('PATCH', `/admin/users/${bilal.user._id}/role`, { token: bilal.token, body: { role: 'super_admin' }, status: 403 });
  await call('PATCH', `/admin/users/${admin.user._id}/role`, { token: admin.token, body: { role: 'user' }, status: 400 });
  await call('PATCH', `/admin/users/${sam.user._id}/role`, { token: admin.token, body: { role: 'emperor' }, status: 400 });

  // A moderator suspends; the member is signed out and told why. Banning and outranked staff are off limits.
  await call('PATCH', `/admin/users/${asha.user._id}/role`, { token: admin.token, body: { role: 'moderator' } });
  assert.ok((await me(asha.token)).permissions.includes('users:suspend'));
  await call('POST', `/admin/users/${sam.user._id}/status`, { token: asha.token, body: { status: 'suspended', reason: 'spam' }, status: 400 });
  await call('POST', `/admin/users/${sam.user._id}/status`, { token: asha.token, body: { status: 'suspended', days: 3, reason: 'Posting spam links' } });
  const signedOut = await call('GET', '/auth/me', { token: sam.token, status: 401 });
  assert.match(signedOut.message, /suspended until/);
  const refused = await call('POST', '/auth/login', { body: { email: 'sam@test.arcella', password: 'password123' }, status: 403 });
  assert.match(refused.message, /Posting spam links/);
  await call('POST', `/admin/users/${sam.user._id}/status`, { token: asha.token, body: { status: 'banned', reason: 'spam' }, status: 403 });
  await call('POST', `/admin/users/${admin.user._id}/status`, { token: asha.token, body: { status: 'suspended', days: 1, reason: 'no' }, status: 403 });
  const listed = await call('GET', '/admin/users?status=suspended', { token: asha.token });
  assert.deepEqual(listed.items.map((item) => item.name), ['Sam Paul']);

  // Admins ban and restore; a restored member signs in again.
  await call('POST', `/admin/users/${sam.user._id}/status`, { token: admin.token, body: { status: 'banned', reason: 'Repeated spam' } });
  await call('POST', `/admin/users/${sam.user._id}/status`, { token: asha.token, body: { status: 'active' }, status: 403 });
  await call('POST', `/admin/users/${sam.user._id}/status`, { token: admin.token, body: { status: 'active' } });
  // Suspending signed Sam out everywhere, so he signs in again.
  const { token: samToken } = await call('POST', '/auth/login', { body: { email: 'sam@test.arcella', password: 'password123' } });

  // Job and firm moderation.
  const job = await call('POST', '/jobs', { token: samToken, body: { title: 'Too good to be true', type: 'freelance', company: 'Scam Co' } });
  await call('DELETE', `/admin/jobs/${job._id}`, { token: bilal.token, body: { reason: 'Fraud' }, status: 403 });
  await call('DELETE', `/admin/jobs/${job._id}`, { token: asha.token, body: { reason: 'Asks for a fee' } });
  assert.ok((await call('GET', '/notifications', { token: samToken })).items.some((note) => note.type === 'job_removed' && /Asks for a fee/.test(note.text)));
  const firm = await call('POST', '/firms', { token: samToken, form: { name: 'Badge Studio' } });
  await call('PATCH', `/admin/firms/${firm._id}`, { token: asha.token, body: { verified: true }, status: 403 });
  await call('PATCH', `/admin/firms/${firm._id}`, { token: admin.token, body: { verified: true } });
  assert.equal((await call('GET', `/firms/${firm.slug}`, { token: samToken })).verified, true);

  const stats = await call('GET', '/admin/stats', { token: admin.token });
  assert.equal(stats.growth.length, 12);
  assert.ok(stats.joined7 >= 1 && stats.growth.at(-1) >= 1 && stats.applications >= 0);

  const { items } = await call('GET', '/admin/audit', { token: admin.token });
  const actions = items.map((entry) => entry.action);
  for (const action of ['user.role', 'user.suspend', 'user.ban', 'user.restore', 'job.remove', 'firm.verify']) assert.ok(actions.includes(action), action);
  assert.equal(items.find((entry) => entry.action === 'user.suspend').actor.name, 'Asha Rao');

  for (const key of ['asha', 'bilal']) await call('PATCH', `/admin/users/${people[key].user._id}/role`, { token: admin.token, body: { role: 'user' } });
  await call('GET', '/admin/stats', { token: asha.token, status: 403 });
});

test('edits posts, links #hashtags and @mentions, follows members and respects notification settings', async () => {
  const [ana, ben] = await Promise.all([join('ana', 'Ana Das', 'student'), join('ben', 'Ben Roy', 'student')]);
  const notes = async (token, type) => (await call('GET', '/notifications', { token })).items.filter((note) => note.type === type);

  // Hashtags and mentions are read from the text; mentioned members are told, an email address isn't a mention.
  const post = await call('POST', '/posts', { token: ana.token, form: { text: `Jury day #Thesis #thesis with @${ben.user.username}, mail me at ana@studio.in` } });
  assert.deepEqual(post.mentions.map((user) => user.username), [ben.user.username]);
  assert.equal((await notes(ben.token, 'mention')).length, 1);
  assert.deepEqual((await call('GET', '/posts?tag=THESIS', { token: ben.token })).items.map((item) => item._id), [post._id]);
  await call('GET', '/posts?tag=%3Cscript%3E', { token: ben.token, status: 400 });

  // Only the author edits; re-mentioning someone doesn't notify them twice.
  await call('PATCH', `/posts/${post._id}`, { token: ben.token, body: { text: 'hijacked' }, status: 403 });
  const edited = await call('PATCH', `/posts/${post._id}`, { token: ana.token, body: { text: `Jury day #crits with @${ben.user.username} and @${people.asha.user.username}` } });
  assert.ok(edited.editedAt);
  assert.equal((await call('GET', '/posts?tag=thesis', { token: ben.token })).items.length, 0);
  assert.equal((await call('GET', '/posts?tag=crits', { token: ben.token })).items.length, 1);
  assert.equal((await notes(ben.token, 'mention')).length, 1);
  assert.equal((await notes(people.asha.token, 'mention')).length, 1);
  await call('PATCH', `/posts/${post._id}`, { token: ana.token, body: { text: '' }, status: 400 });

  // Comments can mention too.
  await call('POST', `/posts/${post._id}/comments`, { token: people.asha.token, body: { text: `@${ben.user.username} see this` } });
  assert.equal((await notes(ben.token, 'mention')).length, 2);

  // Following: the followed member is told and their posts join the follower's network feed.
  assert.ok(!(await call('GET', '/posts?scope=network', { token: ben.token })).items.some((item) => item._id === post._id));
  const followed = await call('POST', `/users/${ana.user._id}/follow`, { token: ben.token });
  assert.deepEqual(followed, { following: true, followersCount: 1 });
  assert.equal((await call('GET', `/users/${ana.user.username}`, { token: ben.token })).following, true);
  assert.equal((await notes(ana.token, 'follow')).length, 1);
  assert.ok((await call('GET', '/posts?scope=network', { token: ben.token })).items.some((item) => item._id === post._id));
  await call('POST', `/users/${ben.user._id}/follow`, { token: ben.token, status: 400 });

  // Switched-off groups stop arriving; security notices can't be switched off.
  await call('PUT', '/users/me/notifications', { token: ana.token, body: { off: ['likes', 'network'] } });
  await call('PUT', '/users/me/notifications', { token: ana.token, body: { off: ['security'] }, status: 400 });
  await call('POST', `/posts/${post._id}/like`, { token: ben.token });
  await call('POST', `/users/${ana.user._id}/follow`, { token: ben.token });
  await call('POST', `/users/${ana.user._id}/follow`, { token: ben.token });
  assert.equal((await notes(ana.token, 'like')).length, 0);
  assert.equal((await notes(ana.token, 'follow')).length, 1);
  assert.deepEqual((await call('GET', '/auth/me', { token: ana.token })).user.notificationsOff, ['likes', 'network']);
  assert.equal('notificationsOff' in (await call('GET', `/users/${ana.user.username}`, { token: ben.token })).user, false);

  // Blocking ends follows both ways.
  await call('POST', `/users/${ben.user._id}/block`, { token: ana.token });
  assert.equal((await call('GET', `/users/${ben.user.username}`, { token: ana.token })).user.followersCount, 0);
  await call('POST', `/users/${ana.user._id}/follow`, { token: ben.token, status: 403 });
});

test('sends one message request to strangers, lists it under requests, and lets people unsend and search', async () => {
  const [cara, dev] = await Promise.all([join('cara', 'Cara Sen', 'student'), join('dev', 'Dev Nair', 'student')]);
  const threadOf = (token, other) => call('GET', `/messages/${other}`, { token });

  // A stranger may send one request; more waits for a reply.
  assert.equal((await threadOf(cara.token, dev.user._id)).canMessage, 'request');
  const first = await call('POST', `/messages/${dev.user._id}`, { token: cara.token, body: { text: 'Loved your thesis model, could we talk?' } });
  assert.equal(first.request, true);
  assert.equal((await threadOf(cara.token, dev.user._id)).canMessage, 'pending');
  const waiting = await call('POST', `/messages/${dev.user._id}`, { token: cara.token, body: { text: 'Hello?' }, status: 403 });
  assert.match(waiting.message, /waiting for a reply/);

  // Dev sees it under requests, not chats; replying accepts it.
  const ids = (list) => list.items.map((item) => item.user._id);
  assert.ok(ids(await call('GET', '/messages?requests=true', { token: dev.token })).includes(cara.user._id));
  assert.ok(!ids(await call('GET', '/messages', { token: dev.token })).includes(cara.user._id));
  assert.ok(ids(await call('GET', '/messages', { token: cara.token })).includes(dev.user._id), 'the sender sees the chat as usual');
  assert.equal((await threadOf(dev.token, cara.user._id)).canMessage, true);
  await call('POST', `/messages/${cara.user._id}`, { token: dev.token, body: { text: 'Sure, studio at 5' } });
  assert.ok(ids(await call('GET', '/messages', { token: dev.token })).includes(cara.user._id));
  assert.equal((await call('GET', '/messages?requests=true', { token: dev.token })).items.length, 0);
  assert.equal((await threadOf(cara.token, dev.user._id)).canMessage, true);

  // Search within the chat, and unsend: only your own messages, gone for both, live.
  const found = await call('GET', `/messages/${dev.user._id}/search?q=THESIS`, { token: cara.token });
  assert.deepEqual(found.items.map((item) => item._id), [first._id]);
  await call('GET', `/messages/${dev.user._id}/search?q=`, { token: cara.token, status: 400 });
  await call('DELETE', `/messages/item/${first._id}`, { token: dev.token, status: 404 });
  const devSocket = await socketOf('dev');
  const removed = next(devSocket, 'message:deleted');
  await call('DELETE', `/messages/item/${first._id}`, { token: cara.token });
  assert.equal((await removed)._id, first._id);
  devSocket.disconnect();
  assert.ok(!(await threadOf(dev.token, cara.user._id)).items.some((item) => item._id === first._id));

  // Blocking still stops everything, requests included.
  const eve = await join('eve', 'Eve Kapoor', 'student');
  await call('POST', `/users/${eve.user._id}/block`, { token: dev.token });
  assert.equal((await threadOf(eve.token, dev.user._id)).canMessage, false);
  await call('POST', `/messages/${dev.user._id}`, { token: eve.token, body: { text: 'hi' }, status: 403 });
});

test('keeps languages, certifications, contact details by visibility, profile views and a private saved resume', async () => {
  const [fay, gus, hal] = await Promise.all([join('fay', 'Fay Mehta', 'alumni'), join('gus', 'Gus Pinto', 'student'), join('hal', 'Hal Verma', 'student')]);
  const profile = { languages: ['English', 'Hindi'], certifications: [{ name: 'LEED Green Associate', issuer: 'USGBC', year: 2025, url: 'usgbc.org' }], contact: { phone: '+91 98765 43210', emailVisibility: 'connections', phoneVisibility: 'nobody' } };
  const { user } = await call('PATCH', '/users/me', { token: fay.token, body: profile });
  assert.deepEqual(user.languages, ['English', 'Hindi']);
  assert.equal(user.certifications[0].url, 'https://usgbc.org');
  await call('PATCH', '/users/me', { token: fay.token, body: { contact: { phone: 'call me maybe' } }, status: 400 });

  // Contact details follow their visibility: email for connections only, phone for nobody.
  const asStranger = await call('GET', `/users/${fay.user.username}`, { token: gus.token });
  assert.deepEqual(asStranger.contactInfo, {});
  assert.equal('contact' in asStranger.user || 'email' in asStranger.user, false);
  await call('POST', `/connections/${fay.user._id}`, { token: hal.token });
  await call('POST', `/connections/${hal.user._id}/accept`, { token: fay.token });
  assert.deepEqual((await call('GET', `/users/${fay.user.username}`, { token: hal.token })).contactInfo, { email: 'fay@test.arcella' });
  assert.deepEqual((await call('GET', `/users/${fay.user.username}`, { token: fay.token })).contactInfo, { email: 'fay@test.arcella', phone: '+91 98765 43210' });

  // Profile views: once a day per viewer, never your own.
  await call('GET', `/users/${fay.user.username}`, { token: gus.token });
  const views = await call('GET', '/users/me/views', { token: fay.token });
  assert.equal(views.count, 2);
  assert.deepEqual(views.viewers.map((viewer) => viewer.name).sort(), ['Gus Pinto', 'Hal Verma']);

  // A saved resume is private and can be attached to an application in one step.
  assert.equal((await call('GET', '/users/me/resume', { token: gus.token })).resume, null);
  await call('PUT', '/users/me/resume', { token: gus.token, form: { resume: file('cv.exe', 'application/octet-stream') }, status: 400 });
  const saved = await call('PUT', '/users/me/resume', { token: gus.token, form: { resume: file('gus-cv.pdf', 'application/pdf') } });
  assert.equal(saved.resume.name, 'gus-cv.pdf');
  assert.ok((await call('GET', '/users/me/resume/file', { token: gus.token })).toString().startsWith('%PDF'));
  assert.equal((await call('GET', '/users/me/resume', { token: hal.token })).resume, null, "nobody else's resume is reachable");
  const job = await call('POST', '/jobs', { token: fay.token, body: { title: 'Visualiser', type: 'freelance', company: 'Fay Studio' } });
  const application = await call('POST', `/jobs/${job._id}/applications`, { token: gus.token, form: { savedResume: 'true' } });
  assert.equal(application.resume.name, 'gus-cv.pdf');
  assert.ok((await call('GET', `/jobs/applications/${application._id}/resume`, { token: fay.token })).toString().startsWith('%PDF'));
  await call('POST', `/jobs/${job._id}/applications`, { token: hal.token, form: { savedResume: 'true' }, status: 400 });
  await call('DELETE', '/users/me/resume', { token: gus.token });
  assert.equal((await call('GET', '/users/me/resume', { token: gus.token })).resume, null);
});

test('lets a firm owner choose admins, who post as the firm and see its insights', async () => {
  const [owner, mia, ned] = await Promise.all([join('owner6', 'Olga Firm', 'professional'), join('mia', 'Mia Rao', 'professional'), join('ned', 'Ned Shah', 'student')]);
  const firm = await call('POST', '/firms', { token: owner.token, form: { name: 'Insight Studio' } });

  // Admins come from the team list, and only the owner chooses them.
  await call('PUT', `/firms/${firm._id}/admins/${mia.user._id}`, { token: owner.token, status: 400 });
  await call('POST', `/firms/${firm._id}/work`, { token: mia.token });
  await call('PUT', `/firms/${firm._id}/admins/${mia.user._id}`, { token: ned.token, status: 403 });
  assert.deepEqual((await call('PUT', `/firms/${firm._id}/admins/${mia.user._id}`, { token: owner.token })).admins, [mia.user._id]);
  assert.ok((await call('GET', '/notifications', { token: mia.token })).items.some((note) => note.type === 'firm_admin'));

  // An admin posts roles and posts as the firm; others can't.
  const job = await call('POST', '/jobs', { token: mia.token, body: { title: 'Junior architect', type: 'full-time', firm: firm._id } });
  await call('POST', `/jobs/${job._id}/applications`, { token: ned.token, form: { resume: file('ned.pdf', 'application/pdf') } });
  await call('POST', '/posts', { token: ned.token, form: { text: 'We are hiring!', firm: firm._id }, status: 403 });
  const post = await call('POST', '/posts', { token: mia.token, form: { text: 'We are hiring a junior architect', firm: firm._id } });
  assert.equal(post.firm.name, 'Insight Studio');
  assert.deepEqual((await call('GET', `/posts?firm=${firm._id}`, { token: ned.token })).items.map((item) => item._id), [post._id]);

  // Followers of the firm see its posts in their network feed.
  assert.ok(!(await call('GET', '/posts?scope=network', { token: ned.token })).items.some((item) => item._id === post._id));
  await call('POST', `/firms/${firm._id}/follow`, { token: ned.token });
  assert.ok((await call('GET', '/posts?scope=network', { token: ned.token })).items.some((item) => item._id === post._id));

  // Insights for the owner and admins only.
  const seen = await call('GET', `/firms/${firm.slug}`, { token: mia.token });
  assert.deepEqual(seen.stats, { followers: 1, roles: 1, openRoles: 1, applications: 1, byStatus: { applied: 1 } });
  assert.equal('stats' in (await call('GET', `/firms/${firm.slug}`, { token: ned.token })), false);

  // Leaving the team ends the admin role.
  await call('POST', `/firms/${firm._id}/work`, { token: mia.token });
  await call('POST', '/posts', { token: mia.token, form: { text: 'Still here?', firm: firm._id }, status: 403 });
});

test('runs topic communities with rules, moderators, bans and posts that reach members’ feeds', async () => {
  const [owner, mod, fan, troll] = await Promise.all([join('cora', 'Cora Owner', 'professional'), join('milo', 'Milo Mod', 'alumni'), join('fern', 'Fern Fan', 'student'), join('trey', 'Trey Troll', 'student')]);
  const rules = [{ title: 'Credit the architect', detail: 'Name the designer of every building you post.' }];
  await call('POST', '/communities', { token: owner.token, body: { name: 'Brutalism', topic: 'Nope' }, status: 400 });
  const created = await call('POST', '/communities', { token: owner.token, body: { name: 'Brutalism Lovers', about: 'Concrete, honestly.', topic: 'History and theory', rules } });
  const url = `/communities/${created._id}`;
  for (const member of [mod, fan, troll]) assert.equal((await call('POST', `${url}/join`, { token: member.token })).joined, true);
  await call('POST', `${url}/join`, { token: owner.token, status: 400 });

  const listed = await call('GET', '/communities?topic=History and theory', { token: fan.token });
  assert.deepEqual([listed.items[0].name, listed.items[0].membersCount, listed.items[0].joined], ['Brutalism Lovers', 4, true]);
  assert.equal((await call('GET', '/search?q=brutalism', { token: fan.token })).communities.length, 1);

  // Only the owner picks moderators, and only from the members.
  await call('PUT', `${url}/moderators/${mod.user._id}`, { token: fan.token, status: 403 });
  await call('PUT', `${url}/moderators/${people.admin.user._id}`, { token: owner.token, status: 400 });
  await call('PUT', `${url}/moderators/${mod.user._id}`, { token: owner.token });
  const page = await call('GET', `/communities/${created.slug}`, { token: mod.token });
  assert.deepEqual([page.moderates, page.isOwner, page.moderators[0].username, page.stats.members], [true, false, mod.user.username, 4]);
  assert.equal('stats' in (await call('GET', `/communities/${created.slug}`, { token: fan.token })), false);
  const { items: roles } = await call('GET', `${url}/members`, { token: fan.token });
  assert.deepEqual(roles.map((member) => member.role).sort(), ['member', 'member', 'moderator', 'owner']);

  // Moderators keep the rules; only the owner renames.
  await call('PATCH', url, { token: mod.token, body: { rules: [...rules, { title: 'No self-promotion' }] } });
  await call('PATCH', url, { token: mod.token, body: { name: 'Concrete Club' }, status: 403 });
  await call('PATCH', url, { token: fan.token, body: { about: 'Mine now' }, status: 403 });

  // Members post; outsiders can't. Posts show in the community and in members' network feeds.
  await call('POST', '/posts', { token: people.asha.token, form: { text: 'Drive-by', community: created._id }, status: 403 });
  const post = await call('POST', '/posts', { token: fan.token, form: { text: 'Barbican at dusk #brutalism', community: created._id } });
  assert.equal(post.community.slug, created.slug);
  const spam = await call('POST', '/posts', { token: troll.token, form: { text: 'Buy followers', community: created._id } });
  assert.equal((await call('GET', `/posts?community=${created._id}`, { token: people.asha.token })).items.length, 2);
  assert.ok((await call('GET', '/posts?scope=network', { token: mod.token })).items.some((item) => item._id === post._id));

  // A moderator removes the spam and bans its author, who can then read but not take part or rejoin.
  await call('DELETE', `/posts/${spam._id}`, { token: fan.token, status: 403 });
  await call('DELETE', `/posts/${spam._id}`, { token: mod.token });
  await call('PUT', `${url}/bans/${mod.user._id}`, { token: mod.token, status: 403 });
  await call('PUT', `${url}/bans/${troll.user._id}`, { token: mod.token });
  await call('POST', `${url}/join`, { token: troll.token, status: 403 });
  await call('POST', '/posts', { token: troll.token, form: { text: 'Back again', community: created._id }, status: 403 });
  await call('POST', `/posts/${post._id}/comments`, { token: troll.token, body: { text: 'Boring' }, status: 403 });
  await call('POST', `/posts/${post._id}/like`, { token: troll.token, status: 403 });
  assert.equal((await call('GET', `/communities/${created.slug}`, { token: troll.token })).banned, true);
  await call('GET', `${url}/members?banned=true`, { token: fan.token, status: 403 });
  assert.equal((await call('GET', `${url}/members?banned=true`, { token: mod.token })).items[0].username, troll.user.username);
  await call('DELETE', `${url}/bans/${troll.user._id}`, { token: owner.token });
  await call('POST', `${url}/join`, { token: troll.token });

  // Communities can be reported; deleting one removes its posts. An owner who leaves Arcella hands over to a moderator.
  await call('POST', '/reports', { token: fan.token, body: { type: 'community', target: created._id, reason: 'inappropriate' } });
  assert.ok((await call('GET', '/admin/reports', { token: people.admin.token })).items.some((report) => report.type === 'community'));
  await call('DELETE', '/users/me', { token: owner.token, body: { password: 'password123' } });
  const handed = await call('GET', `/communities/${created.slug}`, { token: mod.token });
  assert.deepEqual([handed.isOwner, handed.moderators.length], [true, 0]);
  await call('DELETE', url, { token: fan.token, status: 403 });
  await call('DELETE', url, { token: mod.token });
  await call('GET', `/posts/${post._id}`, { token: fan.token, status: 404 });
});

test('takes support requests and problem reports, answered by support staff', async () => {
  const [pia, sol] = await Promise.all([join('pia', 'Pia Joshi', 'student'), join('sol', 'Sol Bhat', 'student')]);
  const { admin } = people;
  await call('POST', '/support', { token: pia.token, body: { topic: 'other', subject: 'Hi', message: 'short' }, status: 400 });
  const ticket = await call('POST', '/support', { token: pia.token, body: { topic: 'problem', subject: 'Feed photo is blank', message: 'The first photo on my feed shows nothing.', page: '/posts/123' } });
  assert.equal(ticket.status, 'open');
  assert.equal(ticket.page, '/posts/123');
  for (let index = 0; index < 4; index += 1) await call('POST', '/support', { token: pia.token, body: { topic: 'other', subject: `Question ${index}`, message: 'Another question for the team.' } });
  await call('POST', '/support', { token: pia.token, body: { topic: 'other', subject: 'One too many', message: 'This should wait for replies.' }, status: 429 });

  // Members only see their own; staff need the support permission.
  assert.equal((await call('GET', '/support/mine', { token: sol.token })).items.length, 0);
  await call('GET', '/support/queue', { token: sol.token, status: 403 });
  await call('POST', `/support/${ticket._id}/answer`, { token: sol.token, body: { text: 'hijack' }, status: 403 });
  await call('PATCH', `/admin/users/${sol.user._id}/role`, { token: admin.token, body: { role: 'support' } });
  const queue = await call('GET', '/support/queue', { token: sol.token });
  assert.ok(queue.items.some((item) => item._id === ticket._id && item.user.email === 'pia@test.arcella'));

  const answered = await call('POST', `/support/${ticket._id}/answer`, { token: sol.token, body: { text: 'Fixed: photos now show a placeholder when missing.' } });
  assert.equal(answered.status, 'answered');
  assert.ok((await call('GET', '/notifications', { token: pia.token })).items.some((note) => note.type === 'support_reply'));
  const followed = await call('POST', `/support/${ticket._id}/replies`, { token: pia.token, body: { text: 'Thanks, it works now.' } });
  assert.equal(followed.status, 'open');
  await call('POST', `/support/${ticket._id}/replies`, { token: sol.token, body: { text: 'not mine' }, status: 404 });
  await call('POST', `/support/${ticket._id}/answer`, { token: sol.token, body: { close: true } });
  const mine = await call('GET', '/support/mine', { token: pia.token });
  const closed = mine.items.find((item) => item._id === ticket._id);
  assert.equal(closed.status, 'closed');
  assert.deepEqual(closed.replies.map((reply) => reply.staff), [true, false]);
  assert.ok((await call('GET', '/admin/audit?action=support', { token: admin.token })).items.some((entry) => entry.action === 'support.reply'));
  await call('PATCH', `/admin/users/${sol.user._id}/role`, { token: admin.token, body: { role: 'user' } });
});

test('the AI assistant writes, reviews resumes and matches jobs through Claude, on the server only', async () => {
  const [quinn, rhea] = await Promise.all([join('quinn', 'Quinn Das', 'student'), join('rhea', 'Rhea Kapoor', 'professional')]);
  assert.deepEqual(await call('GET', '/ai/status', { token: quinn.token }), { enabled: true });
  await call('GET', '/ai/status', { status: 401 });

  // Writing help: one request to Claude Opus 5.5 with the server's key and the default refusal fallback.
  const written = await call('POST', '/ai/improve', { token: quinn.token, body: { kind: 'post', draft: 'site visit today #housing' } });
  assert.equal(written.text, 'A clearer version of your words.');
  const sent = claudeRequests.at(-1);
  assert.equal(sent.path, '/v1/messages');
  assert.equal(sent.headers.authorization, 'Bearer test-key');
  assert.match(sent.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
  assert.equal(sent.body.model, 'claude-opus-5-5');
  assert.equal(sent.body.fallbacks, 'default');
  await call('POST', '/ai/improve', { token: quinn.token, body: { kind: 'post' }, status: 400 });
  await call('POST', '/ai/improve', { token: quinn.token, body: { kind: 'poem' }, status: 400 });
  const headline = await call('POST', '/ai/improve', { token: quinn.token, body: { kind: 'headline' } });
  assert.ok(headline.text);
  assert.match(JSON.stringify(claudeRequests.at(-1).body.messages), /Quinn Das/);
  // A refusal reaches the member as a plain message, not an error page.
  const refused = await call('POST', '/ai/improve', { token: quinn.token, body: { kind: 'post', draft: 'REFUSE this' }, status: 422 });
  assert.match(refused.message, /couldn't help/);

  // Resume feedback reads the saved PDF as a document, with a structured answer.
  await call('POST', '/ai/resume-feedback', { token: quinn.token, status: 400 });
  await call('PUT', '/users/me/resume', { token: quinn.token, form: { resume: file('quinn.pdf', 'application/pdf') } });
  const feedback = await call('POST', '/ai/resume-feedback', { token: quinn.token });
  assert.deepEqual(feedback.improvements, ['Add measurable outcomes']);
  const review = claudeRequests.at(-1).body;
  assert.equal(review.messages[0].content[0].type, 'document');
  assert.equal(review.messages[0].content[0].source.media_type, 'application/pdf');
  assert.equal(review.output_config.format.type, 'json_schema');

  // Job match compares the profile with the role.
  const job = await call('POST', '/jobs', { token: rhea.token, body: { title: 'Housing designer', type: 'full-time', company: 'Rhea Studio', skills: ['Revit'] } });
  const match = await call('POST', `/ai/job-match/${job._id}`, { token: quinn.token });
  assert.equal(match.fit, 72);
  assert.match(JSON.stringify(claudeRequests.at(-1).body.messages), /Housing designer/);
  await call('POST', '/ai/job-match/not-an-id', { token: quinn.token, status: 400 });
});

test('lets only the Arcella team into HQ, with two-factor sign-in, and counts each member active once a day', async () => {
  const { _codeAt } = await import('../src/services/totp.js');
  const { default: Employee } = await import('../src/models/Employee.js');
  const { admin } = people;
  const hana = await join('hana', 'Hana Iyer', 'student');
  await call('GET', '/hq/v1/me', { token: hana.token, status: 403 });

  // The founder (a verified ADMIN_EMAIL) gets an employee record on first visit, but HQ itself needs two-factor sign-in.
  const me = await call('GET', '/hq/v1/me', { token: admin.token });
  assert.equal(me.employee.title, 'Founder');
  assert.deepEqual(me.employee.departments, [{ department: 'executive', level: 'head' }]);
  assert.equal(me.twoFactor, false);
  const refused = await call('GET', '/hq/v1/departments', { token: admin.token, status: 403 });
  assert.match(refused.message, /two-factor/);
  const { secret } = await call('POST', '/auth/2fa/setup', { token: admin.token });
  await call('POST', '/auth/2fa/enable', { token: admin.token, body: { code: _codeAt(secret, Math.floor(Date.now() / 30_000)) } });
  const { items } = await call('GET', '/hq/v1/departments', { token: admin.token });
  assert.equal(items.length, 10);
  const executive = items.find((department) => department.key === 'executive');
  assert.deepEqual([executive.size, executive.heads[0].username, executive.heads[0].title], [1, admin.user.username, 'Founder']);

  // Permissions granted in HQ count only once the employee uses two-factor sign-in.
  await Employee.create({ user: hana.user._id, title: 'Trust and Safety analyst', departments: [{ department: 'trust' }], permissions: ['admin:access', 'reports:read'], status: 'active' });
  await call('GET', '/admin/reports', { token: hana.token, status: 403 });
  await call('GET', '/hq/v1/departments', { token: hana.token, status: 403 });
  const setup = await call('POST', '/auth/2fa/setup', { token: hana.token });
  await call('POST', '/auth/2fa/enable', { token: hana.token, body: { code: _codeAt(setup.secret, Math.floor(Date.now() / 30_000)) } });
  await call('GET', '/admin/reports', { token: hana.token });
  await call('GET', '/admin/users', { token: hana.token, status: 403 });
  assert.deepEqual((await call('GET', '/hq/v1/me', { token: hana.token })).permissions, ['admin:access', 'reports:read']);
  await Employee.updateOne({ user: hana.user._id }, { status: 'offboarded' });
  await call('GET', '/admin/reports', { token: hana.token, status: 403 });

  // Every request marks the member active, but only one row a day is kept.
  const today = new Date().toISOString().slice(0, 10);
  await pause(50);
  const actives = mongoose.connection.collection('dailyactives');
  assert.equal(await actives.countDocuments({ user: new mongoose.Types.ObjectId(hana.user._id), day: today }), 1);
  assert.ok((await actives.countDocuments({ day: today })) >= 5);

  const ttl = (await mongoose.connection.collection('auditlogs').indexes()).find((index) => index.key.createdAt);
  assert.equal(ttl.expireAfterSeconds, 3 * 365 * 24 * 60 * 60);
});

test('runs the team in HQ: real figures, invitations, permission grants, department objectives and offboarding', async () => {
  const { _codeAt } = await import('../src/services/totp.js');
  const { admin } = people;
  const kiran = await join('kiran', 'Kiran Das', 'professional');

  // The command centre shows only real figures, each with its definition; figures without a source say why.
  const { metrics, countingSince } = await call('GET', '/hq/v1/overview', { token: admin.token });
  const figure = (key) => metrics.find((metric) => metric.key === key);
  assert.ok(figure('members').value >= 10);
  assert.deepEqual(Object.keys(figure('members')).sort(), ['formula', 'group', 'key', 'label', 'source', 'value', 'window']);
  assert.ok(figure('dau').value >= 1);
  assert.match(figure('availability').unavailable, /No uptime monitor/);
  assert.match(figure('retention7').unavailable, /Needs 14 days/);
  assert.equal(countingSince, new Date().toISOString().slice(0, 10));
  await call('GET', '/hq/v1/overview', { token: kiran.token, status: 403 });

  // An invitation goes to an existing account, which accepts it in HQ.
  await call('POST', '/hq/v1/employees/invite', { token: admin.token, body: { email: 'nobody@test.arcella', title: 'Ghost', department: 'support', level: 'member' }, status: 404 });
  const invited = await call('POST', '/hq/v1/employees/invite', { token: admin.token, body: { email: 'kiran@test.arcella', title: 'Support lead', department: 'support', level: 'lead' } });
  await call('POST', '/hq/v1/employees/invite', { token: admin.token, body: { email: 'kiran@test.arcella', title: 'Again', department: 'support', level: 'lead' }, status: 409 });
  assert.equal((await call('GET', '/auth/me', { token: kiran.token })).user.staff, true);
  assert.ok((await call('GET', '/notifications', { token: kiran.token })).items.some((item) => item.type === 'hq_invite'));
  assert.equal((await call('GET', '/hq/v1/me', { token: kiran.token })).invitation.title, 'Support lead');
  await call('POST', '/hq/v1/invitation/maybe', { token: kiran.token, status: 400 });
  await call('POST', '/hq/v1/invitation/accept', { token: kiran.token });
  const { secret } = await call('POST', '/auth/2fa/setup', { token: kiran.token });
  await call('POST', '/auth/2fa/enable', { token: kiran.token, body: { code: _codeAt(secret, Math.floor(Date.now() / 30_000)) } });
  const support = await call('GET', '/hq/v1/departments/support', { token: kiran.token });
  const placed = support.members.find((member) => member.user.username === kiran.user.username);
  assert.deepEqual([placed.title, placed.level, support.canEdit], ['Support lead', 'lead', false]);

  // Grants: only permissions the granter holds, never site roles, never on your own record.
  const url = `/hq/v1/employees/${invited._id}`;
  await call('PATCH', url, { token: admin.token, body: { permissions: ['roles:manage'] }, status: 400 });
  await call('PATCH', url, { token: kiran.token, body: { title: 'Head of everything' }, status: 403 });
  const me = await call('GET', '/hq/v1/me', { token: admin.token });
  await call('PATCH', `/hq/v1/employees/${me.employee._id}`, { token: admin.token, body: { title: 'Chief' }, status: 400 });
  await call('GET', '/support/queue', { token: kiran.token, status: 403 });
  await call('PATCH', url, { token: admin.token, body: { permissions: ['admin:access', 'support:read', 'support:answer'], departments: [{ department: 'support', level: 'head' }], manager: me.employee._id } });
  await call('GET', '/support/queue', { token: kiran.token });

  // Heads keep their department's objectives.
  const objectives = [{ title: 'Answer every request within a day', metric: 'First response time', target: '< 24 h' }];
  await call('PUT', '/hq/v1/departments/trust/objectives', { token: kiran.token, body: { objectives }, status: 403 });
  await call('PUT', '/hq/v1/departments/support/objectives', { token: kiran.token, body: { objectives } });
  assert.equal((await call('GET', '/hq/v1/departments/support', { token: admin.token })).objectives[0].target, '< 24 h');

  // Activity history is shown to the person and to those who manage employees, not to everyone.
  const own = await call('GET', url, { token: kiran.token });
  assert.deepEqual([own.manager.title, own.activity.map((entry) => entry.action).includes('employee.join')], ['Founder', true]);
  assert.equal('activity' in (await call('GET', `/hq/v1/employees/${me.employee._id}`, { token: kiran.token })), false);

  // Offboarding ends HQ access, staff grants and every session at once, and is in the audit log.
  await call('POST', `/hq/v1/employees/${me.employee._id}/offboard`, { token: admin.token, body: { reason: 'Leaving' }, status: 400 });
  await call('POST', `${url}/offboard`, { token: admin.token, body: { reason: 'Moved on' } });
  await call('GET', '/auth/me', { token: kiran.token, status: 401 });
  const { items: log } = await call('GET', '/admin/audit?action=employee', { token: admin.token });
  assert.deepEqual(['employee.invite', 'employee.join', 'employee.update', 'employee.offboard'].filter((action) => log.some((entry) => entry.action === action)).length, 4);
  assert.equal((await call('GET', '/hq/v1/employees?status=offboarded', { token: admin.token })).items[0].user.username, kiran.user.username);
});

test('turns reports, requests, verifications and new firms into HQ cases that follow the tools and take appeals', async () => {
  const { _codeAt } = await import('../src/services/totp.js');
  const { escalateOverdue } = await import('../src/services/cases.js');
  const { backfillCases, emit } = await import('../src/services/events.js');
  const { default: Case } = await import('../src/models/Case.js');
  const { admin } = people;
  const [lena, omar, mod] = await Promise.all([join('lena', 'Lena Roy', 'student'), join('omar', 'Omar Ali', 'student'), join('modi', 'Modi Verma', 'professional')]);
  await call('PATCH', `/admin/users/${mod.user._id}/role`, { token: admin.token, body: { role: 'moderator' } });
  const { secret } = await call('POST', '/auth/2fa/setup', { token: mod.token });
  await call('POST', '/auth/2fa/enable', { token: mod.token, body: { code: _codeAt(secret, Math.floor(Date.now() / 30_000)) } });
  const caseAbout = async (type, id, token = admin.token) => (await call('GET', `/hq/v1/cases?type=${type}&limit=50`, { token })).items.find((item) => item.subject.id === id);

  // Two reports of one post make one moderation case in Trust and Safety.
  const post = await call('POST', '/posts', { token: lena.token, form: { text: 'Totally legit giveaway' } });
  await call('POST', '/reports', { token: omar.token, body: { type: 'post', target: post._id, reason: 'spam' } });
  await call('POST', '/reports', { token: people.bilal.token, body: { type: 'post', target: post._id, reason: 'fake' } });
  const moderation = await caseAbout('moderation', post._id);
  assert.deepEqual([moderation.department, moderation.status, moderation.label, moderation.overdue], ['trust', 'new', 'Moderation', false]);
  const url = `/hq/v1/cases/${moderation._id}`;
  assert.equal((await call('GET', url, { token: admin.token })).fields.reports, 2);

  // Only colleagues whose permissions cover the case; only the moves its type allows.
  await call('PATCH', url, { token: admin.token, body: { assignee: lena.user._id }, status: 400 });
  await call('PATCH', url, { token: admin.token, body: { assignee: mod.user._id, priority: 'high' } });
  assert.ok((await call('GET', '/notifications', { token: mod.token })).items.some((item) => item.type === 'case_assigned'));
  await call('POST', `${url}/transition`, { token: mod.token, body: { to: 'actioned' }, status: 400 });
  await call('POST', `${url}/transition`, { token: mod.token, body: { to: 'investigating', note: 'Looks like a scam' } });
  await call('POST', `${url}/notes`, { token: mod.token, body: { text: 'Same text as three other accounts' } });

  // Removing it in the report queue finishes the case and tells the author, who can appeal once.
  const report = (await call('GET', '/admin/reports', { token: admin.token })).items.find((item) => item.target === post._id);
  await call('POST', `/admin/reports/${report._id}/resolve`, { token: admin.token, body: { action: 'remove' } });
  const settled = await call('GET', url, { token: admin.token });
  assert.deepEqual([settled.status, Boolean(settled.closedAt), settled.notes[0].text, settled.history.at(-1).note], ['actioned', true, 'Same text as three other accounts', 'Removed from the report queue']);
  const notice = (await call('GET', '/notifications', { token: lena.token })).items.find((item) => item.type === 'content_removed');
  assert.equal(notice.link, `/help?appeal=${report._id}`);
  await call('POST', '/support/appeals', { token: omar.token, body: { report: report._id, text: 'Not my post but still' }, status: 404 });
  await call('POST', '/support/appeals', { token: lena.token, body: { report: report._id, text: 'It was a real giveaway from my studio.' } });
  await call('POST', '/support/appeals', { token: lena.token, body: { report: report._id, text: 'Please look again, really.' }, status: 409 });

  // The moderator who removed it can't decide the appeal; another one can, and the member hears the outcome.
  const appeal = await caseAbout('appeal', report._id);
  await call('POST', `/hq/v1/cases/${appeal._id}/transition`, { token: admin.token, body: { to: 'overturned' }, status: 403 });
  await call('POST', `/hq/v1/cases/${appeal._id}/transition`, { token: mod.token, body: { to: 'overturned', note: 'You may post it again' } });
  assert.match((await call('GET', '/notifications', { token: lena.token })).items.find((item) => item.type === 'appeal_decided').text, /accepted: You may post it again/);

  // A support request's case follows the conversation in the support queue.
  const ticket = await call('POST', '/support', { token: lena.token, body: { topic: 'account', subject: 'Change my username', message: 'Can I change my username please?' } });
  assert.equal((await caseAbout('support', ticket._id)).status, 'new');
  await call('POST', `/support/${ticket._id}/answer`, { token: admin.token, body: { text: 'Yes, in Edit profile.' } });
  assert.equal((await caseAbout('support', ticket._id)).status, 'waiting');
  await call('POST', `/support/${ticket._id}/replies`, { token: lena.token, body: { text: 'I can’t find it.' } });
  assert.equal((await caseAbout('support', ticket._id)).status, 'in_progress');
  await call('POST', `/support/${ticket._id}/answer`, { token: admin.token, body: { text: 'Fixed it for you.', close: true } });
  assert.equal((await call('GET', '/hq/v1/cases?type=support&done=true&limit=50', { token: admin.token })).items.find((item) => item.subject.id === ticket._id).status, 'closed');

  // A new firm waits for verification; verifying it in firm moderation finishes the case.
  const firm = await call('POST', '/firms', { token: lena.token, form: { name: 'Roy Studio' } });
  assert.equal((await caseAbout('firm_verification', firm._id)).department, 'partnerships');
  await call('PATCH', `/admin/firms/${firm._id}`, { token: admin.token, body: { verified: true } });
  assert.equal(await caseAbout('firm_verification', firm._id), undefined);

  // People outside a case type's department and permissions don't see it at all.
  await call('GET', url, { token: lena.token, status: 403 });
  const { default: Employee } = await import('../src/models/Employee.js');
  await Employee.create({ user: omar.user._id, title: 'Designer', departments: [{ department: 'product' }], status: 'active' });
  const setup = await call('POST', '/auth/2fa/setup', { token: omar.token });
  await call('POST', '/auth/2fa/enable', { token: omar.token, body: { code: _codeAt(setup.secret, Math.floor(Date.now() / 30_000)) } });
  assert.deepEqual((await call('GET', '/hq/v1/cases', { token: omar.token })).types.map((type) => [type.value, type.canCreate]), [['feature_request', false]]);
  await call('GET', url, { token: omar.token, status: 404 });

  // Overdue cases become urgent once; repeated events and backfills never open a second case.
  await Case.updateOne({ _id: appeal._id }, { closedAt: null, due: new Date(Date.now() - 1000) });
  await escalateOverdue();
  const escalated = await Case.findById(appeal._id).lean();
  assert.deepEqual([escalated.priority, Boolean(escalated.escalatedAt), escalated.history.at(-1).action], ['urgent', true, 'escalated']);
  const before = await Case.countDocuments({ type: 'support' });
  await emit('support.created', { ticket: ticket._id, subject: 'Twice' }, 'same-key');
  await emit('support.created', { ticket: ticket._id, subject: 'Twice' }, 'same-key');
  assert.equal(await Case.countDocuments({ type: 'support' }), before + 1);
  await mongoose.connection.collection('reports').insertOne({ reporter: new mongoose.Types.ObjectId(omar.user._id), type: 'user', target: new mongoose.Types.ObjectId(lena.user._id), reason: 'spam', status: 'open', createdAt: new Date() });
  assert.ok((await backfillCases()) >= 1);
  assert.equal(await backfillCases(), 0);
});

test('asks a second person to approve high-risk changes, and keeps incidents, switches and engineering honest', async () => {
  const { _codeAt } = await import('../src/services/totp.js');
  const { admin } = people;
  const code = (secret, ahead = 0) => _codeAt(secret, Math.floor(Date.now() / 30_000) + ahead);
  const [yara, zeke] = await Promise.all([join('yara', 'Yara Sen', 'professional'), join('zeke', 'Zeke Paul', 'professional')]);

  // While nobody else could approve, the founder's change applies at once and is recorded as theirs alone.
  const sole = await call('PATCH', `/admin/users/${yara.user._id}/role`, { token: admin.token, body: { role: 'admin' }, status: 202 });
  assert.deepEqual([sole.approval.status, sole.approval.sole], ['approved', true]);
  assert.equal((await call('GET', '/auth/me', { token: yara.token })).user.role, 'admin');

  // Once a second super admin uses two-factor sign-in, the next promotion waits for them.
  const boss = await call('POST', '/auth/login', { body: { email: 'boss@test.arcella', password: 'password123' } });
  people.boss = boss;
  const { secret } = await call('POST', '/auth/2fa/setup', { token: boss.token });
  await call('POST', '/auth/2fa/enable', { token: boss.token, body: { code: code(secret) } });
  const asked = await call('PATCH', `/admin/users/${zeke.user._id}/role`, { token: admin.token, body: { role: 'admin' }, status: 202 });
  assert.equal(asked.approval.status, 'pending');
  assert.equal((await call('GET', '/auth/me', { token: zeke.token })).user.role, 'user');
  assert.ok((await call('GET', '/notifications', { token: boss.token })).items.some((item) => item.type === 'approval_requested'));
  const decision = `/hq/v1/approvals/${asked.approval._id}/decision`;
  await call('POST', decision, { token: admin.token, body: { approve: true }, status: 403 });
  await call('POST', decision, { token: yara.token, body: { approve: true }, status: 403 });
  const listed = await call('GET', '/hq/v1/approvals?status=pending', { token: boss.token });
  assert.equal(listed.items.find((item) => item._id === asked.approval._id).canDecide, true);
  await call('POST', decision, { token: boss.token, body: { approve: true, reason: 'Agreed in the weekly meeting' } });
  await call('POST', decision, { token: boss.token, body: { approve: false }, status: 409 });
  assert.equal((await call('GET', '/auth/me', { token: zeke.token })).user.role, 'admin');

  // Sensitive HQ grants wait too; the rest of the change applies now. Old requests expire.
  const { employee: yaraRecord } = await call('GET', '/hq/v1/me', { token: yara.token });
  const granted = await call('PATCH', `/hq/v1/employees/${yaraRecord._id}`, { token: admin.token, body: { title: 'Head of Trust', permissions: ['audit:read'] } });
  assert.deepEqual([granted.title, granted.permissions, granted.approval.status], ['Head of Trust', [], 'pending']);
  const { default: Approval } = await import('../src/models/Approval.js');
  await Approval.updateOne({ _id: granted.approval._id }, { expiresAt: new Date(Date.now() - 1000) });
  await call('POST', `/hq/v1/approvals/${granted.approval._id}/decision`, { token: boss.token, body: { approve: true }, status: 410 });

  // Switches: plain ones flip at once; pausing sign-ups needs approval, and really pauses them.
  await call('PUT', '/hq/v1/flags/communities_paused', { token: admin.token, body: { enabled: true } });
  await call('POST', '/communities', { token: zeke.token, body: { name: 'Paused Club', topic: 'Other' }, status: 503 });
  await call('PUT', '/hq/v1/flags/communities_paused', { token: admin.token, body: { enabled: false } });
  const pause = await call('PUT', '/hq/v1/flags/signups_paused', { token: admin.token, body: { enabled: true }, status: 202 });
  await call('POST', `/hq/v1/approvals/${pause.approval._id}/decision`, { token: boss.token, body: { approve: true } });
  const refused = await call('POST', '/auth/register', { body: { name: 'Late Comer', email: 'late@test.arcella', password: 'password123', type: 'student', acceptTerms: true }, status: 503 });
  assert.match(refused.message, /paused/);
  const resume = await call('PUT', '/hq/v1/flags/signups_paused', { token: admin.token, body: { enabled: false }, status: 202 });
  await call('POST', `/hq/v1/approvals/${resume.approval._id}/decision`, { token: boss.token, body: { approve: true } });
  assert.equal((await call('GET', '/hq/v1/flags', { token: admin.token })).items.find((flag) => flag.key === 'signups_paused').enabled, false);

  // Incidents only move forward, need a root cause before review, keep every change, and can't be deleted.
  const incident = await call('POST', '/hq/v1/incidents', { token: admin.token, body: { title: 'Photos not loading', severity: 'SEV-2', category: 'infrastructure', services: ['media'] } });
  const at = `/hq/v1/incidents/${incident._id}`;
  await call('POST', '/hq/v1/incidents', { token: zeke.token, body: { title: 'Not staff yet', severity: 'SEV-4', category: 'application' }, status: 403 });
  await call('PATCH', at, { token: admin.token, body: { commander: people.chitra.user._id }, status: 400 });
  await call('PATCH', at, { token: admin.token, body: { status: 'contained', owner: yara.user._id } });
  await call('PATCH', at, { token: admin.token, body: { status: 'classified' }, status: 400 });
  await call('PATCH', at, { token: admin.token, body: { status: 'reviewed' }, status: 400 });
  await call('POST', `${at}/timeline`, { token: admin.token, body: { kind: 'communication', text: 'Posted a status note in the app' } });
  await call('PATCH', at, { token: admin.token, body: { status: 'resolved' } });
  const reviewed = await call('PATCH', at, { token: admin.token, body: { status: 'reviewed', rootCause: 'Cloudinary keys rotated without updating Render', preventive: ['Rotate keys with a checklist'] } });
  assert.deepEqual([reviewed.number >= 1, Boolean(reviewed.resolvedAt), reviewed.timeline.length, reviewed.owner.username], [true, true, 5, yara.user.username]);
  await call('DELETE', at, { token: admin.token, status: 404 });

  // Engineering shows only what it can measure.
  const engineering = await call('GET', '/hq/v1/engineering', { token: admin.token });
  assert.equal(typeof engineering.api.uptimeSeconds, 'number');
  assert.deepEqual([engineering.database.state, typeof engineering.database.pingMs], ['connected', 'number']);
  assert.match(engineering.github.unavailable, /No repository/);
  assert.match(engineering.errorTracking.unavailable, /No error tracker/);
  assert.ok(engineering.events.done >= 1);
  const { metrics } = await call('GET', '/hq/v1/overview', { token: admin.token });
  assert.equal(metrics.find((metric) => metric.key === 'incidentsOpen').value, 0);
  assert.ok(metrics.find((metric) => metric.key === 'approvalsPending').value >= 0);
});

test('runs partnerships, releases and expenses as cases with checked details, and shows each department its figures', async () => {
  const { admin, boss, omar } = people;
  const open = (body, token = admin.token, status) => call('POST', '/hq/v1/cases', { token, body, ...(status && { status }) });
  const move = (item, to, token = admin.token, status) => call('POST', `/hq/v1/cases/${item._id}/transition`, { token, body: { to }, ...(status && { status }) });

  // A partnership lead's details are checked against its form, then it moves along the pipeline.
  assert.equal((await open({ type: 'lead', title: 'CEPT', fields: { kind: 'college' } }, admin.token, 400)).message, 'Organisation is required');
  assert.equal((await open({ type: 'lead', title: 'CEPT', fields: { organisation: 'CEPT University', kind: 'college', email: 'nope' } }, admin.token, 400)).message, 'Contact email is invalid');
  await open({ type: 'lead', title: 'CEPT', fields: { organisation: 'CEPT', kind: 'college', budget: 5 } }, admin.token, 400);
  await open({ type: 'moderation', title: 'By hand' }, admin.token, 400);
  const lead = await open({ type: 'lead', title: 'CEPT University', fields: { organisation: 'CEPT University', kind: 'college', contact: 'Dean', email: 'dean@cept.example', followUp: '2026-12-15' } });
  assert.deepEqual([lead.status, lead.department, lead.fields.organisation, lead.form.length], ['lead', 'partnerships', 'CEPT University', 5]);
  await move(lead, 'signed', admin.token, 400);
  await move(lead, 'contacted');
  await move(lead, 'qualified');
  const edited = await call('PATCH', `/hq/v1/cases/${lead._id}`, { token: admin.token, body: { fields: { contact: 'Prof. Shah' } } });
  assert.deepEqual([edited.fields.contact, edited.fields.organisation], ['Prof. Shah', 'CEPT University']);

  // Releases and expenses are approved by someone other than whoever opened them.
  const release = await open({ type: 'release', title: 'HQ phase 5', fields: { version: 'hq-5', rollback: 'Redeploy the previous commit' } });
  await move(release, 'approved', admin.token, 403);
  await move(release, 'approved', boss.token);
  await call('POST', '/hq/v1/cases', { token: omar.token, body: { type: 'expense', title: 'Render', fields: { amount: 700, payee: 'Render', category: 'hosting' } }, status: 403 });
  const expense = await open({ type: 'expense', title: 'Domain name', fields: { amount: '1200', payee: 'Registrar', category: 'hosting' } });
  assert.equal(expense.fields.amount, 1200);
  await move(expense, 'approved', admin.token, 403);
  await move(expense, 'approved', boss.token);
  await move(expense, 'paid');

  // Each department's page carries its own figures, from real records; money figures only for finance.
  const department = (key, token = admin.token) => call('GET', `/hq/v1/departments/${key}`, { token });
  const figure = (page, key) => page.metrics.find((metric) => metric.key === key);
  assert.equal(figure(await department('finance'), 'expensesPaid30').value, 1200);
  assert.equal(figure(await department('partnerships'), 'pipeline').value, 1);
  assert.equal(typeof figure(await department('support'), 'supportFirstResponse').value, 'number');
  assert.equal(typeof figure(await department('trust'), 'reportResolution').value, 'number');
  assert.match(figure(await department('engineering'), 'changeFailure').unavailable, /No releases finished/);
  assert.equal('metrics' in (await department('finance', omar.token)), false);
  assert.ok((await department('product', omar.token)).metrics.length);
  assert.equal((await call('GET', '/hq/v1/overview', { token: admin.token })).metrics.some((metric) => metric.key === 'supportFirstResponse'), false);
});

test('records income in HQ and totals it beside paid expenses, by month, source and payer, keeping corrections on record', async () => {
  const { admin, omar } = people;
  const { default: AuditLog } = await import('../src/models/AuditLog.js');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const weekAgo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
  const entry = (fields) => ({ source: 'sponsorships', payer: 'Studio Nine', receivedOn: today, method: 'upi', ...fields });
  const record = (body, status) => call('POST', '/hq/v1/finance/income', { token: admin.token, body, ...(status && { status }) });

  // Only finance staff see or record money; others in HQ are refused.
  await call('GET', '/hq/v1/finance', { token: omar.token, status: 403 });
  await call('POST', '/hq/v1/finance/income', { token: omar.token, body: entry({ amount: 100 }), status: 403 });

  // Amounts are checked: more than zero, whole paise, not in the future, a known source.
  assert.equal((await record(entry({ amount: 0 }), 400)).message, 'Amount must be more than 0');
  assert.equal((await record(entry({ amount: 2_000_000_000 }), 400)).message, 'Amount must be at most 1000000000');
  assert.equal((await record(entry({ amount: 10.555 }), 400)).message, 'Use at most two decimal places');
  assert.equal((await record(entry({ amount: 500, receivedOn: '2999-01-01' }), 400)).message, "The date received can't be in the future");
  await record(entry({ amount: 500, source: 'lottery' }), 400);
  await record(entry({ amount: 500, receivedOn: '2026-13-40' }), 400);

  // Stored in paise, so totals are exact.
  const first = await record(entry({ amount: 25000.5, method: 'bank_transfer', reference: 'INV-001' }));
  assert.deepEqual([first.amount, first.sourceLabel, first.methodLabel, first.receivedOn, first.recordedBy.name], [2500050, 'Sponsorships', 'Bank transfer', today, admin.user.name]);
  await record(entry({ amount: 12000, source: 'partnerships', payer: 'CEPT University' }));
  await record(entry({ amount: 4999.5, payer: 'studio nine' }));
  const mistake = await record(entry({ amount: 99999, source: 'advertising', payer: 'Typo Co', method: 'cash' }));

  // A mistake is voided with a reason, never deleted: it stays listed, marked, and leaves the totals.
  await call('POST', `/hq/v1/finance/income/${mistake._id}/void`, { token: admin.token, body: { reason: 'x' }, status: 400 });
  const voided = await call('POST', `/hq/v1/finance/income/${mistake._id}/void`, { token: admin.token, body: { reason: 'Entered twice by mistake' } });
  assert.deepEqual([voided.voided.reason, voided.voided.by.name], ['Entered twice by mistake', admin.user.name]);
  await call('POST', `/hq/v1/finance/income/${mistake._id}/void`, { token: admin.token, body: { reason: 'Once more' }, status: 409 });
  assert.ok(await AuditLog.exists({ action: 'income.record', target: first._id }));
  assert.ok(await AuditLog.exists({ action: 'income.void', target: mistake._id }));

  const listed = await call('GET', '/hq/v1/finance/income', { token: admin.token });
  assert.equal(listed.items.length, 4);
  assert.equal(listed.items.find((item) => item._id === mistake._id).voided.reason, 'Entered twice by mistake');
  assert.equal((await call('GET', '/hq/v1/finance/income?source=sponsorships', { token: admin.token })).items.length, 2);

  // The week: ₹42,000 in from three entries, the ₹1,200 expense paid earlier out, by source and by payer.
  const week = await call('GET', `/hq/v1/finance?from=${weekAgo}&to=${today}`, { token: admin.token });
  assert.deepEqual(week.totals, { income: 4200000, expenses: 120000, net: 4080000, entries: 3, expenseEntries: 1 });
  assert.equal(week.granularity, 'month');
  assert.equal(week.periods.reduce((sum, period) => sum + period.income, 0), 4200000);
  assert.equal(week.periods.reduce((sum, period) => sum + period.expenses, 0), 120000);
  assert.deepEqual(week.sources.map(({ key, amount, entries }) => [key, amount, entries]), [['sponsorships', 3000000, 2], ['partnerships', 1200000, 1]]);
  assert.equal(week.sources[0].label, 'Sponsorships');
  assert.ok(Math.abs(week.sources[0].share - 3000000 / 4200000) < 1e-9);
  // One payer however its name was capitalised.
  assert.deepEqual(week.payers.map(({ name, amount, entries }) => [name, amount, entries]), [['studio nine', 3000000, 2], ['CEPT University', 1200000, 1]]);
  await call('GET', `/hq/v1/finance?from=${today}&to=${weekAgo}`, { token: admin.token, status: 400 });

  // All time spans years once older income is recorded, so it groups by India's financial years (April to March).
  await record(entry({ amount: 1000, source: 'grants', payer: 'Design Trust', receivedOn: '2023-05-10', method: 'bank_transfer' }));
  const all = await call('GET', '/hq/v1/finance', { token: admin.token });
  assert.deepEqual([all.from, all.to, all.granularity], ['2023-05-10', today, 'year']);
  assert.deepEqual([all.periods[0].label, all.periods[0].income], ['FY 2023–24', 100000]);
  assert.equal(all.allTime.income, 4300000);
  assert.equal(all.totals.income, 4300000);

  // The finance department's page counts the last 30 days' income, in rupees.
  const finance = await call('GET', '/hq/v1/departments/finance', { token: admin.token });
  assert.equal(finance.metrics.find((metric) => metric.key === 'income30').value, 42000);
});

test('keeps connections-only posts and profiles to connections, ranks a Top feed, and takes recommendations, collections and announcements', async () => {
  const { admin } = people;
  const [nia, pia, otto] = await Promise.all([join('niamh', 'Nia Shah', 'professional'), join('piali', 'Pia Das', 'student'), join('ottoman', 'Otto Lal', 'student')]);
  await call('POST', `/connections/${pia.user._id}`, { token: nia.token });
  await call('POST', `/connections/${nia.user._id}/accept`, { token: pia.token });

  // A connections-only post reaches connections and nobody else, and can't be reposted out of the circle.
  const close = await call('POST', '/posts', { token: nia.token, form: { text: 'Studio crit notes, just for you all', audience: 'connections' } });
  await call('GET', `/posts/${close._id}`, { token: pia.token });
  await call('GET', `/posts/${close._id}`, { token: otto.token, status: 404 });
  await call('POST', `/posts/${close._id}/like`, { token: otto.token, status: 404 });
  assert.equal((await call('GET', `/posts?author=${nia.user._id}`, { token: otto.token })).items.length, 0);
  assert.equal((await call('GET', `/posts?author=${nia.user._id}`, { token: pia.token })).items.length, 1);
  await call('POST', `/posts/${close._id}/repost`, { token: pia.token, body: {}, status: 400 });
  await call('POST', '/posts', { token: nia.token, form: { text: 'Mixed', audience: 'connections', firm: (await call('POST', '/firms', { token: nia.token, form: { name: 'Shah Studio' } }))._id }, status: 400 });

  // Top ranks by likes, comments and reposts over age, so a liked post rises above a newer quiet one.
  const liked = await call('POST', '/posts', { token: otto.token, form: { text: 'Hand-drawn section of the Barbican' } });
  const quiet = await call('POST', '/posts', { token: otto.token, form: { text: 'Lunch' } });
  for (const member of [nia, pia, admin]) await call('POST', `/posts/${liked._id}/like`, { token: member.token });
  const top = (await call('GET', '/posts?scope=top&limit=50', { token: pia.token })).items.map((post) => post._id);
  assert.ok(top.indexOf(liked._id) < top.indexOf(quiet._id));

  // A connections-only profile shows strangers only its name card.
  await call('PATCH', '/users/me', { token: nia.token, body: { bio: 'Housing architect', achievements: ['NASA trophy 2025, first prize'], interests: ['Housing', 'Brick'], profileVisibility: 'connections' } });
  const stranger = await call('GET', `/users/${nia.user.username}`, { token: otto.token });
  assert.deepEqual([stranger.limited, stranger.user.bio, stranger.user.name], [true, undefined, 'Nia Shah']);
  const friend = await call('GET', `/users/${nia.user.username}`, { token: pia.token });
  assert.deepEqual([friend.limited, friend.user.bio, friend.user.interests], [undefined, 'Housing architect', ['Housing', 'Brick']]);

  // Connections write recommendations; they show once the recipient approves.
  await call('POST', `/users/${nia.user._id}/recommendations`, { token: otto.token, body: { relationship: 'Classmate', text: 'Brilliant at housing design and model making.' }, status: 403 });
  const written = await call('POST', `/users/${nia.user._id}/recommendations`, { token: pia.token, body: { relationship: 'Studio partner', text: 'Nia led our housing studio with care and rigour.' } });
  assert.equal((await call('GET', `/users/${nia.user._id}/recommendations`, { token: otto.token })).items.length, 0);
  assert.equal((await call('GET', `/users/${nia.user._id}/recommendations`, { token: nia.token })).items[0].status, 'pending');
  await call('PATCH', `/recommendations/${written._id}`, { token: pia.token, body: { status: 'shown' }, status: 404 });
  await call('PATCH', `/recommendations/${written._id}`, { token: nia.token, body: { status: 'shown' } });
  assert.equal((await call('GET', `/users/${nia.user._id}/recommendations`, { token: otto.token })).items[0].author.username, pia.user.username);

  // Collections group saved posts, privately.
  const collection = await call('POST', '/collections', { token: pia.token, body: { name: 'Sections' } });
  assert.equal((await call('PUT', `/collections/${collection._id}/posts/${liked._id}`, { token: pia.token })).inCollection, true);
  assert.equal((await call('GET', `/posts?collection=${collection._id}`, { token: pia.token })).items[0]._id, liked._id);
  assert.equal((await call('GET', `/posts/${liked._id}`, { token: pia.token })).saved, true);
  await call('GET', `/posts?collection=${collection._id}`, { token: otto.token, status: 404 });
  await call('DELETE', `/collections/${collection._id}`, { token: pia.token });

  // Announcements reach every member as a banner and a notification, until they end.
  await call('POST', '/hq/v1/announcements', { token: admin.token, body: { title: 'Phishing', link: 'https://evil.example', until: new Date(Date.now() + 86_400_000) }, status: 400 });
  await call('POST', '/hq/v1/announcements', { token: otto.token, body: { title: 'Hi', until: new Date(Date.now() + 86_400_000) }, status: 403 });
  const news = await call('POST', '/hq/v1/announcements', { token: admin.token, body: { title: 'Communities are here', body: 'Start one for your topic.', link: '/communities', until: new Date(Date.now() + 86_400_000) } });
  assert.equal((await call('GET', '/announcements/current', { token: otto.token })).announcement.title, 'Communities are here');
  assert.ok((await call('GET', '/notifications', { token: otto.token })).items.some((item) => item.type === 'announcement'));
  await call('POST', `/hq/v1/announcements/${news._id}/end`, { token: admin.token });
  assert.equal((await call('GET', '/announcements/current', { token: otto.token })).announcement, null);
  await call('GET', '/api-that-does-not-exist', { status: 404 });
});

test('refuses forged sessions, injected operators, privilege escalation and other people’s records, and limits bursts', async () => {
  const { default: jwt } = await import('jsonwebtoken');
  const { _codeAt } = await import('../src/services/totp.js');
  const { admin, asha } = people;
  const quinn = await join('quintus', 'Quinn Rao', 'student');

  // Sessions: a token signed with another secret, or with no algorithm, is refused everywhere.
  const forged = jwt.sign({ id: admin.user._id, sid: 'x' }, 'not-the-secret');
  const unsigned = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ id: admin.user._id })).toString('base64url')}.`;
  for (const token of [forged, unsigned, 'garbage']) {
    await call('GET', '/hq/v1/me', { token, status: 401 });
    await call('GET', '/admin/users', { token, status: 401 });
  }

  // Input: query operators and unknown fields never reach the database.
  await call('POST', '/auth/login', { body: { email: { $ne: null }, password: { $ne: null } }, status: 400 });
  await call('POST', '/hq/v1/employees/invite', { token: admin.token, body: { email: { $gt: '' }, title: 'X', department: 'support', level: 'member' }, status: 400 });
  const injected = await call('POST', '/hq/v1/cases', { token: admin.token, body: { type: 'risk', title: 'Sneaky', fields: { likelihood: 'low', impact: 'low', $where: 'sleep(1000)' } }, status: 400 });
  assert.equal(injected.message, 'Those details are not part of this kind of case');

  // Escalation: a support employee can't flip switches, decide role approvals, change roles or edit employees.
  await call('PATCH', `/admin/users/${quinn.user._id}/role`, { token: admin.token, body: { role: 'support' } });
  const { secret } = await call('POST', '/auth/2fa/setup', { token: quinn.token });
  await call('POST', '/auth/2fa/enable', { token: quinn.token, body: { code: _codeAt(secret, Math.floor(Date.now() / 30_000)) } });
  const { employee } = await call('GET', '/hq/v1/me', { token: quinn.token });
  await call('PUT', '/hq/v1/flags/communities_paused', { token: quinn.token, body: { enabled: true }, status: 403 });
  await call('PATCH', `/admin/users/${asha.user._id}/role`, { token: quinn.token, body: { role: 'moderator' }, status: 403 });
  await call('PATCH', `/hq/v1/employees/${employee._id}`, { token: quinn.token, body: { permissions: ['employees:manage'] }, status: 403 });
  await call('GET', '/hq/v1/engineering', { token: quinn.token, status: 403 });
  await call('GET', '/hq/v1/overview', { token: quinn.token, status: 403 });
  const { items: approvals } = await call('GET', '/hq/v1/approvals', { token: quinn.token });
  assert.equal(approvals.some((item) => item.canDecide), false);

  // Records: other members' collections and recommendations, and finance details, stay out of reach.
  const own = await call('POST', '/collections', { token: asha.token, body: { name: 'Private' } });
  await call('DELETE', `/collections/${own._id}`, { token: quinn.token, status: 404 });
  await call('PUT', `/collections/${own._id}/posts/${own._id}`, { token: quinn.token, status: 404 });
  const directory = await call('GET', '/hq/v1/employees?limit=50', { token: quinn.token });
  assert.equal(JSON.stringify(directory).includes('@test.arcella'), false, 'the directory never shows sign-in emails');
  assert.equal('metrics' in (await call('GET', '/hq/v1/departments/finance', { token: quinn.token })), false);

  // Bursts: more than 60 writes a minute from one account are refused for a while.
  const target = (await call('POST', '/posts', { token: admin.token, form: { text: 'Rate limit target' } }))._id;
  const answers = [];
  for (let attempt = 0; attempt < 62; attempt += 1) answers.push((await fetch(`${base}/reports`, { method: 'POST', headers: { Cookie: `arcella_csrf=${CSRF}; ${quinn.token}`, 'X-CSRF-Token': CSRF, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'post', target, reason: 'spam' }) })).status);
  assert.ok(answers.includes(429), 'a burst of writes is limited');
});

test('keeps sessions in HttpOnly cookies, refuses changes without the CSRF header, and never accepts tokens from scripts', async () => {
  const csrfCookie = `arcella_csrf=${CSRF}`;
  const ivy = await join('ivycookie', 'Ivy Cookie', 'student');
  const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: csrfCookie, 'X-CSRF-Token': CSRF }, body: JSON.stringify({ identifier: ivy.user.username, password: 'password123' }) });
  assert.equal(login.status, 200);
  const body = await login.json();
  assert.equal('token' in body, false, 'no token in the response body');
  const cookie = login.headers.getSetCookie().find((line) => line.startsWith('arcella_at='));
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  const session = cookie.split(';')[0];

  // The cookie is sealed: it shows no member or device ids, and a changed one is refused.
  const { default: jwt } = await import('jsonwebtoken');
  const sealed = decodeURIComponent(session.slice('arcella_at='.length));
  assert.match(sealed, /^s1\.[A-Za-z0-9_-]+$/);
  assert.equal(jwt.decode(sealed), null);
  assert.equal(Buffer.from(sealed.slice(3), 'base64url').toString('latin1').includes(String(ivy.user._id)), false);
  const changed = `arcella_at=${sealed.slice(0, -3)}${sealed.endsWith('AAA') ? 'BBB' : 'AAA'}`;
  assert.equal((await fetch(`${base}/auth/me`, { headers: { Cookie: changed } })).status, 401);
  // So is the real-time ticket.
  const socketTicket = (await call('GET', '/auth/socket-ticket', { token: session })).ticket;
  assert.match(socketTicket, /^s1\./);
  assert.equal(jwt.decode(socketTicket), null);

  // Changes need the CSRF header matching the cookie; reads don't.
  await call('GET', '/auth/me', { token: session });
  const post = (headers) => fetch(`${base}/posts`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ text: 'Forged' }) });
  assert.equal((await post({ Cookie: `${csrfCookie}; ${session}` })).status, 403);
  const guessed = await post({ Cookie: `${csrfCookie}; ${session}`, 'X-CSRF-Token': 'guessed-token-0123456789abcdefghijkl' });
  // The code tells the app to fetch the current token and retry; nothing else about the check is given away.
  assert.deepEqual([guessed.status, await guessed.json()], [403, { message: 'This page is out of date. Please reload it and try again.', code: 'csrf' }]);
  assert.equal((await post({ Cookie: `${csrfCookie}; ${session}`, 'X-CSRF-Token': CSRF })).status, 201);
  // A fresh browser gets a CSRF cookie from its first read.
  const fresh = await fetch(`${base}/auth/csrf`);
  const handedOut = fresh.headers.getSetCookie().find((line) => line.startsWith('arcella_csrf=') && !/HttpOnly/i.test(line));
  assert.ok(handedOut);
  // The answer carries the same token (for the Android app, which can't read the API's cookies), and an existing one is kept.
  assert.equal((await fresh.json()).token, handedOut.split(';')[0].slice('arcella_csrf='.length));
  assert.equal((await (await fetch(`${base}/auth/csrf`, { headers: { Cookie: csrfCookie } })).json()).token, CSRF);

  // Tokens are only read from the HttpOnly cookie: an Authorization header gets nowhere, and a socket ticket isn't a session.
  const raw = session.slice('arcella_at='.length);
  assert.equal((await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${raw}` } })).status, 401);
  const { ticket } = await call('GET', '/auth/socket-ticket', { token: session });
  await call('GET', '/auth/me', { token: ticket, status: 401 });

  // Signing out clears the cookie and ends the session; signing out everywhere ends the others too.
  const other = (await call('POST', '/auth/login', { body: { identifier: 'ivycookie@test.arcella', password: 'password123' } })).token;
  const out = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { Cookie: `${csrfCookie}; ${session}`, 'X-CSRF-Token': CSRF } });
  assert.ok(out.headers.getSetCookie().some((line) => line.startsWith('arcella_at=;')));
  await call('GET', '/auth/me', { token: session, status: 401 });
  await call('POST', '/auth/logout-all', { token: other });
  await call('GET', '/auth/me', { token: other, status: 401 });
  await call('POST', '/auth/refresh', { status: 401 });
});

test('searches people, projects, jobs, firms, communities and questions in one go', async () => {
  const result = await call('GET', '/search?q=bilal', { token: people.asha.token });
  assert.equal(result.people[0].name, 'Bilal Khan');
  assert.deepEqual(Object.keys(result), ['people', 'projects', 'jobs', 'firms', 'communities', 'questions']);
});

test('exports a member’s own data as a file, without secrets', async () => {
  const post = await call('POST', '/posts', { token: tokenOf('asha'), body: { text: 'Site visit notes' } });
  await call('POST', `/posts/${post._id}/like`, { token: tokenOf('bilal') });
  const res = await fetch(`${base}/users/me/export`, { headers: { Cookie: tokenOf('asha') } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="arcella-data-.+\.json"$/);
  const raw = await res.text();
  const data = JSON.parse(raw);
  assert.equal(data.account.email, 'asha@test.arcella');
  assert.ok(data.posts.length >= 1 && data.messages.length >= 1);
  assert.ok(data.messages.every((message) => typeof message.from.username === 'string'));
  assert.ok(!raw.includes('"password"') && !raw.includes('$argon2') && !raw.includes('p256dh'), 'no password hashes or push keys');
  // Who liked a post is other people's data: the export carries the count only.
  assert.equal(data.posts.find((item) => item._id === post._id).likes, 1);
  assert.ok(data.posts.every((item) => typeof item.likes === 'number' && typeof item.saves === 'number'));
  assert.deepEqual(data.account.blocked, []);
  await call('GET', '/users/me/export', { status: 401 });
});

test('deletes an account with everything it created', async () => {
  const { chitra, bilal } = people;
  await call('POST', `/connections/${bilal.user._id}`, { token: chitra.token });
  await call('POST', `/connections/${chitra.user._id}/accept`, { token: bilal.token });
  await call('POST', '/posts', { token: chitra.token, body: { text: 'Goodbye post' } });
  await call('DELETE', '/users/me', { token: chitra.token, body: { password: 'wrong-password' }, status: 400 });
  await call('DELETE', '/users/me', { token: chitra.token, body: { password: 'password123' } });
  await call('GET', '/auth/me', { token: chitra.token, status: 401 });
  const feed = await call('GET', '/posts', { token: bilal.token });
  assert.equal(feed.items.some((post) => post.text === 'Goodbye post'), false);
  assert.equal((await call('GET', '/auth/me', { token: bilal.token })).user.connectionsCount, 1);
});
