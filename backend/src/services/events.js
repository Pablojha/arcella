import { Types } from 'mongoose';
import Case from '../models/Case.js';
import DomainEvent from '../models/DomainEvent.js';
import Firm from '../models/Firm.js';
import Report from '../models/Report.js';
import SupportTicket from '../models/SupportTicket.js';
import Verification from '../models/Verification.js';
import { moveCase, openCase, openCaseAbout, settle } from './cases.js';

const MAX_ATTEMPTS = 5;

/** What each platform event means for HQ: which case it opens or moves. Handlers never emit events themselves. */
const HANDLERS = {
  async 'report.created'({ report }) {
    const { type, target, reason } = await Report.findById(report).lean();
    const open = await openCaseAbout('moderation', target);
    if (!open) return openCase({ type: 'moderation', title: `Reported ${type}: ${reason}`, subject: { kind: type, id: target }, fields: { reports: 1, reason } });
    open.fields.reports = (open.fields.reports ?? 1) + 1;
    open.history.push({ action: 'reported again', note: reason });
    open.markModified('fields');
    return open.save();
  },
  'report.resolved': ({ target, removed }) => settle('moderation', target, removed ? 'actioned' : 'dismissed', removed ? 'Removed from the report queue' : 'Dismissed in the report queue'),
  'support.created': ({ ticket, subject }) => openCase({ type: 'support', title: subject, subject: { kind: 'support', id: ticket } }),
  async 'support.answered'({ ticket, closed }) {
    const open = await openCaseAbout('support', ticket);
    if (open) await moveCase(open, closed ? 'closed' : 'waiting', { note: closed ? 'Closed in the support queue' : 'Answered; waiting for the member' });
  },
  async 'support.followup'({ ticket, subject }) {
    const open = await openCaseAbout('support', ticket);
    if (!open) return openCase({ type: 'support', title: subject, subject: { kind: 'support', id: ticket } });
    if (open.status === 'waiting' || open.status === 'resolved') await moveCase(open, 'in_progress', { note: 'The member replied' });
  },
  async 'verification.requested'({ verification, user, college, collegeName }) {
    // A new upload replaces the member's earlier pending one for the same college, so its case follows the new request.
    const earlier = await Case.findOne({ type: 'verification', closedAt: null, 'fields.user': user, 'fields.college': college });
    if (!earlier) return openCase({ type: 'verification', title: `Document for ${collegeName}`, subject: { kind: 'verification', id: verification }, fields: { user, college } });
    earlier.subject.id = verification;
    earlier.history.push({ action: 'resubmitted' });
    return earlier.save();
  },
  'verification.reviewed': ({ verification, approved }) => settle('verification', verification, approved ? 'approved' : 'rejected', 'Reviewed in the verification queue'),
  'firm.created': ({ firm, name }) => openCase({ type: 'firm_verification', title: `Verify ${name}`, subject: { kind: 'firm', id: firm } }),
  'firm.verified': ({ firm }) => settle('firm_verification', firm, 'verified', 'Verified in firm moderation'),
};

async function run(event) {
  try {
    await HANDLERS[event.type](event.payload);
    event.status = 'done';
  } catch (error) {
    event.attempts += 1;
    event.error = error.message;
    event.status = event.attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
  }
  await event.save();
}

/**
 * Records a platform event and handles it at once. The same `key` twice (a retried request) is ignored; a failure
 * never fails the member's request and is retried by `retryEvents`.
 */
export async function emit(type, payload, key = String(new Types.ObjectId())) {
  const ids = Object.fromEntries(Object.entries(payload).map(([name, value]) => [name, value instanceof Types.ObjectId ? String(value) : value]));
  let event;
  try {
    event = await DomainEvent.create({ type, key: `${type}:${key}`, payload: ids });
  } catch (error) {
    if (error.code === 11000) return;
    throw error;
  }
  await run(event);
}

/** Handles again the events that failed, until each succeeds or runs out of attempts. */
export async function retryEvents() {
  for (const event of await DomainEvent.find({ status: 'pending', attempts: { $gt: 0, $lt: MAX_ATTEMPTS } }).limit(50)) await run(event);
}

/** Opens cases for work already waiting before HQ existed (ARCELLA_MIGRATION_PLAN.md, step 6). Safe to run again. */
export async function backfillCases() {
  let opened = 0;
  const open = async (exists, handler, payload) => {
    if (await exists) return;
    await HANDLERS[handler](payload);
    opened += 1;
  };
  for (const { _id, target } of await Report.find({ status: 'open' }).select('target').lean()) await open(openCaseAbout('moderation', target), 'report.created', { report: _id });
  for (const { _id, subject } of await SupportTicket.find({ status: 'open' }).select('subject').lean()) await open(Case.exists({ type: 'support', 'subject.id': _id }), 'support.created', { ticket: _id, subject });
  for (const { _id, user, college } of await Verification.find({ method: 'document', status: 'pending' }).populate('college', 'name').lean()) {
    await open(Case.exists({ type: 'verification', 'subject.id': _id }), 'verification.requested', { verification: _id, user: String(user), college: String(college._id), collegeName: college.name });
  }
  for (const { _id, name } of await Firm.find({ verified: false }).select('name').lean()) await open(Case.exists({ type: 'firm_verification', 'subject.id': _id }), 'firm.created', { firm: _id, name });
  return opened;
}
