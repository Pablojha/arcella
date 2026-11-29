import mongoose from 'mongoose';
import Approval from '../models/Approval.js';
import DomainEvent from '../models/DomainEvent.js';
import Employee from '../models/Employee.js';
import FeatureFlag from '../models/FeatureFlag.js';
import Incident from '../models/Incident.js';
import { CARD } from '../config/constants.js';
import { env } from '../config/env.js';
import { FLAGS } from '../config/flags.js';
import { INCIDENT_STAGES } from '../config/hq.js';
import { APPROVALS, decide, requestApproval } from '../services/approvals.js';
import { audit } from '../services/audit.js';
import { setFlag } from '../services/flags.js';
import { notifyMany } from '../services/notify.js';
import { permissionsOf } from '../services/staff.js';
import { ApiError, found } from '../utils/errors.js';
import { paginate } from '../utils/query.js';

const PEOPLE = (...paths) => paths.map((path) => ({ path, select: CARD }));
const has = (req, permission) => permissionsOf(req.user, req.employee).includes(permission);

/** Requests the viewer may decide, plus their own; pending first. */
export async function approvals(req, res) {
  const actions = Object.keys(APPROVALS).filter((action) => has(req, APPROVALS[action].permission));
  const filter = { $or: [{ action: { $in: actions } }, { requestedBy: req.user._id }], ...(req.query.status && { status: req.query.status }) };
  const page = await paginate(Approval.find(filter).populate(PEOPLE('requestedBy', 'decidedBy')).sort({ _id: -1 }), req.query);
  res.json({ ...page, items: page.items.map((item) => ({ ...item, canDecide: item.status === 'pending' && actions.includes(item.action) && String(item.requestedBy?._id) !== String(req.user._id) })) });
}

export async function decideApproval(req, res) {
  const approval = found(await Approval.findById(req.params.id), 'Request');
  res.json(await decide(req, approval, req.body.approve, req.body.reason));
}

export async function incidents(req, res) {
  const filter = req.query.open ? { resolvedAt: null } : {};
  res.json(await paginate(Incident.find(filter).select('-timeline').populate(PEOPLE('commander', 'owner')).sort({ _id: -1 }), req.query));
}

export async function incident(req, res) {
  res.json(found(await Incident.findById(req.params.id).populate(PEOPLE('commander', 'owner', 'timeline.actor')).lean(), 'Incident'));
}

/** Opens an incident; a SEV-1 or SEV-2 alerts the heads of the Executive Office and Engineering at once. */
export async function openIncident(req, res) {
  const number = ((await Incident.findOne().sort({ number: -1 }).select('number').lean())?.number ?? 0) + 1;
  const item = await Incident.create({ ...req.body, number, openedBy: req.user._id, timeline: [{ actor: req.user._id, kind: 'change', text: `Opened as ${req.body.severity}` }] });
  if (['SEV-1', 'SEV-2'].includes(item.severity)) {
    const heads = await Employee.find({ status: 'active', departments: { $elemMatch: { department: { $in: ['executive', 'engineering'] }, level: 'head' } } }).distinct('user');
    await notifyMany({ users: heads, actor: req.user._id, type: 'incident_opened', text: `INC-${number} ${item.severity}: ${item.title}`, link: `/hq?tab=incidents&incident=${item._id}` });
  }
  await audit(req, 'incident.open', { type: 'incident', id: item._id }, { number, severity: item.severity });
  res.status(201).json(item);
}

/**
 * Changes an incident. Each change is written to the timeline; stages only move forward, and an incident is reviewed
 * only once its root cause is recorded. Commander and owner are active employees.
 */
