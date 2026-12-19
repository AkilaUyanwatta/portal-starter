import { mapDbError } from '../errors.js';

const READ_TIMEOUT_MS = 2_000;
const WRITE_TIMEOUT_MS = 10_000;

const toText = (doc) => ({ key: doc.key, text: doc.text, english: doc.english });

/** @param {{ UiText: import('mongoose').Model<any> }} models */
export function createUiTextsRepository({ UiText }) {
  return {
    /** One language's texts, by key. */
    async listByLang(lang) {
      if (typeof lang !== 'string') return [];
      const docs = await UiText.find({ lang }).sort({ key: 1 }).maxTimeMS(READ_TIMEOUT_MS).lean().exec();
      return docs.map(toText);
    },

    /** Upserts `upserts` ({ key, text, english }) and removes `removals` (keys), in one round trip. */
    async apply(lang, { upserts = [], removals = [] }) {
      const operations = [
        ...upserts.map(({ key, text, english }) => ({
          updateOne: { filter: { lang, key }, update: { $set: { text, english } }, upsert: true },
        })),
        ...removals.map((key) => ({ deleteOne: { filter: { lang, key } } })),
      ];
      if (operations.length === 0) return;
      try {
        await UiText.bulkWrite(operations, { ordered: false, maxTimeMS: WRITE_TIMEOUT_MS });
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /** Inserts the rows ({ lang, key, text, english }) not there yet, leaving edited ones alone. Returns how many were new. */
    async insertMissing(rows) {
      if (rows.length === 0) return 0;
      try {
        const result = await UiText.bulkWrite(
          rows.map(({ lang, key, text, english }) => ({
            updateOne: { filter: { lang, key }, update: { $setOnInsert: { lang, key, text, english } }, upsert: true },
          })),
          { ordered: false },
        );
        return result.upsertedCount;
      } catch (error) {
        throw mapDbError(error);
      }
    },
  };
}
