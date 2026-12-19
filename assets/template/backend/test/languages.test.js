import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { ConflictError, NotFoundError, ValidationError } from '../src/db/errors.js';
import { createLanguagesService, translationLanguages } from '../src/services/languages.js';
import { FIXTURE_LANGUAGES, fakeLanguagesRepository } from './fakes.js';

/** The languages service over an in-memory repository holding the seeded languages (en, ar, hi enabled; fr disabled). */

const FONT = { family: 'Noto Sans Thai', href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Thai&display=swap' };
const THAI = { code: 'th', name: 'ไทย', englishName: 'Thai', dir: 'ltr' };

let repository;
let service;
let clock;
beforeEach(() => {
  repository = fakeLanguagesRepository(FIXTURE_LANGUAGES);
  clock = 1_000_000;
  service = createLanguagesService({ repository, now: () => clock, refreshMs: 30_000 });
});

describe('reading', () => {
  test('listEnabled: the enabled ones by position, English included, as visitors see them', async () => {
    const languages = await service.listEnabled();
    assert.deepEqual(languages.map((language) => language.code), ['en', 'ar', 'hi']);
    assert.deepEqual(Object.keys(languages[1]), ['code', 'name', 'englishName', 'dir', 'font']);
    assert.equal(languages[1].dir, 'rtl');
  });

  test('listAll: every language, disabled ones too, with everything about them; ties by code', async () => {
    await repository.update('hi', { position: 1 });
    const languages = await service.listAll();
    assert.deepEqual(languages.map((language) => language.code), ['en', 'ar', 'hi', 'fr']);
    assert.equal(languages.at(-1).enabled, false);
    assert.ok('position' in languages[0] && 'enabled' in languages[0]);
  });

  test('find: by code in any case; null for an unknown code or not a code', async () => {
    assert.equal((await service.find('AR')).englishName, 'Arabic');
    assert.equal(await service.find('de'), null);
    assert.equal(await service.find('not a code'), null);
    assert.equal(await service.find({ code: 'ar' }), null);
  });
});

describe('isEnabled and its cache', () => {
  test('English always; an enabled language; never a disabled, unknown or non-string one', async () => {
    assert.deepEqual(
      await Promise.all(['en', 'ar', 'hi', 'fr', 'de', undefined, ['ar']].map((code) => service.isEnabled(code))),
      [true, true, true, false, false, false, false],
    );
    const empty = createLanguagesService({ repository: fakeLanguagesRepository() });
    assert.equal(await empty.isEnabled('en'), true, 'English needs no row');
  });

  test('read once, then trusted for refreshMs; concurrent asks share one read', async () => {
    await Promise.all([service.isEnabled('ar'), service.isEnabled('hi'), service.enabledCodes()]);
    assert.equal(repository.reads, 1);
    clock += 29_999;
    await service.isEnabled('ar');
    assert.equal(repository.reads, 1);
    clock += 1;
    await service.isEnabled('ar');
    assert.equal(repository.reads, 2);
  });

  test("another process's change shows once the cache is due; this process's writes show at once", async () => {
    assert.equal(await service.isEnabled('fr'), false);
    repository.rows.find((row) => row.code === 'fr').enabled = true; // another process
    assert.equal(await service.isEnabled('fr'), false);
    clock += 30_000;
    assert.equal(await service.isEnabled('fr'), true);

    await service.update('fr', { enabled: false });
    assert.equal(await service.isEnabled('fr'), false, 'no wait after our own write');
  });

  test('a failed read is an error, and the next ask reads again', async () => {
    const failing = { ...repository, enabledCodes: async () => Promise.reject(new Error('down')) };
    const flaky = createLanguagesService({ repository: failing });
    await assert.rejects(flaky.isEnabled('ar'), /down/);
    failing.enabledCodes = async () => ['ar'];
    assert.equal(await flaky.isEnabled('ar'), true);
  });
});

describe('create', () => {
  test('a new language starts disabled, after the last, with its code canonical and no font', async () => {
    const language = await service.create({ ...THAI, code: 'TH', name: '  ไทย  ' });
    assert.deepEqual(language, { code: 'th', name: 'ไทย', englishName: 'Thai', dir: 'ltr', enabled: false, position: 4, font: null });
    assert.equal(repository.rows.length, FIXTURE_LANGUAGES.length + 1);
  });

  test('the first language ever is at position 0; a region subtag is kept in canonical form; a font is kept', async () => {
    const empty = createLanguagesService({ repository: fakeLanguagesRepository() });
    const language = await empty.create({ ...THAI, code: 'pt-br', font: FONT });
    assert.deepEqual([language.code, language.position, language.font], ['pt-BR', 0, FONT]);
  });

  test('a code that exists, in any case, is a conflict', async () => {
    await assert.rejects(service.create({ ...THAI, code: 'AR' }), ConflictError);
    await assert.rejects(service.create({ ...THAI, code: 'en' }), ConflictError);
  });

  test('every invalid input is a 400, and nothing is written', async () => {
    const cases = [
      undefined,
      [],
      { ...THAI, code: undefined },
      { ...THAI, code: 'not a code' },
      { ...THAI, code: `en-${'a'.repeat(40)}` },
      { ...THAI, code: 7 },
      { ...THAI, name: '  ' },
      { ...THAI, name: 'x'.repeat(61) },
      { ...THAI, englishName: undefined },
      { ...THAI, englishName: 'x'.repeat(61) },
      { ...THAI, dir: 'up' },
      { ...THAI, dir: undefined },
      { ...THAI, font: 'Noto' },
      { ...THAI, font: { href: FONT.href } },
      { ...THAI, font: { ...FONT, family: 'x'.repeat(101) } },
      { ...THAI, font: { ...FONT, href: 'http://fonts.googleapis.com/css2?family=X' } },
      { ...THAI, font: { ...FONT, href: 'https://evil.example/css2?family=X' } },
      { ...THAI, font: { ...FONT, href: 'https://fonts.googleapis.com.evil.example/css' } },
      { ...THAI, font: { ...FONT, href: 'https://user@fonts.googleapis.com/css' } },
      { ...THAI, font: { ...FONT, href: 'not a url' } },
      { ...THAI, font: { ...FONT, href: `https://fonts.googleapis.com/${'x'.repeat(500)}` } },
    ];
    for (const input of cases) await assert.rejects(service.create(input), ValidationError, JSON.stringify(input));
    assert.equal(repository.rows.length, FIXTURE_LANGUAGES.length);
  });
});

describe('update', () => {
  test('changes the fields given, trimmed, and nothing else', async () => {
    const language = await service.update('ar', { name: ' عربي ', englishName: 'Arabic (MSA)', position: 7, enabled: false });
    assert.deepEqual(language, { ...FIXTURE_LANGUAGES[1], name: 'عربي', englishName: 'Arabic (MSA)', position: 7, enabled: false });
  });

  test('dir and font change; font null clears it; the code is found in any case', async () => {
    assert.equal((await service.update('FR', { dir: 'rtl', font: FONT })).font.family, FONT.family);
    const cleared = await service.update('fr', { font: null, dir: 'ltr' });
    assert.deepEqual([cleared.font, cleared.dir], [null, 'ltr']);
  });

  test('nothing given changes nothing; the same code given is not a change', async () => {
    assert.deepEqual(await service.update('hi', {}), FIXTURE_LANGUAGES[2]);
    assert.deepEqual(await service.update('hi', { code: 'HI' }), FIXTURE_LANGUAGES[2]);
  });

  test('English can be renamed, re-ordered and given a font, but never disabled, made rtl, or re-coded', async () => {
    assert.equal((await service.update('en', { name: 'English (UK)', enabled: true, dir: 'ltr', font: FONT })).name, 'English (UK)');
    await assert.rejects(service.update('en', { enabled: false }), /English cannot be disabled/);
    await assert.rejects(service.update('en', { dir: 'rtl' }), /English is always left to right/);
    await assert.rejects(service.update('en', { code: 'en-GB' }), /code cannot be changed/);
    assert.equal((await service.find('en')).enabled, true);
  });

  test("no language's code can change", async () => {
    await assert.rejects(service.update('ar', { code: 'ur' }), ValidationError);
  });

  test('an unknown language, or not a code, is a 404', async () => {
    await assert.rejects(service.update('de', { name: 'Deutsch' }), NotFoundError);
    await assert.rejects(service.update('not a code', { name: 'x' }), NotFoundError);
  });

  test('a language that vanishes during the update is a 404', async () => {
    const vanishing = createLanguagesService({ repository: { ...repository, update: async () => null } });
    await assert.rejects(vanishing.update('ar', { name: 'x' }), NotFoundError);
  });

  test('every invalid change is a 400, and nothing is written', async () => {
    const cases = [null, [], { name: '' }, { englishName: 'x'.repeat(61) }, { dir: 'up' }, { enabled: 'yes' }, { position: -1 }, { position: 1.5 }, { position: '2' }, { position: 100_001 }, { font: { family: 'X', href: 'https://example.com/x.css' } }];
    for (const input of cases) await assert.rejects(service.update('ar', input), ValidationError, JSON.stringify(input));
    assert.deepEqual(await service.find('ar'), FIXTURE_LANGUAGES[1]);
  });
});

describe('translationLanguages', () => {
  test('shown: the enabled ones but English; writable: every added one but English', async () => {
    assert.deepEqual(await translationLanguages(service), { shown: ['ar', 'hi'], writable: ['ar', 'hi', 'fr'] });
  });
});
