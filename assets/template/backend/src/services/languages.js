import { NotFoundError, ValidationError } from '../db/errors.js';
import { canonicalLanguage } from '../lib/i18n/translations.js';
import { requireString } from './validation.js';

/**
 * The languages the site can be read in (db/models/language.js).
 *
 * English ('en') is the master language and always enabled; every other one
 * is added by the portal admins, starts disabled, and is never deleted.
 *
 * Which codes are enabled is asked on every request that names a language
 * (middleware/language.js, /collect, the public texts), so it is kept in
 * memory: refreshed after every write made by this process, and otherwise at
 * most every `refreshMs` (another process's change shows up within that).
 */

export const ENGLISH = 'en';

/**
 * The languages a record's translations deal in: the enabled non-English ones
 * (shown to an editor) and every added non-English one (may be written).
 *
 * @param {{ listAll: () => Promise<{ code: string, enabled: boolean }[]> }} languages this service
 */
export async function translationLanguages(languages) {
  const all = (await languages.listAll()).filter((language) => language.code !== ENGLISH);
  return { shown: all.filter((language) => language.enabled).map((language) => language.code), writable: all.map((language) => language.code) };
}
const DIRS = ['ltr', 'rtl'];
const MAX_POSITION = 100_000;
/** The frontend only loads stylesheets from here (its Content-Security-Policy). */
const FONT_HOST = 'fonts.googleapis.com';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const codeOf = (value) => {
  const code = canonicalLanguage(value);
  if (!code) throw new ValidationError('code must be a language code, such as "ar" or "pt-BR"');
  return code;
};

const dirOf = (value) => {
  if (!DIRS.includes(value)) throw new ValidationError('dir must be ltr or rtl');
  return value;
};

/** `{ family, href }` with href a Google Fonts stylesheet, or null for none. */
const fontOf = (value) => {
  if (value === null) return null;
  if (!isPlainObject(value)) throw new ValidationError('font must be { family, href } or null');
  const family = requireString(value.family, 'font.family', { max: 100 });
  const href = requireString(value.href, 'font.href', { max: 500 });
  let url;
  try {
    url = new URL(href);
  } catch {
    url = null;
  }
  if (url?.protocol !== 'https:' || url.hostname !== FONT_HOST || url.username || url.password || url.port) {
    throw new ValidationError(`font.href must be an https address on ${FONT_HOST}`);
  }
  return { family, href };
};

/** What visitors are told about a language. */
const toPublic = ({ code, name, englishName, dir, font }) => ({ code, name, englishName, dir, font });

/**
 * @param {object} deps
 * @param {ReturnType<import('../db/repositories/languages.js').createLanguagesRepository>} deps.repository
 * @param {() => number} [deps.now]
 * @param {number} [deps.refreshMs] how long the enabled codes are trusted before they are read again
 */
export function createLanguagesService({ repository, now = () => Date.now(), refreshMs = 30_000 }) {
  let cached = null; // { at, codes: Set<string> }
  let loading = null;
  let generation = 0;

  /** Reads the enabled codes. A read started before a write never overwrites what the write's own read found. */
  const load = () => {
    const mine = ++generation;
    const promise = repository.enabledCodes().then((codes) => {
      const set = new Set(codes);
      if (mine === generation) cached = { at: now(), codes: set };
      return set;
    });
    loading = promise;
    promise.then(
      () => loading === promise && (loading = null),
      () => loading === promise && (loading = null),
    );
    return promise;
  };

  const enabledCodes = async () => {
    if (cached && now() - cached.at < refreshMs) return cached.codes;
    return loading ?? load();
  };

  /** One language by code (any case), or null. */
  const find = async (code) => {
    const canonical = canonicalLanguage(code);
    return canonical ? repository.find(canonical) : null;
  };

  return {
    enabledCodes,
    find,

    /** Whether visitors may read the site in `code` (a canonical code). English always. */
    async isEnabled(code) {
      if (code === ENGLISH) return true;
      return typeof code === 'string' && (await enabledCodes()).has(code);
    },

    /** The enabled languages, in order, as visitors see them. */
    async listEnabled() {
      return (await repository.list({ enabledOnly: true })).map(toPublic);
    },

    /** Every language, in order, with everything about it. */
    listAll: () => repository.list(),

    /** A new language, disabled, after the last one. 409 when the code is taken. */
    async create(input) {
      if (!isPlainObject(input)) throw new ValidationError('a language is required');
      const code = codeOf(input.code);
      const name = requireString(input.name, 'name', { max: 60 });
      const englishName = requireString(input.englishName, 'englishName', { max: 60 });
      const dir = dirOf(input.dir);
      const font = input.font === undefined ? null : fontOf(input.font);
      const existing = await repository.list();
      const position = existing.length === 0 ? 0 : Math.max(...existing.map((language) => language.position)) + 1;
      const language = await repository.create({ code, name, englishName, dir, enabled: false, position, font });
      await load();
      return language;
    },

    /**
     * Changes the fields given. English cannot be disabled or made right to
     * left, and no language's code can change.
     */
    async update(code, input) {
      const existing = await find(code);
      if (!existing) throw new NotFoundError('no such language');
      if (!isPlainObject(input)) throw new ValidationError('changes must be an object');

      if (input.code !== undefined && canonicalLanguage(input.code) !== existing.code) {
        throw new ValidationError("a language's code cannot be changed");
      }
      const fields = {};
      if (input.name !== undefined) fields.name = requireString(input.name, 'name', { max: 60 });
      if (input.englishName !== undefined) fields.englishName = requireString(input.englishName, 'englishName', { max: 60 });
      if (input.dir !== undefined) fields.dir = dirOf(input.dir);
      if (input.enabled !== undefined) {
        if (typeof input.enabled !== 'boolean') throw new ValidationError('enabled must be true or false');
        fields.enabled = input.enabled;
      }
      if (input.position !== undefined) {
        if (!Number.isInteger(input.position) || input.position < 0 || input.position > MAX_POSITION) {
          throw new ValidationError(`position must be a whole number from 0 to ${MAX_POSITION}`);
        }
        fields.position = input.position;
      }
      if (input.font !== undefined) fields.font = fontOf(input.font);

      if (existing.code === ENGLISH) {
        if (fields.enabled === false) throw new ValidationError('English cannot be disabled');
        if (fields.dir !== undefined && fields.dir !== 'ltr') throw new ValidationError('English is always left to right');
      }
      if (Object.keys(fields).length === 0) return existing;

      const language = await repository.update(existing.code, fields);
      if (!language) throw new NotFoundError('no such language');
      await load();
      return language;
    },
  };
}
