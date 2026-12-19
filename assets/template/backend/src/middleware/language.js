import { canonicalLanguage } from '../lib/i18n/translations.js';

/**
 * The language a visitor asked for, as `req.lang`: `?lang=<code>` naming an
 * enabled language (any case: `AR` is `ar`), English when absent. Public reads
 * answer in it, falling back to English field by field; staff routes ignore it.
 * An unknown or disabled language is a 400, so a typo fails loudly rather than
 * quietly showing English.
 *
 * @param {{ isEnabled: (code: string) => Promise<boolean> }} languages services/languages.js
 */
export function language(languages) {
  return async (req, res, next) => {
    const value = req.query.lang;
    if (value === undefined || value === '') {
      req.lang = 'en';
      return next();
    }
    const code = canonicalLanguage(value);
    if (!code || !(await languages.isEnabled(code))) return res.status(400).json({ error: 'unknown language' });
    req.lang = code;
    next();
  };
}
