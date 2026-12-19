import { isValidObjectId, trusted } from 'mongoose';
import { mapDbError } from '../errors.js';

/** Someone is waiting on a sign-in page for these. */
const READ_TIMEOUT_MS = 2_000;
const WRITE_TIMEOUT_MS = 5_000;

const toToken = (doc) =>
  doc && {
    id: String(doc._id),
    user: String(doc.user),
    purpose: doc.purpose,
    expiresAt: doc.expiresAt,
    usedAt: doc.usedAt ?? null,
    createdBy: doc.createdBy,
  };

/**
 * One-time links. Only hashes come in and out: this layer never sees a token.
 *
 * @param {{ AuthToken: import('mongoose').Model<any> }} models
 */
export function createAuthTokensRepository({ AuthToken }) {
  return {
    async create({ user, purpose, tokenHash, expiresAt, createdBy }) {
      if (!isValidObjectId(user)) throw new TypeError('user must be an id');

      try {
        const doc = await AuthToken.create([{ user, purpose, tokenHash, expiresAt, createdBy }], {
          maxTimeMS: WRITE_TIMEOUT_MS,
        });
        return toToken(doc[0].toObject({ transform: false }));
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /** Reads a live link without spending it, so a page can say "expired" first. */
    async findLive(tokenHash, now) {
      if (typeof tokenHash !== 'string') return null;

      const doc = await AuthToken.findOne({ tokenHash, usedAt: null })
        .maxTimeMS(READ_TIMEOUT_MS)
        .lean()
        .exec();
      const token = toToken(doc);
      return token && token.expiresAt > now ? token : null;
    },

    /**
     * Spends a link. The match and the write are one operation, so two
     * simultaneous redemptions cannot both succeed: whichever loses the race
     * no longer matches `usedAt: null` and gets nothing back.
     */
    async redeem(tokenHash, now) {
      if (typeof tokenHash !== 'string') return null;

      try {
        const doc = await AuthToken.findOneAndUpdate(
          // trusted(): sanitizeFilter is on globally (db/connection.js), and it
          // rewrites an untrusted { $gt: ... } into { $eq: { $gt: ... } } —
          // which then fails to cast to a Date and throws, so every redemption
          // would answer 400. Verified against a real MongoDB.
          { tokenHash, usedAt: null, expiresAt: trusted({ $gt: now }) },
          { $set: { usedAt: now } },
          { returnDocument: 'after', maxTimeMS: WRITE_TIMEOUT_MS, lean: true },
        ).exec();
        return toToken(doc);
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /** A deleted account leaves no live links behind, of either kind. */
    async removeAll(user) {
      if (!isValidObjectId(user)) return 0;

      try {
        const result = await AuthToken.deleteMany({ user }, { maxTimeMS: WRITE_TIMEOUT_MS }).exec();
        return result.deletedCount ?? 0;
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /** Issuing a new link retires the outstanding ones for that person and purpose. */
    async removeFor(user, purpose) {
      if (!isValidObjectId(user)) return 0;

      try {
        const result = await AuthToken.deleteMany(
          { user, purpose },
          { maxTimeMS: WRITE_TIMEOUT_MS },
        ).exec();
        return result.deletedCount ?? 0;
      } catch (error) {
        throw mapDbError(error);
      }
    },
  };
}
