import { mapDbError } from '../errors.js';

const READ_TIMEOUT_MS = 2_000;
const WRITE_TIMEOUT_MS = 5_000;
const ORDER = { position: 1, code: 1 };

const toLanguage = (doc) =>
  doc && {
    code: doc.code,
    name: doc.name,
    englishName: doc.englishName,
    dir: doc.dir,
    enabled: doc.enabled === true,
    position: doc.position,
    font: doc.font ? { family: doc.font.family, href: doc.font.href } : null,
  };

/** @param {{ Language: import('mongoose').Model<any> }} models */
export function createLanguagesRepository({ Language }) {
  return {
    /** Every language, or the enabled ones, by position then code. */
    async list({ enabledOnly = false } = {}) {
      const docs = await Language.find(enabledOnly ? { enabled: true } : {}).sort(ORDER).maxTimeMS(READ_TIMEOUT_MS).lean().exec();
      return docs.map(toLanguage);
    },

    /** The codes of the enabled languages: the one small query the cache refreshes with. */
    async enabledCodes() {
      const docs = await Language.find({ enabled: true }, { code: 1, _id: 0 }).maxTimeMS(READ_TIMEOUT_MS).lean().exec();
      return docs.map((doc) => doc.code);
    },

    async find(code) {
      if (typeof code !== 'string') return null;
      return toLanguage(await Language.findOne({ code }).maxTimeMS(READ_TIMEOUT_MS).lean().exec());
    },

    /** ConflictError when the code is taken. */
    async create(language) {
      try {
        return toLanguage((await Language.create(language)).toObject());
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /** The language after the change, or null when there is none with that code. */
    async update(code, fields) {
      if (typeof code !== 'string') return null;
      try {
        const doc = await Language.findOneAndUpdate(
          { code },
          { $set: fields },
          { returnDocument: 'after', runValidators: true, maxTimeMS: WRITE_TIMEOUT_MS, lean: true },
        ).exec();
        return toLanguage(doc);
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /** Inserts the languages whose code is not there yet, leaving existing rows as they are. Returns how many were new. */
    async insertMissing(languages) {
      if (languages.length === 0) return 0;
      try {
        const result = await Language.bulkWrite(
          languages.map((language) => ({ updateOne: { filter: { code: language.code }, update: { $setOnInsert: language }, upsert: true } })),
          { ordered: false },
        );
        return result.upsertedCount;
      } catch (error) {
        throw mapDbError(error);
      }
    },
  };
}
