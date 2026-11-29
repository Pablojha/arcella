import { Schema, model } from 'mongoose';
import { INCOME_SOURCE_KEYS, PAYMENT_METHOD_KEYS } from '../config/finance.js';
import { ref } from './types.js';

/**
 * Money Arcella received, recorded by finance staff in HQ (and later by a payment provider). Entries are never edited
 * or deleted: a mistake is corrected by voiding the entry with a reason and recording it again, and both steps are in
 * the audit log, so the books always show what happened.
 */
const incomeSchema = new Schema(
  {
    // In paise, so every total is exact (₹1,250.50 is 125050).
    amount: { type: Number, required: true, min: 1 },
    source: { type: String, enum: INCOME_SOURCE_KEYS, required: true },
    // Who paid: a firm, a college, a sponsor…
    payer: { type: String, required: true, trim: true },
    // The day the money arrived (midnight, India time).
    receivedOn: { type: Date, required: true },
    method: { type: String, enum: PAYMENT_METHOD_KEYS, required: true },
    // An invoice number or the payment's transaction ID.
    reference: { type: String, trim: true },
    note: { type: String, trim: true },
    recordedBy: ref('User', { required: true }),
    voided: { type: { _id: false, at: Date, by: ref('User'), reason: String }, default: null },
  },
  { timestamps: true },
);

incomeSchema.index({ receivedOn: -1, _id: -1 });
incomeSchema.index({ source: 1, receivedOn: -1 });

export default model('Income', incomeSchema);
