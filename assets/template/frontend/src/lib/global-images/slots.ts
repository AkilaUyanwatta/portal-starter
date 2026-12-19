import type { SlotKey } from './types';

/**
 * The image that ships with the site for each slot, and its alt text.
 *
 * `image` is a key into the generated default image manifest, which
 * scripts/build-images.mjs fills from src/data/images.ts. Adding a slot is one
 * entry here and one in backend/src/lib/global-images/slots.js.
 */
export const SLOT_DEFAULTS: Record<SlotKey, { image: string; alt: string }> = {
  hero: {
    image: 'hero',
    alt: 'Soft abstract gradient in blue and teal',
  },
};
