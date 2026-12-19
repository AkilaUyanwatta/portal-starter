import { mapDbError } from '../errors.js';

/**
 * The analytics database's only queries (models in db/analytics/models.js).
 *
 * Writes are upserts that add to a day's counts. They filter on plain
 * equality, so find()'s sanitising leaves them alone. Every read that takes a
 * range of days is an aggregation, which is not sanitised, so `$gte` / `$lte` /
 * `$in` need no trusted().
 */
const READ_TIMEOUT_MS = 5_000;
const WRITE_TIMEOUT_MS = 5_000;

const dayDate = (day) => new Date(`${day}T00:00:00Z`);
const upsert = (filter, inc, day) => ({
  updateOne: { filter, update: { $inc: inc, $setOnInsert: { at: dayDate(day) } }, upsert: true },
});

/** @param {ReturnType<import('../analytics/models.js').registerAnalyticsModels>} models */
export function createAnalyticsRepository({ SiteDay, PageDay, VisitDay, LanguageDay, EventDay, Seen, Salt }) {
  const write = async (operation) => {
    try {
      return await operation();
    } catch (error) {
      throw mapDbError(error);
    }
  };

  const aggregate = (model, pipeline) => model.aggregate(pipeline).option({ maxTimeMS: READ_TIMEOUT_MS }).exec();
  const inRange = (from, to, extra = {}) => ({ $match: { day: { $gte: from, $lte: to }, ...extra } });

  return {
    /** The day's salt, made the first time it is asked for. */
    async saltFor(day, make) {
      const doc = await write(() =>
        Salt.findOneAndUpdate(
          { day },
          { $setOnInsert: { salt: make(), at: dayDate(day) } },
          { upsert: true, returnDocument: 'after', lean: true, maxTimeMS: WRITE_TIMEOUT_MS },
        ).exec(),
      );
      return doc.salt;
    },

    /**
     * Notes a view by `hash` of `path` at `now`. Answers whether the visitor
     * is new today, whether this starts a new visit (first view, or more than
     * `visitGapMs` after their last), and whether they are new to this page today.
     */
    async sighting({ day, hash, path, now, visitGapMs }) {
      const options = { upsert: true, returnDocument: 'before', lean: true, maxTimeMS: WRITE_TIMEOUT_MS };
      const [visitor, page] = await write(() =>
        Promise.all([
          Seen.findOneAndUpdate({ day, hash, path: '' }, { $setOnInsert: { at: now }, $set: { lastAt: now } }, options).exec(),
          Seen.findOneAndUpdate({ day, hash, path }, { $setOnInsert: { at: now } }, options).exec(),
        ]),
      );
      return {
        newVisitor: !visitor,
        newVisit: !visitor || now - visitor.lastAt > visitGapMs,
        newPageVisitor: !page,
      };
    },

    /** One view: the site's and the page's counts, its language, and, for a new visit, its country, referrer and device. */
    async recordView({ day, path, newVisitor, newVisit, newPageVisitor, country, referrer, device, language = 'en' }) {
      await write(() =>
        Promise.all([
          SiteDay.bulkWrite([upsert({ day }, { views: 1, visits: newVisit ? 1 : 0, visitors: newVisitor ? 1 : 0 }, day)], { ordered: false }),
          PageDay.bulkWrite([upsert({ day, path }, { views: 1, visitors: newPageVisitor ? 1 : 0 }, day)], { ordered: false }),
          LanguageDay.bulkWrite([upsert({ day, path, lang: language }, { views: 1 }, day)], { ordered: false }),
          newVisit
            ? VisitDay.bulkWrite(
                [
                  upsert({ day, kind: 'country', value: country ?? 'unknown' }, { visits: 1 }, day),
                  upsert({ day, kind: 'device', value: device }, { visits: 1 }, day),
                  ...(referrer ? [upsert({ day, kind: 'referrer', value: referrer }, { visits: 1 }, day)] : []),
                ],
                { ordered: false },
              )
            : null,
        ]),
      );
    },

    async recordEvent({ day, name, org, key }) {
      await write(() => EventDay.bulkWrite([upsert({ day, name, org, key }, { count: 1 }, day)], { ordered: false }));
    },

    // ---------- reads ----------

    /** The whole site's counts per day, oldest first. */
    siteDays: (from, to) => aggregate(SiteDay, [inRange(from, to), { $sort: { day: 1 } }, { $project: { _id: 0, day: 1, views: 1, visits: 1, visitors: 1 } }]),

    /** Views per path over the range, most first. */
    pageTotals: (from, to, limit) =>
      aggregate(PageDay, [
        inRange(from, to),
        { $group: { _id: '$path', views: { $sum: '$views' } } },
        { $sort: { views: -1, _id: 1 } },
        ...(limit ? [{ $limit: limit }] : []),
        { $project: { _id: 0, path: '$_id', views: 1 } },
      ]),

    /** Visits by one kind (country, referrer, device), most first. */
    visitTotals: (from, to, kind, limit) =>
      aggregate(VisitDay, [
        inRange(from, to, { kind }),
        { $group: { _id: '$value', visits: { $sum: '$visits' } } },
        { $sort: { visits: -1, _id: 1 } },
        { $limit: limit },
        { $project: { _id: 0, value: '$_id', visits: 1 } },
      ]),

    /** Views per language over the range, most first. */
    languageTotals: (from, to) =>
      aggregate(LanguageDay, [
        inRange(from, to),
        { $group: { _id: '$lang', views: { $sum: '$views' } } },
        { $sort: { views: -1, _id: 1 } },
        { $project: { _id: 0, lang: '$_id', views: 1 } },
      ]),
  };
}
