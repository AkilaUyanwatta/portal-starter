import { isbot } from 'isbot';
import { acceptEvent, acceptLanguage, isCountedPath } from '../lib/analytics/paths.js';
import { deviceOf, newSalt, portalDay, referrerDomain, visitorHash } from '../lib/analytics/visitor.js';

/** A visitor's views more than this apart are two visits. */
export const VISIT_GAP_MS = 30 * 60_000;

/**
 * Recording what the public does: one view or one event at a time, into the
 * day's counts.
 *
 * Nothing is recorded for a bot, a browser asking not to be tracked, or a path
 * or event that is not one of ours. The address and user agent are used here,
 * in memory, for a hash and a country, and never stored.
 *
 * @param {object} deps
 * @param {ReturnType<import('../db/repositories/analytics.js').createAnalyticsRepository>} deps.repository
 * @param {(address: string) => string | null} deps.lookupCountry
 * @param {{ enabledCodes: () => Promise<Set<string>> }} deps.languages services/languages.js: which languages a view may be counted under
 * @param {string[]} [deps.ownHosts] this site's hosts: a referrer from one of them is not "another site"
 * @param {string} [deps.timeZone] the zone a day is counted in (PORTAL_TIMEZONE)
 * @param {() => Date} [deps.now]
 */
export function createCollector({ repository, lookupCountry, languages, ownHosts = [], timeZone = 'UTC', now = () => new Date() }) {
  const salts = new Map();

  /** Today's salt, from memory after the first ask; yesterday's is forgotten. */
  const saltFor = async (day) => {
    if (!salts.has(day)) {
      salts.clear();
      salts.set(day, repository.saltFor(day, newSalt));
    }
    try {
      return await salts.get(day);
    } catch (error) {
      salts.delete(day);
      throw error;
    }
  };

  const ignored = ({ userAgent, dnt }) => dnt === '1' || !userAgent || isbot(userAgent);

  return {
    /** @returns {Promise<boolean>} whether anything was recorded */
    async view({ path, referrer, lang, address, userAgent, dnt }) {
      if (ignored({ userAgent, dnt }) || !isCountedPath(path)) return false;
      const at = now();
      const day = portalDay(at, timeZone);
      const hash = visitorHash(await saltFor(day), address, userAgent);
      const { newVisitor, newVisit, newPageVisitor } = await repository.sighting({ day, hash, path, now: at, visitGapMs: VISIT_GAP_MS });
      await repository.recordView({
        day,
        path,
        newVisitor,
        newVisit,
        newPageVisitor,
        // Where a visit came from is a fact about the visit, so only its first view carries it.
        country: newVisit ? lookupCountry(address) : null,
        referrer: newVisit ? referrerDomain(referrer, ownHosts) : null,
        device: deviceOf(userAgent),
        language: acceptLanguage(lang, await languages.enabledCodes()),
      });
      return true;
    },

    /** @returns {Promise<boolean>} whether anything was recorded */
    async event({ name, org, key, userAgent, dnt }) {
      if (ignored({ userAgent, dnt })) return false;
      const accepted = acceptEvent({ name, org, key });
      if (!accepted) return false;
      await repository.recordEvent({ day: portalDay(now(), timeZone), ...accepted });
      return true;
    },
  };
}
