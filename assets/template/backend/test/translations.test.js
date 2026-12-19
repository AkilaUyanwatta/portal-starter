import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { importSrc } from './setup.js';

/** The translations helpers, called directly: language codes, storage shape, reading, the editor view and input. */
const { canonicalLanguage, forEditor, localize, mergeTranslations, sourceOf, toTranslations, translationsSchema } = await importSrc('lib/i18n/translations.js');

const FIELDS = ['title', 'summary'];
const english = { title: 'Lake walk', summary: 'Around the lake' };
const stored = { ar: { title: { text: 'نزهة حول البحيرة', source: sourceOf('Lake walk') } } };
const LANGUAGES = ['ar', 'hi'];

describe('canonicalLanguage', () => {
  test('a well-formed tag in its canonical form', () => {
    assert.deepEqual(['ar', 'AR', 'pt-br', 'zh-hant-tw', 'hi'].map(canonicalLanguage), ['ar', 'ar', 'pt-BR', 'zh-Hant-TW', 'hi']);
  });

  test('null for anything that is not one, or is over 35 characters', () => {
    for (const value of [undefined, null, '', 'not a code', 'x1', 7, ['ar'], { ar: 1 }, `en-${'a'.repeat(40)}`]) assert.equal(canonicalLanguage(value), null, String(value));
  });
});

describe('toTranslations', () => {
  test('keeps known fields with text in any language, drops the rest, and is always an object', () => {
    assert.deepEqual(toTranslations(undefined, FIELDS), {});
    assert.deepEqual(
      toTranslations({ ar: { title: { text: 'x', source: 's' }, summary: { text: '', source: 's' }, other: { text: 'y', source: 's' } }, hi: {} }, FIELDS),
      { ar: { title: { text: 'x', source: 's' } } },
    );
  });

  test('reads a Map (a hydrated document) as well as a plain object', () => {
    assert.deepEqual(toTranslations(new Map([['sw', { title: { text: 'x', source: 's' } }]]), FIELDS), { sw: { title: { text: 'x', source: 's' } } });
  });
});

describe('localize', () => {
  test('English is the record as it is, with no fallback list', () => {
    assert.deepEqual(localize(english, stored, FIELDS, 'en'), english);
  });

  test('a translation where there is one, English where not, and the English ones named', () => {
    assert.deepEqual(localize(english, stored, FIELDS, 'ar'), { title: 'نزهة حول البحيرة', summary: 'Around the lake', fallback: ['summary'] });
  });

  test('an English field that is empty is not reported as a fallback', () => {
    assert.deepEqual(localize({ title: 'Lake walk', summary: '' }, stored, FIELDS, 'ar'), { title: 'نزهة حول البحيرة', summary: '' });
  });
});

describe('forEditor', () => {
  test('each given language, with each translation and whether the English has changed since it was made', () => {
    assert.deepEqual(forEditor(english, stored, FIELDS, LANGUAGES), { ar: { title: { text: 'نزهة حول البحيرة', stale: false } }, hi: {} });
    assert.equal(forEditor({ ...english, title: 'Lake walk at dawn' }, stored, FIELDS, LANGUAGES).ar.title.stale, true);
  });

  test('a language not given but with something stored (a disabled one) is still shown', () => {
    assert.deepEqual(forEditor(english, stored, FIELDS, ['hi']), { hi: {}, ar: { title: { text: 'نزهة حول البحيرة', stale: false } } });
  });
});

describe('mergeTranslations', () => {
  const limits = { title: 20, summary: 40 };

  test('nothing given is nothing to change', () => {
    assert.equal(mergeTranslations(stored, undefined, english, limits, LANGUAGES), undefined);
  });

  test('adds and replaces, recording the English it was made from; the input is trimmed', () => {
    const next = mergeTranslations(stored, { hi: { title: '  झील की सैर ' } }, english, limits, LANGUAGES);
    assert.deepEqual(next.hi, { title: { text: 'झील की सैर', source: sourceOf('Lake walk') } });
    assert.deepEqual(next.ar, stored.ar, 'the other language is untouched');
  });

  test('null or "" removes, and an emptied language disappears', () => {
    assert.deepEqual(mergeTranslations(stored, { ar: { title: null } }, english, limits, LANGUAGES), {});
    assert.deepEqual(mergeTranslations(stored, { ar: { title: '' } }, english, limits, LANGUAGES), {});
  });

  test('does not change the block it was given', () => {
    const before = structuredClone(stored);
    mergeTranslations(stored, { ar: { title: null } }, english, limits, LANGUAGES);
    assert.deepEqual(stored, before);
  });

  test('every malformed input is a 400 naming the problem', () => {
    const cases = [
      [[], /translations must be an object/],
      [{ en: { title: 'x' } }, /en is not a language translations can be written in/],
      [{ fr: { title: 'x' } }, /fr is not a language translations can be written in/],
      [{ ar: ['x'] }, /translations.ar must be an object/],
      [{ ar: { body: 'x' } }, /body cannot be translated/],
      [{ ar: { title: 7 } }, /translations.ar.title must be text/],
      [{ ar: { title: 'x'.repeat(21) } }, /at most 20 characters/],
    ];
    for (const [input, message] of cases) {
      assert.throws(() => mergeTranslations(stored, input, english, limits, LANGUAGES), (error) => error.status === 400 && message.test(error.message));
    }
  });

  test('a field with no English cannot be translated', () => {
    assert.throws(() => mergeTranslations({}, { ar: { summary: 'x' } }, { title: 'Lake walk', summary: '' }, limits, LANGUAGES), /summary has no English text/);
  });
});

test('the stored shape: a map of language code to one entry per field', () => {
  const path = translationsSchema(FIELDS);
  assert.equal(path.type, Map);
  assert.deepEqual(Object.keys(path.of.paths), FIELDS);
});
