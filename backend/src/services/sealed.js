import crypto from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Seals the tokens a browser holds (the session cookie and the short sign-in tickets) so they are opaque: anyone who
 * looks at them, in the browser's tools or a log, sees random characters, not member or device ids. AES-256-GCM with a
 * key derived from JWT_SECRET; changing a single character makes a sealed value unreadable.
 */
const PREFIX = 's1.';
let key;
const keyOf = () => (key ??= Buffer.from(crypto.hkdfSync('sha256', env.jwtSecret, 'arcella', 'sealed browser tokens', 32)));

export function seal(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyOf(), iv);
  const text = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64url');
}

/**
 * The token inside a sealed value, or null if it was changed. A value from before sealing (a plain token, which the
 * session check verifies as before) is returned as it is, so nobody is signed out when sealing starts.
 */
export function unseal(value) {
  if (typeof value !== 'string') return null;
  if (!value.startsWith(PREFIX)) return value;
  try {
    const raw = Buffer.from(value.slice(PREFIX.length), 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyOf(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
