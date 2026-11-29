import User from '../models/User.js';
import { profileOf } from './profile.js';
import { disconnectDevices } from './realtime.js';
import { newDeviceNotice } from './security.js';
import { clientOf, setSession } from './session.js';

/**
 * Answers a successful sign-in, whoever checked the password: sets the session cookies, closes the live connections
 * of devices it signed out, sends the "new sign-in" notice for a new device, and returns the member's profile.
 * The tokens themselves never appear in the response body.
 */
export async function sendSession(req, res, session, status = 200) {
  setSession(res, session);
  if (session.signedOut?.length) disconnectDevices(session.signedOut, session.userId);
  const user = await User.findById(session.userId);
  if (session.newDevice) await newDeviceNotice(user, clientOf(req).agent);
  res.status(status).json({ user: await profileOf(user) });
}
