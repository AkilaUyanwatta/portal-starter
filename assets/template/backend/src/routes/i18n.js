/**
 * Languages and the translations of the site's fixed text.
 *
 * API contract
 *
 *   Public, cached 60s:
 *
 *   GET /i18n/languages       200 { languages: [{ code, name, englishName, dir, font }] }
 *                             the enabled ones, English included, by position then code;
 *                             font is { family, href } (a Google Fonts stylesheet) or null
 *   GET /i18n/texts/:lang     200 { lang, texts: { [key]: text } } for an enabled language;
 *                             texts is {} for en (the English is the frontend's own);
 *                             404 { error } unknown or disabled
 *
 *   Administrators only (settings.manage; 401 signed out, 403 anyone else or an untrusted origin), never cached:
 *
 *   GET   /admin/languages          { languages: [{ code, name, englishName, dir, enabled, position, font }] }
 *   POST  /admin/languages          { code, name, englishName, dir, font? } -> 201 { language },
 *                                   disabled, after the last; 400 invalid; 409 the code exists
 *   PATCH /admin/languages/:code    { name?, englishName?, dir?, enabled?, position?, font? } (font null
 *                                   clears it) -> 200 { language }; 400 invalid, or disabling English or
 *                                   making it rtl, or changing a code; 404 unknown
 *   GET   /admin/i18n/texts/:lang   { lang, texts: { [key]: { text, english } } } for any added language,
 *                                   enabled or not; 400 en; 404 unknown
 *   PUT   /admin/i18n/texts/:lang   { texts: { [key]: { text, english } | null } } -> the same as GET;
 *                                   null or empty text removes a key; at most 1000 entries, all checked
 *                                   before any is written; 400 invalid or en; 404 unknown.
 *                                   Bodies up to 512 KB (app.js).
 */
import { Router } from 'express';
import { audited } from '../middleware/audit.js';
import { requireAbility, staffRequest } from '../middleware/staff.js';

const PUBLIC_CACHE = 'public, max-age=60';
const PATCHABLE = ['name', 'englishName', 'dir', 'enabled', 'position', 'font'];

const aboutLanguage = (req) => {
  const code = String(req.params.code ?? req.body?.code ?? '');
  return { target: { type: 'language', id: code, label: code } };
};

/**
 * @param {{ languages: ReturnType<import('../services/languages.js').createLanguagesService>,
 *   uiTexts: ReturnType<import('../services/uiTexts.js').createUiTextsService>, corsOrigins?: string[] }} deps
 */
export function i18nRoutes({ languages, uiTexts, corsOrigins = [] }) {
  const router = Router();

  router.get('/i18n/languages', async (req, res) => {
    const payload = { languages: await languages.listEnabled() };
    res.set('cache-control', PUBLIC_CACHE);
    res.json(payload);
  });

  router.get('/i18n/texts/:lang', async (req, res) => {
    const payload = await uiTexts.readPublic(req.params.lang);
    res.set('cache-control', PUBLIC_CACHE);
    res.json(payload);
  });

  const admin = () => {
    const sub = Router();
    sub.use(staffRequest(corsOrigins), requireAbility('settings.manage'));
    return sub;
  };

  const languagesAdmin = admin();
  languagesAdmin.get('/', async (req, res) => {
    res.json({ languages: await languages.listAll() });
  });
  languagesAdmin.post('/', audited('language.created', aboutLanguage), async (req, res) => {
    res.status(201).json({ language: await languages.create(req.body) });
  });
  languagesAdmin.patch(
    '/:code',
    audited('language.updated', (req) => ({ ...aboutLanguage(req), meta: { fields: PATCHABLE.filter((key) => key in (req.body ?? {})) } })),
    async (req, res) => {
      res.json({ language: await languages.update(req.params.code, req.body) });
    },
  );

  const textsAdmin = admin();
  textsAdmin.get('/texts/:lang', async (req, res) => {
    res.json(await uiTexts.readForEditor(req.params.lang));
  });
  textsAdmin.put(
    '/texts/:lang',
    audited('translations.updated', (req) => ({
      target: { type: 'language', id: req.params.lang, label: req.params.lang },
      meta: { count: Object.keys(req.body?.texts ?? {}).length },
    })),
    async (req, res) => {
      res.json(await uiTexts.save(req.params.lang, req.body));
    },
  );

  router.use('/admin/languages', languagesAdmin);
  router.use('/admin/i18n', textsAdmin);
  return router;
}
