import Employee from '../models/Employee.js';
import { CARD } from '../config/constants.js';
import { DEPARTMENTS } from '../config/hq.js';
import { permissionsOf } from '../services/staff.js';

/** The signed-in employee, what they may do in HQ, and whether two-factor sign-in (required for the rest) is on. */
export function me(req, res) {
  res.json({ employee: req.employee, permissions: permissionsOf(req.user, req.employee), twoFactor: Boolean(req.user.twoFactor?.enabled) });
}

/** The ten departments with their heads and team size. */
export async function departments(req, res) {
  const team = await Employee.find({ status: 'active' }).select('user title departments').populate('user', CARD).lean();
  const items = DEPARTMENTS.map((department) => {
    const members = team.filter((employee) => employee.departments.some((each) => each.department === department.key));
    const heads = members.filter((employee) => employee.departments.some((each) => each.department === department.key && each.level === 'head'));
    return { ...department, size: members.length, heads: heads.map(({ user, title }) => ({ ...user, title })) };
  });
  res.json({ items });
}
