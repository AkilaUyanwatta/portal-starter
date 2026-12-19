/**
 * The analytics dashboard's figures. Administrators only (reports.read); counts only, never
 * anything about a visitor.
 *
 * API contract
 *
 *   Bearer token, trusted origin, never cached.
 *
 *   GET /admin/analytics/overview?range=7d|30d|90d|12m
 *     { range, unit, totals: { current, previous }, series: [{ t, pageviews, visits }],
 *       pages: [{ path, title, views }],
 *       countries: [{ code, visits }], referrers: [{ domain, visits }], devices: [{ device, visits }],
 *       languages: [{ lang, label, views }] }   page views by the language read in: every language
 *                                                with views, and every enabled one (0 where none),
 *                                                labelled with its English name, most first
 *     401 signed out; 403 not an administrator; 400 a range that is not one of the four.
 */
import { Router } from 'express';
import { audited } from '../middleware/audit.js';
import { requireAbility, staffRequest } from '../middleware/staff.js';

const range = (req) => (typeof req.query.range === 'string' && req.query.range ? req.query.range : undefined);

/** @param {{ service: ReturnType<import('../services/analytics.js').createAnalyticsService>, corsOrigins?: string[] }} deps */
export function analyticsRoutes({ service, corsOrigins = [] }) {
  const router = Router();
  router.use(staffRequest(corsOrigins), requireAbility('reports.read'));

  router.get(
    '/overview',
    audited('analytics.viewed', () => ({ target: { type: 'analytics', id: 'overview', label: 'Whole site' } })),
    async (req, res) => {
      res.json(await service.overview(range(req)));
    },
  );

  return router;
}
