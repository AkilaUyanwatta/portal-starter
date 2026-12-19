import { Schema } from 'mongoose';
import { stripInternals } from './stripInternals.js';
import { translationsSchema } from '../../lib/i18n/translations.js';

/** A notice's visitor-facing text, which may also be written in the site's other languages (lib/i18n). */
export const NOTICE_TEXT_FIELDS = ['text'];

/**
 * One row per notice the portal team has saved, keyed by the registry's name
 * (lib/notices/registry.js). A notice with no row is still in force, with its
 * default text.
 */
export const siteNoticeSchema = new Schema(
  {
    _id: { type: String, required: true },
    text: { type: String, required: true, trim: true },
    reviewed: { type: Boolean, required: true, default: false },
    translations: { ...translationsSchema(NOTICE_TEXT_FIELDS), default: undefined },
    updatedBy: { type: String, required: true },
  },
  {
    strict: 'throw',
    timestamps: true,
    collection: 'site_notices',
    toJSON: { virtuals: false, transform: stripInternals },
    toObject: { virtuals: false, transform: stripInternals },
  },
);
