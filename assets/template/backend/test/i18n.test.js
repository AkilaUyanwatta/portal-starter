import assert from 'node:assert/strict';
import test, { after, before, beforeEach, describe } from 'node:test';
import { importSrc } from './setup.js';
import { FIXTURE_LANGUAGES, FIXTURE_UI_TEXTS, fakeAuditEvents, fakeLanguagesRepository, fakeUiTextsRepository } from './fakes.js';

/** /i18n and the languages admin over HTTP: the real guard chain and services over in-memory repositories. */
const { createApp } = await importSrc('app.js');
const { createToken } = await importSrc('services/tokens.js');
const { createAuditLog } = await importSrc('services/auditLog.js');
const { createLanguagesService } = await importSrc('services/languages.js');
const { createUiTextsService } = await importSrc('services/uiTexts.js');

const ORIGIN = 'http://localhost:4321';
const PORTAL_ADMIN = createToken({ sub: 'u1', name: 'Admin', role: 'admin' });
const PORTAL_VIEWER = createToken({ sub: 'u3', name: 'Viewer', role: 'viewer' });
/** An editor: languages and translations are settings.manage, an administrator's. */
const COUNCIL_ADMIN = createToken({ sub: 'u2', name: 'Editor', role: 'editor' });
const THAI = { code: 'th', name: 'ไทย', englishName: 'Thai', dir: 'ltr' };

let server;
let base;
let languagesRepository;
let textsRepository;
let audit;
let auditEvents;

