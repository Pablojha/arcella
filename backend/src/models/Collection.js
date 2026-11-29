import { Schema, model } from 'mongoose';
import { ref } from './types.js';

/** A member's named group of saved posts; only they see it. */
const collectionSchema = new Schema({ user: ref('User', { required: true, index: true }), name: { type: String, required: true, trim: true }, posts: [ref('Post')] }, { timestamps: true });

export default model('Collection', collectionSchema);
