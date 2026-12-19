import { Schema } from 'mongoose';

/** Site-wide settings, one row each, keyed by name: `two-step` holds `{ policy }`. */
export const settingSchema = new Schema(
  {
    _id: { type: String, required: true },
    policy: { type: String, enum: ['all', 'selected'] },
  },
  { strict: 'throw', timestamps: true, collection: 'settings', versionKey: false },
);
