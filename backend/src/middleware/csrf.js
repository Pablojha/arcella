import crypto from 'node:crypto';
import { ApiError } from '../utils/errors.js';
import { COOKIES, cookiesOf, setCsrfCookie } from '../services/session.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF protection by double submit: every browser gets a random `arcella_csrf` cookie, which the app reads and sends
 * back as the `X-CSRF-Token` header on every request that changes something. Another site can make a browser send
 * Arcella's cookies, but can't read them, so it can't produce the matching header. SameSite cookies are a second line
 * of defence. Requests that only read (GET) need no token; the first one hands out the cookie.
 *
 * GET /api/auth/csrf also returns the token in its body, for the Android app, whose pages can't read cookies set by
 * the API's own address. Other sites can't read that answer (CORS), so this doesn't weaken the check.
 */
export function csrf(req, res, next) {
  let token = cookiesOf(req)[COOKIES.csrf];
  if (!token) {
    token = crypto.randomBytes(24).toString('base64url');
    setCsrfCookie(res, token);
  }
  res.locals.csrfToken = token;
  if (SAFE.has(req.method)) return next();
  const sent = req.get('x-csrf-token') ?? '';
  if (sent.length !== token.length || !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(token))) {
    // The code lets the app fetch the current token and try once more instead of showing this.
    throw Object.assign(new ApiError(403, 'This page is out of date. Please reload it and try again.'), { code: 'csrf' });
  }
  next();
}
