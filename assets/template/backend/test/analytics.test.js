import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { ValidationError } from '../src/db/errors.js';
import { createAnalyticsService, parseRange } from '../src/services/analytics.js';
import { createCollector } from '../src/services/collect.js';
import { createLanguagesService } from '../src/services/languages.js';
import { fakeAnalyticsRepository } from './analyticsFakes.js';
import { FIXTURE_LANGUAGES, fakeLanguagesRepository } from './fakes.js';

/**
 * The dashboards' rules, over counts recorded by the real collector into the
 * in-memory repository.
 */

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
let repository;
let languagesRepository;
let clock;
let service;
let collector;

/** Views and events as the site would send them, on the clock's current day. */
const view = (path, { address = '112.134.0.1', userAgent = CHROME, referrer, lang } = {}) => collector.view({ path, address, userAgent, referrer, lang });
const at = (iso) => (clock = new Date(iso));

beforeEach(() => {
  repository = fakeAnalyticsRepository();
  at('2026-09-30T04:00:00Z'); // 30 Sept
  languagesRepository = fakeLanguagesRepository(FIXTURE_LANGUAGES);
  const languages = createLanguagesService({ repository: languagesRepository });
  collector = createCollector({ repository, lookupCountry: (address) => (address.startsWith('112.') ? 'LK' : null), languages, now: () => clock });
  service = createAnalyticsService({ repository, languages, now: () => clock, ttlMs: 60_000 });
});

describe('parseRange', () => {
  const now = new Date('2026-09-30T04:00:00Z');

  test('whole UTC days ending today, with the same span before it, every day a bucket', () => {
    const week = parseRange('7d', now);
    assert.deepEqual([week.from, week.to, week.previousFrom, week.previousTo, week.unit], ['2026-09-24', '2026-09-30', '2026-09-17', '2026-09-23', 'day']);
    assert.equal(week.buckets.length, 7);
    assert.equal(parseRange(undefined, now).from, '2026-09-01');
  });

  test('twelve months, from the first of the month eleven months back', () => {
    const year = parseRange('12m', now);
    assert.deepEqual([year.from, year.to, year.previousFrom, year.previousTo, year.unit], ['2025-10-01', '2026-09-30', '2024-10-01', '2025-09-30', 'month']);
    assert.deepEqual([year.buckets[0], year.buckets.at(-1)], ['2025-10', '2026-09']);
  });

  test("days are the given time zone's", () => {
    assert.equal(parseRange('7d', new Date('2026-09-30T20:00:00Z'), 'Asia/Kolkata').to, '2026-10-01');
    assert.equal(parseRange('7d', new Date('2026-09-30T20:00:00Z')).to, '2026-09-30');
  });

  test('anything else is a 400', () => {
    for (const value of ['5y', 'toString', 7]) assert.throws(() => parseRange(value, now), ValidationError);
  });
});

describe('overview', () => {
  test('totals with the previous period, a series with every day, and popular pages', async () => {
    at('2026-09-20T04:00:00Z');
    await view('/jobs'); // the previous week
    at('2026-09-29T04:00:00Z');
    await view('/jobs/web-developer', { referrer: 'https://www.google.com/' });
    await view('/jobs/web-developer');
    at('2026-09-30T04:00:00Z');
    await view('/jobs/web-developer');
    await view('/about', { address: '8.8.8.8', userAgent: PHONE });
    await view('/');
    await view('/old/page');

    const answer = await service.overview('7d');
    // A visitor on two days counts on each: visitors are counted per day.
    assert.deepEqual(answer.totals.current, { visitors: 3, visits: 3, pageviews: 6 });
    assert.deepEqual(answer.totals.previous, { visitors: 1, visits: 1, pageviews: 1 });
    assert.equal(answer.series.length, 7);
    assert.deepEqual(answer.series.slice(-2), [{ t: '2026-09-29', pageviews: 2, visits: 1 }, { t: '2026-09-30', pageviews: 4, visits: 2 }]);
    assert.deepEqual(answer.series[0], { t: '2026-09-24', pageviews: 0, visits: 0 });
    assert.deepEqual(answer.pages.map((p) => [p.title, p.views]), [
      ['/jobs/web-developer', 3],
      ['Home page', 1],
      ['/about', 1],
      ['/old/page', 1],
    ]);
  });

  test("countries (unknown as none), referrers and devices", async () => {
    await view('/', { referrer: 'https://www.google.com/' });
    await view('/', { address: '8.8.8.8', userAgent: PHONE });

    const answer = await service.overview('30d');
    assert.deepEqual(answer.countries, [{ code: 'LK', visits: 1 }, { code: null, visits: 1 }]);
    assert.deepEqual(answer.referrers, [{ domain: 'google.com', visits: 1 }]);
    assert.deepEqual(answer.devices, [{ device: 'computer', visits: 1 }, { device: 'phone', visits: 1 }]);
    assert.ok(!('searches' in answer) && !('emptySearches' in answer));
  });

  test('page views by language: every enabled language always listed, by its English name, most first', async () => {
    await view('/', { lang: 'ar' });
    await view('/jobs', { lang: 'ar' });
    await view('/about');
    assert.deepEqual((await service.overview('7d')).languages, [
      { lang: 'ar', label: 'Arabic', views: 2 },
      { lang: 'en', label: 'English', views: 1 },
      { lang: 'hi', label: 'Hindi', views: 0 },
    ]);
  });

  test('a language disabled since keeps its views, and one no longer known is labelled with its code', async () => {
    await view('/', { lang: 'hi' });
    await repository.recordView({ day: '2026-09-30', path: '/', newVisitor: false, newVisit: false, newPageVisitor: false, device: 'computer', language: 'xx' });
    languagesRepository.rows.find((row) => row.code === 'hi').enabled = false;
    assert.deepEqual((await service.overview('7d')).languages, [
      { lang: 'hi', label: 'Hindi', views: 1 },
      { lang: 'xx', label: 'xx', views: 1 },
      { lang: 'en', label: 'English', views: 0 },
      { lang: 'ar', label: 'Arabic', views: 0 },
    ]);
  });

  test('twelve months are shown month by month', async () => {
    at('2026-02-10T04:00:00Z');
    await view('/');
    at('2026-09-30T04:00:00Z');
    await view('/');
    const answer = await service.overview('12m');
    assert.equal(answer.unit, 'month');
    assert.equal(answer.series.length, 12);
    assert.deepEqual(answer.series.find((s) => s.t === '2026-02'), { t: '2026-02', pageviews: 1, visits: 1 });
  });
});

describe('the short memory', () => {
  test('the same question within the minute is answered from memory; after it, afresh', async () => {
    await view('/');
    assert.equal((await service.overview('7d')).totals.current.pageviews, 1);
    await view('/');
    assert.equal((await service.overview('7d')).totals.current.pageviews, 1);
    clock = new Date(clock.getTime() + 60_000);
    assert.equal((await service.overview('7d')).totals.current.pageviews, 2);
  });

  test('a failure is not remembered', async () => {
    const siteDays = repository.siteDays;
    repository.siteDays = async () => {
      throw new Error('db down');
    };
    await assert.rejects(service.overview('7d'), /db down/);
    repository.siteDays = siteDays;
    assert.ok(await service.overview('7d'));
  });
});
