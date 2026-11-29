import { Schema, model } from 'mongoose';
import { CASE_KEYS, PRIORITIES } from '../config/cases.js';
import { DEPARTMENT_KEYS } from '../config/hq.js';
import { ref } from './types.js';

/** One item of work in HQ (see config/cases.js). Its history is only ever added to, never edited or deleted. */
const caseSchema = new Schema(
  {
    type: { type: String, enum: CASE_KEYS, required: true },
    department: { type: String, enum: DEPARTMENT_KEYS, required: true },
    title: { type: String, required: true, trim: true },
    status: { type: String, required: true },
    priority: { type: String, enum: PRIORITIES, default: 'normal' },
    assignee: ref('User'),
    due: Date,
    // The record the work is about: a support request, reported content, a verification, a firm…
    subject: { kind: String, id: Schema.Types.ObjectId },
    // Details that depend on the type, such as an appeal's text or how many times something was reported.
    fields: { type: Schema.Types.Mixed, default: {} },
    notes: [{ _id: false, author: ref('User'), text: String, at: { type: Date, default: Date.now } }],
    history: [{ _id: false, actor: ref('User'), action: String, from: String, to: String, note: String, at: { type: Date, default: Date.now } }],
    resolution: String,
    escalatedAt: Date,
    closedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false },
);

caseSchema.index({ closedAt: 1, type: 1, _id: -1 });
caseSchema.index({ assignee: 1, closedAt: 1 });
caseSchema.index({ type: 1, 'subject.id': 1 });

export default model('Case', caseSchema);
