import DailyActive from '../models/DailyActive.js';
import Employee from '../models/Employee.js';
import { PERMISSIONS, rankOf } from '../config/permissions.js';

// Where staff from before HQ existed start out (ARCELLA_MIGRATION_PLAN.md, step 4), so nobody gains or loses access.
const START = {
  support: ['Support', 'support', 'member'],
  moderator: ['Moderator', 'trust', 'member'],
  admin: ['Administrator', 'executive', 'member'],
  super_admin: ['Founder', 'executive', 'head'],
};

/** The member's active employee record (cached on the request), or null. Staff with a site role get one when first needed. */
export async function employeeOf(req) {
  if (req.employee !== undefined) return req.employee;
  const { _id: user, role } = req.user;
  let employee = await Employee.findOne({ user }).lean();
  if (!employee && rankOf(role) > 0) {
    const [title, department, level] = START[role];
    const start = { title, departments: [{ department, level }], status: 'active', startedAt: new Date() };
    employee = await Employee.findOneAndUpdate({ user }, { $setOnInsert: start }, { upsert: true, new: true, lean: true });
  }
  req.employee = employee?.status === 'active' ? employee : null;
  return req.employee;
}

/** Everything the member may do: their site role's permissions, plus their HQ grants while two-factor sign-in is on. */
export const permissionsOf = (user, employee) => [...new Set([...PERMISSIONS[user.role ?? 'user'], ...(user.twoFactor?.enabled ? employee?.permissions ?? [] : [])])];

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
