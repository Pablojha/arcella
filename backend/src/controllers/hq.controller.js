import AuditLog from '../models/AuditLog.js';
import Department from '../models/Department.js';
import Device from '../models/Device.js';
import Employee from '../models/Employee.js';
import User from '../models/User.js';
import { CARD } from '../config/constants.js';
import { env } from '../config/env.js';
import { DEPARTMENTS } from '../config/hq.js';
import { GRANTABLE, SENSITIVE, rankOf } from '../config/permissions.js';
import { requestApproval } from '../services/approvals.js';
import { audit } from '../services/audit.js';
import { DEPARTMENT_METRICS, countingSince, measure } from '../services/metrics.js';
import { notify } from '../services/notify.js';
import { disconnectDevices } from '../services/realtime.js';
import { signOutDevices } from '../services/security.js';
import { employeeOf, permissionsOf } from '../services/staff.js';
import { ApiError, found } from '../utils/errors.js';
import { paginate } from '../utils/query.js';
import { same } from '../utils/shape.js';

const PERSON = [{ path: 'user', select: `${CARD} email` }, { path: 'manager', select: 'user title', populate: { path: 'user', select: CARD } }];
const departmentOf = (key) => found(DEPARTMENTS.find((department) => department.key === key), 'Department');
const headsOf = (employee, key) => employee?.departments.some((each) => each.department === key && each.level === 'head');

/**
 * The signed-in employee, what they may do in HQ, and whether two-factor sign-in (required for the rest) is on. A
 * member who was invited but hasn't answered gets their `invitation` instead.
 */
export async function me(req, res) {
  if (await employeeOf(req)) return res.json({ employee: req.employee, permissions: permissionsOf(req.user, req.employee), twoFactor: Boolean(req.user.twoFactor?.enabled) });
  const invitation = await Employee.findOne({ user: req.user._id, status: 'invited' }).select('title departments').lean();
  if (!invitation) throw new ApiError(403, 'Arcella HQ is only for the Arcella team');
  res.json({ invitation: { title: invitation.title, department: departmentOf(invitation.departments[0].department).name } });
}

/** The invited member accepts (and becomes an active employee) or declines (and the invitation goes). */
export async function answerInvitation(req, res) {
  const invitation = found(await Employee.findOne({ user: req.user._id, status: 'invited' }), 'Invitation');
  if (req.params.answer === 'decline') {
    await invitation.deleteOne();
    return res.json({ ok: true });
  }
  invitation.set({ status: 'active', startedAt: new Date() });
  await invitation.save();
  await audit(req, 'employee.join', { type: 'employee', id: invitation._id });
  res.json({ ok: true });
}

/** The command centre: every figure with its definition, and the day activity started being counted. */
export async function overview(req, res) {
  const [metrics, since] = await Promise.all([measure(), countingSince()]);
  res.json({ metrics, countingSince: since });
}

export async function departments(req, res) {
  const team = await Employee.find({ status: 'active' }).select('user title departments').populate('user', CARD).lean();
  const items = DEPARTMENTS.map((department) => {
    const members = team.filter((employee) => employee.departments.some((each) => each.department === department.key));
    const heads = members.filter((employee) => headsOf(employee, department.key));
    return { ...department, size: members.length, heads: heads.map(({ user, title }) => ({ ...user, title })) };
  });
  res.json({ items });
}

/** One department: its team with their level there, and its objectives. Its heads (or `departments:manage`) may edit. */
export async function department(req, res) {
  const info = departmentOf(req.params.key);
  const [team, saved] = await Promise.all([
    Employee.find({ status: 'active', 'departments.department': info.key }).select('user title departments').populate('user', CARD).lean(),
    Department.findOne({ key: info.key }).lean(),
  ]);
  const members = team.map(({ user, title, departments: list, _id }) => ({ _id, user, title, level: list.find((each) => each.department === info.key).level }));
  const mine = permissionsOf(req.user, req.employee);
  const canEdit = headsOf(req.employee, info.key) || mine.includes('departments:manage');
  // Its figures are for its own team and people who read analytics; money figures only for finance.
  const inside = req.employee.departments.some((each) => each.department === info.key);
  const showFigures = info.key === 'finance' ? inside || mine.includes('finance:manage') : inside || mine.includes('analytics:read');
  res.json({ ...info, members, objectives: saved?.objectives ?? [], canEdit, metrics: showFigures ? await measure(DEPARTMENT_METRICS[info.key]) : undefined });
}

export async function setObjectives(req, res) {
  const { key } = departmentOf(req.params.key);
  if (!headsOf(req.employee, key) && !permissionsOf(req.user, req.employee).includes('departments:manage')) throw new ApiError(403, "Only the department's heads can change its objectives");
  const saved = await Department.findOneAndUpdate({ key }, { objectives: req.body.objectives, updatedBy: req.user._id }, { upsert: true, new: true, runValidators: true });
  await audit(req, 'department.objectives', { type: 'department' }, { department: key, count: saved.objectives.length });
  res.json({ objectives: saved.objectives });
}

