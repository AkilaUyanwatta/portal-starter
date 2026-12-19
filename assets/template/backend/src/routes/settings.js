/**
 * Site-wide settings. Administrators only (settings.manage), never cached.
 *
 *   GET /admin/settings/two-step   { policy }  'selected' when never set
 *   PUT /admin/settings/two-step   { policy: 'all' | 'selected' } -> { policy }; 400 anything else
 *     all: every staff account must use two-step login; selected: only those
 *     marked twoStepRequired. Takes effect at each person's next sign-in.
 */
import { Router } from 'express';
import { audited } from '../middleware/audit.js';
import { requireAbility, staffRequest } from '../middleware/staff.js';

export function settingsRoutes({ twoStep, corsOrigins = [] }) {
  const router = Router();
  router.use(staffRequest(corsOrigins), requireAbility('settings.manage'));

  router.get('/two-step', async (req, res) => {
    res.json({ policy: await twoStep.policy() });
  });

  router.put(
    '/two-step',
    audited('twoStep.policy.updated', (req) => ({
      target: { type: 'setting', id: 'two-step', label: 'Two-step login' },
      meta: { policy: typeof req.body?.policy === 'string' ? req.body.policy : null },
    })),
    async (req, res) => {
      res.json(await twoStep.setPolicy(req.body));
    },
  );

  return router;
}
