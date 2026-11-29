import Community from '../models/Community.js';
import Post from '../models/Post.js';
import User from '../models/User.js';
import { CARD } from '../config/constants.js';
import { removeContent } from '../services/content.js';
import { assertOff } from '../services/flags.js';
import { notify } from '../services/notify.js';
import { runsCommunity } from '../utils/access.js';
import { ApiError, found } from '../utils/errors.js';
import { paginate } from '../utils/query.js';
import { has, same, withCount } from '../utils/shape.js';
import { searchRegex, uniqueSlug } from '../utils/text.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const PEOPLE = [{ path: 'owner', select: CARD }, { path: 'moderators', select: CARD }];

const loadRun = async (req) => {
  const community = found(await Community.findById(req.params.id).select('+banned'), 'Community');
  if (!runsCommunity(req.user, community)) throw new ApiError(403, "Only the community's moderators can do this");
  return community;
};

export async function list(req, res) {
  const { q, topic, mine } = req.query;
  const filter = {};
  if (q) filter.name = searchRegex(q);
  if (topic) filter.topic = topic;
  if (mine) filter.members = req.user._id;
  const query = Community.find(filter).sort({ _id: -1 }).select('name slug about topic members');
  res.json(await paginate(query, req.query, (community) => withCount(community, 'members', req.user._id, 'joined')));
}

/** For moderators: how big and how lively the community is. */
async function statsOf(community) {
  const since = new Date(Date.now() - WEEK_MS);
  const [posts, postsThisWeek, posters] = await Promise.all([
    Post.countDocuments({ community: community._id }),
    Post.countDocuments({ community: community._id, createdAt: { $gte: since } }),
    Post.distinct('author', { community: community._id, createdAt: { $gte: since } }),
  ]);
  return { members: community.members.length, posts, postsThisWeek, postersThisWeek: posters.length, banned: community.banned.length };
}

export async function get(req, res) {
  const community = found(await Community.findOne({ slug: req.params.slug }).select('+banned').populate(PEOPLE).lean(), 'Community');
  const { banned, ...rest } = community;
  const moderates = runsCommunity(req.user, community);
  res.json({
    ...withCount(rest, 'members', req.user._id, 'joined'),
    isOwner: same(community.owner, req.user._id),
    moderates,
    banned: has(banned, req.user._id),
    ...(moderates && { stats: await statsOf(community) }),
  });
}

export async function create(req, res) {
  await assertOff('communities_paused', 'Starting new communities is paused for a short while. Please try again later.');
  const community = await Community.create({ ...req.body, slug: await uniqueSlug(Community, req.body.name), owner: req.user._id, members: [req.user._id] });
  res.status(201).json(community);
}

/** Moderators keep the description and rules up to date; only the owner renames it or changes its topic. */
export async function update(req, res) {
  const community = await loadRun(req);
  if ((req.body.name || req.body.topic) && !same(community.owner, req.user._id) && !req.user.isAdmin) throw new ApiError(403, 'Only the owner can rename the community or change its topic');
  community.set(req.body);
  await community.save();
  const { banned, ...saved } = (await community.populate(PEOPLE)).toObject();
  res.json(saved);
}

export async function remove(req, res) {
  const community = found(await Community.findById(req.params.id), 'Community');
  if (!same(community.owner, req.user._id) && !req.user.isAdmin) throw new ApiError(403, 'Only the owner can delete the community');
  await removeContent('community', community._id);
  res.json({ ok: true });
}

/** Joins or leaves. Banned members can't rejoin, and the owner can't leave their own community. */
export async function join(req, res) {
  const community = found(await Community.findById(req.params.id).select('+banned'), 'Community');
  if (has(community.banned, req.user._id)) throw new ApiError(403, "The community's moderators removed you, so you can't join again");
  if (same(community.owner, req.user._id)) throw new ApiError(400, "Owners can't leave their own community");
  const joining = !has(community.members, req.user._id);
  if (joining) community.members.addToSet(req.user._id);
  else community.members.pull(req.user._id);
  community.moderators.pull(req.user._id);
  await community.save();
  res.json({ joined: joining, membersCount: community.members.length });
}

/** Members (or, for moderators, `banned` ones), each with their role here. */
export async function members(req, res) {
  const banned = Boolean(req.query.banned);
  const community = banned ? await loadRun(req) : found(await Community.findById(req.params.id), 'Community');
  const roleOf = (user) => (same(community.owner, user._id) ? 'owner' : has(community.moderators, user._id) ? 'moderator' : 'member');
  const query = User.find({ _id: { $in: banned ? community.banned : community.members } }).select(CARD).sort({ _id: -1 });
  res.json(await paginate(query, req.query, (user) => ({ ...user, role: banned ? 'banned' : roleOf(user) })));
}

/** The owner (or a site admin) makes a member a moderator, or takes it back. */
export async function setModerator(req, res) {
  const community = found(await Community.findById(req.params.id), 'Community');
  if (!same(community.owner, req.user._id) && !req.user.isAdmin) throw new ApiError(403, 'Only the owner can choose moderators');
  const { userId } = req.params;
  const adding = req.method === 'PUT';
  if (adding && !has(community.members, userId)) throw new ApiError(400, 'Only members can be moderators');
  if (adding) community.moderators.addToSet(userId);
  else community.moderators.pull(userId);
  await community.save();
  if (adding) await notify({ user: userId, actor: req.user._id, type: 'community_mod', text: community.name, link: `/c/${community.slug}` });
  res.json({ moderators: community.moderators });
}

/** Moderators remove a member (who can't rejoin) or let them back. Only the owner can remove a moderator; nobody the owner. */
export async function ban(req, res) {
  const community = await loadRun(req);
  const { userId } = req.params;
  const banning = req.method === 'PUT';
  if (same(community.owner, userId)) throw new ApiError(400, "The owner can't be removed");
  if (banning && has(community.moderators, userId) && !same(community.owner, req.user._id) && !req.user.isAdmin) throw new ApiError(403, 'Only the owner can remove a moderator');
  if (banning) {
    community.banned.addToSet(userId);
    community.members.pull(userId);
    community.moderators.pull(userId);
  } else community.banned.pull(userId);
  await community.save();
  res.json({ membersCount: community.members.length });
}
