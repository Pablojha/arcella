import Application from '../models/Application.js';
import Case from '../models/Case.js';
import Comment from '../models/Comment.js';
import DailyActive from '../models/DailyActive.js';
import Approval from '../models/Approval.js';
import Firm from '../models/Firm.js';
import Incident from '../models/Incident.js';
import Income from '../models/Income.js';
import Job, { openRoles } from '../models/Job.js';
import Post from '../models/Post.js';
import Report from '../models/Report.js';
import SupportTicket from '../models/SupportTicket.js';
import User from '../models/User.js';
import Verification from '../models/Verification.js';

const DAY = 24 * 60 * 60 * 1000;
const since = (days) => new Date(Date.now() - days * DAY);
const dayOf = (date) => date.toISOString().slice(0, 10);
const activeBetween = async (from, to) => (await DailyActive.distinct('user', { day: { $gte: dayOf(since(from)), $lte: dayOf(since(to)) } })).map(String);
const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
const HOUR = 60 * 60 * 1000;

/** The median of the hours between two dates on the matching documents (up to 2,000), or `unavailable` when there are none. */
async function medianHours(Model, match, from, to, empty) {
  const rows = await Model.aggregate([{ $match: match }, { $project: { hours: { $divide: [{ $subtract: [to, from] }, HOUR] } } }, { $match: { hours: { $gte: 0 } } }, { $limit: 2000 }]);
  if (!rows.length) return { unavailable: empty };
  const sorted = rows.map(({ hours }) => hours).sort((a, b) => a - b);
  return Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10;
}

/** Share of `part` among `whole` cases, or `unavailable` when there are none yet. */
async function shareOf(whole, part, empty) {
  const [all, some] = await Promise.all([Case.countDocuments(whole), Case.countDocuments({ ...whole, ...part })]);
  return all ? percent(some, all) : { unavailable: empty };
}

const closed = (type, days) => ({ type, closedAt: { $gte: since(days) } });
const sumOf = async (match, path) => (await Case.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: { $toDouble: `$${path}` } } } }]))[0]?.total ?? 0;

/** The first day activity was counted (DailyActive started with HQ phase 1), or null. */
export const countingSince = async () => (await DailyActive.findOne().sort({ day: 1 }).select('day').lean())?.day ?? null;

/** A figure that needs `days` of activity history, until there is that much. */
async function needsHistory(days, value) {
  const first = await countingSince();
  if (!first || Date.now() - new Date(first).getTime() < days * DAY) return { unavailable: `Needs ${days} days of activity; counting started ${first ?? 'today'}` };
  return value();
}

/**
 * Every figure HQ shows, with what it counts, over which window and from which collection, so nobody has to guess.
 * A figure without a real source says why instead of showing a number. `value(get)` may read other figures.
 */
