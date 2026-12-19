import { Schema } from 'mongoose';

/**
 * The generic ImageAsset from src/lib/images/, as Mongo stores it.
 *
 * Anything that stores an image embeds it (global images today), so it lives
 * here rather than inside one model. Nothing reaches inside it: the
 * asset is opaque persistence for something the image layer owns.
 *
 * Bytes never come near Mongo. This is keys and dimensions only.
 */
export const variantSchema = new Schema(
  {
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    key: { type: String, required: true },
  },
  { _id: false, strict: 'throw' },
);

export const assetSchema = new Schema(
  {
    namespace: { type: String, required: true },
    contentHash: { type: String, required: true },
    profile: { type: String, required: true },
    format: { type: String, required: true },
    originalWidth: { type: Number, required: true },
    originalHeight: { type: Number, required: true },
    variants: {
      type: [variantSchema],
      required: true,
      validate: [(value) => value.length > 0, 'an asset needs at least one variant'],
    },
  },
  { _id: false, strict: 'throw' },
);
