import { ValidationError } from '../db/errors.js';
import { portalDay } from '../lib/analytics/visitor.js';

/**
 * The analytics dashboard: the whole
 * site, for the portal team, read from the daily counts (repositories/analytics.js).
 *
 * Visitors are counted per day (the salt that recognises them changes daily),
 * so a period's visitors are its days' visitors added up.
 *
 * Answers are kept for `ttlMs`, per question and range, one load at a time.
 */

const DAY = 86_400_000;
export const RANGES = { '7d': 7, '30d': 30, '90d': 90, '12m': 12 };
const DEFAULT_RANGE = '30d';
const TOP = 20;

const LIST_TITLES = { '/': 'Home page' };

/**
 * Views per language: every language with views, and every enabled language
 * (0 where none), labelled with its English name (the code when it has none),
 * most first.
 */
const languagesOf = (rows, languages) => {
  const views = new Map(rows.map((row) => [row.lang, row.views]));
  for (const language of languages) if (language.enabled && !views.has(language.code)) views.set(language.code, 0);
  const labels = new Map(languages.map((language) => [language.code, language.englishName]));
  return [...views]
    .map(([lang, count]) => ({ lang, label: labels.get(lang) ?? lang, views: count }))
    .sort((a, b) => b.views - a.views);
};

const shiftDay = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const shiftMonth = (month, months) => {
  const [y, m] = month.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

/**
 * A range as whole days (in the portal's time zone) ending today, the buckets to show it in, and the
 * period of the same length before it.
 */
export function parseRange(value = DEFAULT_RANGE, now = new Date(), timeZone = 'UTC') {
  if (typeof value !== 'string' || !Object.hasOwn(RANGES, value)) {
    throw new ValidationError(`range must be one of ${Object.keys(RANGES).join(', ')}`);
  }
  const today = portalDay(now, timeZone);
  if (value === '12m') {
    const months = Array.from({ length: 12 }, (unused, index) => shiftMonth(today.slice(0, 7), index - 11));
    const from = `${months[0]}-01`;
    const previousFrom = `${shiftMonth(months[0], -12)}-01`;
    return { range: value, unit: 'month', from, to: today, previousFrom, previousTo: shiftDay(from, -1), buckets: months };
  }
  const days = RANGES[value];
  const from = shiftDay(today, -(days - 1));
  return {
    range: value,
    unit: 'day',
    from,
    to: today,
    previousFrom: shiftDay(from, -days),
    previousTo: shiftDay(from, -1),
    buckets: Array.from({ length: days }, (unused, index) => shiftDay(from, index)),
  };
}

/** Day counts in the range's buckets (days, or months), every bucket present, 0 where nothing was counted. */
function bucketed(range, rows, fields) {
  const totals = new Map(range.buckets.map((bucket) => [bucket, Object.fromEntries(fields.map((field) => [field, 0]))]));
  for (const row of rows) {
    const bucket = totals.get(range.unit === 'month' ? row.day.slice(0, 7) : row.day);
    if (bucket) for (const field of fields) bucket[field] += row[field] ?? 0;
  }
  return [...totals].map(([t, values]) => ({ t, ...values }));
}

const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);

/**
 * @param {object} deps
 * @param {ReturnType<import('../db/repositories/analytics.js').createAnalyticsRepository>} deps.repository
 * @param {{ listAll: () => Promise<{ code: string, englishName: string, enabled: boolean }[]> }} deps.languages services/languages.js
 * @param {string} [deps.timeZone] the zone a day is counted in (PORTAL_TIMEZONE)
 * @param {() => Date} [deps.now]
 * @param {number} [deps.ttlMs]
 */
export function createAnalyticsService({ repository, languages: languageList, timeZone = 'UTC', now = () => new Date(), ttlMs = 60_000 }) {
  const cache = new Map();
  const remember = (key, load) => {
    const hit = cache.get(key);
    if (hit && now().getTime() - hit.at < ttlMs) return hit.value;
    const value = load();
    cache.set(key, { at: now().getTime(), value });
    value.catch(() => cache.delete(key));
    return value;
  };


  const totalsOf = (days) => ({ visitors: sum(days, 'visitors'), visits: sum(days, 'visits'), pageviews: sum(days, 'views') });

  return {
    /** The whole site. Who may see it is the route's question (reports.read). */
    async overview(rangeName) {
      const range = parseRange(rangeName, now(), timeZone);
      return remember(`overview:${range.range}:${range.to}`, async () => {
        const { from, to } = range;
        const [days, previousDays, paths, countries, referrers, devices, languages, known] = await Promise.all([
          repository.siteDays(from, to),
          repository.siteDays(range.previousFrom, range.previousTo),
          repository.pageTotals(from, to),
          repository.visitTotals(from, to, 'country', TOP),
          repository.visitTotals(from, to, 'referrer', TOP),
          repository.visitTotals(from, to, 'device', TOP),
          repository.languageTotals(from, to),
          languageList.listAll(),
        ]);

        return {
          range: range.range,
          unit: range.unit,
          totals: { current: totalsOf(days), previous: totalsOf(previousDays) },
          series: bucketed(range, days, ['views', 'visits']).map(({ t, views, visits }) => ({ t, pageviews: views, visits })),
          pages: paths.slice(0, TOP).map(({ path, views }) => ({ path, title: LIST_TITLES[path] ?? path, views })),
          countries: countries.map(({ value, visits }) => ({ code: value === 'unknown' ? null : value, visits })),
          referrers: referrers.map(({ value, visits }) => ({ domain: value, visits })),
          devices: devices.map(({ value, visits }) => ({ device: value, visits })),
          languages: languagesOf(languages, known),
        };
      });
    },
  };
}