export async function updateIncident(req, res) {
  const item = found(await Incident.findById(req.params.id), 'Incident');
  const { status, commander, owner } = req.body;
  if (status && INCIDENT_STAGES.indexOf(status) <= INCIDENT_STAGES.indexOf(item.status)) throw new ApiError(400, `An incident only moves forward from ${item.status}`);
  if (status === 'reviewed' && !(req.body.rootCause ?? item.rootCause)) throw new ApiError(400, 'Write down the root cause before the review');
  for (const person of [commander, owner].filter(Boolean)) if (!(await Employee.exists({ user: person, status: 'active' }))) throw new ApiError(400, 'Choose people on the team');
  const changes = Object.entries(req.body).map(([field, value]) => `${field}: ${Array.isArray(value) ? value.join(', ') : value}`);
  item.set(req.body);
  if (status === 'resolved') item.resolvedAt = new Date();
  item.timeline.push({ actor: req.user._id, kind: 'change', text: changes.join('; ') });
  await item.save();
  await audit(req, 'incident.update', { type: 'incident', id: item._id }, req.body);
  res.json(await item.populate(PEOPLE('commander', 'owner', 'timeline.actor')));
}

export async function addTimeline(req, res) {
  const item = found(await Incident.findById(req.params.id), 'Incident');
  item.timeline.push({ actor: req.user._id, ...req.body });
  await item.save();
  res.json(await item.populate(PEOPLE('commander', 'owner', 'timeline.actor')));
}

export async function flags(req, res) {
  const saved = new Map((await FeatureFlag.find().populate('updatedBy', 'name').lean()).map((flag) => [flag.key, flag]));
  res.json({ items: Object.entries(FLAGS).map(([key, flag]) => ({ key, ...flag, enabled: Boolean(saved.get(key)?.enabled), updatedBy: saved.get(key)?.updatedBy, updatedAt: saved.get(key)?.updatedAt })) });
}

/** Flips a switch; a sensitive one waits for a second person's approval. */
export async function setFeatureFlag(req, res) {
  const flag = found(FLAGS[req.params.key], 'Switch');
  const { enabled } = req.body;
  if (flag.sensitive) return res.status(202).json({ approval: await requestApproval(req, 'flag', { key: req.params.key, enabled }, `${enabled ? 'Turn on' : 'Turn off'}: ${flag.label}`) });
  await setFlag(req.params.key, enabled, req.user._id);
  await audit(req, 'flag.set', { type: 'flag' }, { key: req.params.key, enabled });
  res.json({ ok: true });
}

// Deploys and checks come from GitHub's public API, kept for 5 minutes to stay well inside its rate limit.
const GITHUB_MS = 5 * 60_000;
let github = { at: 0, data: null };

async function githubActivity() {
  if (!env.githubRepo) return { unavailable: 'No repository is configured (GITHUB_REPO)' };
  if (Date.now() - github.at < GITHUB_MS && github.data) return github.data;
  const get = async (path) => {
    const response = await fetch(`https://api.github.com/repos/${env.githubRepo}/${path}`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.json();
  };
  try {
    const commits = await get('commits?sha=main&per_page=8');
    const { check_runs: checks } = await get(`commits/${commits[0].sha}/check-runs`);
    const data = {
      deploys: commits.map(({ sha, commit }) => ({ sha: sha.slice(0, 7), message: commit.message.split('\n')[0], at: commit.committer.date })),
      checks: checks.map(({ name, status, conclusion }) => ({ name, status, conclusion })),
    };
    github = { at: Date.now(), data };
    return data;
  } catch (error) {
    return { unavailable: `GitHub didn't answer (${error.message})` };
  }
}

/** Live health of this server and its database, background events, and what's deployed, from real sources only. */
export async function engineering(req, res) {
  const started = Date.now();
  await mongoose.connection.db.command({ ping: 1 });
  const databaseMs = Date.now() - started;
  const [events, activity] = await Promise.all([DomainEvent.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]), githubActivity()]);
  res.json({
    api: { uptimeSeconds: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1e6), node: process.version },
    database: { pingMs: databaseMs, state: mongoose.connection.readyState === 1 ? 'connected' : 'not connected' },
    events: Object.fromEntries(events.map(({ _id, count }) => [_id, count])),
    github: activity,
    errorTracking: { unavailable: 'No error tracker is connected yet' },
  });
}
