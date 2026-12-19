import { Schema } from 'mongoose';
import { stripInternals } from './stripInternals.js';

/**
 * A language the site can be read in. English ('en') is always one of them and
 * is the master copy: its text lives in the records themselves and in the
 * frontend's code. Every other language is a row the portal admins add; rows
 * are never deleted, so disabling one keeps its translations.
 */
export const languageSchema = new Schema(
  {
    code: { type: String, required: true, maxlength: 35 },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    englishName: { type: String, required: true, trim: true, maxlength: 60 },
    dir: { type: String, required: true, enum: ['ltr', 'rtl'] },
    enabled: { type: Boolean, required: true, default: false },
    position: { type: Number, required: true, default: 0 },
    font: {
      type: new Schema(
        { family: { type: String, required: true, maxlength: 100 }, href: { type: String, required: true, maxlength: 500 } },
        { _id: false, strict: 'throw' },
      ),
      default: null,
    },
  },
  {
    strict: 'throw',
    timestamps: true,
    collection: 'languages',
    toJSON: { virtuals: false, transform: stripInternals },
    toObject: { virtuals: false, transform: stripInternals },
  },
);

languageSchema.index({ code: 1 }, { unique: true });
