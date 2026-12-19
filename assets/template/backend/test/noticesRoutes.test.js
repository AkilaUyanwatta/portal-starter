import assert from 'node:assert/strict';
import test, { after, before, beforeEach, describe } from 'node:test';
import { importSrc } from './setup.js';
import { FIXTURE_LANGUAGES, fakeLanguagesRepository, fakeNoticesRepository, fakeUiTextsRepository } from './fakes.js';

/** Site notices over HTTP: the real guard chain and service over an in-memory repository. */
const { createApp } = await importSrc('app.js');
const { createToken } = await importSrc('services/tokens.js');
const { createNoticesService } = await importSrc('services/notices.js');
const { createLanguagesService } = await importSrc('services/languages.js');
const { createUiTextsService } = await importSrc('services/uiTexts.js');

const ORIGIN = 'http://localhost:4321';
const PORTAL_ADMIN = createToken({ sub: 'u1', name: 'Admin', role: 'admin' });
/** An editor: the privacy notice is settings.manage, an administrator's. */
const COUNCIL_ADMIN = createToken({ sub: 'u2', name: 'Editor', role: 'editor' });

let server;
let request;
let repository;

before(async () => {
  repository = fakeNoticesRepository();
  const languages = createLanguagesService({ repository: fakeLanguagesRepository(FIXTURE_LANGUAGES) });
  const uiTexts = createUiTextsService({ repository: fakeUiTextsRepository(), languages });
  const app = createApp({ usersService: {}, notices: { service: createNoticesService({ repository, languages }) }, languages, uiTexts, corsOrigins: [ORIGIN] });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  request = (path, options) => fetch(base + path, options);
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => repository.rows.clear());

const put = (key, body, { token = PORTAL_ADMIN, origin = ORIGIN } = {}) =>
  request(`/admin/notices/${key}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, origin },
    body: JSON.stringify(body),
  });

describe('GET /notices/:key', () => {
  test('200 with the default text, cached briefly', async () => {
    const res = await request('/notices/privacy');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=30');
    assert.equal((await res.json()).notice.reviewed, false);
  });

  test('404 for an unknown notice', async () => {
    assert.equal((await request('/notices/nope')).status, 404);
  });
});

describe('/admin/notices', () => {
  test('GET: 200 for a portal admin, never cached; 403 for anyone else; 401 signed out', async () => {
    const res = await request('/admin/notices', { headers: { authorization: `Bearer ${PORTAL_ADMIN}` } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal((await res.json()).notices[0].key, 'privacy');
    assert.equal((await request('/admin/notices', { headers: { authorization: `Bearer ${COUNCIL_ADMIN}` } })).status, 403);
    assert.equal((await request('/admin/notices')).status, 401);
  });

  test('PUT: 200 saves, and the public answer follows', async () => {
    const res = await put('privacy', { text: 'Approved wording.', reviewed: true });
    assert.equal(res.status, 200);
    const { notice } = await (await request('/notices/privacy')).json();
    assert.deepEqual([notice.text, notice.reviewed], ['Approved wording.', true]);
  });

  test('PUT: 400 empty text; 403 not a portal admin or an untrusted origin; 404 unknown key', async () => {
    assert.equal((await put('privacy', { text: '', reviewed: true })).status, 400);
    assert.equal((await put('privacy', { text: 'x', reviewed: true }, { token: COUNCIL_ADMIN })).status, 403);
    assert.equal((await put('privacy', { text: 'x', reviewed: true }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await put('nope', { text: 'x', reviewed: true })).status, 404);
  });
});

describe('translations', () => {
  test('PUT with translations: 200; GET /notices/:key?lang= answers in that language or English with a fallback', async () => {
    const res = await put('privacy', { text: 'Approved wording.', reviewed: true, translations: { ar: { text: 'نص عربي' } } });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).notice.translations, { ar: { text: { text: 'نص عربي', stale: false } }, hi: {} });

    const ar = (await (await request('/notices/privacy?lang=ar')).json()).notice;
    assert.deepEqual([ar.text, ar.fallback], ['نص عربي', undefined]);
    const upper = (await (await request('/notices/privacy?lang=AR')).json()).notice;
    assert.equal(upper.text, 'نص عربي', 'the code is read in its canonical form');
    const hi = (await (await request('/notices/privacy?lang=hi')).json()).notice;
    assert.deepEqual([hi.text, hi.fallback], ['Approved wording.', ['text']]);
  });

  test('GET /admin/notices carries each notice’s translations', async () => {
    await put('privacy', { text: 'Approved wording.', reviewed: true, translations: { hi: { text: 'हिन्दी' } } });
    const { notices } = await (await request('/admin/notices', { headers: { authorization: `Bearer ${PORTAL_ADMIN}` } })).json();
    assert.deepEqual(notices[0].translations, { ar: {}, hi: { text: { text: 'हिन्दी', stale: false } } });
  });

  test('400 for a bad translation or a language not enabled; 403 translating as anyone but a portal admin', async () => {
    assert.equal((await put('privacy', { text: 'x', reviewed: true, translations: { ar: { text: 'x'.repeat(2001) } } })).status, 400);
    assert.equal((await put('privacy', { text: 'x', reviewed: true, translations: { ar: { label: 'x' } } })).status, 400);
    assert.equal((await put('privacy', { text: 'x', reviewed: true, translations: { de: { text: 'x' } } })).status, 400);
    assert.equal((await request('/notices/privacy?lang=fr')).status, 400);
    assert.equal((await request('/notices/privacy?lang=de')).status, 400);
    assert.equal(
      (await put('privacy', { text: 'x', reviewed: true, translations: { ar: { text: 'x' } } }, { token: COUNCIL_ADMIN })).status,
      403,
    );
  });
});
