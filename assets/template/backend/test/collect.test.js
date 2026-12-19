import assert from 'node:assert/strict';
import test, { after, before, beforeEach, describe } from 'node:test';
import { EVENTS } from '../src/lib/analytics/paths.js';
import { VISIT_GAP_MS, createCollector } from '../src/services/collect.js';
import { createLanguagesService } from '../src/services/languages.js';
import { fakeAnalyticsRepository } from './analyticsFakes.js';
import { FIXTURE_LANGUAGES, fakeLanguagesRepository } from './fakes.js';

/** Recording views and events into the day's counts, over the in-memory repository. */

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

let repository;
let clock;
let collector;
const visitor = { address: '112.134.0.1', userAgent: CHROME };

beforeEach(() => {
  repository = fakeAnalyticsRepository();
  clock = new Date('2026-09-30T04:00:00Z');
  collector = createCollector({
    repository,
    lookupCountry: (address) => (address.startsWith('112.') ? 'LK' : null),
    languages: createLanguagesService({ repository: fakeLanguagesRepository(FIXTURE_LANGUAGES) }),
    ownHosts: ['portal.example.com'],
    now: () => clock,
  });
});

const site = () => repository.site.get('2026-09-30');
const page = (path) => repository.pages.get(`2026-09-30|${path}`);
const visits = (kind, value) => repository.visits.get(`2026-09-30|${kind}|${value}`)?.visits ?? 0;

