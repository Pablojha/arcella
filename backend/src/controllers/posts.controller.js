import Comment from '../models/Comment.js';
import Collection from '../models/Collection.js';
import Community from '../models/Community.js';
import Connection from '../models/Connection.js';
import Firm from '../models/Firm.js';
import Follow from '../models/Follow.js';
import Post from '../models/Post.js';
import User from '../models/User.js';
import { CARD } from '../config/constants.js';
import { hiddenIds } from '../services/blocks.js';
import { removeContent } from '../services/content.js';
import { notify, notifyMany } from '../services/notify.js';
import { saveFile, saveFiles } from '../services/storage.js';
import { assertCanManage, assertMember, firmsRunBy, isModerator, memberCollegeIds, membersOf } from '../utils/access.js';
import { ApiError, found } from '../utils/errors.js';
import { paginate, toggle } from '../utils/query.js';
import { has, same, withCount } from '../utils/shape.js';
import { excerpt, tokensOf } from '../utils/text.js';

const AUTHOR = { path: 'author', select: CARD };
const MENTIONS = { path: 'mentions', select: 'username' };
const FIRM = { path: 'firm', select: 'name slug logo verified' };
const COMMUNITY = { path: 'community', select: 'name slug' };
const REPLY_TO = { path: 'replyTo', select: 'name username' };
const WITH_ORIGINAL = [AUTHOR, MENTIONS, FIRM, COMMUNITY, { path: 'repostOf', populate: [AUTHOR, MENTIONS, FIRM, COMMUNITY] }];
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// Feed photos range from portrait 4:5 to landscape 1.91:1, like Instagram; anything beyond is cropped to fit.
const MIN_ASPECT = 4 / 5;
const MAX_ASPECT = 1.91;

/**
 * Posts as a viewer sees them: like counts instead of who liked (plus one liker to name, a connection when possible),
 * private saved/reposted flags, and a repost's original shaped the same way (null once it is deleted or its author is
 * hidden from the viewer).
 */
async function cards(viewer, posts, hidden) {
  const hiddenSet = new Set((hidden ?? (await hiddenIds(viewer))).map(String));
  const all = posts.flatMap((post) => [post, post.repostOf]).filter(Boolean);
  const [repostedIds, connections] = await Promise.all([
    Post.find({ author: viewer._id, repostOf: { $in: all.map((post) => post._id) }, text: null }).distinct('repostOf'),
    Connection.idsOf(viewer._id),
  ]);
  const reposted = new Set(repostedIds.map(String));
  const friends = new Set(connections.map(String));
  const pickLiker = (likes = []) => {
    const others = likes.map(String).filter((id) => id !== String(viewer._id) && !hiddenSet.has(id));
    return others.findLast((id) => friends.has(id)) ?? others.at(-1);
  };
  const likerOf = new Map(all.map((post) => [String(post._id), pickLiker(post.likes)]));
  const likers = new Map((await User.find({ _id: { $in: [...likerOf.values()].filter(Boolean) } }).select('name username').lean()).map((user) => [String(user._id), user]));
  const card = ({ saves = [], repostOf, ...post }) => ({
    ...withCount(post, 'likes', viewer._id, 'liked'),
    likedBy: likers.get(likerOf.get(String(post._id))) ?? null,
    saved: has(saves, viewer._id),
    reposted: reposted.has(String(post._id)),
    ...(repostOf !== undefined && { repostOf: repostOf && !hiddenSet.has(String(repostOf.author?._id)) ? card(repostOf) : null }),
  });
  return posts.map(card);
}

/** Members may mark one post a day as Important; site admins, and college admins in their own group, have no limit. */
async function assertCanFlag(user, college) {
  if (await isModerator(user, college)) return;
  if (await Post.exists({ author: user._id, important: true, createdAt: { $gt: new Date(Date.now() - DAY_MS) } })) {
    throw new ApiError(429, 'You can mark one post a day as Important. Try again tomorrow.');
  }
}

/** Notifies the audience of an Important post: the whole group, everyone (site admins), or the author's connections. */
async function announce(user, post) {
  const audience = post.college ? User.find(membersOf(post.college)).distinct('_id') : user.isAdmin && post.audience !== 'connections' ? User.find().distinct('_id') : Connection.idsOf(user._id);
  const hidden = new Set((await hiddenIds(user)).map(String));
  const users = (await audience).filter((id) => !hidden.has(String(id)));
  await notifyMany({ users, actor: user._id, type: 'important', text: excerpt(post.text), link: `/posts/${post._id}` });
}

