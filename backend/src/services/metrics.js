import Application from '../models/Application.js';
import Comment from '../models/Comment.js';
import DailyActive from '../models/DailyActive.js';
import Approval from '../models/Approval.js';
import Firm from '../models/Firm.js';
import Incident from '../models/Incident.js';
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

const BY_KEY = Object.fromEntries(METRICS.map((metric) => [metric.key, metric]));

/** The figures for `keys` (all by default), each as its definition plus `value`, or `unavailable` with the reason. */
export async function measure(keys = Object.keys(BY_KEY)) {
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
