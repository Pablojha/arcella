// Calls to the auth service over HTTPS with its own certificate (AUTH_SERVICE_CA): only that certificate is trusted.
// Makes throwaway certificates with openssl (skipped where openssl isn't installed): `npm test`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const SECRET = 'tls-test-internal-secret-0123456789abcdef';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcella-tls-'));

/** A self-signed certificate for 127.0.0.1, as the service's own would be for its server's address. */
function certificate(name) {
  const key = path.join(dir, `${name}.key`);
  const cert = path.join(dir, `${name}.crt`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=arcella-auth-test', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  return { key: fs.readFileSync(key, 'utf8'), cert: fs.readFileSync(cert, 'utf8') };
}

let pinned;
let other;
try {
  pinned = certificate('pinned');
  other = certificate('other');
} catch {
  // No openssl: nothing to test with.
}

/** A stand-in service that checks signatures and answers the key list. */
function standIn({ key, cert }) {
  return https.createServer({ key, cert }, (req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const expected = crypto.createHmac('sha256', SECRET).update(`${req.headers['x-arcella-timestamp']}\n${req.method}\n${req.url}\n${crypto.createHash('sha256').update(raw).digest('hex')}`).digest('hex');
      res.writeHead(req.headers['x-arcella-signature'] === expected ? 200 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.headers['x-arcella-signature'] === expected ? { keys: [], echo: raw ? JSON.parse(raw) : null } : { message: 'Not allowed' }));
    });
  });
}

const servers = [];
async function listen(credentials) {
  const server = standIn(credentials);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `https://127.0.0.1:${server.address().port}`;
}

after(() => {
  for (const server of servers) server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('trusts only the pinned certificate for calls to the auth service', { skip: !pinned && 'openssl is not installed' }, async () => {
  const good = await listen(pinned);
  const impostor = await listen(other);
  Object.assign(process.env, {
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/arcella_tls_unused',
    CLIENT_URL: 'http://localhost:5173',
    AUTH_SERVICE_URL: good,
    INTERNAL_AUTH_SECRET: SECRET,
    // As hosts store it: one line, with the newlines written as \n.
    AUTH_SERVICE_CA: pinned.cert.trim().replaceAll('\n', '\\n'),
  });
  const { env } = await import('../src/config/env.js');
  const { authService } = await import('../src/services/authService.js');

  // The real service, with its own certificate: signed calls and bodies arrive intact.
  assert.deepEqual(await authService.post('/login', { identifier: 'ivy', password: 'é-unicode' }), { keys: [], echo: { identifier: 'ivy', password: 'é-unicode' } });
  assert.deepEqual((await authService.get('/keys')).keys, []);

  // Another server at the same kind of address, with a different certificate, is refused without sending anything.
  env.authServiceUrl = impostor;
  await assert.rejects(authService.get('/keys'), (error) => error.status === 503);
  env.authServiceUrl = good;
});
