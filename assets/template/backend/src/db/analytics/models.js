import { Schema } from 'mongoose';

/**
 * The analytics database: daily counts, kept apart from the site's own data
 * (its own database on the same server, opened with connection.useDb).
 *
 * Counts hold no visitor: no address, no user agent, no hash. Hashes live
 * only in `seen`, and salts only in `salts`, both deleted 48 hours after their
 * day, after which a hash can never be traced back to anyone.
 *
 * Every count carries `at`, its day as a Date, and is deleted two years later
 * by MongoDB itself (a TTL index): there is no clean-up job to run.
 *
 * Days are dates in the portal's time zone (PORTAL_TIMEZONE), "YYYY-MM-DD".
 */
export const KEEP_COUNTS_SECONDS = 730 * 86_400;
const KEEP_SIGHTINGS_SECONDS = 2 * 86_400;

const options = (collection) => ({ strict: 'throw', versionKey: false, collection });
const day = { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ };
const at = { type: Date, required: true };

/** The whole site, per day. */
export const siteDaySchema = new Schema({ day, at, views: { type: Number, default: 0 }, visits: { type: Number, default: 0 }, visitors: { type: Number, default: 0 } }, options('site_days'));
siteDaySchema.index({ day: 1 }, { unique: true });
siteDaySchema.index({ at: 1 }, { expireAfterSeconds: KEEP_COUNTS_SECONDS });

/** One counted path, per day. */
export const pageDaySchema = new Schema({ day, at, path: { type: String, required: true }, views: { type: Number, default: 0 }, visitors: { type: Number, default: 0 } }, options('page_days'));
pageDaySchema.index({ day: 1, path: 1 }, { unique: true });
pageDaySchema.index({ path: 1, day: 1 });
pageDaySchema.index({ at: 1 }, { expireAfterSeconds: KEEP_COUNTS_SECONDS });

/** Visits by country, referring site and device, per day. */
export const visitDaySchema = new Schema(
  { day, at, kind: { type: String, required: true, enum: ['country', 'referrer', 'device'] }, value: { type: String, required: true }, visits: { type: Number, default: 0 } },
  options('visit_days'),
);
visitDaySchema.index({ day: 1, kind: 1, value: 1 }, { unique: true });
visitDaySchema.index({ at: 1 }, { expireAfterSeconds: KEEP_COUNTS_SECONDS });

/** Views by the language the page was read in (an enabled language's code), per page, per day. */
export const languageDaySchema = new Schema(
  { day, at, path: { type: String, required: true }, lang: { type: String, required: true, maxlength: 35 }, views: { type: Number, default: 0 } },
  options('language_days'),
);
languageDaySchema.index({ day: 1, path: 1, lang: 1 }, { unique: true });
languageDaySchema.index({ at: 1 }, { expireAfterSeconds: KEEP_COUNTS_SECONDS });

/** Events (lib/analytics/paths.js), per day; `org` is the department an event belongs to, or null. */
export const eventDaySchema = new Schema(
  { day, at, name: { type: String, required: true }, org: { type: String, default: null }, key: { type: String, required: true }, count: { type: Number, default: 0 } },
  options('event_days'),
);
eventDaySchema.index({ day: 1, name: 1, org: 1, key: 1 }, { unique: true });
eventDaySchema.index({ name: 1, org: 1, day: 1 });
eventDaySchema.index({ at: 1 }, { expireAfterSeconds: KEEP_COUNTS_SECONDS });

/**
 * Who has been seen today: one row per visitor (path "") with the time of
 * their last view, and one per visitor per page. Deleted after 48 hours.
 */
export const seenSchema = new Schema(
  { day, hash: { type: String, required: true }, path: { type: String, default: '' }, at, lastAt: { type: Date } },
  options('seen'),
);
seenSchema.index({ day: 1, hash: 1, path: 1 }, { unique: true });
seenSchema.index({ at: 1 }, { expireAfterSeconds: KEEP_SIGHTINGS_SECONDS });

/** One random salt per day, deleted after 48 hours. */
export const saltSchema = new Schema({ day, salt: { type: String, required: true }, at }, options('salts'));
saltSchema.index({ day: 1 }, { unique: true });
saltSchema.index({ at: 1 }, { expireAfterSeconds: KEEP_SIGHTINGS_SECONDS });

/**
 * Creates any analytics index that does not exist yet; run at every start-up.
 * Unlike `db:indexes` (syncIndexes) it only ever adds, never drops, so it is
 * safe to run unattended, and it guarantees the expiry rules above exist on a
 * fresh database. A failure is logged, not fatal: counting works without them.
 */
export async function ensureAnalyticsIndexes(models, log = console) {
  const results = await Promise.allSettled(Object.values(models).map((model) => model.createIndexes()));
  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') {
      log.warn(`analytics: indexes for ${Object.keys(models)[index]} could not be created (${result.reason?.message ?? result.reason})`);
    }
  }
}

/** The analytics models, on the analytics database of the app's own connection. */
export function registerAnalyticsModels(connection, dbName) {
  const db = connection.useDb(dbName, { useCache: true });
  return {
    SiteDay: db.model('SiteDay', siteDaySchema),
    PageDay: db.model('PageDay', pageDaySchema),
    VisitDay: db.model('VisitDay', visitDaySchema),
    LanguageDay: db.model('LanguageDay', languageDaySchema),
    EventDay: db.model('EventDay', eventDaySchema),
    Seen: db.model('Seen', seenSchema),
    Salt: db.model('Salt', saltSchema),
  };
}
