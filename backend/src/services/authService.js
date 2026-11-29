import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ApiError } from '../utils/errors.js';

/**
 * The client for the Spring Boot auth service (backend-springboot), which owns passwords, sessions, two-factor and
 * Google sign-in when AUTH_SERVICE_URL is set.
 *
 * - Every call is signed: HMAC-SHA256 under INTERNAL_AUTH_SECRET of the time, method, path and body hash, so nothing
 *   else can call the service and a captured call can't be replayed or altered.
 * - Calls go over HTTPS in production. With AUTH_SERVICE_CA set, only that certificate is trusted, so the service can
 *   use its own certificate without a domain name.
 * - Calls time out after 5 seconds. If the service is down or answers something unexpected, members get a plain
 *   "try again" and the details go to the log only.
 * - Access tokens are checked here with the service's public key (fetched once, and again for a new key id), so
 *   ordinary requests never call the service.
 */
const TIMEOUT_MS = 5000;
const pinned = env.authServiceCa ? new https.Agent({ ca: env.authServiceCa, keepAlive: true }) : undefined;

/** One request to the service: { status, text }. */
function send(method, url, headers, raw) {
  const target = new URL(url);
  const secure = target.protocol === 'https:';
  return new Promise((resolve, reject) => {
    const request = (secure ? https : http).request(target, { method, headers, agent: secure ? pinned : undefined, signal: AbortSignal.timeout(TIMEOUT_MS) }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (text += chunk));
      response.on('end', () => resolve({ status: response.statusCode, text }));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end(raw || undefined);
  });
}
const UNAVAILABLE = 'Sign-in is unavailable for a moment. Please try again shortly.';

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

async function call(method, path, body, requestId) {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const timestamp = String(Date.now());
  const signature = crypto.createHmac('sha256', env.internalAuthSecret).update(`${timestamp}\n${method}\n${path}\n${sha256(raw)}`).digest('hex');
  let response;
  try {
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(raw), 'X-Arcella-Timestamp': timestamp, 'X-Arcella-Signature': signature, ...(requestId && { 'X-Request-Id': requestId }) };
    response = await send(method, env.authServiceUrl + path, headers, raw);
  } catch (error) {
    // `untrusted` means the service showed a certificate other than AUTH_SERVICE_CA (or none a public authority signed).
    const reason = error.name === 'TimeoutError' || error.name === 'AbortError' ? 'timeout' : /CERT|SELF_SIGNED|ALTNAME|UNABLE_TO_VERIFY/.test(error.code ?? '') ? 'untrusted' : 'unreachable';
    console.error(JSON.stringify({ level: 'error', service: 'arcella-api', category: 'auth_service', requestId, message: reason }));
    throw new ApiError(503, UNAVAILABLE);
  }
  let data = null;
  try {
    data = JSON.parse(response.text);
  } catch {
    // An unreadable answer is handled below.
  }
  response.ok = response.status >= 200 && response.status < 300;
  if (response.ok && data) return data;
  // A server error, an unreadable answer, or the service refusing Node's own signature (a configuration problem).
  const misconfigured = [401, 403].includes(response.status) && data?.message === 'Not allowed';
  if (response.status >= 500 || !data?.message || misconfigured) {
    console.error(JSON.stringify({ level: 'error', service: 'arcella-api', category: 'auth_service', requestId, status: response.status }));
    throw new ApiError(503, UNAVAILABLE);
  }
  throw Object.assign(new ApiError(response.status, data.message), { code: data.code });
}

/** POST/GET/DELETE to the service, with the member's request id for tracing. */
export const authService = {
  post: (path, body, req) => call('POST', `/internal/auth${path}`, body ?? {}, req?.id),
  get: (path, req) => call('GET', `/internal/auth${path}`, undefined, req?.id),
  delete: (path, req) => call('DELETE', `/internal/auth${path}`, undefined, req?.id),
};

// The service's public keys by key id, for checking access tokens.
let keys = new Map();
let fetchedAt = 0;

async function keyFor(kid) {
  if (!keys.has(kid) && Date.now() - fetchedAt > 60_000) {
    const { keys: list } = await authService.get('/keys');
    keys = new Map(list.map((jwk) => [jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })]));
    fetchedAt = Date.now();
  }
  return keys.get(kid);
}

/** The member and device in a valid access token from the service ({ id, sid, iat }); throws for anything else. */
export async function verifyAccessToken(token) {
  const { header } = jwt.decode(token, { complete: true }) ?? {};
  const key = header?.kid && (await keyFor(header.kid));
  if (!key) throw new Error('unknown key');
  const payload = jwt.verify(token, key, { algorithms: ['RS256'], issuer: env.jwtIssuer, audience: env.jwtAudience });
  return { id: payload.sub, sid: payload.sid, iat: payload.iat };
}
