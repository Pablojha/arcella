import Announcement from '../models/Announcement.js';
import Collection from '../models/Collection.js';
import Connection from '../models/Connection.js';
import Post from '../models/Post.js';
import Recommendation from '../models/Recommendation.js';
import User from '../models/User.js';
import { CARD } from '../config/constants.js';
import { audit } from '../services/audit.js';
import { notify, notifyMany } from '../services/notify.js';
import { ApiError, found } from '../utils/errors.js';
import { paginate } from '../utils/query.js';
import { same } from '../utils/shape.js';

const MAX_COLLECTIONS = 30;

/** A profile's recommendations: the shown ones, plus pending and hidden ones for the profile's owner. */
export async function recommendations(req, res) {
  const own = same(req.params.id, req.user._id);
  const filter = { recipient: req.params.id, ...(own ? {} : { status: 'shown' }) };
  res.json({ items: await Recommendation.find(filter).sort({ _id: -1 }).populate('author', CARD).lean() });
}

/** Connections write one recommendation each; the recipient is told and decides whether it shows. */
export async function recommend(req, res) {
  const { id } = req.params;
  if (same(id, req.user._id)) throw new ApiError(400, "You can't recommend yourself");
  if ((await Connection.statusOf(req.user._id, id)) !== 'connected') throw new ApiError(403, 'Only connections can write a recommendation');
  const item = await Recommendation.findOneAndUpdate({ author: req.user._id, recipient: id }, { ...req.body, status: 'pending' }, { upsert: true, new: true, runValidators: true });
  await notify({ user: id, actor: req.user._id, type: 'recommendation', text: req.body.relationship, link: `/u/${(await User.findById(id).select('username')).username}?tab=recommendations` });
  res.status(201).json(item);
}

/** The recipient shows or hides one; the author can delete theirs. */
export async function setRecommendation(req, res) {
  const item = found(await Recommendation.findOneAndUpdate({ _id: req.params.recommendationId, recipient: req.user._id }, { status: req.body.status }, { new: true }), 'Recommendation');
  res.json(item);
}

export async function removeRecommendation(req, res) {
  found(await Recommendation.findOneAndDelete({ _id: req.params.recommendationId, author: req.user._id }), 'Recommendation');
  res.json({ ok: true });
}

export async function collections(req, res) {
  res.json({ items: await Collection.find({ user: req.user._id }).sort({ name: 1 }).lean() });
}

export async function createCollection(req, res) {
  if ((await Collection.countDocuments({ user: req.user._id })) >= MAX_COLLECTIONS) throw new ApiError(400, `You can have up to ${MAX_COLLECTIONS} collections`);
  res.status(201).json(await Collection.create({ user: req.user._id, name: req.body.name }));
}

export async function removeCollection(req, res) {
  found(await Collection.findOneAndDelete({ _id: req.params.id, user: req.user._id }), 'Collection');
  res.json({ ok: true });
}

/** Adds a post to one of the member's collections (saving it too), or takes it out. */
export async function toggleInCollection(req, res) {
  const collection = found(await Collection.findOne({ _id: req.params.id, user: req.user._id }), 'Collection');
  const { postId } = req.params;
  const adding = !collection.posts.some((id) => same(id, postId));
  if (adding) {
    found(await Post.exists({ _id: postId }), 'Post');
    collection.posts.addToSet(postId);
    await Post.updateOne({ _id: postId }, { $addToSet: { saves: req.user._id } });
  } else collection.posts.pull(postId);
  await collection.save();
  res.json({ inCollection: adding, collection });
}

/** The banner members see: the newest announcement that hasn't ended. */
export async function currentAnnouncement(req, res) {
  res.json({ announcement: await Announcement.findOne({ until: { $gt: new Date() } }).sort({ _id: -1 }).select('title body link until').lean() });
}

export async function announcements(req, res) {
  res.json(await paginate(Announcement.find().sort({ _id: -1 }).populate('author', 'name'), req.query));
}

/** Sends an announcement: a banner for everyone until it ends, and a notification for each active member. */
export async function announce(req, res) {
  const item = await Announcement.create({ ...req.body, author: req.user._id });
  const users = await User.find({ status: { $ne: 'banned' } }).distinct('_id');
  await notifyMany({ users, actor: req.user._id, type: 'announcement', text: item.title, link: item.link || '/' });
  await audit(req, 'announcement.send', { type: 'announcement', id: item._id }, { title: item.title, recipients: users.length });
  res.status(201).json(item);
}

export async function endAnnouncement(req, res) {
  const item = found(await Announcement.findByIdAndUpdate(req.params.id, { until: new Date() }, { new: true }), 'Announcement');
  await audit(req, 'announcement.end', { type: 'announcement', id: item._id }, { title: item.title });
  res.json(item);
}
