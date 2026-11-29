import Approval from '../models/Approval.js';
import Employee from '../models/Employee.js';
import User from '../models/User.js';
import { PERMISSIONS, ROLES } from '../config/permissions.js';
import { ApiError } from '../utils/errors.js';
import { same } from '../utils/shape.js';
import { audit } from './audit.js';
import { setFlag } from './flags.js';
import { notify, notifyMany } from './notify.js';
import { assertOutranks, permissionsOf } from './staff.js';

/** What each kind of approval does once a second person agrees, and the permission that person needs. Checks run again then. */
export const APPROVALS = {
  site_role: {
    permission: 'roles:manage',
    async apply({ user, role }, requester) {
      const target = await assertOutranks(requester, user);
      target.role = role;
      await target.save();
    },
  },
  hq_permissions: { permission: 'employees:manage', apply: ({ employee, permissions }) => Employee.updateOne({ _id: employee, status: 'active' }, { permissions }) },
  flag: { permission: 'flags:manage', apply: ({ key, enabled }, requester) => setFlag(key, enabled, requester._id) },
};

/** Everyone other than the requester who could approve now: they hold the permission and use two-factor sign-in. */
async function approversFor(permission, requesterId) {
  const roles = ROLES.filter((role) => PERMISSIONS[role].includes(permission));
  const granted = await Employee.find({ status: 'active', permissions: permission }).distinct('user');
  return User.find({ _id: { $ne: requesterId }, status: { $ne: 'banned' }, 'twoFactor.enabled': true, $or: [{ role: { $in: roles } }, { _id: { $in: granted } }] }).distinct('_id');
}

/**
 * Asks a second person to approve a high-risk change, and tells everyone who could. While nobody else holds the
 * power (a company of one), it's applied at once and recorded as approved by its only holder.
 */
export async function requestApproval(req, action, payload, summary) {
  const approvers = await approversFor(APPROVALS[action].permission, req.user._id);
  const approval = new Approval({ action, payload, summary, requestedBy: req.user._id });
  if (approvers.length) await notifyMany({ users: approvers, actor: req.user._id, type: 'approval_requested', text: summary, link: '/hq?tab=approvals' });
  else {
    await APPROVALS[action].apply(payload, req.user);
    approval.set({ status: 'approved', decidedBy: req.user._id, decidedAt: new Date(), sole: true, reason: 'Nobody else holds this permission yet' });
  }
  await approval.save();
  await audit(req, approval.sole ? 'approval.sole' : 'approval.request', { type: 'approval', id: approval._id }, { action, summary });
  return approval;
}

/** A second person approves (the change is checked again and applied) or rejects; the requester is told either way. */
export async function decide(req, approval, approve, reason) {
  if (approval.status !== 'pending') throw new ApiError(409, 'This request was already decided');
  if (same(approval.requestedBy, req.user._id)) throw new ApiError(403, 'Someone other than the person who asked must decide');
  if (!permissionsOf(req.user, req.employee).includes(APPROVALS[approval.action].permission)) throw new ApiError(403, "Your permissions don't cover this request");
  if (approval.expiresAt < new Date()) {
    approval.status = 'expired';
    await approval.save();
    throw new ApiError(410, 'This request expired. Ask again if it is still needed.');
  }
  if (approve) await APPROVALS[approval.action].apply(approval.payload, await User.findById(approval.requestedBy));
  approval.set({ status: approve ? 'approved' : 'rejected', decidedBy: req.user._id, decidedAt: new Date(), reason });
  await approval.save();
  await audit(req, `approval.${approval.status === 'approved' ? 'approve' : 'reject'}`, { type: 'approval', id: approval._id }, { action: approval.action, summary: approval.summary, reason });
  await notify({ user: approval.requestedBy, actor: req.user._id, type: 'approval_decided', text: `${approval.summary}: ${approval.status}`, link: '/hq?tab=approvals' });
  return approval;
}
