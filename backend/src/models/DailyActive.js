import { Schema, model } from 'mongoose';
import { ref } from './types.js';

/** One row per member per day (UTC) they used Arcella: the source of daily and monthly active members and retention. */
const dailyActiveSchema = new Schema({
  user: ref('User', { required: true }),
  day: { type: String, required: true },
  at: { type: Date, default: Date.now },
});

dailyActiveSchema.index({ day: 1, user: 1 }, { unique: true });
dailyActiveSchema.index({ user: 1, day: 1 });
dailyActiveSchema.index({ at: 1 }, { expireAfterSeconds: 400 * 24 * 60 * 60 });

export default model('DailyActive', dailyActiveSchema);
