import { ConflictError } from '../db/errors.js';

/**
 * Slugs for the records the public addresses by name (for example articles,
 * categories): made from the English name once, at creation, and kept on
 * rename. Nothing is ever deleted, so a slug, once taken, is never reused.
 */

/** "Heavy Truck Driver (Riyadh)" → "heavy-truck-driver-riyadh"; `fallback` when nothing Latin is left. */
export function slugify(text, fallback = 'item') {
  const slug = String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || fallback;
}

const MAX_TRIES = 50;

/**
 * Creates the record under the first free slug: `base`, then `base-2`,
 * `base-3`... The unique index decides what is free, so two people saving the
 * same title at once still get two slugs.
 *
 * @param {string} base
 * @param {(slug: string) => Promise<any>} create rejects with ConflictError when the slug is taken
 */
export async function createWithFreeSlug(base, create) {
  for (let n = 1; n <= MAX_TRIES; n += 1) {
    try {
      return await create(n === 1 ? base : `${base}-${n}`);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new ConflictError('no free slug for that name');
}
