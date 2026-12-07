import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

const limiter = (limit, minutes, message, options = {}) =>
  rateLimit({ windowMs: minutes * 60_000, limit, standardHeaders: 'draft-7', legacyHeaders: false, message: { message }, ...options });

/** Sign-up, sign-in and code checks per IP: 30 per 15 minutes unless AUTH_RATE_LIMIT says otherwise (tests). */
export const authLimiter = limiter(env.authRateLimit, 15, 'Too many attempts. Please wait a few minutes and try again.');

/**
 * Session renewals per IP: 600 per 15 minutes unless REFRESH_RATE_LIMIT says otherwise. Kept apart from sign-in
 * attempts and much higher: every open app renews its session every few minutes, all of them at once after an update,
 * and a whole campus can share one address. A renewal needs a refresh token (256 random bits) that can't be guessed,
 * so this limit only stops floods.
 */
export const refreshLimiter = limiter(env.refreshRateLimit, 15, 'Too many attempts. Please wait a few minutes and try again.');

/** These run after `auth`, so limits apply per account rather than per (shared campus) IP. */
const perAccount = { keyGenerator: (req) => String(req.user._id) };

export const otpLimiter = limiter(8, 15, 'Too many code requests. Please wait a few minutes.', perAccount);

export const exportLimiter = limiter(5, 60, 'You can download your data a few times an hour. Please try again later.', perAccount);

/** Anti-spam cap on posting, commenting, messaging and reporting. */
/** Each AI request is billed, so members get a modest hourly allowance. */
export const aiLimiter = limiter(20, 60, "You've used the AI assistant a lot this hour. Please try again later.", perAccount);

export const writeLimiter = limiter(60, 1, "You're doing that too fast. Please slow down for a minute.", perAccount);
