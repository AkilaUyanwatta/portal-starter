import { toRenderableImage } from '../lib/images/assets.js';
import { findSlot } from '../lib/global-images/slots.js';

/**
 * How long a read is trusted. Long enough that a burst of page renders costs
 * one query, short enough that an admin who has just uploaded an image sees it
 * without wondering whether the upload worked.
 */
const DEFAULT_TTL_MS = 30_000;

/**
 * Alt text belongs to the frontend slot registry, which knows the page and the
 * language. The API answers with geometry and urls only.
 */
const NO_ALT = '';

/**
 * Errors are logged by name and code, never by message: a driver error message
 * can carry the connection string, and a validation error can quote the
 * document it rejected.
 */
const describe = (error) =>
  `${error?.name ?? 'Error'}${error?.code ? ` (${error.code})` : ''}`;

/**
 * The read side of global images, cached in process.
 *
 * Nothing here throws. Every failure (an unreachable database, a document
 * written by an older version of the code, an asset with no variants) ends in
 * that slot being absent from the payload, which the site reads as "use the
 * image you ship with". A broken database costs the site its custom images,
 * never its home page.
 *
 * @param {object} deps
 * @param {{ list: () => Promise<any[]> }} deps.repository
 * @param {import('../lib/storage/types.js').ObjectStorage} [deps.storage] held for
 *   the write path, which deletes the objects behind a replaced asset
 * @param {number} [deps.ttlMs]
 * @param {() => number} [deps.now] injectable clock, so tests do not sleep
 * @param {typeof toRenderableImage} [deps.toRenderable] injectable renderer
 */
export function createGlobalImagesService({
  repository,
  storage,
  ttlMs = DEFAULT_TTL_MS,
  now = Date.now,
  toRenderable = toRenderableImage,
}) {
  /** @type {{ at: number, payload: { slots: Record<string, any> } } | null} */
  let cached = null;

  /** Turns one stored record into a renderable image, or null with a reason. */
  const render = (record) => {
    const slot = record?.slot;
    // An unknown key is a row left behind by a slot that has been removed from
    // the registry. Ignoring it also keeps a key like __proto__ out of the
    // payload object below.
    if (!findSlot(slot)) {
      console.error('global-images: ignoring a record for an unknown slot');
      return null;
    }

    if (!record.asset?.variants?.length) {
      console.error(`global-images: slot ${slot} has no image variants, falling back to the default`);
      return null;
    }

    try {
      const image = toRenderable(record.asset, NO_ALT);
      if (typeof image?.src !== 'string') {
        console.error(`global-images: slot ${slot} rendered to nothing usable`);
        return null;
      }
      return image;
    } catch (error) {
      console.error(`global-images: slot ${slot} could not be rendered: ${describe(error)}`);
      return null;
    }
  };

  const build = async () => {
    let records;
    try {
      records = await repository.list();
    } catch (error) {
      console.error(`global-images: read failed, serving defaults: ${describe(error)}`);
      return { slots: {} };
    }

    const slots = {};
    for (const record of Array.isArray(records) ? records : []) {
      const image = render(record);
      if (image) slots[record.slot] = image;
    }
    return { slots };
  };

  return {
    /**
     * `{ slots: { [slotKey]: RenderableImage } }` holding only the slots that
     * have a usable custom image.
     */
    async readAll() {
      if (cached && now() - cached.at < ttlMs) return cached.payload;

      // A failed read is cached like any other, so a database that is down is
      // asked once per TTL instead of once per page render.
      const payload = await build();
      cached = { at: now(), payload };
      return payload;
    },

    /** Drops the cache, so the next read sees a just uploaded or cleared slot. */
    invalidate() {
      cached = null;
    },
  };
}