before(async () => {
  languagesRepository = fakeLanguagesRepository();
  textsRepository = fakeUiTextsRepository();
  auditEvents = fakeAuditEvents();
  audit = createAuditLog({ repository: auditEvents, flushMs: 0 });
  // refreshMs 0: every ask reads the repository, so resetting its rows between tests is enough.
  const languages = createLanguagesService({ repository: languagesRepository, refreshMs: 0 });
  const uiTexts = createUiTextsService({ repository: textsRepository, languages });
  server = createApp({ usersService: {}, languages, uiTexts, audit, corsOrigins: [ORIGIN] }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(async () => {
  languagesRepository.rows.splice(0, Infinity, ...structuredClone(FIXTURE_LANGUAGES));
  textsRepository.rows.clear();
  for (const row of FIXTURE_UI_TEXTS) textsRepository.rows.set(`${row.lang}|${row.key}`, { ...row });
  await new Promise((resolve) => setImmediate(resolve));
  await audit.flush();
  auditEvents.rows.length = 0;
});

const call = (method, path, { token = PORTAL_ADMIN, origin = ORIGIN, body, raw } = {}) =>
  fetch(base + path, {
    method,
    headers: {
      ...(origin ? { origin } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined || raw ? { 'content-type': 'application/json' } : {}),
    },
    ...(raw ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

/** What the activity log recorded, once the responses have finished. */
const recorded = async () => {
  await new Promise((resolve) => setImmediate(resolve));
  await audit.flush();
  return auditEvents.rows.map(({ action, target, meta, outcome }) => ({ action, target, meta, outcome }));
};

describe('GET /i18n/languages', () => {
  test('200: the enabled languages in order, English included, public fields only, cached a minute', async () => {
    const res = await call('GET', '/i18n/languages', { token: null, origin: null });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
    const { languages } = await res.json();
    assert.deepEqual(languages.map((language) => language.code), ['en', 'ar', 'hi']);
    assert.deepEqual(languages[1], {
      code: 'ar',
      name: 'العربية',
      englishName: 'Arabic',
      dir: 'rtl',
      font: { family: 'Noto Sans Arabic', href: FIXTURE_LANGUAGES[1].font.href },
    });
  });
});

describe('GET /i18n/texts/:lang', () => {
  test('200: an enabled language’s texts as key → text, cached a minute', async () => {
    const res = await call('GET', '/i18n/texts/hi', { token: null });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
    const body = await res.json();
    assert.equal(body.lang, 'hi');
    assert.equal(body.texts['common.hero.primary'], 'शुरू करें');
  });

  test('200: English has none', async () => {
    assert.deepEqual(await (await call('GET', '/i18n/texts/en')).json(), { lang: 'en', texts: {} });
  });

  test('404: a disabled or unknown language', async () => {
    for (const lang of ['fr', 'de', 'not-a-code-at-all']) {
      const res = await call('GET', `/i18n/texts/${lang}`);
      assert.equal(res.status, 404, lang);
      assert.equal(typeof (await res.json()).error, 'string');
    }
  });
});

describe('GET /admin/languages', () => {
  test('200 for a portal admin: every language with everything, never cached', async () => {
    const res = await call('GET', '/admin/languages');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await res.json()).languages, FIXTURE_LANGUAGES);
  });

  test('401 signed out; 403 for anyone but an administrator', async () => {
    assert.equal((await call('GET', '/admin/languages', { token: null })).status, 401);
    assert.equal((await call('GET', '/admin/languages', { token: COUNCIL_ADMIN })).status, 403);
    assert.equal((await call('GET', '/admin/languages', { token: PORTAL_VIEWER })).status, 403);
  });
});

describe('POST /admin/languages', () => {
  test('201: created disabled, after the last, and recorded', async () => {
    const res = await call('POST', '/admin/languages', { body: THAI });
    assert.equal(res.status, 201);
    assert.deepEqual((await res.json()).language, { ...THAI, enabled: false, position: 4, font: null });
    assert.deepEqual(await recorded(), [{ action: 'language.created', target: { type: 'language', id: 'th', label: 'th' }, meta: undefined, outcome: 'ok' }]);
  });

  test('400 invalid; 409 an existing code', async () => {
    assert.equal((await call('POST', '/admin/languages', { body: { ...THAI, dir: 'up' } })).status, 400);
    assert.equal((await call('POST', '/admin/languages', { body: { ...THAI, code: '' } })).status, 400);
    assert.equal((await call('POST', '/admin/languages', { body: { ...THAI, font: { family: 'X', href: 'https://evil.example/x.css' } } })).status, 400);
    assert.equal((await call('POST', '/admin/languages', { body: { ...THAI, code: 'AR' } })).status, 409);
  });

  test('401 signed out; 403 not an administrator or an untrusted origin', async () => {
    assert.equal((await call('POST', '/admin/languages', { body: THAI, token: null })).status, 401);
    assert.equal((await call('POST', '/admin/languages', { body: THAI, token: COUNCIL_ADMIN })).status, 403);
    assert.equal((await call('POST', '/admin/languages', { body: THAI, token: PORTAL_VIEWER })).status, 403);
    assert.equal((await call('POST', '/admin/languages', { body: THAI, origin: 'https://evil.example' })).status, 403);
    assert.equal(languagesRepository.rows.length, FIXTURE_LANGUAGES.length);
  });
});

describe('PATCH /admin/languages/:code', () => {
  test('200: changed, recorded with the fields changed and never their values', async () => {
    const res = await call('PATCH', '/admin/languages/fr', { body: { enabled: true, englishName: 'French (France)' } });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).language, { ...FIXTURE_LANGUAGES[3], enabled: true, englishName: 'French (France)' });
    const [event] = await recorded();
    assert.deepEqual(event, { action: 'language.updated', target: { type: 'language', id: 'fr', label: 'fr' }, meta: { fields: ['englishName', 'enabled'] }, outcome: 'ok' });
  });

  test('a language enabled here is readable at once', async () => {
    assert.equal((await call('GET', '/i18n/texts/fr')).status, 404);
    await call('PATCH', '/admin/languages/fr', { body: { enabled: true } });
    assert.equal((await call('GET', '/i18n/texts/fr')).status, 200);
    assert.equal((await call('GET', '/health/live?lang=fr')).status, 200);
  });

  test('font null clears it', async () => {
    const { language } = await (await call('PATCH', '/admin/languages/ar', { body: { font: null } })).json();
    assert.equal(language.font, null);
  });

  test('400 invalid, or disabling English, making it rtl, or changing a code; 404 unknown', async () => {
    assert.equal((await call('PATCH', '/admin/languages/ar', { body: { position: -1 } })).status, 400);
    assert.equal((await call('PATCH', '/admin/languages/en', { body: { enabled: false } })).status, 400);
    assert.equal((await call('PATCH', '/admin/languages/en', { body: { dir: 'rtl' } })).status, 400);
    assert.equal((await call('PATCH', '/admin/languages/en', { body: { code: 'fr' } })).status, 400);
    assert.equal((await call('PATCH', '/admin/languages/de', { body: { name: 'Deutsch' } })).status, 404);
  });

  test('401 signed out; 403 not an administrator or an untrusted origin', async () => {
    assert.equal((await call('PATCH', '/admin/languages/fr', { body: { enabled: true }, token: null })).status, 401);
    assert.equal((await call('PATCH', '/admin/languages/fr', { body: { enabled: true }, token: COUNCIL_ADMIN })).status, 403);
    assert.equal((await call('PATCH', '/admin/languages/fr', { body: { enabled: true }, origin: 'https://evil.example' })).status, 403);
    assert.equal(languagesRepository.rows.find((row) => row.code === 'fr').enabled, false);
  });
});

describe('GET /admin/i18n/texts/:lang', () => {
  test('200: key → { text, english }, for a disabled language too; never cached', async () => {
    const res = await call('GET', '/admin/i18n/texts/ar');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await res.json()).texts['common.nav.home'], { text: 'الرئيسية', english: 'Home' });
    assert.deepEqual(await (await call('GET', '/admin/i18n/texts/fr')).json(), { lang: 'fr', texts: {} });
  });

  test('400 English; 404 unknown', async () => {
    assert.equal((await call('GET', '/admin/i18n/texts/en')).status, 400);
    assert.equal((await call('GET', '/admin/i18n/texts/de')).status, 404);
  });

  test('401 signed out; 403 not an administrator', async () => {
    assert.equal((await call('GET', '/admin/i18n/texts/ar', { token: null })).status, 401);
    assert.equal((await call('GET', '/admin/i18n/texts/ar', { token: COUNCIL_ADMIN })).status, 403);
  });
});

