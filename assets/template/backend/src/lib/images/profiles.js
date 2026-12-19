/**
 * Named processing profiles. Config only, no logic beyond a lookup.
 *
 * @typedef {import('./types.js').ImageProfile} ImageProfile
 */

/** JPEG, PNG, WebP and AVIF in, as reported by the decoder and not by the client. */
const ALLOWED_INPUT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

/** 50 megapixels: a decompression bomb costs memory long before it costs bytes. */
const DEFAULT_MAX_PIXELS = 50_000_000;

const maxBytes = () => {
  const configured = Number(process.env.IMAGE_MAX_BYTES);
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_MAX_BYTES;
};

/** @returns {Record<string, ImageProfile>} */
const buildProfiles = () => ({
  standard: {
    name: 'standard',
    widths: [400, 800, 1600],
    format: 'webp',
    quality: 78,
    maxBytes: maxBytes(),
    maxPixels: DEFAULT_MAX_PIXELS,
    allowedInputTypes: ALLOWED_INPUT_TYPES,
  },
  wide: {
    name: 'wide',
    widths: [800, 1600, 2400],
    format: 'webp',
    quality: 78,
    maxBytes: maxBytes(),
    maxPixels: DEFAULT_MAX_PIXELS,
    allowedInputTypes: ALLOWED_INPUT_TYPES,
  },
});

/**
 * Looks up a profile by name. Throws for an unknown name, so a typo fails at
 * the call site instead of silently producing the wrong widths.
 *
 * @param {string} name
 * @returns {ImageProfile}
 */
export function getProfile(name) {
  const profiles = buildProfiles();
  // hasOwn, not a bare lookup: otherwise "constructor" answers with a function.
  if (typeof name !== 'string' || !Object.hasOwn(profiles, name)) {
    throw new Error(`Unknown image profile: ${name}`);
  }
  return profiles[name];
}

/** @returns {string[]} */
export const profileNames = () => Object.keys(buildProfiles());
