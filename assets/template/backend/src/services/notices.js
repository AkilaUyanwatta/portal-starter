import { NotFoundError, ValidationError } from '../db/errors.js';
import { NOTICE_TEXT_FIELDS } from '../db/models/siteNotice.js';
import { forEditor, localize, mergeTranslations } from '../lib/i18n/translations.js';
import { NOTICES, findNotice } from '../lib/notices/registry.js';
import { translationLanguages } from './languages.js';
import { requireString } from './validation.js';

/**
 * The texts the portal team edits without a code change (registry.js).
 * Anyone reads one; only administrators (settings.manage) change it. A notice never
 * saved answers with its default text, marked not reviewed.
 *
 * A notice may also be written in the site's other languages. A notice never saved has
 * only its default English text and no translations: translating it saves it,
 * since the translations are stored on its row, beside the English they were
 * made from. `reviewed` is for the notice as a whole, every language included.
 *
 * @param {{ repository: any, languages: ReturnType<import('./languages.js').createLanguagesService> }} deps
 *   the site notices repository, and the languages a translation may be written in
 */
export function createNoticesService({ repository, languages }) {

  const shape = (key, saved) => ({
    key,
    text: saved?.text ?? NOTICES[key].defaultText,
    reviewed: saved?.reviewed ?? false,
    updatedAt: saved?.updatedAt ?? null,
  });

  /** The staff view: the English, its translations with whether each still matches it, label and limit. */
  const forStaff = (key, saved, shown) => {
    const notice = shape(key, saved);
    const { label, maxLength } = NOTICES[key];
    return { ...notice, translations: forEditor(notice, saved?.translations, NOTICE_TEXT_FIELDS, shown), label, maxLength };
  };

  const definitionOf = (key) => {
    const definition = findNotice(key);
    if (!definition) throw new NotFoundError('no such notice');
    return definition;
  };

  return {
    /** The notice in `lang`, English where it has no translation (then `fallback: ['text']`). */
    async readPublic(key, lang = 'en') {
      definitionOf(key);
      const saved = await repository.find(key);
      const notice = shape(key, saved);
      return { notice: { ...notice, ...localize(notice, saved?.translations, NOTICE_TEXT_FIELDS, lang) } };
    },

    /** Every notice, with its label, limit and translations, for the staff page. */
    async list() {
      const { shown } = await translationLanguages(languages);
      const notices = await Promise.all(Object.keys(NOTICES).map(async (key) => forStaff(key, await repository.find(key), shown)));
      return { notices };
    },

    /**
     * Saves the English and the reviewed flag, and `translations` when given
     * (`{ ar: { text }, hi: { text } }`, null or "" removes one). Left out,
     * the translations stay, marked as needing an update if the English changed.
     */
    async update(key, input, principal) {
      const { maxLength } = definitionOf(key);
      const text = requireString(input?.text, 'text', { max: maxLength });
      if (typeof input?.reviewed !== 'boolean') throw new ValidationError('reviewed must be true or false');
      const [current, { shown, writable }] = await Promise.all([repository.find(key), translationLanguages(languages)]);
      const translations = mergeTranslations(current?.translations, input?.translations, { text }, { text: maxLength }, writable);
      const saved = await repository.save(key, { text, reviewed: input.reviewed, translations, updatedBy: principal.id });
      return { notice: forStaff(key, saved, shown) };
    },
  };
}
