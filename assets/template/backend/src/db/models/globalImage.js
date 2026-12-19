import { Schema } from 'mongoose';
import { assetSchema } from './imageAsset.js';
import { stripInternals } from './stripInternals.js';

/**
 * One document per slot, keyed by the slot id, holding the generic ImageAsset
 * produced by the image layer. Bytes never come near mongo: this is keys and
 * dimensions only.
 */
export const globalImageSchema = new Schema(
  {
    // The slot key, not an ObjectId: one row per slot, upserted in place.
    _id: { type: String, required: true },
    asset: { type: assetSchema, required: true },
    updatedBy: { type: String, required: true },
  },
  {
    strict: 'throw',
    timestamps: true,
    collection: 'global_images',
    toJSON: { virtuals: false, transform: stripInternals },
    toObject: { virtuals: false, transform: stripInternals },
  },
);
