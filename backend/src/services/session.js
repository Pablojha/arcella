import { env } from '../config/env.js';
import { seal } from './sealed.js';

/**
 * Session cookies. The browser never sees a token: the access token and refresh token are HttpOnly (JavaScript can't
 * read them, so an injected script can't steal them), Secure in production, and SameSite so other sites can't send
 * them. The refresh token is only sent to /api/auth. The readable CSRF cookie is the other half of the double-submit
 * check in middleware/csrf.js.
 */
export const COOKIES = { access: 'arcella_at', refresh: 'arcella_rt', csrf: 'arcella_csrf' };

const REFRESH_PATH = '/api/auth';
const base = { secure: env.isProd, sameSite: 'lax', path: '/' };

/** The request's cookies as an object (Express doesn't parse them itself). */
export function cookiesOf(req) {
  const pairs = (req.headers.cookie ?? '').split(';').map((pair) => pair.trim()).filter(Boolean);
  return Object.fromEntries(
    pairs.map((pair) => {
      const at = pair.indexOf('=');
      return [pair.slice(0, at), decodeURIComponent(pair.slice(at + 1))];
    }),
  );
}

/**
 * Sets the session cookies; without a refresh token (Node's own sign-in) the access cookie lasts the whole session.
 * The access token is sealed (services/sealed.js), so the cookie shows no member or device ids.
 */
export function setSession(res, { accessToken, accessExpiresAt, refreshToken, refreshExpiresAt }) {
  res.cookie(COOKIES.access, seal(accessToken), { ...base, httpOnly: true, expires: new Date(accessExpiresAt) });
  if (refreshToken) res.cookie(COOKIES.refresh, refreshToken, { ...base, httpOnly: true, sameSite: 'strict', path: REFRESH_PATH, expires: new Date(refreshExpiresAt) });
}

export function clearSession(res) {
  res.clearCookie(COOKIES.access, { ...base, httpOnly: true });
  res.clearCookie(COOKIES.refresh, { ...base, httpOnly: true, sameSite: 'strict', path: REFRESH_PATH });
}

export const setCsrfCookie = (res, token) => res.cookie(COOKIES.csrf, token, base);

/** The browser and address shown in the device list and sign-in history. */
export const clientOf = (req) => ({ ip: req.ip, agent: req.get('user-agent')?.slice(0, 300) });