describe('PUT /admin/i18n/texts/:lang', () => {
  test('200: upserts and removes, answers with the whole language, and records the count', async () => {
    const res = await call('PUT', '/admin/i18n/texts/ar', {
      body: { texts: { 'common.login': { text: 'دخول', english: 'Login' }, 'common.language': null, 'common.nav.about': { text: '', english: 'About' } } },
    });
    assert.equal(res.status, 200);
    const { lang, texts } = await res.json();
    assert.equal(lang, 'ar');
    assert.deepEqual(texts['common.login'], { text: 'دخول', english: 'Login' });
    assert.ok(!('common.language' in texts) && !('common.nav.about' in texts));
    assert.equal(Object.keys(texts).length, 4);
    const [event] = await recorded();
    assert.deepEqual(event, { action: 'translations.updated', target: { type: 'language', id: 'ar', label: 'ar' }, meta: { count: 3 }, outcome: 'ok' });
  });

  test('a body far over the global 10 KB limit is taken; one over 512 KB is a 413', async () => {
    const texts = Object.fromEntries(Array.from({ length: 1000 }, (unused, i) => [`bulk.key-${i}`, { text: 'ت'.repeat(100), english: 'e'.repeat(100) }]));
    assert.equal((await call('PUT', '/admin/i18n/texts/hi', { body: { texts } })).status, 200);
    const huge = { texts: { 'bulk.key': { text: 'x', english: 'e'.repeat(600_000) } } };
    assert.equal((await call('PUT', '/admin/i18n/texts/hi', { body: huge })).status, 413);
  });

  test('400 for any invalid entry, with nothing written; 400 over 1000 entries; 400 English; 404 unknown', async () => {
    const before = structuredClone([...textsRepository.rows]);
    const res = await call('PUT', '/admin/i18n/texts/ar', { body: { texts: { 'common.login': { text: 'x', english: 'Login' }, bad: { text: 'x', english: 'y' } } } });
    assert.equal(res.status, 400);
    assert.deepEqual([...textsRepository.rows], before);
    const many = Object.fromEntries(Array.from({ length: 1001 }, (unused, i) => [`bulk.key-${i}`, null]));
    assert.equal((await call('PUT', '/admin/i18n/texts/ar', { body: { texts: many } })).status, 400);
    assert.equal((await call('PUT', '/admin/i18n/texts/en', { body: { texts: {} } })).status, 400);
    assert.equal((await call('PUT', '/admin/i18n/texts/de', { body: { texts: {} } })).status, 404);
  });

  test('401 signed out; 403 not an administrator or an untrusted origin', async () => {
    const body = { texts: { 'common.login': { text: 'x', english: 'Login' } } };
    assert.equal((await call('PUT', '/admin/i18n/texts/ar', { body, token: null })).status, 401);
    assert.equal((await call('PUT', '/admin/i18n/texts/ar', { body, token: COUNCIL_ADMIN })).status, 403);
    assert.equal((await call('PUT', '/admin/i18n/texts/ar', { body, origin: 'https://evil.example' })).status, 403);
    assert.equal(textsRepository.rows.get('ar|common.login').text, 'تسجيل الدخول');
  });
});
