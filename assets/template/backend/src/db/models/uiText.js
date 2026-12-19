import { Schema } from 'mongoose';
import { stripInternals } from './stripInternals.js';

/**
 * One translated piece of the site's fixed text (the frontend's `t("key")`),
 * in one language. `english` is the English it was translated from, so the
 * editor can tell when the English has moved on.
 */
export const uiTextSchema = new Schema(
  {
    lang: { type: String, required: true, maxlength: 35 },
    key: { type: String, required: true, maxlength: 120, match: /^[a-z0-9-]+(\.[A-Za-z0-9-]+)+$/ },
    text: { type: String, required: true, trim: true, maxlength: 4000 },
    english: { type: String, required: true, trim: true, maxlength: 4000 },
  },
  {
    strict: 'throw',
    timestamps: true,
    collection: 'ui_texts',
    toJSON: { virtuals: false, transform: stripInternals },
    toObject: { virtuals: false, transform: stripInternals },
  },
);

uiTextSchema.index({ lang: 1, key: 1 }, { unique: true });
