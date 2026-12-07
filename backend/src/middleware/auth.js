import jwt from 'jsonwebtoken';
import Device from '../models/Device.js';
import User from '../models/User.js';
import { env } from '../config/env.js';
import { verifyAccessToken } from '../services/authService.js';
import { seal, unseal } from '../services/sealed.js';
import { COOKIES, cookiesOf } from '../services/session.js';
import { employeeOf, markActive, permissionsOf } from '../services/staff.js';
import { ApiError } from '../utils/errors.js';

const ALGORITHM = 'HS256';
const TOUCH_MS = 5 * 60_000;

/** A session token for one signed-in device (`sid`). */
export const signToken = (user, device) => jwt.sign({ id: user._id, sid: String(device) }, env.jwtSecret, { algorithm: ALGORITHM, expiresIn: env.jwtExpires });

/** Proof that the password was right, good for 5 minutes and only for the two-factor step. Sealed: it shows no ids. */
export const signTicket = (user) => seal(jwt.sign({ id: user._id, purpose: 'two_factor' }, env.jwtSecret, { algorithm: ALGORITHM, expiresIn: '5m' }));

/** A 60-second ticket for opening the real-time connection, which can't carry the HttpOnly cookie to another host. */
export const signSocketTicket = (user, device) => seal(jwt.sign({ id: user._id, sid: device && String(device), purpose: 'socket' }, env.jwtSecret, { algorithm: ALGORITHM, expiresIn: '60s' }));

/**
 * The member and device in a session token: the auth service's RS256 access token when it runs sign-in, else Node's
 * own HS256 token. `purpose` accepts a socket ticket instead.
 *
 * While the service runs sign-in, a session Node signed itself before the switch keeps working until it ends, so the
 * switch signs nobody out. Only device-bound ones (`sid`) qualify: they can be ended from Settings like any other, and
 * tickets (which carry a `purpose`) never pass as sessions.
 */
async function verifySession(token, purpose) {
  const serviceSession = !purpose && Boolean(env.authServiceUrl);
  const signedByNode = jwt.decode(token, { complete: true })?.header?.alg === ALGORITHM;
  if (serviceSession && !signedByNode) return verifyAccessToken(token);
  const payload = jwt.verify(token, env.jwtSecret, { algorithms: [ALGORITHM] });
  if (payload.purpose !== purpose) throw new Error('wrong purpose');
  if (serviceSession && !payload.sid) throw new Error('not bound to a device');
  return payload;
}

export function verifyTicket(ticket) {
  try {
    const payload = jwt.verify(unseal(ticket) ?? '', env.jwtSecret, { algorithms: [ALGORITHM] });
    if (payload.purpose === 'two_factor') return payload.id;
  } catch {
    // Expired or forged: answered below.
  }
  throw new ApiError(401, 'This sign-in took too long. Please enter your password again.');
}

/**
 * The account a session token belongs to. Refused: expired or other-purpose tokens, deleted accounts, sessions older
 * than a password change, and signed-out devices. Tokens from before devices existed (no `sid`) end at "sign out
 * other devices". The device's id is kept on `user.$locals.device`.
 */
export async function userFromToken(token, purpose) {
  let payload;
  try {
    // Cookies and tickets arrive sealed (services/sealed.js); a changed one opens to nothing and is refused.
    payload = await verifySession(unseal(token) ?? '', purpose);
  } catch (error) {
    // The auth service couldn't be asked for its keys (it is still starting or restarting). That says nothing about
    // the session, so the request fails with "try again shortly" and the member stays signed in.
    if (error instanceof ApiError && error.status === 503) throw error;
    throw new ApiError(401, 'Your session has expired, please log in again');
  }
  const [user, device] = await Promise.all([User.findById(payload.id).select('+blocked'), payload.sid && Device.findOne({ _id: payload.sid, user: payload.id }).select('lastSeenAt').lean()]);
  if (!user) throw new ApiError(401, 'Account not found, please log in again');
  const issued = payload.iat * 1000;
  if (user.passwordChangedAt && issued < user.passwordChangedAt.getTime() - 1000) {
    throw new ApiError(401, 'Your password was changed, please log in again');
  }
  // Before the device check: suspending signs out every device, and the member should see why.
  const blocked = user.blockedReason();
  if (blocked) throw new ApiError(401, blocked);
  if (payload.sid ? !device : user.signedOutAt && issued < user.signedOutAt.getTime()) throw new ApiError(401, 'This device was signed out, please log in again');
  if (device && Date.now() - device.lastSeenAt > TOUCH_MS) Device.updateOne({ _id: device._id }, { lastSeenAt: new Date() }).catch(() => {});
  user.$locals.device = payload.sid;
  markActive(user._id);
  return user;
}

/** Reads the session from its HttpOnly cookie; tokens are never accepted from JavaScript-readable places. */
const authenticate = (required) => async (req, res, next) => {
  const token = cookiesOf(req)[COOKIES.access];
  if (!token) {
    if (required) throw new ApiError(401, 'Please log in to continue');
    return next();
  }
  req.user = await userFromToken(token);
  next();
};

export const auth = authenticate(true);
export const optionalAuth = authenticate(false);

/** Lets the request through only if the member's site role or HQ grants include `permission` (see services/staff.js). */
export const can = (permission) => async (req, res, next) => {
  if (!permissionsOf(req.user, await employeeOf(req)).includes(permission)) throw new ApiError(403, "Your role doesn't allow this");
  next();
};

/** Arcella HQ is for active employees, who must use two-factor sign-in (finding S1 in docs/ARCELLA_SECURITY_AUDIT.md). */
export async function staff(req, res, next) {
  if (!(await employeeOf(req))) throw new ApiError(403, 'Arcella HQ is only for the Arcella team');
  if (!req.user.twoFactor?.enabled) throw new ApiError(403, 'Turn on two-factor sign-in in Settings to use Arcella HQ');
  next();
}
