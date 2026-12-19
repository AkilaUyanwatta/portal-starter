import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { NotFoundError, ValidationError } from '../src/db/errors.js';
import { createLanguagesService } from '../src/services/languages.js';
import { createUiTextsService } from '../src/services/uiTexts.js';
import { FIXTURE_LANGUAGES, FIXTURE_UI_TEXTS, fakeLanguagesRepository, fakeUiTextsRepository } from './fakes.js';

/** The fixed-text translations service over in-memory repositories holding the dev seed data. */

let repository;
let service;
beforeEach(() => {
  repository = fakeUiTextsRepository([...FIXTURE_UI_TEXTS, { lang: 'fr', key: 'common.login', text: 'Connexion', english: 'Login' }]);
  const languages = createLanguagesService({ repository: fakeLanguagesRepository(FIXTURE_LANGUAGES) });
  service = createUiTextsService({ repository, languages });
});

describe('readPublic', () => {
  test('an enabled language: key → text', async () => {
    const { lang, texts } = await service.readPublic('ar');
    assert.equal(lang, 'ar');
    assert.equal(texts['common.nav.about'], 'من نحن');
    assert.equal(Object.keys(texts).length, FIXTURE_UI_TEXTS.filter((row) => row.lang === 'ar').length);
  });

  test('the code in any case answers in its canonical form', async () => {
    assert.equal((await service.readPublic('HI')).lang, 'hi');
  });

  test('English has no texts: they are the frontend’s own', async () => {
    assert.deepEqual(await service.readPublic('en'), { lang: 'en', texts: {} });
  });

  test('a disabled, unknown or malformed language is a 404', async () => {
    for (const lang of ['fr', 'de', 'not a code', undefined]) await assert.rejects(service.readPublic(lang), NotFoundError, String(lang));
  });
});

describe('readForEditor', () => {
  test('key → { text, english }, for an enabled language or a disabled one', async () => {
    assert.deepEqual((await service.readForEditor('hi')).texts['common.language'], { text: 'भाषा', english: 'Language' });
    assert.deepEqual(await service.readForEditor('fr'), { lang: 'fr', texts: { 'common.login': { text: 'Connexion', english: 'Login' } } });
  });

  test('English is a 400; an unknown language a 404', async () => {
    await assert.rejects(service.readForEditor('en'), ValidationError);
    await assert.rejects(service.readForEditor('EN'), ValidationError);
    await assert.rejects(service.readForEditor('de'), NotFoundError);
  });
});

describe('save', () => {
  test('upserts, removes null and empty ones, trims, and answers with the whole language', async () => {
    const answer = await service.save('fr', {
      texts: {
        'common.nav.home': { text: ' Accueil ', english: ' Home ' },
        'common.login': null,
        'common.language': { text: '  ', english: 'Language' },
        'admin.users.title-Main': { text: 'Utilisateurs', english: 'Users' },
      },
    });
    assert.deepEqual(answer, {
      lang: 'fr',
      texts: { 'admin.users.title-Main': { text: 'Utilisateurs', english: 'Users' }, 'common.nav.home': { text: 'Accueil', english: 'Home' } },
    });
  });

  test('replaces an existing translation and its English', async () => {
    const { texts } = await service.save('ar', { texts: { 'common.login': { text: 'دخول', english: 'Log in' } } });
    assert.deepEqual(texts['common.login'], { text: 'دخول', english: 'Log in' });
  });

  test('up to 1000 entries at once; more is a 400', async () => {
    const many = (n) => Object.fromEntries(Array.from({ length: n }, (unused, i) => [`bulk.key-${i}`, { text: 't', english: 'e' }]));
    assert.equal(Object.keys((await service.save('hi', { texts: many(1000) })).texts).length, 1000 + 6);
    await assert.rejects(service.save('hi', { texts: many(1001) }), /at most 1000/);
  });

  test('one invalid entry is a 400, and nothing at all is written', async () => {
    const good = { 'common.nav.home': { text: 'x', english: 'Home' } };
    const cases = [
      undefined,
      {},
      { texts: [] },
      { texts: 'x' },
      { texts: { ...good, nodot: { text: 'x', english: 'y' } } },
      { texts: { ...good, 'Common.x': { text: 'x', english: 'y' } } },
      { texts: { ...good, 'common.': { text: 'x', english: 'y' } } },
      { texts: { ...good, [`common.${'x'.repeat(120)}`]: { text: 'x', english: 'y' } } },
      { texts: { ...good, 'common.x': 'x' } },
      { texts: { ...good, 'common.x': { text: 7, english: 'y' } } },
      { texts: { ...good, 'common.x': { text: 'x'.repeat(4001), english: 'y' } } },
      { texts: { ...good, 'common.x': { text: 'x' } } },
      { texts: { ...good, 'common.x': { text: 'x', english: ' ' } } },
      { texts: { ...good, 'common.x': { text: 'x', english: 'y'.repeat(4001) } } },
    ];
    const before = structuredClone([...repository.rows]);
    for (const input of cases) await assert.rejects(service.save('ar', input), ValidationError, JSON.stringify(input)?.slice(0, 80));
    assert.deepEqual([...repository.rows], before);
  });

  test('English is a 400; an unknown language a 404', async () => {
    await assert.rejects(service.save('en', { texts: {} }), ValidationError);
    await assert.rejects(service.save('de', { texts: {} }), NotFoundError);
  });
});