describe('view', () => {
  test("a visitor's first view is a visitor, a visit and a page visitor, with the visit's country, referrer and device", async () => {
    assert.equal(await collector.view({ ...visitor, path: '/events/lake-walk', referrer: 'https://www.google.com/search?q=x' }), true);
    assert.deepEqual(site(), { day: '2026-09-30', views: 1, visits: 1, visitors: 1 });
    assert.deepEqual(page('/events/lake-walk'), { day: '2026-09-30', path: '/events/lake-walk', views: 1, visitors: 1 });
    assert.deepEqual([visits('country', 'LK'), visits('referrer', 'google.com'), visits('device', 'computer')], [1, 1, 1]);
  });

  test('more views in the same visit add views only; a new page adds a page visitor', async () => {
    await collector.view({ ...visitor, path: '/events/lake-walk' });
    clock = new Date(clock.getTime() + 60_000);
    await collector.view({ ...visitor, path: '/events/lake-walk', referrer: 'https://facebook.com/' });
    await collector.view({ ...visitor, path: '/news' });
    assert.deepEqual(site(), { day: '2026-09-30', views: 3, visits: 1, visitors: 1 });
    assert.deepEqual(page('/events/lake-walk'), { day: '2026-09-30', path: '/events/lake-walk', views: 2, visitors: 1 });
    assert.equal(page('/news').visitors, 1);
    // Only a visit's first view says where it came from.
    assert.equal(visits('referrer', 'facebook.com'), 0);
  });

  test('each view is counted under the enabled language it was read in; a disabled or unknown one counts as English', async () => {
    await collector.view({ ...visitor, path: '/', lang: 'ar' });
    await collector.view({ ...visitor, path: '/', lang: 'hi' });
    await collector.view({ ...visitor, path: '/', lang: 'ar' });
    await collector.view({ ...visitor, path: '/' });
    await collector.view({ ...visitor, path: '/', lang: 'fr' });
    await collector.view({ ...visitor, path: '/', lang: 'de' });
    const views = (lang) => repository.languages.get(`2026-09-30|/|${lang}`)?.views ?? 0;
    assert.deepEqual([views('en'), views('ar'), views('hi'), views('fr'), views('de')], [3, 2, 1, 0, 0]);
  });

  test('more than thirty minutes later is a new visit by the same visitor', async () => {
    await collector.view({ ...visitor, path: '/' });
    clock = new Date(clock.getTime() + VISIT_GAP_MS + 1);
    await collector.view({ ...visitor, path: '/' });
    assert.deepEqual(site(), { day: '2026-09-30', views: 2, visits: 2, visitors: 1 });
    assert.equal(visits('country', 'LK'), 2);
  });

  test('another address or browser is another visitor; an unknown country is counted as unknown', async () => {
    await collector.view({ ...visitor, path: '/' });
    await collector.view({ address: '8.8.8.8', userAgent: PHONE, path: '/' });
    assert.deepEqual(site(), { day: '2026-09-30', views: 2, visits: 2, visitors: 2 });
    assert.deepEqual([visits('country', 'unknown'), visits('device', 'phone')], [1, 1]);
  });

  test('a referrer from this site is not "another site"', async () => {
    await collector.view({ ...visitor, path: '/news', referrer: 'https://portal.example.com/jobs' });
    assert.equal([...repository.visits.values()].some((row) => row.kind === 'referrer'), false);
  });

  test('a new day (UTC by default) starts new counts with a new salt', async () => {
    await collector.view({ ...visitor, path: '/' });
    clock = new Date('2026-10-01T00:01:00Z');
    await collector.view({ ...visitor, path: '/' });
    assert.equal(repository.site.get('2026-10-01').visitors, 1);
    assert.notEqual(repository.salts.get('2026-09-30'), repository.salts.get('2026-10-01'));
  });

  test("days are counted in the time zone it is given", async () => {
    const languages = createLanguagesService({ repository: fakeLanguagesRepository(FIXTURE_LANGUAGES) });
    const zoned = createCollector({ repository, lookupCountry: () => null, languages, timeZone: 'Asia/Kolkata', now: () => clock });
    clock = new Date('2026-09-30T18:31:00Z'); // past midnight in UTC+5:30
    await zoned.view({ ...visitor, path: '/' });
    assert.equal(repository.site.get('2026-10-01').visitors, 1);
  });

  test('nothing is recorded for a bot, Do Not Track, no user agent, or a path that is not ours', async () => {
    const ignored = [
      { userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', path: '/' },
      { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/129.0 Safari/537.36', path: '/' },
      { userAgent: CHROME, dnt: '1', path: '/' },
      { userAgent: '', path: '/' },
      { userAgent: CHROME, path: '/admin/users' },
      { userAgent: CHROME, path: '/set-password' },
      { userAgent: CHROME, path: '/events?e=lake-walk' },
    ];
    for (const attempt of ignored) assert.equal(await collector.view({ address: '112.134.0.1', ...attempt }), false, JSON.stringify(attempt));
    assert.equal(repository.site.size, 0);
    assert.equal(repository.seen.size, 0);
  });

  test("a failure reading the day's salt is passed on, and the next view tries again", async () => {
    const saltFor = repository.saltFor;
    repository.saltFor = async () => {
      throw new Error('db down');
    };
    await assert.rejects(collector.view({ ...visitor, path: '/' }), /db down/);
    repository.saltFor = saltFor;
    assert.equal(await collector.view({ ...visitor, path: '/' }), true);
  });
});

describe('event', () => {
  // None are registered yet; two test entries exercise the mechanism.
  before(() => {
    EVENTS['test-dept'] = { org: true, key: (key) => /^[a-z0-9-]{1,120}$/.test(key) };
    EVENTS['test-site'] = { org: false, key: (key) => typeof key === 'string' && key.length > 0 };
  });
  after(() => {
    delete EVENTS['test-dept'];
    delete EVENTS['test-site'];
  });

  test('ours are counted per day, name, department and key', async () => {
    await collector.event({ ...visitor, name: 'test-dept', org: 'council', key: 'lake-walk' });
    await collector.event({ ...visitor, name: 'test-dept', org: 'council', key: 'lake-walk' });
    await collector.event({ ...visitor, name: 'test-site', key: 'zoo' });
    assert.equal(repository.events.get('2026-09-30|test-dept|council|lake-walk').count, 2);
    assert.equal(repository.events.get('2026-09-30|test-site|null|zoo').count, 1);
  });

  test("anything else, a bot's, or Do Not Track is not", async () => {
    assert.equal(await collector.event({ ...visitor, name: 'page-scroll', key: 'x' }), false);
    assert.equal(await collector.event({ ...visitor, name: 'test-dept', key: 'lake-walk' }), false);
    assert.equal(await collector.event({ ...visitor, dnt: '1', name: 'test-site', key: 'tea' }), false);
    assert.equal(await collector.event({ address: '1.2.3.4', userAgent: 'curl/8.0', name: 'test-site', key: 'tea' }), false);
    assert.equal(repository.events.size, 0);
  });
});
