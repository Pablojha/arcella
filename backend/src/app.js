import crypto from 'node:crypto';
import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { csrf } from './middleware/csrf.js';
import { errorHandler, notFound } from './middleware/error.js';
import routes from './routes/index.js';
import { UPLOAD_DIR } from './services/storage.js';

const app = express();

// Proxies in front of the API: in production, Vercel (the site serves /api) and then Render's; locally, at most one.
// Their number lets req.ip, and so the rate limits and sign-in history, see the member's real address. TRUST_PROXY
// overrides it, e.g. 1 if the site ever calls Render directly again.
app.set('trust proxy', Number(process.env.TRUST_PROXY) || (env.isProd ? 2 : 1));
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
// Credentials (the session cookies) only for Arcella's own sites.
app.use(cors({ origin: env.clientUrls, credentials: true }));
// One JSON log line per request, tagged with a request id that is also passed to the auth service (X-Request-Id).
app.use((req, res, next) => {
  const given = req.get('x-request-id');
  req.id = given && /^[A-Za-z0-9-]{8,64}$/.test(given) ? given : crypto.randomUUID();
  res.set('X-Request-Id', req.id);
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    if (env.isProd || process.env.LOG_REQUESTS) console.log(JSON.stringify({ time: new Date().toISOString(), level: res.statusCode >= 500 ? 'error' : 'info', service: 'arcella-api', requestId: req.id, method: req.method, path: req.path, status: res.statusCode, durationMs: Number((process.hrtime.bigint() - started) / 1_000_000n) }));
  });
  next();
});
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', immutable: true }));
app.get('/', (req, res) => res.json({ name: 'Arcella API', docs: '/api/health' }));
app.use('/api', csrf, routes);
app.use(notFound);
app.use(errorHandler);

export default app;
