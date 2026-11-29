import { Schema, model } from 'mongoose';
import { INCIDENT_CATEGORIES, INCIDENT_STAGES, SEVERITIES } from '../config/hq.js';
import { ref } from './types.js';

/** A company incident. There is no way to delete one, and every change is added to its timeline rather than overwriting it. */
const incidentSchema = new Schema(
  {
    number: { type: Number, required: true, unique: true },
    title: { type: String, required: true, trim: true },
    severity: { type: String, enum: SEVERITIES, required: true },
    category: { type: String, enum: INCIDENT_CATEGORIES, required: true },
    services: [String],
    affected: String,
    detectedAt: { type: Date, default: Date.now },
    status: { type: String, enum: INCIDENT_STAGES, default: 'detected' },
    commander: ref('User'),
    owner: ref('User'),
    rootCause: String,
    preventive: [String],
    resolvedAt: Date,
    openedBy: ref('User', { required: true }),
    timeline: [{ _id: false, at: { type: Date, default: Date.now }, actor: ref('User'), kind: { type: String, enum: ['change', 'update', 'action', 'communication'] }, text: String }],
  },
  { timestamps: true },
);

incidentSchema.index({ resolvedAt: 1, _id: -1 });

export default model('Incident', incidentSchema);
