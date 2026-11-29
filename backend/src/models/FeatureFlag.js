import { Schema, model } from 'mongoose';
import { FLAG_KEYS } from '../config/flags.js';
import { ref } from './types.js';

/** A switch from config/flags.js that someone turned on or off; switches never set are off. */
const featureFlagSchema = new Schema({ key: { type: String, enum: FLAG_KEYS, required: true, unique: true }, enabled: { type: Boolean, default: false }, updatedBy: ref('User') }, { timestamps: true });

export default model('FeatureFlag', featureFlagSchema);
