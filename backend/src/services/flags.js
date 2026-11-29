import FeatureFlag from '../models/FeatureFlag.js';
import { ApiError } from '../utils/errors.js';

const FRESH_MS = 30_000;
let cache = { at: 0, on: new Set() };

/** Whether a switch is on (read at most every 30 seconds). */
export async function isOn(key) {
  if (Date.now() - cache.at > FRESH_MS) cache = { at: Date.now(), on: new Set(await FeatureFlag.find({ enabled: true }).distinct('key')) };
  return cache.on.has(key);
}

export async function assertOff(key, message) {
  if (await isOn(key)) throw new ApiError(503, message);
}

export async function setFlag(key, enabled, userId) {
  await FeatureFlag.updateOne({ key }, { enabled, updatedBy: userId }, { upsert: true });
  cache.at = 0;
}