/** The hashtags in a text and the members it @mentions, leaving out people hidden from the writer by a block. */
async function tagsAndMentions(user, text) {
  const { tags, usernames } = tokensOf(text);
  if (!usernames.length) return { tags, mentions: [] };
  return { tags, mentions: await User.find({ username: { $in: usernames }, _id: { $nin: await hiddenIds(user) } }).distinct('_id') };
}

/** Tells newly @mentioned members, except in group or connections-only posts they can't read. */
async function notifyMentions(user, users, { text, link, college, audience }) {
  const circle = audience === 'connections' && new Set((await Connection.idsOf(user._id)).map(String));
  const readers = college ? await User.find({ _id: { $in: users }, ...membersOf(college) }).distinct('_id') : circle ? users.filter((id) => circle.has(String(id))) : users;
  await notifyMany({ users: readers, actor: user._id, type: 'mention', text: excerpt(text), link });
}

/** Who can see a connections-only post: its author, their connections and site admins (null: everyone's posts). */
const circleOf = async (user) => (user.isAdmin ? null : [user._id, ...(await Connection.idsOf(user._id))]);

/** Filter for the posts a viewer may see, given their circle. */
const visibleIn = (circle) => (circle ? { $or: [{ audience: { $ne: 'connections' } }, { author: { $in: circle } }] } : {});

/** Loads a post the viewer may see: public posts, group posts of their own college, and connections-only posts of their connections. */
async function readablePost(req) {
  const post = found(await Post.findById(req.params.id), 'Post');
  if (post.college) assertMember(req.user, post.college);
  const circle = post.audience === 'connections' && (await circleOf(req.user));
  if (circle && !circle.some((id) => same(id, post.author))) throw new ApiError(404, 'Post not found');
  return post;
}

/**
 * The "Top" feed: posts from the last 7 days ranked by likes, comments (×2) and reposts (×3), divided by the post's age
 * in hours plus 2, raised to 1.5, so newer posts rise and older ones fade. The same formula is shown to members.
 */
async function topPage(filter, { page = 1, limit = 12 }) {
  const ranked = await Post.aggregate([
    { $match: { ...filter, createdAt: { $gte: new Date(Date.now() - 7 * DAY_MS) } } },
    { $addFields: { score: { $divide: [{ $add: [{ $size: '$likes' }, { $multiply: ['$commentsCount', 2] }, { $multiply: ['$repostsCount', 3] }, 1] }, { $pow: [{ $add: [{ $divide: [{ $subtract: ['$$NOW', '$createdAt'] }, HOUR_MS] }, 2] }, 1.5] }] } } },
    { $sort: { score: -1, _id: -1 } },
    { $skip: (page - 1) * limit },
    { $limit: limit + 1 },
    { $project: { _id: 1 } },
  ]);
  const ids = ranked.slice(0, limit).map(({ _id }) => String(_id));
  const posts = await Post.find({ _id: { $in: ids } }).populate(WITH_ORIGINAL).lean();
  return { items: ids.map((id) => posts.find((post) => String(post._id) === id)).filter(Boolean), hasMore: ranked.length > limit };
}

/** Members a community's moderators removed can still read it, but not post, comment or like there. */
async function assertNotBanned(user, community) {
  if (community && (await Community.exists({ _id: community, banned: user._id }))) throw new ApiError(403, "This community's moderators removed you, so you can't take part here");
}

export async function feed(req, res) {
  const { scope, author, college, saved, video, tag, firm, community, collection } = req.query;
  if (college) assertMember(req.user, college);
  const [hidden, circle] = await Promise.all([hiddenIds(req.user), circleOf(req.user)]);
  const filter = { college: college ?? null, author: { $nin: hidden }, $and: [visibleIn(circle)] };
  if (video) filter.video = { $type: 'string' };
  if (tag) filter.tags = tag.toLowerCase();
  if (firm) filter.firm = firm;
  if (community) filter.community = community;
  if (collection) {
    filter._id = { $in: found(await Collection.findOne({ _id: collection, user: req.user._id }).lean(), 'Collection').posts };
    // Like saved posts: group posts stay listed only while the viewer can still read that group.
    if (req.user.isAdmin) delete filter.college;
    else filter.college = { $in: [null, ...memberCollegeIds(req.user)] };
  }
  if (saved) {
    filter.saves = req.user._id;
    // Saved group posts stay listed only while the viewer can still read that group.
    if (req.user.isAdmin) delete filter.college;
    else filter.college = { $in: [null, ...memberCollegeIds(req.user)] };
  }
  if (author) filter.author.$eq = author;
  else if (scope === 'network') {
    // People the viewer is connected with or follows, plus posts by firms they follow and in communities they joined.
    const people = [req.user._id, ...(await Connection.idsOf(req.user._id)), ...(await Follow.find({ follower: req.user._id }).distinct('following'))];
    const [firms, communities] = await Promise.all([Firm.find({ followers: req.user._id }).distinct('_id'), Community.find({ members: req.user._id }).distinct('_id')]);
    filter.$or = [{ author: { $in: people } }, { firm: { $in: firms } }, { community: { $in: communities } }];
  }
  const page = scope === 'top' && !author ? await topPage(filter, req.query) : await paginate(Post.find(filter).sort({ _id: -1 }).populate(WITH_ORIGINAL), req.query);
  res.json({ ...page, items: await cards(req.user, page.items, hidden) });
}

