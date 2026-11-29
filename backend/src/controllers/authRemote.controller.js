import PushSubscription from '../models/PushSubscription.js';
import User from '../models/User.js';
import { env } from '../config/env.js';
import { authService } from '../services/authService.js';
import { disconnectDevices } from '../services/realtime.js';
import { seal, unseal } from '../services/sealed.js';
import { newDeviceNotice } from '../services/security.js';
import { sendSession } from '../services/signin.js';
import { COOKIES, clearSession, clientOf, cookiesOf, setSession } from '../services/session.js';
import { assertOff } from '../services/flags.js';
import { ApiError } from '../utils/errors.js';

/**
 * Sign-in when the Spring Boot auth service runs it (AUTH_SERVICE_URL set). Node is the browser's only entry point
 * (the Backend-for-Frontend): it forwards each step with the member's browser details, turns the service's sessions
 * into HttpOnly cookies, and handles what belongs to the app (notices, live connections, push subscriptions). It
 * never sees or checks a password hash. Member ids sent to the service always come from the verified session.
 */
const client = clientOf;
const site = () => env.clientUrls[0];

/** A sign-in step's answer: a session (cookies), or the code or two-factor step the app shows next. */
async function answer(req, res, result, status = 200) {
  if (result.session) return sendSession(req, res, result.session, status);
  // The two-factor ticket goes to the browser sealed, so it shows no ids (services/sealed.js).
  res.status(status).json(result.ticket ? { ...result, ticket: seal(result.ticket) } : result);
}

export async function register(req, res) {
  await assertOff('signups_paused', 'New sign-ups are paused for a short while. Please try again later.');
  await answer(req, res, await authService.post('/register', { ...req.body, client: client(req) }, req), 201);
}

export async function login(req, res) {
  const { identifier, email, password } = req.body;
  await answer(req, res, await authService.post('/login', { identifier: identifier ?? email, password, client: client(req) }, req));
}

export const twoFactorLogin = async (req, res) => answer(req, res, await authService.post('/2fa/login', { ...req.body, ticket: unseal(req.body.ticket) ?? '', client: client(req) }, req));

export const verifyEmail = async (req, res) => answer(req, res, await authService.post('/verify-email', { ...req.body, client: client(req) }, req));

export const resendSignupCode = async (req, res) => res.json(await authService.post('/resend-code', req.body, req));

export const forgotPassword = async (req, res) => res.json(await authService.post('/forgot', req.body, req));

/** A reset signs out every device, so their pushes stop too. */
export async function resetPassword(req, res) {
  const result = await authService.post('/reset', { ...req.body, client: client(req) }, req);
  if (result.session) await PushSubscription.deleteMany({ user: result.session.userId });
  await answer(req, res, result);
}

/** Swaps the refresh cookie for new tokens; anything wrong signs the browser out. */
export async function refresh(req, res) {
  const token = cookiesOf(req)[COOKIES.refresh];
  if (!token) throw new ApiError(401, 'Your session has expired, please log in again');
  try {
    setSession(res, await authService.post('/refresh', { refreshToken: token, client: client(req) }, req));
  } catch (error) {
    if (error.status === 401) clearSession(res);
    throw error;
  }
  res.json({ ok: true });
}

export async function changePassword(req, res) {
  const { current, password } = req.body;
  const session = await authService.post(`/users/${req.user._id}/password`, { sid: req.user.$locals.device, current, password, client: client(req) }, req);
  // As before: a new password stops pushes to every device until each one subscribes again.
  await PushSubscription.deleteMany({ user: req.user._id });
  setSession(res, session);
  disconnectDevices(session.signedOut, req.user._id);
  res.json({ ok: true });
}

export async function logout(req, res) {
  const { signedOut } = await authService.post('/logout', { refreshToken: cookiesOf(req)[COOKIES.refresh], sid: req.user.$locals.device }, req);
  disconnectDevices(signedOut);
  clearSession(res);
  res.json({ ok: true });
}

/** Signs out everywhere, this browser included. */
export async function logoutAll(req, res) {
  const { signedOut } = await authService.post(`/users/${req.user._id}/sessions/end-others`, {}, req);
  disconnectDevices(signedOut, req.user._id);
  clearSession(res);
  res.json({ ok: true });
}

export async function devices(req, res) {
  const items = await authService.get(`/users/${req.user._id}/sessions`, req);
  res.json({ items: items.map((device) => ({ ...device, _id: device.id, current: device.id === String(req.user.$locals.device) })) });
}

export async function removeDevice(req, res) {
  await authService.delete(`/users/${req.user._id}/sessions/${encodeURIComponent(req.params.id)}`, req);
  disconnectDevices([req.params.id]);
  res.json({ ok: true });
}

export async function signOutOthers(req, res) {
  const { signedOut } = await authService.post(`/users/${req.user._id}/sessions/end-others`, { sid: req.user.$locals.device }, req);
  disconnectDevices(signedOut, req.user._id);
  res.json({ ok: true });
}

export async function history(req, res) {
  res.json({ items: (await authService.get(`/users/${req.user._id}/history`, req)).map((event) => ({ ...event, _id: event.id })) });
}

export const setupTwoFactor = async (req, res) => res.json(await authService.post(`/users/${req.user._id}/2fa/setup`, {}, req));

export const enableTwoFactor = async (req, res) => res.json(await authService.post(`/users/${req.user._id}/2fa/enable`, req.body, req));

export const disableTwoFactor = async (req, res) => res.json(await authService.post(`/users/${req.user._id}/2fa/disable`, req.body, req));

/**
 * Starts Google sign-in (`intent` login or signup) or connecting Google to the signed-in account (`link`), by
 * sending the browser to Google. Where to come back to must be a path inside Arcella (checked by the service too).
 */
export async function googleStart(req, res) {
  const { intent, terms, next } = req.query;
  if (intent === 'link' && !req.user) return res.redirect(`${site()}/login`);
  try {
    const { url } = await authService.post('/google/start', { intent, userId: intent === 'link' ? String(req.user._id) : undefined, acceptTerms: terms === '1', next }, req);
    res.redirect(url);
  } catch (error) {
    res.redirect(`${site()}/login?google=${error.code ?? 'unavailable'}`);
  }
}

/** Where Google sends the browser back. Every outcome ends on an Arcella page, with the reason for any failure. */
export async function googleCallback(req, res) {
  const { code, state, error } = req.query;
  if (error || !code || !state) return res.redirect(`${site()}/login?google=${error === 'access_denied' ? 'cancelled' : 'failed'}`);
  try {
    const outcome = await authService.post('/google/callback', { code, state, client: client(req) }, req);
    if (outcome.linked) return res.redirect(`${site()}/settings?section=security&google=connected`);
    const { session } = outcome.result;
    setSession(res, session);
    if (session.newDevice) await newDeviceNotice(await User.findById(session.userId), client(req).agent);
    res.redirect(`${site()}${outcome.next ?? '/'}`);
  } catch (failure) {
    const page = failure.code === 'no_account' ? 'register' : failure.code === 'google_in_use' ? 'settings' : 'login';
    res.redirect(`${site()}/${page}?google=${failure.code ?? 'failed'}`);
  }
}

export async function googleUnlink(req, res) {
  res.json(await authService.delete(`/users/${req.user._id}/google`, req));
}

/** Account deletion and similar actions confirm the password with the service. */
export const confirmPassword = (user, password, req) => authService.post(`/users/${user._id}/confirm-password`, { password }, req);

