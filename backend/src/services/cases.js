import Case from '../models/Case.js';
import Employee from '../models/Employee.js';
import { CASE_TYPES } from '../config/cases.js';
import { notifyMany } from './notify.js';

const HOUR = 60 * 60 * 1000;

export const isDone = (item) => CASE_TYPES[item.type].done.includes(item.status);

/** Opens a case at its type's first status, due after the type's allowed hours. `actor` is null when the platform opens it. */
export function openCase({ type, title, subject, fields = {}, actor = null, priority = 'normal' }) {
  const { department, statuses, hours } = CASE_TYPES[type];
  return Case.create({ type, department, title, subject, fields, priority, status: statuses[0], due: new Date(Date.now() + hours * HOUR), history: [{ actor, action: 'opened', to: statuses[0] }] });
}

/** Moves a case (checks are the caller's), recording who, when and why; a finished case gets its resolution and close time. */
export async function moveCase(item, to, { actor = null, note } = {}) {
  item.history.push({ actor, action: 'moved', from: item.status, to, note });
  item.status = to;
  item.closedAt = CASE_TYPES[item.type].done.includes(to) ? new Date() : null;
  if (item.closedAt) item.resolution = note;
  return item.save();
}

/** The open case of `type` about `subjectId`, or null. */
export const openCaseAbout = (type, subjectId) => Case.findOne({ type, 'subject.id': subjectId, closedAt: null });

/** When the work is done in the tool that owns it, its open case (if any) follows. */
export async function settle(type, subjectId, to, note) {
  const item = await openCaseAbout(type, subjectId);
  if (item && item.status !== to) await moveCase(item, to, { note });
}

/** Overdue open cases become urgent once, and their department's heads are told. */
export async function escalateOverdue() {
  for (const item of await Case.find({ closedAt: null, escalatedAt: null, due: { $lt: new Date() } }).limit(100)) {
    item.set({ escalatedAt: new Date(), priority: 'urgent' });
    item.history.push({ action: 'escalated', note: 'Past its due time' });
    await item.save();
    const heads = await Employee.find({ status: 'active', departments: { $elemMatch: { department: item.department, level: 'head' } } }).distinct('user');
    await notifyMany({ users: heads, type: 'case_escalated', text: item.title, link: `/hq?tab=cases&case=${item._id}` });
  }
}
