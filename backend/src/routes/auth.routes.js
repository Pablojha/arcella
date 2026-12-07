import { Router } from 'express';
import { USER_TYPES } from '../config/constants.js';
import * as local from '../controllers/auth.controller.js';
import * as remote from '../controllers/authRemote.controller.js';
import { env } from '../config/env.js';
import { auth, optionalAuth, signSocketTicket } from '../middleware/auth.js';
import { authLimiter, refreshLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { email, required, z } from '../utils/zod.js';

const password = z.string().min(8).max(100);
const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your email');

const registerSchema = z.object({
  name: required(60, 2),
  email,
  password,
  type: z.enum(USER_TYPES),
  username: z.string().trim().regex(/^[a-zA-Z0-9_-]{3,30}$/, 'A username is 3 to 30 letters, numbers, - or _').optional(),
  acceptTerms: z.unknown().refine((value) => value === true, 'Please accept the Terms of Use and Privacy Policy'),
});
// `identifier` is an email or a username; `email` is still accepted from older app versions.
const loginSchema = z.object({ identifier: z.string().trim().min(1).max(200).optional(), email: email.optional(), password: z.string().min(1).max(100) }).refine((body) => body.identifier || body.email, 'Enter your email or username');
const verifySchema = z.object({ email, code });
const resetSchema = z.object({ email, code, password });
// `current` may be empty for members who joined with Google and are setting their first password.
const changeSchema = z.object({ current: z.string().max(100).optional(), password });
// An authenticator code (6 digits) or a recovery code (xxxx-xxxx).
const secondFactor = z.string().trim().regex(/^(\d{6}|[0-9a-f]{4}-[0-9a-f]{4})$/i, 'Enter the 6-digit code from your app, or a recovery code');
// Sealed tickets are longer than the token inside them.
const twoFactorLoginSchema = z.object({ ticket: z.string().min(1).max(2000), code: secondFactor });
const enableSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your app') });
const disableSchema = z.object({ password: z.string().min(1).max(100), code: secondFactor });
const googleSchema = z.object({ intent: z.enum(['login', 'signup', 'link']), terms: z.enum(['0', '1']).optional(), next: z.string().max(200).optional() });

// The Spring Boot auth service runs sign-in whenever it is available (AUTH_SERVICE_URL, or the service started beside
// this API, services/embeddedAuth.js); otherwise Node's own sign-in does. Decided per request, not when this file
// loads, so the order the server starts things in can't pick the wrong one.
const STEPS = ['register', 'login', 'verifyEmail', 'resendSignupCode', 'forgotPassword', 'resetPassword', 'refresh', 'changePassword', 'twoFactorLogin', 'setupTwoFactor', 'enableTwoFactor', 'disableTwoFactor', 'logout', 'logoutAll', 'devices', 'signOutOthers', 'removeDevice', 'history'];
const ctrl = Object.fromEntries(STEPS.map((step) => [step, (req, res, next) => (env.authServiceUrl ? remote : local)[step](req, res, next)]));
// Google sign-in exists only with the service.
const serviceOnly = (req, res, next) => (env.authServiceUrl ? next() : res.status(404).json({ message: 'Not found' }));

const router = Router();

// Hands out the CSRF cookie (middleware/csrf.js) before the app's first sign-in attempt, and its value for the app.
router.get('/csrf', (req, res) => res.json({ ok: true, token: res.locals.csrfToken }));
// What the sign-in screens offer.
router.get('/options', (req, res) => res.json({ google: Boolean(env.authServiceUrl && env.googleSignIn), refresh: Boolean(env.authServiceUrl) }));
router.post('/register', authLimiter, validate(registerSchema), ctrl.register);
router.post('/login', authLimiter, validate(loginSchema), ctrl.login);
router.post('/verify-email', authLimiter, validate(verifySchema), ctrl.verifyEmail);
router.post('/resend-code', authLimiter, validate(z.object({ email })), ctrl.resendSignupCode);
router.post('/forgot', authLimiter, validate(z.object({ email })), ctrl.forgotPassword);
router.post('/reset', authLimiter, validate(resetSchema), ctrl.resetPassword);
router.post('/refresh', refreshLimiter, ctrl.refresh);
router.get('/me', auth, local.me);
router.get('/socket-ticket', auth, (req, res) => res.json({ ticket: signSocketTicket(req.user, req.user.$locals.device) }));
router.patch('/password', auth, authLimiter, validate(changeSchema), ctrl.changePassword);
router.post('/2fa/login', authLimiter, validate(twoFactorLoginSchema), ctrl.twoFactorLogin);
router.post('/2fa/setup', auth, ctrl.setupTwoFactor);
router.post('/2fa/enable', auth, authLimiter, validate(enableSchema), ctrl.enableTwoFactor);
router.post('/2fa/disable', auth, authLimiter, validate(disableSchema), ctrl.disableTwoFactor);
router.post('/logout', auth, ctrl.logout);
router.post('/logout-all', auth, ctrl.logoutAll);
router.get('/devices', auth, ctrl.devices);
router.post('/devices/sign-out-others', auth, ctrl.signOutOthers);
router.delete('/devices/:id', auth, ctrl.removeDevice);
router.get('/history', auth, ctrl.history);
router.get('/google', serviceOnly, optionalAuth, authLimiter, validate(googleSchema, 'query'), remote.googleStart);
router.get('/google/callback', serviceOnly, authLimiter, remote.googleCallback);
router.delete('/google', serviceOnly, auth, remote.googleUnlink);

export default router;
