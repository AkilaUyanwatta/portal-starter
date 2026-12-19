import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import sharp from 'sharp';
import { processImage } from '../src/lib/images/process.js';

/*
 * Every fixture is generated here with sharp: no binary files in the repo, and
 * the test says out loud what makes each input interesting.
 */
const canvas = (width, height) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } } });

const jpeg = (width, height) => canvas(width, height).jpeg().toBuffer();

const BASE_PROFILE = {
  name: 'test',
  widths: [100, 200, 400],
  format: 'webp',
  quality: 78,
  maxBytes: 10 * 1024 * 1024,
  maxPixels: 50_000_000,
  allowedInputTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/avif'],
};

const profile = (overrides = {}) => ({ ...BASE_PROFILE, ...overrides });

/** Asserts the call fails as an ImageProcessingError carrying one code. */
const rejectsWith = (code, promise) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.name, 'ImageProcessingError');
    assert.equal(error.code, code);
    return true;
  });

describe('processImage', () => {
  test('turns a JPEG into one variant per profile width', async () => {
    const result = await processImage(await jpeg(800, 600), profile());

    assert.deepEqual(
      result.variants.map((variant) => variant.width),
      [100, 200, 400],
    );
    assert.equal(result.originalWidth, 800);
    assert.equal(result.originalHeight, 600);
  });

  test('re-encodes every variant to the profile format', async () => {
    const result = await processImage(await jpeg(800, 600), profile());

    for (const variant of result.variants) {
      assert.equal((await sharp(variant.buffer).metadata()).format, 'webp');
    }
  });

  test('reports the dimensions the encoded buffer really has', async () => {
    const result = await processImage(await jpeg(800, 600), profile());

    for (const variant of result.variants) {
      const encoded = await sharp(variant.buffer).metadata();
      assert.deepEqual([variant.width, variant.height], [encoded.width, encoded.height]);
    }
  });

  test('accepts a PNG, since the profile allows one', async () => {
    const png = await canvas(300, 300).png().toBuffer();
    const result = await processImage(png, profile());

    assert.equal(result.originalWidth, 300);
    assert.ok(result.variants.length > 0);
  });

  test('raises CORRUPT for a truncated file', async () => {
    const full = await jpeg(800, 600);
    const truncated = full.subarray(0, Math.floor(full.length / 2));

    await rejectsWith('CORRUPT', processImage(truncated, profile()));
  });

  /*
   * Bytes that are not an image at all read as CORRUPT, not UNSUPPORTED_TYPE:
   * no decoder recognises them, so there is no detected type to compare with
   * the allow list, and the honest answer is "these bytes are not readable".
   * Both codes are a 4xx for the caller, so nothing downstream cares which.
   */
  test('raises CORRUPT for bytes that are not an image despite the file name', async () => {
    const notAnImage = Buffer.from('plain text saved as holiday-photo.jpg');

    await rejectsWith('CORRUPT', processImage(notAnImage, profile()));
  });

  test('raises UNSUPPORTED_TYPE for a GIF, which sharp can decode but the profile excludes', async () => {
    const gif = await canvas(200, 200).gif().toBuffer();

    await rejectsWith('UNSUPPORTED_TYPE', processImage(gif, profile()));
  });

  test('raises UNSUPPORTED_TYPE for an SVG, so no markup reaches storage', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200"/></svg>',
    );

    await rejectsWith('UNSUPPORTED_TYPE', processImage(svg, profile()));
  });

  test('raises TOO_MANY_PIXELS when the pixel count is over the cap', async () => {
    const tiny = profile({ maxPixels: 100 });

    await rejectsWith('TOO_MANY_PIXELS', processImage(await jpeg(200, 200), tiny));
  });

  test('applies EXIF orientation, so a rotated photo reports swapped dimensions', async () => {
    // Orientation 6 means "stored landscape, display portrait".
    const rotated = await canvas(400, 200).withMetadata({ orientation: 6 }).jpeg().toBuffer();

    const result = await processImage(rotated, profile());

    assert.deepEqual([result.originalWidth, result.originalHeight], [200, 400]);
    const largest = result.variants.at(-1);
    assert.ok(largest.height > largest.width, 'variant should be taller than it is wide');
  });

  test('strips metadata, so camera and GPS data never reach the public site', async () => {
    const tagged = await canvas(400, 300)
      .withExif({ IFD0: { Make: 'Test Camera' }, GPS: { GPSLatitudeRef: 'N' } })
      .jpeg()
      .toBuffer();
    assert.ok((await sharp(tagged).metadata()).exif, 'fixture should carry EXIF to begin with');

    const result = await processImage(tagged, profile());

    for (const variant of result.variants) {
      const encoded = await sharp(variant.buffer).metadata();
      assert.equal(encoded.exif, undefined);
      assert.equal(encoded.hasProfile, false);
    }
  });

  test('skips widths larger than the original instead of upscaling', async () => {
    const result = await processImage(await jpeg(150, 150), profile());

    assert.deepEqual(
      result.variants.map((variant) => variant.width),
      [100],
    );
  });

  test('still produces one variant at the original width when every width is too large', async () => {
    const result = await processImage(await jpeg(50, 40), profile());

    assert.equal(result.variants.length, 1);
    assert.deepEqual([result.variants[0].width, result.variants[0].height], [50, 40]);
  });

  test('gives the same contentHash for the same bytes', async () => {
    const bytes = await jpeg(300, 200);

    const first = await processImage(bytes, profile());
    const second = await processImage(Buffer.from(bytes), profile());

    assert.equal(first.contentHash, second.contentHash);
  });

  test('gives a different contentHash for different bytes', async () => {
    const first = await processImage(await jpeg(300, 200), profile());
    const second = await processImage(await canvas(300, 200).png().toBuffer(), profile());

    assert.notEqual(first.contentHash, second.contentHash);
  });

  test('keeps the contentHash short and hex, so it is usable in an object key', async () => {
    const { contentHash } = await processImage(await jpeg(300, 200), profile());

    assert.match(contentHash, /^[0-9a-f]{16}$/);
  });
});
