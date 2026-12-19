/**
 * Pixel work. Owns nothing but bytes in, bytes out.
 *
 * @typedef {import('./types.js').ImageProfile} ImageProfile
 */

import crypto from 'node:crypto';
import sharp from 'sharp';
import { ImageProcessingError } from './types.js';

/*
 * sharp names codecs ("jpeg"), profiles list mime types ("image/jpeg"), so the
 * two have to be mapped. The map is explicit and closed: a format sharp learns
 * to decode later cannot slip past an allow list written before it existed.
 */
const FORMAT_TO_MIME = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  tiff: 'image/tiff',
};

/*
 * 16 hex characters is 64 bits of sha256. Long enough that two uploads never
 * collide in practice, short enough to keep object keys readable, and stable so
 * the same file re-uploaded lands on the same keys instead of duplicating.
 */
const HASH_CHARS = 16;

/** AVIF and HEIC share the "heif" container, so only mediaType tells them apart. */
const detectMime = (metadata) =>
  metadata.format === 'heif' ? metadata.mediaType : FORMAT_TO_MIME[metadata.format];

/**
 * Runs sharp and never lets its error escape. sharp messages name vips
 * internals and can quote bytes from the file, neither of which belongs in a
 * response, and every failure here means the same thing to a user: bad bytes.
 *
 * @template T
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
async function decoding(work) {
  try {
    return await work();
  } catch {
    throw new ImageProcessingError(
      'CORRUPT',
      'Could not read this image. The file may be incomplete or damaged.',
    );
  }
}

/**
 * Decodes, validates and re-encodes one upload into the profile's widths.
 *
 * The input type is decided by decoding the bytes, never by the file name or
 * the client's content type. EXIF orientation is applied and then all metadata
 * is dropped, so uploads cannot carry camera or location data onto the site.
 * Widths larger than the original are skipped rather than upscaled.
 *
 * @param {Buffer} input
 * @param {ImageProfile} profile
 * @returns {Promise<{ originalWidth: number, originalHeight: number, contentHash: string,
 *   variants: { width: number, height: number, buffer: Buffer }[] }>}
 * @throws {import('./types.js').ImageProcessingError} CORRUPT, UNSUPPORTED_TYPE or TOO_MANY_PIXELS
 */
export async function processImage(input, profile) {
  const metadata = await decoding(() => sharp(input).metadata());

  const mime = detectMime(metadata);
  if (!profile.allowedInputTypes.includes(mime)) {
    throw new ImageProcessingError(
      'UNSUPPORTED_TYPE',
      `Unsupported image type. Accepted: ${profile.allowedInputTypes.join(', ')}.`,
    );
  }

  // What the viewer will see: EXIF orientation can swap the stored dimensions.
  const { width: originalWidth, height: originalHeight } = metadata.autoOrient ?? {};
  if (!originalWidth || !originalHeight) {
    throw new ImageProcessingError('CORRUPT', 'Could not read this image. It has no dimensions.');
  }

  // Checked off the header, before any resizing: a decompression bomb is a few
  // kilobytes of input and gigabytes of pixels, so it has to be rejected here.
  if (originalWidth * originalHeight > profile.maxPixels) {
    throw new ImageProcessingError(
      'TOO_MANY_PIXELS',
      `Image is too large to process. The limit is ${profile.maxPixels} pixels.`,
    );
  }

  // Never upscale. If every profile width is bigger than the original, the
  // original width is the one variant worth having.
  const fitting = profile.widths.filter((width) => width <= originalWidth);
  const widths = fitting.length > 0 ? fitting : [originalWidth];

  const variants = await Promise.all(widths.map((width) => encode(input, width, profile)));

  return {
    originalWidth,
    originalHeight,
    contentHash: crypto.createHash('sha256').update(input).digest('hex').slice(0, HASH_CHARS),
    variants,
  };
}

/**
 * One re-encoded variant. sharp keeps no metadata unless asked to, so the
 * output carries no EXIF, no GPS and no colour profile from the upload.
 *
 * @param {Buffer} input
 * @param {number} width
 * @param {ImageProfile} profile
 */
async function encode(input, width, profile) {
  const buffer = await decoding(() =>
    sharp(input)
      .rotate() // no argument: apply whatever the EXIF orientation tag says
      .resize({ width })
      .toFormat(profile.format, { quality: profile.quality })
      .toBuffer(),
  );

  // Read back rather than predicted: rounding the height is the encoder's call.
  const encoded = await decoding(() => sharp(buffer).metadata());
  return { width: encoded.width, height: encoded.height, buffer };
}
