import crypto from 'node:crypto';
import { ApiError } from '../utils/errors.js';
import { COOKIES, cookiesOf, setCsrfCookie } from '../services/session.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF protection by double submit: every browser gets a random `arcella_csrf` cookie, which the app reads and sends
 * back as the `X-CSRF-Token` header on every request that changes something. Another site can make a browser send
 * Arcella's cookies, but can't read them, so it can't produce the matching header. SameSite cookies are a second line
 * of defence. Requests that only read (GET) need no token; the first one hands out the cookie.
 */
export function csrf(req, res, next) {
  let token = cookiesOf(req)[COOKIES.csrf];
  if (!token) {
    token = crypto.randomBytes(24).toString('base64url');
    setCsrfCookie(res, token);
  }
  if (SAFE.has(req.method)) return next();
  const sent = req.get('x-csrf-token') ?? '';
  if (sent.length !== token.length || !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(token))) {
    throw new ApiError(403, 'This page is out of date. Please reload it and try again.');
  }
  next();
}
