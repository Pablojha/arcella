import { Schema, model } from 'mongoose';
import { ref } from './types.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A high-risk change waiting for a second person (see services/approvals.js). `sole` marks one applied at once
 * because nobody else held the power to approve it yet.
 */
const approvalSchema = new Schema(
  {
    action: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    summary: { type: String, required: true },
    requestedBy: ref('User', { required: true }),
    status: { type: String, enum: ['pending', 'approved', 'rejected', 'expired'], default: 'pending' },
    decidedBy: ref('User'),
    decidedAt: Date,
    reason: String,
    sole: { type: Boolean, default: false },
    expiresAt: { type: Date, default: () => new Date(Date.now() + WEEK_MS) },
  },
  { timestamps: true, minimize: false },
);

approvalSchema.index({ status: 1, _id: -1 });

export default model('Approval', approvalSchema);