export async function get(req, res) {
  const post = await readablePost(req);
  await post.populate(WITH_ORIGINAL);
  const [card] = await cards(req.user, [post.toObject()]);
  res.json(card);
}

export async function create(req, res) {
  const { text, college, important, aspect, firm, community, audience } = req.body;
  if (audience === 'connections' && (college || firm || community)) throw new ApiError(400, 'Only your own posts can be limited to your connections');
  if ([college, firm, community].filter(Boolean).length > 1) throw new ApiError(400, 'A post goes to one place: a college group, a firm page or a community');
  if (community && !(await Community.exists({ _id: community, members: req.user._id }))) throw new ApiError(403, 'Join the community to post in it');
  if (firm && !req.user.isAdmin && !(await Firm.exists({ _id: firm, ...firmsRunBy(req.user._id) }))) {
    throw new ApiError(403, "Only the firm's owner and admins can post as the firm");
  }
  const { images = [], video: [video] = [] } = req.files ?? {};
  if (!text && !images.length && !video) throw new ApiError(400, 'Write something or add a photo or video');
  if (images.length && video) throw new ApiError(400, 'Add photos or one video, not both');
  if (college) assertMember(req.user, college);
  if (important) await assertCanFlag(req.user, college);
  const { tags, mentions } = await tagsAndMentions(req.user, text);
  const post = await Post.create({
    author: req.user._id,
    text,
    tags,
    mentions,
    firm,
    community,
    college,
    audience,
    important,
    images: await saveFiles(images, 'posts'),
    aspect: images.length && aspect ? Math.min(Math.max(aspect, MIN_ASPECT), MAX_ASPECT) : undefined,
    video: video && (await saveFile(video, 'posts')),
  });
  if (important) await announce(req.user, post);
  await notifyMentions(req.user, mentions, { text, link: `/posts/${post._id}`, college, audience });
  await post.populate([AUTHOR, MENTIONS, FIRM, COMMUNITY]);
  const [card] = await cards(req.user, [post.toObject()]);
  res.status(201).json(card);
}

/** The author edits a post's words; hashtags and mentions are read again, and only newly mentioned members are told. */
export async function update(req, res) {
  const post = found(await Post.findById(req.params.id), 'Post');
  if (!same(post.author, req.user._id)) throw new ApiError(403, 'Only the author can edit a post');
  const text = req.body.text || undefined;
  if (!text && !post.images.length && !post.video && !post.repostOf) throw new ApiError(400, 'A post needs words, a photo or a video');
  const { tags, mentions } = await tagsAndMentions(req.user, text);
  const added = mentions.filter((id) => !post.mentions.some((old) => same(old, id)));
  post.set({ text, tags, mentions, editedAt: new Date() });
  await post.save();
  await notifyMentions(req.user, added, { text, link: `/posts/${post._id}`, college: post.college, audience: post.audience });
  await post.populate(WITH_ORIGINAL);
  const [card] = await cards(req.user, [post.toObject()]);
  res.json(card);
}

export async function remove(req, res) {
  const post = found(await Post.findById(req.params.id), 'Post');
  await assertCanManage(req.user, post.author, post.college, post.community);
  await removeContent('post', post._id);
  res.json({ ok: true });
}

export async function like(req, res) {
  await assertNotBanned(req.user, (await readablePost(req)).community);
  const { doc, active, count } = await toggle(Post, req.params.id, 'likes', req.user._id);
  if (active) await notify({ user: doc.author, actor: req.user._id, type: 'like', text: excerpt(doc.text), link: `/posts/${doc._id}` });
  res.json({ liked: active, likesCount: count });
}

export async function save(req, res) {
  await readablePost(req);
  const { active } = await toggle(Post, req.params.id, 'saves', req.user._id);
  res.json({ saved: active });
}

