/**
 * What the analytics will count, and nothing else: the only shapes a counted
 * path and an event may take. The site's tracker (frontend
 * lib/analytics/tracker.ts) sends these shapes; anything else sent to
 * /collect is ignored, so the counts cannot be filled with junk.
 */

/**
 * A public page, as the tracker names it: one or two lowercase segments,
 * with an item page's slug as the second (/items/<slug>). Query strings
 * never arrive: the tracker drops them.
 */
const COUNTED_PATH = /^\/(?:[a-z0-9-]{1,60}(?:\/[a-z0-9-]{1,120})?)?$/;

/** Never counted, even if asked: staff pages and the pages that carry a sign-in. */
const NEVER = /^\/(?:admin|login|set-password)(?:\/|$)/;

export const isCountedPath = (path) => typeof path === 'string' && COUNTED_PATH.test(path) && !NEVER.test(path);

const SLUG = /^[a-z0-9-]{1,120}$/;
/**
 * The events counted, each with whether it belongs to a department (`org`)
 * and the shape of its key,
 * e.g. `'apply-click': { org: true, key: (key) => SLUG.test(key) }`.
 * None yet: every event sent is ignored until one is listed here.
 */
export const EVENTS = {};

/**
 * The language a view is counted under: the code as sent when it is one of the
 * enabled languages (services/languages.js), anything else English.
 *
 * @param {unknown} lang
 * @param {Set<string>} enabled the enabled language codes
 */
export const acceptLanguage = (lang, enabled) => (typeof lang === 'string' && enabled.has(lang) ? lang : 'en');

/** An event as it will be stored, or null when it is not one of ours. */
export function acceptEvent({ name, org, key }) {
  const rule = typeof name === 'string' && Object.hasOwn(EVENTS, name) ? EVENTS[name] : null;
  if (!rule || !rule.key(key)) return null;
  if (rule.org) return typeof org === 'string' && SLUG.test(org) ? { name, org, key } : null;
  return { name, org: null, key };
}
