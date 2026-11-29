import Case from '../models/Case.js';
import User from '../models/User.js';
import { CARD } from '../config/constants.js';
import { CASE_KEYS, CASE_TYPES } from '../config/cases.js';
import { moveCase } from '../services/cases.js';
import { notify } from '../services/notify.js';
import { employeeFor, permissionsOf } from '../services/staff.js';
import { ApiError, found } from '../utils/errors.js';
import { paginate } from '../utils/query.js';
import { same } from '../utils/shape.js';

const PEOPLE = [{ path: 'assignee', select: CARD }, { path: 'notes.author', select: 'name username' }, { path: 'history.actor', select: 'name username' }];

/** The case types someone sees: those they may work on, and those of the departments they're in. */
function visibleTypes(req) {
  const mine = permissionsOf(req.user, req.employee);
  const departments = req.employee.departments.map((each) => each.department);
  return CASE_KEYS.filter((type) => mine.includes(CASE_TYPES[type].permission) || departments.includes(CASE_TYPES[type].department));
}

const mayWork = (req, item) => permissionsOf(req.user, req.employee).includes(CASE_TYPES[item.type].permission);

/** A case as HQ shows it: plus the moves its viewer may make now, whether they may work on it, and whether it's overdue. */
const view = (req, item) => ({
  ...item,
  label: CASE_TYPES[item.type].label,
  overdue: !item.closedAt && item.due < new Date(),
  canWork: mayWork(req, item),
  moves: mayWork(req, item) ? (CASE_TYPES[item.type].moves[item.status] ?? []) : [],
});

async function load(req) {
  const item = found(await Case.findById(req.params.id), 'Case');
  if (!visibleTypes(req).includes(item.type)) throw new ApiError(404, 'Case not found');
  if (!mayWork(req, item)) throw new ApiError(403, "Your permissions don't cover this kind of case");
  return item;
}

const respond = async (req, res, item) => res.json(view(req, (await item.populate(PEOPLE)).toObject()));

/** Open cases by default; `mine` for those assigned to the viewer, `done` for finished ones. */
export async function list(req, res) {
  const { type, mine, done, overdue } = req.query;
  const types = visibleTypes(req);
  const filter = { type: { $in: type ? types.filter((each) => each === type) : types }, closedAt: done ? { $ne: null } : null };
  if (mine) filter.assignee = req.user._id;
  if (overdue) filter.due = { $lt: new Date() };
  const page = await paginate(Case.find(filter).select('-notes -history -fields').populate('assignee', CARD).sort({ due: 1, _id: -1 }), req.query);
  res.json({ ...page, items: page.items.map((item) => view(req, item)), types: types.map((key) => ({ value: key, label: CASE_TYPES[key].label })) });
}

export async function get(req, res) {
  const item = found(await Case.findById(req.params.id).populate(PEOPLE).lean(), 'Case');
  if (!visibleTypes(req).includes(item.type)) throw new ApiError(404, 'Case not found');
  res.json(view(req, item));
}

/** Assigns (to a colleague whose permissions cover the case), or changes priority or due date. Each change is in the history. */
export async function update(req, res) {
  const item = await load(req);
  const { assignee, priority, due } = req.body;
  if (assignee) {
    const user = await User.findById(assignee).select('name role twoFactor');
    const employee = user && (await employeeFor(user));
    if (!employee || !permissionsOf(user, employee).includes(CASE_TYPES[item.type].permission)) throw new ApiError(400, "Assign it to a colleague whose permissions cover this kind of case");
    item.assignee = assignee;
    item.history.push({ actor: req.user._id, action: 'assigned', note: user.name });
    if (item.status === 'new' && CASE_TYPES[item.type].moves.new?.includes('assigned')) await moveCase(item, 'assigned', { actor: req.user._id });
    if (!same(assignee, req.user._id)) await notify({ user: assignee, actor: req.user._id, type: 'case_assigned', text: item.title, link: `/hq?tab=cases&case=${item._id}` });
  }
  for (const [field, value] of Object.entries({ priority, due })) {
    if (value === undefined) continue;
    item.history.push({ actor: req.user._id, action: `${field} changed`, from: String(item[field] ?? ''), to: String(value) });
    item[field] = value;
  }
  await item.save();
  await respond(req, res, item);
}

/**
 * Moves a case along one of its type's allowed moves, with a note. An appeal is decided by someone other than the
 * moderator whose decision is appealed, and the member is told the outcome.
 */
export async function transition(req, res) {
  const item = await load(req);
  const { to, note } = req.body;
  const type = CASE_TYPES[item.type];
  if (!(type.moves[item.status] ?? []).includes(to)) throw new ApiError(400, `A ${type.label.toLowerCase()} can't move from ${item.status} to ${to} here`);
  if (type.independent && same(item.fields.decidedBy, req.user._id)) throw new ApiError(403, 'Someone other than the moderator who made the decision must decide the appeal');
  await moveCase(item, to, { actor: req.user._id, note });
  if (item.type === 'appeal' && item.closedAt) await notify({ user: item.fields.member, actor: req.user._id, type: 'appeal_decided', text: `${to === 'overturned' ? 'Your appeal was accepted' : 'The decision stands'}${note ? `: ${note}` : ''}`, link: '/help?tab=requests' });
  await respond(req, res, item);
}

/** Internal notes for the team; members never see them. */
export async function addNote(req, res) {
  const item = await load(req);
  item.notes.push({ author: req.user._id, text: req.body.text });
  await item.save();
  await respond(req, res, item);
}
