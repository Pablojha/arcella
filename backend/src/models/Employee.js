import { Schema, model } from 'mongoose';
import { DEPARTMENT_KEYS, LEVELS } from '../config/hq.js';
import { ref } from './types.js';

/** A member who works for Arcella. Linked to their one account; company details stay here, never on the public profile. */
const employeeSchema = new Schema(
  {
    user: ref('User', { required: true, unique: true }),
    title: { type: String, trim: true },
    departments: [{ _id: false, department: { type: String, enum: DEPARTMENT_KEYS, required: true }, level: { type: String, enum: LEVELS, default: 'member' } }],
    manager: ref('Employee'),
    // HQ permissions granted on top of the site role's; they count only while two-factor sign-in is on.
    permissions: [String],
    status: { type: String, enum: ['invited', 'active', 'offboarded'], default: 'invited' },
    startedAt: Date,
    endedAt: Date,
  },
  { timestamps: true },
);

employeeSchema.index({ status: 1, 'departments.department': 1 });

export default model('Employee', employeeSchema);