/** Reposts a post (the original, when handed a repost), plainly or with the reposter's words. Group posts stay in their group. */
export async function repost(req, res) {
  const post = await readablePost(req);
  const original = post.repostOf ? found(await Post.findById(post.repostOf), 'Post') : post;
  if (original.college) throw new ApiError(400, 'College group posts stay inside the group');
  if (original.audience === 'connections') throw new ApiError(400, 'Posts for connections only stay with them');
  const text = req.body.text || undefined;
  const { tags, mentions } = await tagsAndMentions(req.user, text);
  if (!text && (await Post.exists({ author: req.user._id, repostOf: original._id, text: null }))) throw new ApiError(409, 'You already reposted this');
  const created = await Post.create({ author: req.user._id, text, tags, mentions, repostOf: original._id });
  await notifyMentions(req.user, mentions, { text, link: `/posts/${created._id}` });
  const { repostsCount } = await Post.findByIdAndUpdate(original._id, { $inc: { repostsCount: 1 } }, { new: true });
  await notify({ user: original.author, actor: req.user._id, type: 'repost', text: excerpt(text || original.text), link: `/posts/${text ? created._id : original._id}` });
  res.status(201).json({ repostsCount });
}

export async function undoRepost(req, res) {
  for (const { _id } of await Post.find({ author: req.user._id, repostOf: req.params.id, text: null }).select('_id').lean()) await removeContent('post', _id);
  const { repostsCount } = found(await Post.findById(req.params.id).select('repostsCount').lean(), 'Post');
  res.json({ repostsCount });
}

/** A comment as a viewer sees it: a like count and whether they liked it, not who did. */
const commentCard = (viewer, comment) => withCount(comment, 'likes', viewer._id, 'liked');

/** Every comment and reply on a post, oldest first. Hidden people's comments go, with the replies under them. */
export async function comments(req, res) {
  await readablePost(req);
  const items = await Comment.find({ post: req.params.id, author: { $nin: await hiddenIds(req.user) } }).sort({ _id: 1 }).populate([AUTHOR, REPLY_TO, MENTIONS]).lean();
  const threads = new Set(items.filter((comment) => !comment.parent).map((comment) => String(comment._id)));
  res.json({ items: items.filter((comment) => !comment.parent || threads.has(String(comment.parent))).map((comment) => commentCard(req.user, comment)) });
}

/**
 * Comments on a post, or replies with `parent`. A reply to a reply joins the same thread and answers its author.
 * The post's author hears about every comment; whoever was replied to hears about the reply.
 */
export async function addComment(req, res) {
  const post = await readablePost(req);
  await assertNotBanned(req.user, post.community);
  const { text, parent: parentId } = req.body;
  const target = parentId && found(await Comment.findOne({ _id: parentId, post: post._id }).select('author parent').lean(), 'Comment');
  const { mentions } = await tagsAndMentions(req.user, text);
  const comment = await Comment.create({ post: post._id, author: req.user._id, text, mentions, parent: target ? (target.parent ?? target._id) : null, replyTo: target?.author });
  await Post.updateOne({ _id: post._id }, { $inc: { commentsCount: 1 } });
  const note = { actor: req.user._id, text: excerpt(text), link: `/posts/${post._id}` };
  if (target) await notify({ ...note, user: target.author, type: 'reply' });
  if (!target || !same(target.author, post.author)) await notify({ ...note, user: post.author, type: 'comment' });
  // Mentioned people hear about it once: not again when they already got a comment or reply notice.
  const told = [target?.author, post.author].filter(Boolean);
  await notifyMentions(req.user, mentions.filter((id) => !told.some((other) => same(other, id))), { text, link: note.link, college: post.college, audience: post.audience });
  await comment.populate([AUTHOR, REPLY_TO, MENTIONS]);
  res.status(201).json(commentCard(req.user, comment.toObject()));
}

export async function likeComment(req, res) {
  const post = await readablePost(req);
  found(await Comment.exists({ _id: req.params.commentId, post: post._id }), 'Comment');
  const { doc, active, count } = await toggle(Comment, req.params.commentId, 'likes', req.user._id);
  if (active) await notify({ user: doc.author, actor: req.user._id, type: 'comment_like', text: excerpt(doc.text), link: `/posts/${post._id}` });
  res.json({ liked: active, likesCount: count });
}

/** Deletes a comment and the replies under it; `removed` says how many went, for the post's comment count. */
export async function removeComment(req, res) {
  const post = await readablePost(req);
  const comment = found(await Comment.findOne({ _id: req.params.commentId, post: post._id }), 'Comment');
  if (!same(post.author, req.user._id)) await assertCanManage(req.user, comment.author, post.college, post.community);
  const removed = 1 + (await Comment.countDocuments({ parent: comment._id }));
  await removeContent('comment', comment._id);
  res.json({ removed });
}
