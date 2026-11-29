import { Schema, model } from 'mongoose';

/**
 * Something that happened on the platform that HQ must act on (see services/events.js). The unique `key` makes a
 * repeated request a no-op; failed handling is retried a few times. Finished events are kept for 30 days.
 */
const domainEventSchema = new Schema(
  {
    type: { type: String, required: true },
    key: { type: String, required: true, unique: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ['pending', 'done', 'failed'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    error: String,
  },
  { timestamps: true, minimize: false },
);

domainEventSchema.index({ status: 1, attempts: 1 });
domainEventSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60, partialFilterExpression: { status: 'done' } });

export default model('DomainEvent', domainEventSchema);
