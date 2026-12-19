import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { importSrc } from './setup.js';
import { FIXTURE_LANGUAGES, fakeLanguagesRepository } from './fakes.js';

/** ?lang= over HTTP: app-wide, so any route will do. The languages are the seeded ones (ar, hi enabled; fr disabled). */
const { createApp } = await importSrc('app.js');
const { createLanguagesService } = await importSrc('services/languages.js');

const start = async (deps) => {
  const server = createApp({ usersService: {}, ...deps }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
};

describe('with the languages service', () => {
  let server;
  let base;
  before(async () => {
    const languages = createLanguagesService({ repository: fakeLanguagesRepository(FIXTURE_LANGUAGES) });
    ({ server, base } = await start({ languages }));
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  test('no lang, or an empty one, is English', async () => {
    for (const query of ['', '?lang=']) assert.equal((await fetch(`${base}/health/live${query}`)).status, 200);
  });

  test('English and every enabled language are accepted, in any case', async () => {
    for (const lang of ['en', 'ar', 'hi', 'AR', 'Hi', 'EN']) assert.equal((await fetch(`${base}/health/live?lang=${lang}`)).status, 200, lang);
  });

  test('a disabled language, an unknown one, or not a code at all is a 400', async () => {
    for (const query of ['?lang=fr', '?lang=de', '?lang=not%20a%20code', '?lang=ar&lang=hi', `?lang=${'a'.repeat(40)}`]) {
      const res = await fetch(`${base}/health/live${query}`);
      assert.equal(res.status, 400, query);
      assert.deepEqual(await res.json(), { error: 'unknown language' });
    }
  });
});

describe('with no languages service wired', () => {
  let server;
  let base;
  before(async () => ({ server, base } = await start({})));
  after(() => new Promise((resolve) => server.close(resolve)));

  test('English is the only language', async () => {
    assert.equal((await fetch(`${base}/health/live?lang=en`)).status, 200);
    assert.equal((await fetch(`${base}/health/live?lang=ar`)).status, 400);
  });
});
