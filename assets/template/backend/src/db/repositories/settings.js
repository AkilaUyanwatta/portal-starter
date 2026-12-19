import { mapDbError } from '../errors.js';

const READ_TIMEOUT_MS = 2_000;
const WRITE_TIMEOUT_MS = 5_000;

/** Site-wide settings, one row per name. A missing row reads as null: the service has the default. */
export function createSettingsRepository({ Setting }) {
  return {
    async get(name) {
      if (typeof name !== 'string') return null;
      const doc = await Setting.findById(name).maxTimeMS(READ_TIMEOUT_MS).lean().exec();
      if (!doc) return null;
      const { _id, createdAt, updatedAt, ...fields } = doc;
      return fields;
    },

    async set(name, fields) {
      try {
        await Setting.updateOne({ _id: name }, { $set: fields }, { upsert: true, runValidators: true, maxTimeMS: WRITE_TIMEOUT_MS }).exec();
        return this.get(name);
      } catch (error) {
        throw mapDbError(error);
      }
    },
  };
}
