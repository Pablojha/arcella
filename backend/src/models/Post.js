import { Schema, model } from 'mongoose';
import { ref } from './types.js';

const postSchema = new Schema(
  {
    author: ref('User', { required: true }),
    text: { type: String, trim: true },
    images: [String],
    // The first photo's width / height, kept between 4:5 and 1.91:1, so the feed sizes it before it loads.
    aspect: Number,
    video: String,
    important: { type: Boolean, default: false },
    likes: [ref('User')],
    saves: [ref('User')],
    commentsCount: { type: Number, default: 0 },
    // Set only on reposts: without text it is a plain repost, with text the reposter's words sit above the original.
    repostOf: ref('Post'),
    repostsCount: { type: Number, default: 0 },
    college: ref('College', { default: null }),
    // Posted on behalf of a firm by its owner or one of its admins; it shows under the firm's name.
    firm: ref('Firm'),
    // Posted in a topic community the author belongs to; anyone can read it there.
    community: ref('Community'),
    // Read from the text: #hashtags (lowercase) and the members it @mentions.
    tags: [String],
    mentions: [ref('User')],
    editedAt: Date,
    // `connections`: only the author's connections (and site admins) can see it.
    audience: { type: String, enum: ['everyone', 'connections'], default: 'everyone' },
  },
  { timestamps: true },
);

postSchema.index({ college: 1, _id: -1 });
postSchema.index({ author: 1, _id: -1 });
postSchema.index({ saves: 1, _id: -1 });
postSchema.index({ repostOf: 1, author: 1 });
postSchema.index({ tags: 1, _id: -1 });
postSchema.index({ firm: 1, _id: -1 });
postSchema.index({ community: 1, _id: -1 });

export default model('Post', postSchema);
