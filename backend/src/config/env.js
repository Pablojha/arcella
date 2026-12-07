import { fileURLToPath } from 'node:url';

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the host's environment variables (Render, CI).
}

const list = (value = '') => value.split(',').map((item) => item.trim()).filter(Boolean);
const { env: e } = process;

/**
 * The Firebase service account the Android app's notifications are sent with (Firebase console → Project settings →
 * Service accounts → Generate new private key), as the downloaded JSON on one line or base64. Null when not set.
 */
function firebaseAccount(value) {
  if (!value) return null;
  const text = value.trim().startsWith('{') ? value : Buffer.from(value, 'base64').toString('utf8');
  let key;
  try {
    key = JSON.parse(text);
  } catch {
    key = {};
  }
  if (!key.project_id || !key.client_email || !key.private_key) throw new Error('FCM_SERVICE_ACCOUNT must be a Firebase service account key (JSON, or JSON in base64)');
  return { projectId: key.project_id, clientEmail: key.client_email, privateKey: key.private_key, tokenUri: key.token_uri || 'https://oauth2.googleapis.com/token' };
}
const clientUrls = list(e.CLIENT_URL || 'http://localhost:5173');

export const env = {
  port: Number(e.PORT) || 5000,
  isProd: e.NODE_ENV === 'production',
  mongoUri: e.MONGODB_URI || 'mongodb://127.0.0.1:27017/arcella',
  jwtSecret: e.JWT_SECRET || 'dev-only-secret',
  jwtExpires: e.JWT_EXPIRES || '30d',
  authRateLimit: Number(e.AUTH_RATE_LIMIT) || 30,
  refreshRateLimit: Number(e.REFRESH_RATE_LIMIT) || 600,
  clientUrls: [...clientUrls, 'capacitor://localhost', 'https://localhost'],
  uploadDir: e.UPLOAD_DIR,
  adminEmails: list(e.ADMIN_EMAIL).map((email) => email.toLowerCase()),
  cloudinary: { cloud_name: e.CLOUDINARY_CLOUD_NAME, api_key: e.CLOUDINARY_API_KEY, api_secret: e.CLOUDINARY_API_SECRET },
  mailFrom: e.MAIL_FROM || 'Arcella <no-reply@arcella.app>',
  resendKey: e.RESEND_API_KEY,
  smtp: { host: e.SMTP_HOST, port: Number(e.SMTP_PORT) || 587, user: e.SMTP_USER, pass: e.SMTP_PASS },
  giphyKey: e.GIPHY_API_KEY,
  // Claude API key for the AI assistant (server only). Without it the AI features stay switched off.
  anthropicKey: e.ANTHROPIC_API_KEY,
  // The public repository whose deploys and checks HQ's engineering page shows; empty turns it off.
  githubRepo: e.GITHUB_REPO ?? 'Pablojha/arcella',
  // The Spring Boot auth service (backend-springboot). When set, it owns sign-in and Node never checks passwords;
  // when empty, Node's own sign-in (the original) is used. Calls to it are signed with INTERNAL_AUTH_SECRET.
  authServiceUrl: (e.AUTH_SERVICE_URL || '').replace(/\/+$/, ''),
  internalAuthSecret: e.INTERNAL_AUTH_SECRET || '',
  // The auth service's own certificate (PEM; newlines may be written as \n) when it uses one no public authority
  // signed. Only that certificate is then trusted for calls to the service.
  authServiceCa: (e.AUTH_SERVICE_CA || '').replace(/\\n/g, '\n').trim(),
  // The auth service as a process beside this API, the production setup (services/embeddedAuth.js): it listens on
  // 127.0.0.1 only, and its secret and signing key are made fresh at each start. On by default in production unless
  // AUTH_SERVICE_URL points elsewhere; AUTH_SERVICE_EMBEDDED=false turns it off (back to Node's own sign-in).
  authServiceEmbedded: !e.AUTH_SERVICE_URL && (e.AUTH_SERVICE_EMBEDDED ? e.AUTH_SERVICE_EMBEDDED === 'true' : e.NODE_ENV === 'production'),
  // The service's executable (the native binary scripts/fetch-auth-service.mjs downloads), or a .jar to run with Java.
  authServiceBinary: e.AUTH_SERVICE_BINARY || fileURLToPath(new URL('../../bin/arcella-auth', import.meta.url)),
  authServicePort: Number(e.AUTH_SERVICE_PORT) || 8081,
  jwtIssuer: e.JWT_ISSUER || 'arcella-auth',
  jwtAudience: e.JWT_AUDIENCE || 'arcella-api',
  // Shows "Continue with Google" (needs the auth service with a Google OAuth client configured).
  googleSignIn: e.GOOGLE_SIGN_IN === 'true',
  // Web Push keys (generate once with `npx web-push generate-vapid-keys`); the subject is a contact for push services.
  vapid: {
    publicKey: e.VAPID_PUBLIC_KEY,
    privateKey: e.VAPID_PRIVATE_KEY,
    subject: e.VAPID_SUBJECT || clientUrls.find((url) => url.startsWith('https://')) || `mailto:${list(e.ADMIN_EMAIL)[0] || 'admin@localhost'}`,
  },
  // Notifications for the Android app go through Firebase Cloud Messaging (free); off until the key is set.
  firebase: firebaseAccount(e.FCM_SERVICE_ACCOUNT),
  // Firebase's sending API; tests point it at a local stand-in.
  fcmApiUrl: (e.FCM_API_URL || 'https://fcm.googleapis.com').replace(/\/+$/, ''),
};

if (env.isProd && !e.JWT_SECRET) throw new Error('JWT_SECRET must be set in production');
if (env.authServiceUrl && env.internalAuthSecret.length < 32) throw new Error('INTERNAL_AUTH_SECRET (32+ characters) must be set with AUTH_SERVICE_URL');
// Hosts like Render's free plan wipe the server's own disk on every restart, so production keeps uploads on Cloudinary.
// Refusing to start makes a missing setting visible at deploy time (the previous version keeps running) instead of
// silently losing every photo uploaded until the next restart.
if (env.isProd && !e.UPLOAD_DIR && !Object.values(env.cloudinary).every(Boolean)) {
  throw new Error('Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET (or UPLOAD_DIR on a persistent disk) in production');
}
