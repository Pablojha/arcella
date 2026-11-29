import { Schema, model } from 'mongoose';
import { ref } from './types.js';

/** A message from the Arcella team to every member, shown as a banner until `until`. */
const announcementSchema = new Schema({ title: { type: String, required: true, trim: true }, body: String, link: String, until: { type: Date, required: true }, author: ref('User', { required: true }) }, { timestamps: true });

announcementSchema.index({ until: -1 });

export default model('Announcement', announcementSchema);
