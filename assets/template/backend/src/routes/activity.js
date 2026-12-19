/**
 * The activity log. Administrators only (reports.read): everything, by anyone.
 *
 *   GET /admin/activity
 *     ?user=<id>  only this person's actions
 *     ?action=    only this kind, e.g. user.updated
 *     ?before=    an ISO date: the page after the last row you have
 *     ?limit      default 50, max 100
 *     200 { events: [{ id, at, actor, action, target, outcome, status, meta, ip }], next }
 *       next is the cursor for another page, or null
 *     400 a bad before; 401 signed out; 403 not an administrator
 *
 * Per-person activity is also at GET /admin/users/:id/activity.
 */
import { Router } from 'express';
import { requireAbility, staffRequest } from '../middleware/staff.js';

const toInt = (value) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
};

export function activityRoutes({ activity, corsOrigins = [] }) {
  const router = Router();
  router.use(staffRequest(corsOrigins), requireAbility('reports.read'));

  router.get('/', async (req, res) => {
    res.json(
      await activity.list({
        userId: typeof req.query.user === 'string' ? req.query.user : undefined,
        action: typeof req.query.action === 'string' ? req.query.action : undefined,
        before: typeof req.query.before === 'string' ? req.query.before : undefined,
        limit: toInt(req.query.limit),
      }),
    );
  });

  return router;
}
