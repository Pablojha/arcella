import { Schema, model } from 'mongoose';
import { ref } from './types.js';

/**
 * One browser or phone that gets push notifications for a member: a browser's push service address with its
 * encryption keys, or the Android app as "fcm:<Firebase token>" (Firebase encrypts on its own, so no keys). Gone on
 * sign-out, or once the push service drops it.
 */
const pushSubscriptionSchema = new Schema(
  {
    user: ref('User', { required: true, index: true }),
    endpoint: { type: String, required: true, unique: true },
    keys: { p256dh: String, auth: String },
  },
  { timestamps: true },
);

export default model('PushSubscription', pushSubscriptionSchema);
