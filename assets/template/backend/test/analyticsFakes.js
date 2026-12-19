/**
 * The analytics repository in memory, with the Mongo repository's contract
 * (src/db/repositories/analytics.js): daily counts added to, sightings that
 * know whether they are new, and the same reads, sorted the same way.
 */
export function fakeAnalyticsRepository() {
  const site = new Map();
  const pages = new Map();
  const visits = new Map();
  const languages = new Map();
  const events = new Map();
  const seen = new Map();
  const salts = new Map();

  const add = (map, key, base, inc) => {
    const row = map.get(key) ?? { ...base };
    for (const [field, by] of Object.entries(inc)) row[field] = (row[field] ?? 0) + by;
    map.set(key, row);
  };
  const within = (from, to) => (row) => row.day >= from && row.day <= to;
  const total = (rows, keyOf, field) => {
    const sums = new Map();
    for (const row of rows) sums.set(keyOf(row), (sums.get(keyOf(row)) ?? 0) + row[field]);
    return [...sums];
  };
  const top = (pairs, limit) => {
    const sorted = pairs.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    return limit ? sorted.slice(0, limit) : sorted;
  };

  return {
    site, pages, visits, languages, events, seen, salts,

    async saltFor(day, make) {
      if (!salts.has(day)) salts.set(day, make());
      return salts.get(day);
    },

    async sighting({ day, hash, path, now, visitGapMs }) {
      const visitor = seen.get(`${day}|${hash}|`);
      seen.set(`${day}|${hash}|`, { lastAt: now });
      const pageKey = `${day}|${hash}|${path}`;
      const newPageVisitor = !seen.has(pageKey);
      seen.set(pageKey, {});
      return { newVisitor: !visitor, newVisit: !visitor || now - visitor.lastAt > visitGapMs, newPageVisitor };
    },

    async recordView({ day, path, newVisitor, newVisit, newPageVisitor, country, referrer, device, language = 'en' }) {
      add(site, day, { day }, { views: 1, visits: newVisit ? 1 : 0, visitors: newVisitor ? 1 : 0 });
      add(pages, `${day}|${path}`, { day, path }, { views: 1, visitors: newPageVisitor ? 1 : 0 });
      add(languages, `${day}|${path}|${language}`, { day, path, lang: language }, { views: 1 });
      if (newVisit) {
        add(visits, `${day}|country|${country ?? 'unknown'}`, { day, kind: 'country', value: country ?? 'unknown' }, { visits: 1 });
        add(visits, `${day}|device|${device}`, { day, kind: 'device', value: device }, { visits: 1 });
        if (referrer) add(visits, `${day}|referrer|${referrer}`, { day, kind: 'referrer', value: referrer }, { visits: 1 });
      }
    },

    async recordEvent({ day, name, org, key }) {
      add(events, `${day}|${name}|${org}|${key}`, { day, name, org, key }, { count: 1 });
    },

    siteDays: async (from, to) => [...site.values()].filter(within(from, to)).sort((a, b) => (a.day < b.day ? -1 : 1)).map((row) => ({ ...row })),
    pageTotals: async (from, to, limit) =>
      top(total([...pages.values()].filter(within(from, to)), (row) => row.path, 'views'), limit).map(([path, views]) => ({ path, views })),
    visitTotals: async (from, to, kind, limit) =>
      top(total([...visits.values()].filter(within(from, to)).filter((row) => row.kind === kind), (row) => row.value, 'visits'), limit).map(([value, count]) => ({ value, visits: count })),
    languageTotals: async (from, to) =>
      top(total([...languages.values()].filter(within(from, to)), (row) => row.lang, 'views')).map(([lang, views]) => ({ lang, views })),
  };
}
