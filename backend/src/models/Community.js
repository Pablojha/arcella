import { Schema, model } from 'mongoose';
import { COMMUNITY_TOPICS } from '../config/constants.js';
import { ref } from './types.js';

/** A topic community anyone can read and members post in, run by its owner and the moderators they choose. */
const communitySchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, unique: true },
    about: String,
    topic: { type: String, enum: COMMUNITY_TOPICS, required: true },
    rules: [{ _id: false, title: String, detail: String }],
    owner: ref('User', { required: true }),
    moderators: [ref('User')],
    members: [ref('User')],
    // Removed by a moderator: they can't rejoin, post or comment here.
    banned: { type: [ref('User')], select: false },
  },
  { timestamps: true },
);

communitySchema.index({ members: 1 });
communitySchema.index({ topic: 1, _id: -1 });

export default model('Community', communitySchema);
