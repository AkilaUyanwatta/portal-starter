import { mapDbError } from '../errors.js';

/**
 * A page render waits on these reads, so they have to give up before the
 * frontend's own fetch timeout does: a slow primary should end with the site
 * showing its built in defaults rather than a request hanging.
 */
const READ_TIMEOUT_MS = 2_000;

/**
 * Writes follow an upload that has already cost seconds of image processing and
 * happen a handful of times a year, so they can afford to wait for a slow
 * primary rather than leave the bucket holding objects no document points at.
 */
const WRITE_TIMEOUT_MS = 5_000;

/**
 * The asset is rebuilt field by field rather than passed through, so nothing
 * mongo happens to hold (a __v, a stale field the schema no longer declares)
 * can travel out of the data layer and into a response.
 *
 * @param {any} asset
 */
const toAsset = (asset) =>
  asset && {
    namespace: asset.namespace,
    contentHash: asset.contentHash,
    profile: asset.profile,
    format: asset.format,
    originalWidth: asset.originalWidth,
    originalHeight: asset.originalHeight,
    variants: (asset.variants ?? []).map((variant) => ({
      width: variant.width,
      height: variant.height,
      key: variant.key,
    })),
  };

/**
 * Documents leave the data layer as plain objects. `_id` is the slot key, a
 * string the schema declares as such, so no ObjectId is ever cast, created or
 * returned here: it is surfaced as `slot` because that is what every caller
 * calls it.
 *
 * @param {any} doc
 */
const toGlobalImage = (doc) =>
  doc && {
    slot: String(doc._id),
    asset: toAsset(doc.asset),
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy,
  };

/**
 * One document per slot, upserted in place. Reads are what the public site
 * depends on; writes are the admin path.
 *
 * @param {{ GlobalImage: import('mongoose').Model<any> }} models
 */
export function createGlobalImagesRepository({ GlobalImage }) {
  return {
    /** One slot, or null when it has never been given a custom image. */
    async get(slotKey) {
      // Only a string can name a slot. Checked here rather than trusted from
      // the caller because an object reaching a filter is how an operator gets
      // smuggled into a query.
      if (typeof slotKey !== 'string') return null;

      const doc = await GlobalImage.findById(slotKey).maxTimeMS(READ_TIMEOUT_MS).lean().exec();
      return toGlobalImage(doc);
    },

    /** Every slot with a custom image. The collection holds one row per slot,
     * so this is bounded by the slot registry and needs no paging. */
    async list() {
      const docs = await GlobalImage.find().maxTimeMS(READ_TIMEOUT_MS).lean().exec();
      return docs.map(toGlobalImage);
    },

    /**
     * Replaces the asset for a slot, creating the document the first time.
     * Returns what was saved so the caller can answer with it.
     */
    async upsert({ slot, asset, updatedBy }) {
      if (typeof slot !== 'string') throw new TypeError('slot must be a string');

      try {
        const doc = await GlobalImage.findOneAndUpdate(
          { _id: slot },
          // $set on the whole subdocument, so a new asset with fewer variants
          // than the old one does not inherit the leftovers.
          { $set: { asset, updatedBy } },
          {
            returnDocument: 'after',
            upsert: true,
            // Validators are off by default on updates, and this is the only
            // place an asset enters the collection: without them a document
            // with no variants would be storable.
            runValidators: true,
            maxTimeMS: WRITE_TIMEOUT_MS,
            lean: true,
          },
        ).exec();
        return toGlobalImage(doc);
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /**
     * Clears a slot. Returns the document that was removed, or null if there
     * was none, so the caller can delete the objects it pointed at.
     */
    async remove(slotKey) {
      if (typeof slotKey !== 'string') return null;

      try {
        const doc = await GlobalImage.findOneAndDelete(
          { _id: slotKey },
          { maxTimeMS: WRITE_TIMEOUT_MS },
        )
          .lean()
          .exec();
        return toGlobalImage(doc);
      } catch (error) {
        throw mapDbError(error);
      }
    },
  };
}
