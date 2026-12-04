import PushSubscription from '../models/PushSubscription.js';
import { env } from '../config/env.js';
import { appEndpoint, appPushEnabled, pushEnabled } from '../services/push.js';

/**
 * The public key browsers need to subscribe (null while web push isn't set up on the server), and whether the Android
 * app can get notifications.
 */
export const key = (req, res) => res.json({ key: pushEnabled ? env.vapid.publicKey : null, app: appPushEnabled });

/** Saves this device for push notifications, moving it to whoever is signed in on it now. */
export async function subscribe(req, res) {
  const { endpoint, keys } = req.body;
  await PushSubscription.findOneAndUpdate({ endpoint }, { user: req.user._id, keys }, { upsert: true });
  res.status(201).json({ ok: true });
}

/** Forgets this device (on sign-out, or when notifications are turned off). */
export async function unsubscribe(req, res) {
  await PushSubscription.deleteOne({ endpoint: req.body.endpoint, user: req.user._id });
  res.json({ ok: true });
}

/** Saves the Android app on this phone (its Firebase token), moving it to whoever is signed in on it now. */
export async function addApp(req, res) {
  if (!appPushEnabled) return res.status(503).json({ message: 'Notifications for the app are not set up yet.' });
  await PushSubscription.findOneAndUpdate({ endpoint: appEndpoint(req.body.token) }, { user: req.user._id }, { upsert: true });
  res.status(201).json({ ok: true });
}

/** Forgets the app on this phone (on sign-out, or when notifications are turned off). */
export async function removeApp(req, res) {
  await PushSubscription.deleteOne({ endpoint: appEndpoint(req.body.token), user: req.user._id });
  res.json({ ok: true });
}
