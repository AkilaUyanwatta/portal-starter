import assert from 'node:assert/strict';
import test, { after, before, beforeEach, describe } from 'node:test';
import { importSrc } from './setup.js';
import { fakeAnalyticsRepository } from './analyticsFakes.js';
import { FIXTURE_LANGUAGES, fakeLanguagesRepository } from './fakes.js';

/** POST /collect over HTTP: the real collector over the in-memory repository. */
const { createApp } = await importSrc('app.js');
const { createCollector } = await importSrc('services/collect.js');
const { EVENTS } = await importSrc('lib/analytics/paths.js');
const { createLanguagesService } = await importSrc('services/languages.js');

const ORIGIN = 'http://localhost:4321';
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';

let server;
let base;
let repository;

before(async () => {
  repository = fakeAnalyticsRepository();
  const languages = createLanguagesService({ repository: fakeLanguagesRepository(FIXTURE_LANGUAGES) });
  const collector = createCollector({ repository, lookupCountry: () => null, languages });
  const app = createApp({ usersService: {}, collect: { collector, limit: { windowMs: 60_000, max: 5 } }, corsOrigins: [ORIGIN], trustProxy: 1 });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  repository.site.clear();
  repository.pages.clear();
  repository.languages.clear();
  repository.events.clear();
});

let address = 0;
/** Each call from its own address unless told otherwise, so the rate limit is tested on purpose only. */
const send = (body, { type = 'text/plain', origin = ORIGIN, from = `10.0.0.${(address += 1)}`, headers = {} } = {}) =>
  fetch(`${base}/collect`, {
    method: 'POST',
    headers: { 'content-type': type, 'user-agent': CHROME, 'x-forwarded-for': from, ...(origin ? { origin } : {}), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

/** The writes happen after the answer: give them a moment. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('POST /collect', () => {
  test('204, and a view sent as text/plain (as a beacon is) is recorded', async () => {
    const res = await send({ type: 'view', path: '/events/lake-walk' });
    assert.equal(res.status, 204);
    await settle();
    assert.equal([...repository.pages.values()][0].path, '/events/lake-walk');
  });

  test('204, and a view carries the language the page was read in; one not ours counts as English', async () => {
    assert.equal((await send({ type: 'view', path: '/news', lang: 'hi' })).status, 204);
    assert.equal((await send({ type: 'view', path: '/news', lang: { evil: 1 } })).status, 204);
    assert.equal((await send({ type: 'view', path: '/news', lang: 'fr' })).status, 204);
    await settle();
    assert.deepEqual([...repository.languages.values()].map((row) => [row.lang, row.views]).sort(), [['en', 2], ['hi', 1]]);
  });

  test('204, and an event sent as JSON is recorded', async () => {
    // None are registered yet; a test entry exercises the mechanism.
    EVENTS['test-site'] = { org: false, key: (key) => key === 'tea' };
    try {
      assert.equal((await send({ type: 'event', name: 'test-site', key: 'tea' }, { type: 'application/json' })).status, 204);
      await settle();
      assert.equal([...repository.events.values()][0].key, 'tea');
    } finally {
      delete EVENTS['test-site'];
    }
  });

  test('204 and nothing recorded: a foreign origin, nonsense, an unknown type, a path that is not ours', async () => {
    for (const [body, options] of [
      [{ type: 'view', path: '/' }, { origin: 'https://evil.example' }],
      ['not json', {}],
      [{ type: 'pageview', path: '/' }, {}],
      [{ type: 'view', path: '/admin/users' }, {}],
      [{ type: 'view', path: '/' }, { headers: { dnt: '1' } }],
    ]) {
      assert.equal((await send(body, options)).status, 204);
    }
    await settle();
    assert.equal(repository.site.size, 0);
  });

  test('413 for a body over 2 KB', async () => {
    assert.equal((await send({ type: 'view', path: '/', padding: 'x'.repeat(3000) })).status, 413);
  });

  test('429 past the limit for one address, and those are not recorded', async () => {
    const statuses = [];
    for (let index = 0; index < 7; index += 1) statuses.push((await send({ type: 'view', path: '/news' }, { from: '10.9.9.9' })).status);
    assert.deepEqual(statuses, [204, 204, 204, 204, 204, 429, 429]);
    await settle();
    assert.equal(repository.site.get([...repository.site.keys()][0]).views, 5);
  });

  test('a failure while recording is logged, never answered', async () => {
    const recordView = repository.recordView;
    const logged = [];
    const error = console.error;
    console.error = (message) => logged.push(message);
    repository.recordView = async () => {
      throw new Error('db down');
    };
    try {
      assert.equal((await send({ type: 'view', path: '/' })).status, 204);
      await settle();
      assert.match(logged.join('\n'), /a view could not be recorded \(Error\)/);
    } finally {
      repository.recordView = recordView;
      console.error = error;
    }
  });
});
