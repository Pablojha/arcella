import crypto from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Notifications for the Android app, through Firebase Cloud Messaging's HTTP v1 API. The server signs in to Google as
 * the Firebase service account (a JWT signed with its private key, swapped for an hour-long access token), so no
 * Google library is needed.
 */
const TIMEOUT_MS = 10_000;
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const DAY_S = 24 * 60 * 60;
let access = null;

const base64url = (value) => Buffer.from(value).toString('base64url');

async function accessToken() {
  if (access && access.expires > Date.now() + 60_000) return access.token;
  const { clientEmail, privateKey, tokenUri } = env.firebase;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(JSON.stringify({ iss: clientEmail, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 }))}`;
  const assertion = `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Firebase sign-in failed (${res.status})`);
  const { access_token: token, expires_in: seconds } = await res.json();
  access = { token, expires: Date.now() + seconds * 1000 };
  return token;
}

/**
 * The same alert the website's service worker shows, as an Android notification: one per chat (a newer one replaces
 * it), in the app's Messages channel, opening `url` when tapped. Firebase wants every data value as a string.
 */
const messageFor = (token, alert) => ({
  token,
  notification: { title: alert.title, body: alert.body },
  data: { url: alert.url ?? '/', tag: alert.tag ?? '' },
  android: {
    priority: 'high',
    ttl: `${DAY_S}s`,
    collapse_key: alert.tag,
    notification: { tag: alert.tag, channel_id: 'messages', color: '#1d6b47', ...(alert.badge ? { notification_count: alert.badge } : {}) },
  },
});

/** Sends `alert` to one installed app. Resolves to false when Firebase no longer knows the app (uninstalled, signed out). */
export async function sendToApp(token, alert) {
  const res = await fetch(`${env.fcmApiUrl}/v1/projects/${env.firebase.projectId}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: messageFor(token, alert) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.ok) return true;
  const { error } = await res.json().catch(() => ({}));
  if (res.status === 404 || error?.details?.some((detail) => detail.errorCode === 'UNREGISTERED')) return false;
  if (res.status === 401) access = null;
  throw new Error(`Firebase refused the notification (${res.status} ${error?.status ?? ''})`);
}
