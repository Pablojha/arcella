import { Schema, model } from 'mongoose';
import { ref } from './types.js';

/** One staff action (role change, suspension, removal, verification…), kept for three years and never editable. */
const auditLogSchema = new Schema(
  {
    actor: ref('User', { required: true }),
    action: { type: String, required: true },
    targetType: String,
    target: Schema.Types.ObjectId,
    // What was changed and why, e.g. { role: 'moderator' } or { until, reason }.
    details: Schema.Types.Mixed,
    ip: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ actor: 1, _id: -1 });
auditLogSchema.index({ target: 1, _id: -1 });
const KEEP_SECONDS = 3 * 365 * 24 * 60 * 60;
auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_SECONDS });

const AuditLog = model('AuditLog', auditLogSchema);
export default AuditLog;

/** Databases from before HQ keep entries for one year. This rebuilds the changed index (`collMod` needs more than readWrite). */
export const migrateRetention = () => AuditLog.syncIndexes();
