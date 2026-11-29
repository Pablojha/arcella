import { Schema, model } from 'mongoose';
import { DEPARTMENT_KEYS } from '../config/hq.js';
import { ref } from './types.js';

/** What a department edits about itself; its name and responsibilities live in config/hq.js. */
const departmentSchema = new Schema(
  {
    key: { type: String, enum: DEPARTMENT_KEYS, required: true, unique: true },
    objectives: [{ title: { type: String, required: true }, metric: String, target: String, due: Date, done: { type: Boolean, default: false } }],
    updatedBy: ref('User'),
  },
  { timestamps: true },
);

export default model('Department', departmentSchema);
