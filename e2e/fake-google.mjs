// A stand-in for Google's sign-in, for browser tests only: `node fake-google.mjs` (port 5300 or FAKE_GOOGLE_PORT).
// /authorize shows an account chooser and returns to Arcella with a code; /token checks the client secret and the
// PKCE verifier and answers with an ID token signed by /jwks's key, exactly the checks the auth service makes on
// Google's real answers. Never point a real deployment at this.
import crypto from 'node:crypto';
import http from 'node:http';

const PORT = Number(process.env.FAKE_GOOGLE_PORT) || 5300;
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'e2e-client.apps.googleusercontent.com';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || 'e2e-client-secret';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'fake-google-key';
const codes = new Map();

const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
function idToken(claims) {
  const unsigned = `${b64({ alg: 'RS256', kid: KID, typ: 'JWT' })}.${b64(claims)}`;
  return `${unsigned}.${crypto.sign('sha256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
}
const escape = (text) => String(text).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

http
  .createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname === '/jwks') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] }));
    }
    if (url.pathname === '/authorize') {
      const params = Object.fromEntries(url.searchParams);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html lang="en"><title>Choose an account</title><main><h1>Choose an account</h1>
        <form method="post" action="/approve">${Object.entries(params).map(([key, value]) => `<input type="hidden" name="${escape(key)}" value="${escape(value)}">`).join('')}
        <label>Email <input name="email" type="email" required></label> <label>Name <input name="name" value="Gita Google"></label>
        <button>Continue</button></form>
        <form method="get" action="${escape(params.redirect_uri)}"><input type="hidden" name="error" value="access_denied"><button>Cancel</button></form></main></html>`);
    }
    if (url.pathname === '/approve' || url.pathname === '/token') {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      return req.on('end', () => {
        const form = Object.fromEntries(new URLSearchParams(raw));
        if (url.pathname === '/approve') {
          const code = crypto.randomBytes(16).toString('hex');
          codes.set(code, form);
          res.writeHead(302, { location: `${form.redirect_uri}?code=${code}&state=${encodeURIComponent(form.state)}` });
          return res.end();
        }
        const approved = codes.get(form.code);
        codes.delete(form.code);
        const challenge = form.code_verifier && crypto.createHash('sha256').update(form.code_verifier).digest('base64url');
        if (!approved || form.client_secret !== CLIENT_SECRET || challenge !== approved.code_challenge) {
          res.writeHead(400, { 'content-type': 'application/json' });
          return res.end('{"error":"invalid_grant"}');
        }
        const now = Math.floor(Date.now() / 1000);
        const claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, azp: CLIENT_ID, sub: crypto.createHash('sha256').update(approved.email).digest('hex').slice(0, 21), email: approved.email, email_verified: true, name: approved.name, nonce: approved.nonce, iat: now, exp: now + 300 };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id_token: idToken(claims), token_type: 'Bearer', expires_in: 300 }));
      });
    }
    res.writeHead(404).end();
  })
  .listen(PORT, () => console.log(`fake Google on http://localhost:${PORT}`));
