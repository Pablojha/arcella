import DailyActive from '../models/DailyActive.js';
import Employee from '../models/Employee.js';
import User from '../models/User.js';
import { PERMISSIONS, rankOf } from '../config/permissions.js';
import { ApiError, found } from '../utils/errors.js';
import { same } from '../utils/shape.js';

// Where staff from before HQ existed start out (ARCELLA_MIGRATION_PLAN.md, step 4), so nobody gains or loses access.
const START = {
  support: ['Support', 'support', 'member'],
  moderator: ['Moderator', 'trust', 'member'],
  admin: ['Administrator', 'executive', 'member'],
  super_admin: ['Founder', 'executive', 'head'],
};

/** A member's active employee record, or null. Staff with a site role get one when first needed. */
export async function employeeFor({ _id: user, role }) {
  let employee = await Employee.findOne({ user }).lean();
  if (!employee && rankOf(role) > 0) {
    const [title, department, level] = START[role];
    const start = { title, departments: [{ department, level }], status: 'active', startedAt: new Date() };
    employee = await Employee.findOneAndUpdate({ user }, { $setOnInsert: start }, { upsert: true, new: true, lean: true });
  }
  return employee?.status === 'active' ? employee : null;
}

/** The signed-in member's active employee record, cached on the request. */
export async function employeeOf(req) {
  if (req.employee === undefined) req.employee = await employeeFor(req.user);
  return req.employee;
}

/** Everything the member may do: their site role's permissions, plus their HQ grants while two-factor sign-in is on. */
export const permissionsOf = (user, employee) => [...new Set([...PERMISSIONS[user.role ?? 'user'], ...(user.twoFactor?.enabled ? employee?.permissions ?? [] : [])])];

/** Staff act only on other people, and only on those below their own site role. */
export async function assertOutranks(actor, targetId) {
  if (same(actor._id, targetId)) throw new ApiError(400, "You can't change your own account here");
  const target = found(await User.findById(targetId), 'User');
  if (rankOf(target.role) >= rankOf(actor.role)) throw new ApiError(403, 'You can only act on accounts below your own role');
  return target;
}

// The day each member was last recorded as active, so each one is written at most once a day per server.
const recorded = new Map();

/** Counts the member as active today. Never awaited: a failed write just tries again on the next request. */
export function markActive(userId) {
  const id = String(userId);
  const day = new Date().toISOString().slice(0, 10);
  if (recorded.get(id) === day) return;
  recorded.set(id, day);
  DailyActive.updateOne({ user: userId, day }, { $setOnInsert: { at: new Date() } }, { upsert: true }).catch(() => recorded.delete(id));
}