/** The company directory (title, departments and manager, never private details). Anyone in HQ can read it. */
export async function employees(req, res) {
  const { department: key, status = 'active' } = req.query;
  const filter = { status, ...(key && { 'departments.department': key }) };
  res.json(await paginate(Employee.find(filter).populate(PERSON).sort({ _id: -1 }), req.query));
}

/** One employee. Their recent actions in HQ are shown to themselves and to people who manage employees. */
export async function employee(req, res) {
  const person = found(await Employee.findById(req.params.id).populate(PERSON).lean(), 'Employee');
  const mayManage = permissionsOf(req.user, req.employee).includes('employees:manage');
  const activity = mayManage || same(person.user._id, req.user._id) ? await AuditLog.find({ actor: person.user._id }).sort({ _id: -1 }).limit(20).select('action targetType createdAt details').lean() : undefined;
  res.json({ ...person, mayManage, activity });
}

/** Invites an existing member (by their account's email) to the team; they accept in HQ. */
export async function invite(req, res) {
  const { email, title, department: key, level } = req.body;
  const user = await User.findOne({ email: email.toLowerCase() }).select('_id');
  if (!user) throw new ApiError(404, 'No Arcella account uses that email. Ask them to sign up first.');
  const existing = await Employee.findOne({ user: user._id });
  if (existing && existing.status !== 'offboarded') throw new ApiError(409, existing.status === 'active' ? 'They are already on the team' : 'They already have an invitation');
  const invitation = existing ?? new Employee({ user: user._id });
  invitation.set({ title, departments: [{ department: departmentOf(key).key, level }], permissions: [], manager: req.employee._id, status: 'invited', endedAt: undefined });
  await invitation.save();
  await notify({ user: user._id, actor: req.user._id, type: 'hq_invite', text: title, link: '/hq' });
  await audit(req, 'employee.invite', { type: 'employee', id: invitation._id }, { title, department: key });
  res.status(201).json(await invitation.populate(PERSON));
}

/**
 * Changes someone else's title, departments, manager or HQ permissions. You can only grant permissions you hold
 * yourself, and choosing site roles is never grantable.
 */
export async function updateEmployee(req, res) {
  const person = found(await Employee.findById(req.params.id), 'Employee');
  if (same(person.user, req.user._id)) throw new ApiError(400, "You can't change your own employee record");
  const { permissions, manager } = req.body;
  if (permissions) {
    const mine = permissionsOf(req.user, req.employee);
    const refused = permissions.filter((permission) => !GRANTABLE.includes(permission) || !mine.includes(permission));
    if (refused.length) throw new ApiError(403, `You can't grant ${refused.join(', ')}`);
  }
  if (manager && (same(manager, person._id) || !(await Employee.exists({ _id: manager, status: 'active' })))) throw new ApiError(400, 'Choose an active colleague as their manager');
  // Adding a sensitive permission waits for a second person; everything else applies now.
  const { permissions: wanted, ...rest } = req.body;
  const adds = wanted?.some((permission) => SENSITIVE.includes(permission) && !person.permissions.includes(permission));
  const approval = adds && (await requestApproval(req, 'hq_permissions', { employee: String(person._id), permissions: wanted }, `Change the HQ permissions of ${(await User.findById(person.user).select('name')).name}`));
  person.set(approval ? rest : req.body);
  await person.save();
  await audit(req, 'employee.update', { type: 'employee', id: person._id }, req.body);
  const saved = (await Employee.findById(person._id).populate(PERSON)).toObject();
  res.json(approval ? { ...saved, approval } : saved);
}

/** Ends someone's time on the team: HQ access and any staff role go, and every device they're signed in on is signed out. */
export async function offboard(req, res) {
  const person = found(await Employee.findById(req.params.id), 'Employee');
  if (same(person.user, req.user._id)) throw new ApiError(400, "You can't offboard yourself");
  const user = found(await User.findById(person.user), 'User');
  if (rankOf(user.role) > 0 && rankOf(user.role) >= rankOf(req.user.role)) throw new ApiError(403, 'You can only offboard people below your own site role');
  if (env.adminEmails.includes(user.email)) throw new ApiError(400, 'This address is in ADMIN_EMAIL, so it stays a super admin');
  person.set({ status: 'offboarded', permissions: [], endedAt: new Date() });
  user.role = 'user';
  disconnectDevices(await Device.find({ user: user._id }).distinct('_id'), user._id);
  await signOutDevices(user);
  await Promise.all([person.save(), user.save()]);
  await audit(req, 'employee.offboard', { type: 'employee', id: person._id }, { reason: req.body.reason });
  res.json({ ok: true });
}
