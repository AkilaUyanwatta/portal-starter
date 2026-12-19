import { Schema } from 'mongoose';
import { stripInternals } from './stripInternals.js';

/** An invitation starts an account; a reset recovers one. Same mechanism. */
export const TOKEN_PURPOSES = ['invite', 'reset'];

/**
 * A one-time link, as Mongo stores it.
 *
 * The token itself is never stored — only a SHA-256 of it — so a copy of this
 * collection gives nobody a usable link. `tokenHash` is unique, `usedAt` makes
 * redemption single-use, and the TTL index clears rows out a week after they
 * lapse so spent links do not accumulate.
 */
export const authTokenSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    purpose: { type: String, required: true, enum: TOKEN_PURPOSES },
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    /** Set the moment the link is spent; a second attempt finds nothing to use. */
    usedAt: { type: Date, default: null },
    /** Who sent it: the admin's id, or the user's own for a self-service reset. */
    createdBy: { type: String, required: true },
  },
  {
    strict: 'throw',
    timestamps: true,
    collection: 'auth_tokens',
    toJSON: { virtuals: false, transform: stripInternals },
    toObject: { virtuals: false, transform: stripInternals },
  },
);

authTokenSchema.index({ tokenHash: 1 }, { unique: true });
// Superseding the outstanding links for one person and purpose.
authTokenSchema.index({ user: 1, purpose: 1 });
// Housekeeping only: rows go a week after they expire, spent or not.
authTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });
