import { Schema } from 'mongoose';
import { stripInternals } from './stripInternals.js';

export const AUDIT_OUTCOMES = ['ok', 'denied', 'failed'];

/** How long a row is kept. Long enough to investigate, short enough not to hoard. */
export const AUDIT_RETENTION_DAYS = 90;

const actorSchema = new Schema(
  {
    id: { type: String, required: true },
    // The name as it was at the time, so a row still reads after the person is
    // renamed — or deleted, which is the reason it is stored at all.
    name: { type: String, default: '' },
  },
  { _id: false, strict: 'throw' },
);

const targetSchema = new Schema(
  {
    type: { type: String, required: true },
    id: { type: String, default: '' },
    label: { type: String, default: '' },
  },
  { _id: false, strict: 'throw' },
);

/**
 * One thing somebody did. Rows written before milestone 2 may also carry
 * `organizationSlugs`; nothing reads or writes it any more.
 */
export const auditEventSchema = new Schema(
  {
    at: { type: Date, required: true },
    // Absent for a failed sign-in: nobody has proved who they are.
    actor: { type: actorSchema, default: undefined },
    action: { type: String, required: true },
    target: { type: targetSchema, default: undefined },
    ip: { type: String, default: '' },
    outcome: { type: String, required: true, enum: AUDIT_OUTCOMES },
    status: { type: Number, default: undefined },
    meta: { type: Schema.Types.Mixed, default: undefined },
  },
  {
    strict: 'throw',
    collection: 'audit_events',
    toJSON: { virtuals: false, transform: stripInternals },
    toObject: { virtuals: false, transform: stripInternals },
  },
);

// "What has this person done", newest first.
auditEventSchema.index({ 'actor.id': 1, at: -1 });
// Housekeeping: rows go once they are old enough.
auditEventSchema.index({ at: 1 }, { expireAfterSeconds: AUDIT_RETENTION_DAYS * 24 * 60 * 60 });