export const METRICS = [
  { key: 'members', group: 'Members', label: 'Registered members', window: 'All time', source: 'users', formula: 'Accounts that exist', value: () => User.countDocuments() },
  { key: 'joined7', group: 'Members', label: 'New members', window: 'Last 7 days', source: 'users.createdAt', formula: 'Accounts created in the window', value: () => User.countDocuments({ createdAt: { $gte: since(7) } }) },
  { key: 'dau', group: 'Members', label: 'Daily active members', window: 'Today (UTC)', source: 'dailyactives', formula: 'Members who used Arcella today', value: () => DailyActive.countDocuments({ day: dayOf(new Date()) }) },
  { key: 'mau', group: 'Members', label: 'Monthly active members', window: 'Last 30 days', source: 'dailyactives', formula: 'Distinct members active on any of the last 30 days', value: async () => (await activeBetween(29, 0)).length },
  { key: 'stickiness', group: 'Members', label: 'DAU / MAU', unit: '%', window: 'Today vs. last 30 days', source: 'dailyactives', formula: 'Daily active ÷ monthly active members', value: async (get) => needsHistory(30, async () => percent(await get('dau'), await get('mau'))) },
  {
    key: 'retention7',
    group: 'Members',
    label: 'Weekly retention',
    unit: '%',
    window: 'Members active 8–14 days ago',
    source: 'dailyactives',
    formula: 'Share of members active 8–14 days ago who were also active in the last 7 days',
    value: () =>
      needsHistory(14, async () => {
        const [before, recent] = await Promise.all([activeBetween(13, 7), activeBetween(6, 0)]);
        const now = new Set(recent);
        return percent(before.filter((id) => now.has(id)).length, before.length);
      }),
  },
  { key: 'activeCommunities', group: 'Content', label: 'Active communities', window: 'Last 30 days', source: 'posts.community', formula: 'Communities with at least one post in the window', value: async () => (await Post.distinct('community', { community: { $ne: null }, createdAt: { $gte: since(30) } })).length },
  { key: 'posts7', group: 'Content', label: 'Posts', window: 'Last 7 days', source: 'posts', formula: 'Posts and reposts created in the window', value: () => Post.countDocuments({ createdAt: { $gte: since(7) } }) },
  { key: 'comments7', group: 'Content', label: 'Comments', window: 'Last 7 days', source: 'comments', formula: 'Comments and replies written in the window', value: () => Comment.countDocuments({ createdAt: { $gte: since(7) } }) },
  { key: 'reportsOpen', group: 'Trust and support', label: 'Reports waiting', window: 'Now', source: 'reports', formula: 'Reports not yet removed or dismissed', urgent: true, value: () => Report.countDocuments({ status: 'open' }) },
  { key: 'verificationsPending', group: 'Trust and support', label: 'Documents to review', window: 'Now', source: 'verifications', formula: 'College verifications by document waiting for a decision', urgent: true, value: () => Verification.countDocuments({ method: 'document', status: 'pending' }) },
  { key: 'supportOpen', group: 'Trust and support', label: 'Support requests waiting', window: 'Now', source: 'supporttickets', formula: 'Requests waiting for the team’s reply', urgent: true, value: () => SupportTicket.countDocuments({ status: 'open' }) },
  { key: 'jobsOpen', group: 'Careers and partners', label: 'Open roles', window: 'Now', source: 'jobs', formula: 'Jobs and internships that are open and not past their deadline', value: () => Job.countDocuments(openRoles()) },
  { key: 'applications30', group: 'Careers and partners', label: 'Applications', window: 'Last 30 days', source: 'applications', formula: 'Applications sent in the window', value: () => Application.countDocuments({ createdAt: { $gte: since(30) } }) },
  {
    key: 'collegesVerified',
    group: 'Careers and partners',
    label: 'Colleges with verified members',
    window: 'All time',
    source: 'users.memberships',
    formula: 'Colleges where at least one member is verified',
    value: async () => (await User.aggregate([{ $unwind: '$memberships' }, { $match: { 'memberships.verified': true } }, { $group: { _id: '$memberships.college' } }, { $count: 'n' }]))[0]?.n ?? 0,
  },
  { key: 'firmsVerified', group: 'Careers and partners', label: 'Verified firms', window: 'All time', source: 'firms.verified', formula: 'Firm pages Arcella has verified', value: () => Firm.countDocuments({ verified: true }) },
  { key: 'incidentsOpen', group: 'Platform', label: 'Open incidents', window: 'Now', source: 'incidents', formula: 'Incidents not yet resolved', urgent: true, value: () => Incident.countDocuments({ resolvedAt: null }) },
  { key: 'approvalsPending', group: 'Platform', label: 'Approvals waiting', window: 'Now', source: 'approvals', formula: 'High-risk changes waiting for a second person', urgent: true, value: () => Approval.countDocuments({ status: 'pending', expiresAt: { $gt: new Date() } }) },
  { key: 'availability', group: 'Platform', label: 'Availability', window: 'Last 30 days', source: 'none', formula: 'Share of minutes the API answered its health check', value: () => ({ unavailable: 'No uptime monitor is connected yet' }) },
];

