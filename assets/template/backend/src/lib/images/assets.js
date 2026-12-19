/**
 * Ties processing to storage. The only part of the generic layer that knows
 * both halves exist.
 *
 * @typedef {import('./types.js').ImageAsset} ImageAsset
 * @typedef {import('./types.js').ImageProfile} ImageProfile
 * @typedef {import('./types.js').RenderableImage} RenderableImage
 */
import { processImage } from './process.js';
import { createStorage, storageConfigFromEnv } from '../storage/index.js';
import { IMMUTABLE_CACHE_CONTROL } from '../storage/types.js';

/**
 * Namespaces become part of the object key, so they are restricted to
 * characters that cannot walk out of their prefix.
 */
export const NAMESPACE_PATTERN = /^[a-z0-9]([a-z0-9/-]*[a-z0-9])?$/;

/** One client for the process, built on first use so importing costs nothing. */
let defaultStorage;
const sharedStorage = () => (defaultStorage ??= createStorage(storageConfigFromEnv()));

/** Rejects anything that could reach outside its own prefix. */
function assertNamespace(namespace) {
  if (typeof namespace !== 'string' || !NAMESPACE_PATTERN.test(namespace) || namespace.includes('//')) {
    throw new Error(`Unsafe image namespace: ${String(namespace)}`);
  }
}

/**
 * Processes the bytes and writes every variant to storage.
 *
 * Keys are {namespace}/{contentHash}/{width}.{ext}. The hash means a new upload
 * never overwrites an old object, so readers holding the previous asset keep
 * working until it is deleted.
 *
 * @param {{ namespace: string, input: Buffer, profile: ImageProfile }} params
 * @param {{ storage?: import('../storage/types.js').ObjectStorage }} [options]
 * @returns {Promise<ImageAsset>}
 */
export async function storeImageAsset({ namespace, input, profile }, { storage } = {}) {
  assertNamespace(namespace);
  const objects = storage ?? sharedStorage();

  const processed = await processImage(input, profile);
  const contentType = `image/${profile.format}`;

  /** @type {import('./types.js').ImageVariant[]} */
  const written = [];
  try {
    for (const variant of processed.variants) {
      const key = `${namespace}/${processed.contentHash}/${variant.width}.${profile.format}`;
      await objects.putObject(key, variant.buffer, contentType, IMMUTABLE_CACHE_CONTROL);
      written.push({ width: variant.width, height: variant.height, key });
    }
  } catch (error) {
    // Half an asset is worse than none: nothing will reference these keys, so
    // remove what did land before giving the error back.
    if (written.length > 0) {
      await objects.deleteObjects(written.map((variant) => variant.key)).catch(() => {});
    }
    throw error;
  }

  return {
    namespace,
    contentHash: processed.contentHash,
    profile: profile.name,
    format: profile.format,
    originalWidth: processed.originalWidth,
    originalHeight: processed.originalHeight,
    variants: written,
  };
}

/**
 * Removes every object of an asset. Best effort by design: a failure here
 * leaves an orphan in the bucket, which is cheaper than failing the request.
 *
 * @param {ImageAsset} asset
 * @param {{ storage?: import('../storage/types.js').ObjectStorage }} [options]
 * @returns {Promise<void>}
 */
export async function deleteImageAsset(asset, { storage } = {}) {
  const keys = (asset?.variants ?? []).map((variant) => variant.key).filter(Boolean);
  if (keys.length === 0) return;

  await (storage ?? sharedStorage()).deleteObjects(keys);
}

/**
 * Turns a stored asset into what a browser needs: the largest variant as src,
 * every variant as srcset, and the dimensions of the largest so the layout does
 * not shift while it loads.
 *
 * @param {ImageAsset} asset
 * @param {string} [alt] omitted from the payload when empty, because the caller
 *   that renders the image owns its alt text
 * @param {string} [sizes]
 * @param {{ storage?: import('../storage/types.js').ObjectStorage }} [options]
 * @returns {RenderableImage}
 */
export function toRenderableImage(asset, alt, sizes, { storage } = {}) {
  const variants = asset?.variants ?? [];
  if (variants.length === 0) throw new Error('Cannot render an asset with no variants');

  const objects = storage ?? sharedStorage();
  const ordered = [...variants].sort((left, right) => left.width - right.width);
  const largest = ordered[ordered.length - 1];

  return {
    src: objects.publicUrl(largest.key),
    srcset: ordered.map((variant) => `${objects.publicUrl(variant.key)} ${variant.width}w`).join(', '),
    width: largest.width,
    height: largest.height,
    ...(alt ? { alt } : {}),
    ...(sizes ? { sizes } : {}),
  };
}
