import College from '../models/College.js';
import Employee from '../models/Employee.js';
import { PERMISSIONS } from '../config/permissions.js';
import { runBy } from '../utils/access.js';

/** The signed-in user's own profile, with private fields, the colleges they run, and whether they're on (or invited to) the team. */
export async function profileOf(user) {
  await user.populate([
    { path: 'college', select: 'name short city' },
    { path: 'memberships.college', select: 'name short city state domains' },
  ]);
  const [moderates, staff] = await Promise.all([College.find(runBy(user._id)).select('name short').lean(), Employee.exists({ user: user._id, status: { $in: ['active', 'invited'] } })]);
  return { ...user.toJSON(), moderates, staff: Boolean(staff), permissions: PERMISSIONS[user.role ?? 'user'] };
}