// Department figures, shown on each department's page. None measures one person's output.
METRICS.push(
  { key: 'supportFirstResponse', group: 'support', label: 'First response time', unit: ' h', window: 'Requests from the last 30 days', source: 'supporttickets.replies', formula: 'Median hours from a request to the team’s first reply', value: () => medianHours(SupportTicket, { createdAt: { $gte: since(30) }, 'replies.staff': true }, '$createdAt', { $first: { $map: { input: { $filter: { input: '$replies', cond: '$$this.staff' } }, in: '$$this.at' } } }, 'No answered requests in the window') },
  { key: 'supportResolution', group: 'support', label: 'Time to close', unit: ' h', window: 'Closed in the last 30 days', source: 'cases (support)', formula: 'Median hours from a request to its case closing', value: () => medianHours(Case, closed('support', 30), '$createdAt', '$closedAt', 'No requests closed in the window') },
  { key: 'reportResolution', group: 'trust', label: 'Time to decide a report', unit: ' h', window: 'Decided in the last 30 days', source: 'cases (moderation)', formula: 'Median hours from the first report to the decision', value: () => medianHours(Case, closed('moderation', 30), '$createdAt', '$closedAt', 'No reports decided in the window') },
  { key: 'appealsOverturned', group: 'trust', label: 'Appeals overturned', unit: '%', window: 'Decided in the last 90 days', source: 'cases (appeal)', formula: 'Share of decided appeals that overturned the removal', value: () => shareOf(closed('appeal', 90), { status: 'overturned' }, 'No appeals decided in the window') },
  { key: 'contributors30', group: 'community', label: 'Members contributing', window: 'Last 30 days', source: 'posts, comments', formula: 'Distinct members who posted or commented', value: async () => new Set([...(await Post.distinct('author', { createdAt: { $gte: since(30) } })), ...(await Comment.distinct('author', { createdAt: { $gte: since(30) } }))].map(String)).size },
  {
    key: 'activation',
    group: 'growth',
    label: 'Activation',
    unit: '%',
    window: 'Members who joined 7–37 days ago',
    source: 'users, posts, comments',
    formula: 'Share of them who have posted or commented at least once',
    value: async () => {
      const joined = await User.find({ createdAt: { $gte: since(37), $lte: since(7) } }).distinct('_id');
      if (!joined.length) return { unavailable: 'Nobody joined in the window' };
      const active = new Set([...(await Post.distinct('author', { author: { $in: joined } })), ...(await Comment.distinct('author', { author: { $in: joined } }))].map(String));
      return percent(active.size, joined.length);
    },
  },
  { key: 'joined30', group: 'growth', label: 'New members', window: 'Last 30 days', source: 'users.createdAt', formula: 'Accounts created in the window', value: () => User.countDocuments({ createdAt: { $gte: since(30) } }) },
  { key: 'campaignsRunning', group: 'growth', label: 'Campaigns running', window: 'Now', source: 'cases (campaign)', formula: 'Campaigns in the running stage', value: () => Case.countDocuments({ type: 'campaign', status: 'running' }) },
  { key: 'pipeline', group: 'partnerships', label: 'Qualified pipeline', window: 'Now', source: 'cases (lead)', formula: 'Open leads at qualified or later', value: () => Case.countDocuments({ type: 'lead', closedAt: null, status: { $in: ['qualified', 'meeting', 'proposal', 'negotiation'] } }) },
  { key: 'leadsSigned90', group: 'partnerships', label: 'Partnerships signed', window: 'Last 90 days', source: 'cases (lead)', formula: 'Leads that reached signed', value: () => Case.countDocuments({ ...closed('lead', 90), status: 'signed' }) },
  {
    key: 'offerRate',
    group: 'careers',
    label: 'Applications reaching an offer',
    unit: '%',
    window: 'Sent in the last 90 days',
    source: 'applications',
    formula: 'Share of applications whose status reached offered',
    value: async () => {
      const [all, offered] = await Promise.all([Application.countDocuments({ createdAt: { $gte: since(90) } }), Application.countDocuments({ createdAt: { $gte: since(90) }, status: 'offered' })]);
      return all ? percent(offered, all) : { unavailable: 'No applications in the window' };
    },
  },
  { key: 'recoveryTime', group: 'engineering', label: 'Time to recover', unit: ' h', window: 'Resolved in the last 90 days', source: 'incidents', formula: 'Median hours from detection to resolution', value: () => medianHours(Incident, { resolvedAt: { $gte: since(90) } }, '$detectedAt', '$resolvedAt', 'No incidents resolved in the window') },
  { key: 'changeFailure', group: 'engineering', label: 'Change failure rate', unit: '%', window: 'Releases finished in the last 90 days', source: 'cases (release)', formula: 'Share of shipped or rolled-back releases that were rolled back', value: () => shareOf({ ...closed('release', 90), status: { $in: ['shipped', 'rolled_back'] } }, { status: 'rolled_back' }, 'No releases finished in the window') },
  { key: 'featuresReleased90', group: 'product', label: 'Features released', window: 'Last 90 days', source: 'cases (feature request)', formula: 'Feature requests that reached released', value: () => Case.countDocuments({ ...closed('feature_request', 90), status: 'released' }) },
  { key: 'featuresOpen', group: 'product', label: 'Requests in the backlog', window: 'Now', source: 'cases (feature request)', formula: 'Feature requests not yet released or declined', value: () => Case.countDocuments({ type: 'feature_request', closedAt: null }) },
  { key: 'income30', group: 'finance', label: 'Income received', unit: ' ₹', window: 'Last 30 days', source: 'incomes', formula: 'Sum of income recorded as received in the window (HQ → Money), voided entries left out', value: async () => ((await Income.aggregate([{ $match: { voided: null, receivedOn: { $gte: since(30) } } }, { $group: { _id: null, total: { $sum: '$amount' } } }]))[0]?.total ?? 0) / 100 },
  { key: 'expensesPaid30', group: 'finance', label: 'Expenses paid', unit: ' ₹', window: 'Last 30 days', source: 'cases (expense)', formula: 'Sum of expenses marked paid in the window, as entered', value: () => sumOf({ ...closed('expense', 30), status: 'paid' }, 'fields.amount') },
  { key: 'expensesAwaiting', group: 'finance', label: 'Approved, not yet paid', unit: ' ₹', window: 'Now', source: 'cases (expense)', formula: 'Sum of approved expenses waiting for payment', value: () => sumOf({ type: 'expense', status: 'approved' }, 'fields.amount') },
  { key: 'risksHigh', group: 'finance', label: 'High-impact risks open', window: 'Now', source: 'cases (risk)', formula: 'Open risks rated high impact', urgent: true, value: () => Case.countDocuments({ type: 'risk', closedAt: null, 'fields.impact': 'high' }) },
);

