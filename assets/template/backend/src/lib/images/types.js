/**
 * Shared shapes for the generic image layer.
 *
 * This layer knows nothing about slots, admin pages, auth or Mongo. It takes
 * bytes, a profile and a namespace, and gives back an ImageAsset. Any feature
 * that needs images reuses it with its own persistence.
 *
 * @typedef {object} ImageProfile
 * @property {string} name
 * @property {number[]} widths widths to generate, largest last
 * @property {"webp" | "avif"} format
 * @property {number} quality
 * @property {number} maxBytes largest accepted upload
 * @property {number} maxPixels largest accepted width times height
 * @property {string[]} allowedInputTypes mime types accepted after sniffing
 *
 * @typedef {object} ImageVariant
 * @property {number} width
 * @property {number} height
 * @property {string} key object key in storage
 *
 * @typedef {object} ImageAsset
 * @property {string} namespace
 * @property {string} contentHash
 * @property {string} profile profile name
 * @property {string} format
 * @property {number} originalWidth
 * @property {number} originalHeight
 * @property {ImageVariant[]} variants
 *
 * @typedef {object} RenderableImage
 * @property {string} src
 * @property {string} srcset
 * @property {number} width
 * @property {number} height
 * @property {string} alt
 * @property {string} [sizes]
 */

/** Codes a caller can branch on without matching message text. */
export const IMAGE_ERROR_CODES = /** @type {const} */ ({
  TOO_LARGE: 'TOO_LARGE',
  UNSUPPORTED_TYPE: 'UNSUPPORTED_TYPE',
  CORRUPT: 'CORRUPT',
  TOO_MANY_PIXELS: 'TOO_MANY_PIXELS',
});

/** Anything wrong with the bytes a caller handed us. Never a server fault. */
export class ImageProcessingError extends Error {
  /**
   * @param {keyof typeof IMAGE_ERROR_CODES} code
   * @param {string} message safe to show a user, never echoes file content
   */
  constructor(code, message) {
    super(message);
    this.name = 'ImageProcessingError';
    this.code = code;
  }
}
