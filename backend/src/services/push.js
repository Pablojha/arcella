import webpush from 'web-push';
import PushSubscription from '../models/PushSubscription.js';
import { env } from '../config/env.js';
import { sendToApp } from './fcm.js';

const { publicKey, privateKey, subject } = env.vapid;
export const pushEnabled = Boolean(publicKey && privateKey);
/** Whether the Android app can get notifications (Firebase is set up on the server). */
export const appPushEnabled = Boolean(env.firebase);
/** The Android app's devices are kept as "fcm:<Firebase token>", beside browsers' push service addresses. */
export const appEndpoint = (token) => `fcm:${token}`;

const DAY_S = 24 * 60 * 60;
const TIMEOUT_MS = 10_000;

/** Web Push (RFC 8030) to a browser; true while the push service still knows the subscription. */
async function toBrowser({ endpoint, keys }, payload) {
  const options = { vapidDetails: { subject, publicKey, privateKey }, TTL: DAY_S, urgency: 'high', topic: payload.tag };
  const request = webpush.generateRequestDetails({ endpoint, keys }, JSON.stringify(payload), options);
  const res = await fetch(request.endpoint, { method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return res.status !== 404 && res.status !== 410;
}

/**
 * Sends `payload` to every device the member turned notifications on for (browsers by Web Push, the Android app
 * through Firebase), except the `skip` endpoints (devices with the app on screen, which show an in-app banner
 * instead). Undelivered pushes for the same `tag` replace each other, and a device the push service no longer knows
 * is dropped.
 */
export async function pushTo(userId, payload, skip = []) {
  if (!pushEnabled && !appPushEnabled) return;
  const devices = await PushSubscription.find({ user: userId, endpoint: { $nin: skip } }).lean();
  await Promise.all(
    devices.map(async (device) => {
      const app = device.endpoint.startsWith('fcm:');
      if (app ? !appPushEnabled : !pushEnabled) return;
      try {
        const known = app ? await sendToApp(device.endpoint.slice('fcm:'.length), payload) : await toBrowser(device, payload);
        if (!known) await PushSubscription.deleteOne({ _id: device._id });
      } catch (error) {
        console.warn(`Push to a device failed: ${error.message}`);
      }
    }),
  );
}
