/**
 * Site notices: texts the portal team edits without a code change, such as
 * the privacy notice on the public forms.
 *
 * API contract
 *
 *   GET /notices/:key?lang=<code>
 *     Public, cached 30s. 200 { notice: { key, text, reviewed, updatedAt, fallback? } }; 404 unknown key.
 *     A notice never saved answers with its default text and reviewed: false.
 *     `text` is in the language asked for (middleware/language.js) where it has
 *     a translation, else English with `fallback: ['text']`.
 *
 *   Administrators only (settings.manage; 403 for anyone else signed in), bearer token and trusted origin:
 *
 *   GET /admin/notices          { notices: [{ key, label, maxLength, text, reviewed, updatedAt, translations }] }
 *                               translations: { ar: { text: { text, stale } }, hi: {} }: every enabled
 *                               language, plus any disabled one with a translation stored; stale once
 *                               the English has changed since the translation was made
 *   PUT /admin/notices/:key     { text, reviewed, translations? } -> { notice } (the same shape as a row above)
 *                               translations: { <code>: { text: string|null } }, any added language but
 *                               English (enabled or not); null or "" removes one;
 *                               left out, they stay as they are. Same limit as the English. A notice
 *                               never saved has no translations: this is how one is first translated.
 *                               400 empty or too long, or a bad translation; 404 unknown key
 */
import { Router } from 'express';
import { audited } from '../middleware/audit.js';
import { requireAbility, staffRequest } from '../middleware/staff.js';

const PUBLIC_CACHE = 'public, max-age=30';

/** @param {{ service: any, corsOrigins?: string[] }} deps */
export function noticeRoutes({ service, corsOrigins = [] }) {
  const router = Router();

  router.get('/notices/:key', async (req, res) => {
    const payload = await service.readPublic(req.params.key, req.lang);
    res.set('cache-control', PUBLIC_CACHE);
    res.json(payload);
  });

  const admin = Router();
  admin.use(staffRequest(corsOrigins), requireAbility('settings.manage'));

  admin.get('/', async (req, res) => {
    res.json(await service.list());
  });

  admin.put(
    '/:key',
    audited('notice.updated', (req) => ({
      target: { type: 'notice', id: req.params.key, label: req.params.key },
      meta: { reviewed: req.body?.reviewed === true },
    })),
    async (req, res) => {
      res.json(await service.update(req.params.key, req.body ?? {}, req.user));
    },
  );

  router.use('/admin/notices', admin);
  return router;
}
