/**
 * The slot registry: the single list of images an admin can replace.
 *
 * Adding a slot is one entry here plus one default entry in the frontend
 * registry (frontend/src/lib/global-images/slots.ts), which owns the image that
 * ships with the site. Nothing else needs to change.
 *
 * @typedef {object} GlobalImageSlot
 * @property {string} key stable id, used in the url and as the mongo _id
 * @property {string} label shown in the admin list
 * @property {string} description what the image is used for
 * @property {string} profile name of the processing profile
 */

/** @type {GlobalImageSlot[]} */
export const GLOBAL_IMAGE_SLOTS = [
  {
    key: 'hero',
    label: 'Home hero',
    description: 'Full width image behind the headline on the home page.',
    profile: 'wide',
  },
];

const BY_KEY = new Map(GLOBAL_IMAGE_SLOTS.map((slot) => [slot.key, slot]));

/**
 * Looks a slot up. Returns null rather than throwing so a request carrying an
 * unknown key becomes a 404, never an arbitrary storage path.
 *
 * @param {unknown} key
 * @returns {GlobalImageSlot | null}
 */
export function findSlot(key) {
  return typeof key === 'string' ? (BY_KEY.get(key) ?? null) : null;
}

/** Storage namespace for a slot. Keeps every slot in its own prefix. */
export const slotNamespace = (key) => `global-images/${key}`;
