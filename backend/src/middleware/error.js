import multer from 'multer';
import { env } from '../config/env.js';
import { ApiError } from '../utils/errors.js';

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: 'That file is too large',
  LIMIT_FILE_COUNT: 'Too many files',
  LIMIT_UNEXPECTED_FILE: 'Too many files selected',
};

// 'csrf': the request's CSRF token is stale; the app fetches the current one and tries once more.
const PUBLIC_CODES = new Set(['csrf']);

export const notFound = (req, res) => res.status(404).json({ message: 'Route not found' });

export function errorHandler(err, req, res, next) {
  let status = err.status || err.statusCode || 500;
  let { message } = err;
  if (err instanceof multer.MulterError) [status, message] = [400, MULTER_MESSAGES[err.code] || err.message];
  else if (err.name === 'CastError') [status, message] = [400, 'Invalid id or value'];
  else if (err.name === 'ValidationError') status = 400;
  else if (err.code === 11000) [status, message] = [409, 'That already exists'];
  // ApiErrors are deliberate answers (like "GIFs aren't available"); anything else at 500+ is a real failure.
  if (status >= 500 && !(err instanceof ApiError)) {
    console.error(err);
    if (env.isProd) message = 'Something went wrong on our side. Please try again.';
  }
  if (res.headersSent) return next(err);
  // A few deliberate answers carry a short code the app acts on; only these, so no other detail leaks out.
  res.status(status).json(err instanceof ApiError && PUBLIC_CODES.has(err.code) ? { message, code: err.code } : { message });
}
