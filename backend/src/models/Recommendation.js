import { Schema, model } from 'mongoose';
import { ref } from './types.js';

/** A recommendation one member writes for a connection; it shows on their profile only once they approve it. */
const recommendationSchema = new Schema(
  {
    author: ref('User', { required: true }),
    recipient: ref('User', { required: true }),
    relationship: { type: String, required: true, trim: true },
    text: { type: String, required: true, trim: true },
    status: { type: String, enum: ['pending', 'shown', 'hidden'], default: 'pending' },
  },
  { timestamps: true },
);

recommendationSchema.index({ recipient: 1, status: 1, _id: -1 });
recommendationSchema.index({ author: 1, recipient: 1 }, { unique: true });

export default model('Recommendation', recommendationSchema);
