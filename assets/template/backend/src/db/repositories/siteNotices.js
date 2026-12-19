import { mapDbError } from '../errors.js';
import { NOTICE_TEXT_FIELDS } from '../models/siteNotice.js';
import { toTranslations } from '../../lib/i18n/translations.js';

const READ_TIMEOUT_MS = 2_000;
const WRITE_TIMEOUT_MS = 5_000;

const toNotice = (doc) =>
  doc && {
    key: doc._id,
    text: doc.text,
    reviewed: doc.reviewed === true,
    translations: toTranslations(doc.translations, NOTICE_TEXT_FIELDS),
    updatedBy: doc.updatedBy,
    updatedAt: doc.updatedAt,
  };

/** @param {{ SiteNotice: import('mongoose').Model<any> }} models */
export function createSiteNoticesRepository({ SiteNotice }) {
  return {
    async find(key) {
      if (typeof key !== 'string') return null;
      return toNotice(await SiteNotice.findById(key).maxTimeMS(READ_TIMEOUT_MS).lean().exec());
    },

    /** `translations` is the whole new block, or undefined to leave it as it is. */
    async save(key, { text, reviewed, translations, updatedBy }) {
      try {
        const doc = await SiteNotice.findByIdAndUpdate(
          key,
          { $set: { text, reviewed, updatedBy, ...(translations !== undefined ? { translations } : {}) } },
          { upsert: true, returnDocument: 'after', runValidators: true, maxTimeMS: WRITE_TIMEOUT_MS, lean: true },
        ).exec();
        return toNotice(doc);
      } catch (error) {
        throw mapDbError(error);
      }
    },
  };
}
