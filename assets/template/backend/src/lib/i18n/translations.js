import crypto from 'node:crypto';
import { Schema } from 'mongoose';
import { ValidationError } from '../../db/errors.js';

/**
 * A record's visitor-facing text in the languages other than English.
 *
 * English stays the master copy, in the record's own fields. Translations sit
 * beside it in an optional `translations` block, keyed by language code (any
 * language the portal admins have added, see services/languages.js), holding
 * only what has been translated:
 *
 *   translations: { ar: { title: { text, source } }, hi: { ... } }
 *
 * `source` is a short hash of the English the translation was made from. When
 * the English changes, the hashes no longer match and the translation is
 * "needs updating" for the editor, while visitors keep seeing it until someone
 * looks. Nothing is stored for a field nobody has translated, and a record with
 * no translations at all reads exactly as it always has.
 */

/** The longest language code accepted (BCP 47 tags in practice stay far shorter). */
export const MAX_LANGUAGE_CODE = 35;

/**
 * A language code in its canonical BCP 47 form ('AR' → 'ar', 'pt-br' → 'pt-BR'),
 * or null when the value is not a well-formed tag.
 */
export function canonicalLanguage(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_LANGUAGE_CODE) return null;
  try {
    return Intl.getCanonicalLocales(value)[0] ?? null;
  } catch {
    return null;
  }
}

/** Fingerprint of the English a translation was made from. */
export const sourceOf = (english) => crypto.createHash('sha256').update(String(english ?? '')).digest('hex').slice(0, 16);

const textSchema = new Schema({ text: { type: String, required: true }, source: { type: String, required: true } }, { _id: false, strict: 'throw' });

/**
 * The `translations` path for a record whose translatable fields are `fields`:
 * a map of language code → that language's fields. Add it to the record's
 * schema as `translations: { ...translationsSchema(fields), default: undefined }`.
 *
 * @param {string[]} fields
 */
export function translationsSchema(fields) {
  const perLanguage = new Schema(Object.fromEntries(fields.map((field) => [field, { type: textSchema, default: undefined }])), {
    _id: false,
    strict: 'throw',
  });
  return { type: Map, of: perLanguage };
}

const entriesOf = (stored) => (stored instanceof Map ? [...stored] : Object.entries(stored ?? {}));

/**
 * The stored block as plain data, for a repository's mapper: only the known
 * fields, only translations that have text. Always an object, possibly empty.
 *
 * @param {any} stored
 * @param {string[]} fields
 */
export function toTranslations(stored, fields) {
  const out = {};
  for (const [lang, values] of entriesOf(stored)) {
    const entries = fields
      .map((field) => [field, values?.[field]])
      .filter(([, value]) => typeof value?.text === 'string' && value.text !== '')
      .map(([field, value]) => [field, { text: value.text, source: value.source }]);
    if (entries.length > 0) out[lang] = Object.fromEntries(entries);
  }
  return out;
}

/**
 * The text a visitor reads in `lang`: each field's translation where there is
 * one, the English where there is not. `fallback` names the fields that came
 * back in English although another language was asked for, so the page can
 * mark them as English; it is left out when there are none.
 *
 * @param {Record<string, any>} english the record's own (English) values
 * @param {any} translations what toTranslations() produced
 * @param {string[]} fields
 * @param {string} lang
 * @returns {Record<string, any>} the localized fields, plus `fallback` if any
 */
export function localize(english, translations, fields, lang) {
  const out = {};
  const fallback = [];
  for (const field of fields) {
    const translated = lang === 'en' ? undefined : translations?.[lang]?.[field]?.text;
    out[field] = translated || english?.[field];
    if (lang !== 'en' && !translated && english?.[field]) fallback.push(field);
  }
  if (fallback.length > 0) out.fallback = fallback;
  return out;
}

/**
 * What an editor sees: every translation with whether it still matches the
 * English it was made from, `{ ar: { title: { text, stale } }, hi: {} }`, for
 * each of `languages` (the enabled ones) and for any other language that has
 * something stored, so a disabled language's translations are never hidden.
 *
 * @param {Record<string, any>} english
 * @param {any} translations
 * @param {string[]} fields
 * @param {string[]} languages non-English language codes to show
 */
export function forEditor(english, translations, fields, languages) {
  const shown = [...new Set([...languages, ...Object.keys(translations ?? {})])];
  return Object.fromEntries(
    shown.map((lang) => [
      lang,
      Object.fromEntries(
        fields
          .filter((field) => translations?.[lang]?.[field]?.text)
          .map((field) => {
            const { text, source } = translations[lang][field];
            return [field, { text, stale: source !== sourceOf(english?.[field]) }];
          }),
      ),
    ]),
  );
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Applies an editor's `translations` input to the current block, returning the
 * new block (for a `$set`), or undefined when nothing was given.
 *
 * Input is `{ ar: { title: "…", summary: null } }`: text sets or replaces that
 * translation, and an empty string or null removes it. A field not listed in
 * `limits`, or a language not in `languages`, is a 400, as is text over the
 * field's limit or a translation of a field whose English is empty. A
 * translation set here records the English it was made from (`english` is the
 * record as it will be after this update), so it is current again even if it
 * was "needs updating" before.
 *
 * @param {any} current the record's translations (toTranslations shape)
 * @param {any} input
 * @param {Record<string, any>} english
 * @param {Record<string, number>} limits field name → maximum length
 * @param {string[]} languages the non-English language codes that may be written
 */
export function mergeTranslations(current, input, english, limits, languages) {
  if (input === undefined) return undefined;
  if (!isPlainObject(input)) throw new ValidationError('translations must be an object of languages');

  const next = structuredClone(current ?? {});
  for (const [lang, values] of Object.entries(input)) {
    if (!languages.includes(lang)) throw new ValidationError(`${lang} is not a language translations can be written in`);
    if (!isPlainObject(values)) throw new ValidationError(`translations.${lang} must be an object of fields`);

    for (const [field, value] of Object.entries(values)) {
      if (!Object.hasOwn(limits, field)) throw new ValidationError(`${field} cannot be translated`);
      if (value !== null && typeof value !== 'string') throw new ValidationError(`translations.${lang}.${field} must be text`);

      const text = (value ?? '').trim();
      if (text === '') {
        if (next[lang]) delete next[lang][field];
        continue;
      }
      if (text.length > limits[field]) throw new ValidationError(`translations.${lang}.${field} must be at most ${limits[field]} characters`);
      if (!english?.[field]) throw new ValidationError(`${field} has no English text to translate`);
      next[lang] = { ...next[lang], [field]: { text, source: sourceOf(english[field]) } };
    }
    if (next[lang] && Object.keys(next[lang]).length === 0) delete next[lang];
  }
  return next;
}
