import { NotFoundError, ValidationError } from '../db/errors.js';
import { canonicalLanguage } from '../lib/i18n/translations.js';
import { ENGLISH } from './languages.js';
import { requireString } from './validation.js';

/**
 * Translations of the site's fixed text (the frontend's `t("key")`), one set
 * per language. The English is in the frontend's code; each translation keeps
 * the English it was made from, so the editor can say "needs updating".
 */

const KEY = /^[a-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const MAX_KEY = 120;
const MAX_TEXT = 4000;
export const MAX_TEXTS_PER_SAVE = 1000;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * @param {object} deps
 * @param {ReturnType<import('../db/repositories/uiTexts.js').createUiTextsRepository>} deps.repository
 * @param {ReturnType<import('./languages.js').createLanguagesService>} deps.languages
 */
export function createUiTextsService({ repository, languages }) {
  /** A language that may have translations: any added one, enabled or not; never English. */
  const translatable = async (lang) => {
    const code = canonicalLanguage(lang);
    if (code === ENGLISH) throw new ValidationError('English is the original: it has no translations');
    if (!code || !(await languages.find(code))) throw new NotFoundError('no such language');
    return code;
  };

  const forEditor = async (lang) => {
    const rows = await repository.listByLang(lang);
    return { lang, texts: Object.fromEntries(rows.map(({ key, text, english }) => [key, { text, english }])) };
  };

  /** Every entry checked before anything is written: one bad entry and nothing is saved. */
  const parse = (input) => {
    const texts = input?.texts;
    if (!isPlainObject(texts)) throw new ValidationError('texts must be an object of keys');
    const entries = Object.entries(texts);
    if (entries.length > MAX_TEXTS_PER_SAVE) throw new ValidationError(`at most ${MAX_TEXTS_PER_SAVE} texts can be saved at once`);

    const upserts = [];
    const removals = [];
    for (const [key, value] of entries) {
      if (key.length > MAX_KEY || !KEY.test(key)) throw new ValidationError(`"${key.slice(0, MAX_KEY)}" is not a text key`);
      if (value === null) {
        removals.push(key);
        continue;
      }
      if (!isPlainObject(value) || typeof value.text !== 'string') throw new ValidationError(`texts.${key} must be { text, english } or null`);
      const text = value.text.trim();
      if (text === '') {
        removals.push(key);
        continue;
      }
      if (text.length > MAX_TEXT) throw new ValidationError(`texts.${key}.text must be at most ${MAX_TEXT} characters`);
      const english = requireString(value.english, `texts.${key}.english`, { max: MAX_TEXT });
      upserts.push({ key, text, english });
    }
    return { upserts, removals };
  };

  return {
    /** What visitors read: key → text, for an enabled language. English has none: it is the frontend's own. */
    async readPublic(lang) {
      const code = canonicalLanguage(lang);
      if (code === ENGLISH) return { lang: ENGLISH, texts: {} };
      if (!code || !(await languages.isEnabled(code))) throw new NotFoundError('no such language');
      const rows = await repository.listByLang(code);
      return { lang: code, texts: Object.fromEntries(rows.map(({ key, text }) => [key, text])) };
    },

    /** What the editor reads: key → { text, english }. */
    async readForEditor(lang) {
      return forEditor(await translatable(lang));
    },

    /** Saves `{ texts: { key: { text, english } | null } }`; null or empty text removes a key. Answers as readForEditor. */
    async save(lang, input) {
      const code = await translatable(lang);
      await repository.apply(code, parse(input));
      return forEditor(code);
    },
  };
}
