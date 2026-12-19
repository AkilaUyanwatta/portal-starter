import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { NotFoundError, ValidationError } from '../src/db/errors.js';
import { NOTICES, findNotice } from '../src/lib/notices/registry.js';
import { createLanguagesService } from '../src/services/languages.js';
import { createNoticesService } from '../src/services/notices.js';
import { FIXTURE_LANGUAGES, fakeLanguagesRepository, fakeNoticesRepository } from './fakes.js';

/** The notices service over an in-memory repository, and the registry behind it. */

const PORTAL_ADMIN = { id: 'u1', name: 'Admin', role: 'admin' };
const KEY = 'privacy';

let repository;
let service;
beforeEach(() => {
  repository = fakeNoticesRepository();
  const languages = createLanguagesService({ repository: fakeLanguagesRepository(FIXTURE_LANGUAGES) });
  service = createNoticesService({ repository, languages });
});

describe('the registry', () => {
  test('finds a defined notice, and nothing for an unknown or inherited name', () => {
    assert.equal(findNotice(KEY), NOTICES[KEY]);
    assert.equal(findNotice('nope'), null);
    assert.equal(findNotice('toString'), null);
    assert.equal(findNotice(undefined), null);
  });
});

describe('readPublic', () => {
  test('a notice never saved answers with its default text, not reviewed', async () => {
    const { notice } = await service.readPublic(KEY);
    assert.equal(notice.text, NOTICES[KEY].defaultText);
    assert.equal(notice.reviewed, false);
    assert.equal(notice.updatedAt, null);
  });

  test('a saved notice answers as saved; an unknown key is a 404', async () => {
    await service.update(KEY, { text: 'Approved wording.', reviewed: true }, PORTAL_ADMIN);
    const { notice } = await service.readPublic(KEY);
    assert.deepEqual([notice.text, notice.reviewed], ['Approved wording.', true]);
    await assert.rejects(service.readPublic('nope'), NotFoundError);
  });
});

describe('list and update', () => {
  test('the portal team lists every notice with its label and limit', async () => {
    const { notices } = await service.list();
    assert.deepEqual(notices.map((n) => n.key), Object.keys(NOTICES));
    assert.equal(notices[0].label, NOTICES[KEY].label);
    assert.equal(notices[0].maxLength, NOTICES[KEY].maxLength);
  });

  test('saves text and the reviewed flag, recording who', async () => {
    const { notice } = await service.update(KEY, { text: '  New wording.  ', reviewed: false }, PORTAL_ADMIN);
    assert.equal(notice.text, 'New wording.');
    assert.equal(repository.rows.get(KEY).updatedBy, 'u1');
  });
  test('refuses an unknown key, empty or overlong text, and a reviewed flag that is not a boolean', async () => {
    await assert.rejects(service.update('nope', { text: 'x', reviewed: true }, PORTAL_ADMIN), NotFoundError);
    await assert.rejects(service.update(KEY, { text: '   ', reviewed: true }, PORTAL_ADMIN), ValidationError);
    await assert.rejects(service.update(KEY, { text: 'x'.repeat(NOTICES[KEY].maxLength + 1), reviewed: true }, PORTAL_ADMIN), ValidationError);
    await assert.rejects(service.update(KEY, { text: 'x', reviewed: 'yes' }, PORTAL_ADMIN), ValidationError);
    assert.equal(repository.rows.size, 0);
  });
});

describe('translations', () => {
  const save = (input) => service.update(KEY, { text: 'Approved wording.', reviewed: true, ...input }, PORTAL_ADMIN);

  test('a notice never saved has no translations, one entry per enabled language; it reads in English with a fallback', async () => {
    const { notices } = await service.list();
    assert.deepEqual(notices[0].translations, { ar: {}, hi: {} });
    const { notice } = await service.readPublic(KEY, 'ar');
    assert.equal(notice.text, NOTICES[KEY].defaultText);
    assert.deepEqual(notice.fallback, ['text']);
  });

  test('saving with translations stores them; a visitor reads their language, English readers see no fallback', async () => {
    const { notice } = await save({ translations: { ar: { text: 'نص عربي' } } });
    assert.deepEqual(notice.translations, { ar: { text: { text: 'نص عربي', stale: false } }, hi: {} });

    const ar = (await service.readPublic(KEY, 'ar')).notice;
    assert.deepEqual([ar.text, ar.fallback, ar.reviewed], ['نص عربي', undefined, true]);
    const hi = (await service.readPublic(KEY, 'hi')).notice;
    assert.deepEqual([hi.text, hi.fallback], ['Approved wording.', ['text']]);
    const en = (await service.readPublic(KEY)).notice;
    assert.deepEqual([en.text, en.fallback], ['Approved wording.', undefined]);
    assert.equal(en.translations, undefined, 'the public answer carries no editor data');
  });

  test('a disabled language may be written, and its stored translation is shown to the editor', async () => {
    const { notice } = await save({ translations: { fr: { text: 'Texte français' } } });
    assert.deepEqual(notice.translations, { ar: {}, hi: {}, fr: { text: { text: 'Texte français', stale: false } } });
  });

  test('left out, translations are kept; changing the English marks them as needing an update', async () => {
    await save({ translations: { hi: { text: 'हिन्दी पाठ' } } });
    const { notice } = await service.update(KEY, { text: 'Changed wording.', reviewed: false }, PORTAL_ADMIN);
    assert.deepEqual(notice.translations.hi, { text: { text: 'हिन्दी पाठ', stale: true } });
    assert.equal((await service.readPublic(KEY, 'hi')).notice.text, 'हिन्दी पाठ');
  });

  test('null or an empty string removes a translation', async () => {
    await save({ translations: { ar: { text: 'عربي' }, hi: { text: 'हिन्दी' } } });
    const { notice } = await save({ translations: { ar: { text: null }, hi: { text: '' } } });
    assert.deepEqual(notice.translations, { ar: {}, hi: {} });
  });

  test("refuses a translation over the notice's limit, of another field, in a language not added or in English, or not text; nothing saved", async () => {
    const limit = NOTICES[KEY].maxLength;
    for (const translations of [{ ar: { text: 'x'.repeat(limit + 1) } }, { ar: { title: 'x' } }, { de: { text: 'x' } }, { en: { text: 'x' } }, { ar: { text: 5 } }, 'x']) {
      await assert.rejects(save({ translations }), ValidationError, JSON.stringify(translations));
    }
    assert.equal(repository.rows.size, 0);
  });
});