/** Which figures each department's page shows: its own, plus company figures that belong to it. */
export const DEPARTMENT_METRICS = {
  executive: ['members', 'mau', 'approvalsPending', 'incidentsOpen'],
  product: ['featuresOpen', 'featuresReleased90', 'stickiness'],
  engineering: ['incidentsOpen', 'recoveryTime', 'changeFailure', 'availability'],
  community: ['activeCommunities', 'contributors30', 'posts7', 'verificationsPending'],
  trust: ['reportsOpen', 'reportResolution', 'appealsOverturned'],
  growth: ['joined30', 'activation', 'retention7', 'campaignsRunning'],
  partnerships: ['pipeline', 'leadsSigned90', 'firmsVerified', 'collegesVerified'],
  support: ['supportOpen', 'supportFirstResponse', 'supportResolution'],
  careers: ['jobsOpen', 'applications30', 'offerRate'],
  finance: ['income30', 'expensesPaid30', 'expensesAwaiting', 'risksHigh'],
};

/** The command centre's company-wide figures. */
export const OVERVIEW = METRICS.filter((metric) => !DEPARTMENT_METRICS[metric.group]).map((metric) => metric.key);

const BY_KEY = Object.fromEntries(METRICS.map((metric) => [metric.key, metric]));

/** The figures for `keys` (all by default), each as its definition plus `value`, or `unavailable` with the reason. */
export async function measure(keys = OVERVIEW) {
  const cache = new Map();
  const get = (key) => {
    if (!cache.has(key)) cache.set(key, Promise.resolve(BY_KEY[key].value(get)));
    return cache.get(key);
  };
  return Promise.all(
    keys.map(async (key) => {
      const { value, ...metric } = BY_KEY[key];
      const result = await get(key);
      return typeof result === 'number' ? { ...metric, value: result } : { ...metric, ...result };
    }),
  );
}
