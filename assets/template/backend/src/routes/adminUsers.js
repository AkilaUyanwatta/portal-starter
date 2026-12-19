/**
 * Staff accounts. Administrators only (users.manage).
 *
 * The rules are in services/adminUsers.js; these handlers only carry HTTP.
 * Every route is named for the activity log with `audited(...)`.
 *
 * API contract
 *
 *   User = { id, name, email, status, expiresAt, role, twoStep: { enabled, required } }
 *     role admin | editor | viewer; status active | disabled | invited;
 *     twoStep.required is this person's own flag (twoStepRequired); the
 *     site-wide policy is at /admin/settings/two-step.
 *
 *   GET    /admin/users                  ?limit (default 50, max 90) ?skip ?role=
 *                                        ?twoStep=on (enabled) | required (not enabled, but the
 *                                        policy is `all` or they are marked required) | off (the rest)
 *                                        ?name= ?email= case-insensitive "contains", all
 *                                        must match. 200 { users: [User], hasMore };
 *                                        400 an unknown role or twoStep
 *   POST   /admin/users                  { name, email, role, expiresAt?, twoStepRequired? }
 *          Creates the account and invites the person. There is no password
 *          field: they choose their own from the link.
 *          201 { user, invitationSent } — false when the account was created but
 *          the mail could not be sent; re-send rather than create again.
 *          400 bad body, 409 address taken
 *   GET    /admin/users/:id              { user }; 404 unknown
 *   PATCH  /admin/users/:id              { name?, email?, status?, expiresAt?, role?, twoStepRequired? }
 *          status is active | disabled; expiresAt is an ISO date, or null to clear.
 *          409 changing your own role, status or end date; 409 it would leave no
 *          active administrator (demoting, disabling or giving an end date to the
 *          last one); 409 that address is already someone's.
 *          Enabling a disabled account puts them back to `invited`, discards their
 *          old password and emails a link (the response carries invitationSent).
 *          Changing the address of an invited account re-sends the invitation to
 *          it (invitationSent again); on an active or disabled account it retires
 *          any outstanding reset link.
 *   DELETE /admin/users/:id              { id, deleted: true }; 409 yourself; 409 the last active administrator
 *   POST   /admin/users/:id/two-step/reset   turns their two-step login off -> { user }
 *   POST   /admin/users/:id/invite       send the invitation again
 *   POST   /admin/users/:id/reset        send a password reset link
 *   GET    /admin/users/:id/activity     what this person has done ?action= ?before= ?limit
 *                                        (see routes/activity.js)
 *
 *   Every route also answers 401 signed out, 403 without users.manage or from an untrusted origin.
 */
import { Router } from 'express';
import { audited } from '../middleware/audit.js';
import { requireAbility, staffRequest } from '../middleware/staff.js';

const toInt = (value) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
};

const str = (value) => (typeof value === 'string' ? value : undefined);

const PATCHABLE = ['name', 'email', 'status', 'expiresAt', 'role', 'twoStepRequired'];

const aboutTarget = (req) => ({ target: { type: 'user', id: req.target.id, label: req.target.name } });

/** Which fields a PATCH touched, the status or role if it set one — never other values. A role change is its own action. */
const aboutUpdate = (req) => {
  const body = req.body ?? {};
  return {
    ...aboutTarget(req),
    ...(typeof body.role === 'string' ? { action: 'user.role.updated' } : {}),
    meta: {
      fields: PATCHABLE.filter((key) => key in body),
      ...(typeof body.status === 'string' ? { status: body.status } : {}),
      ...(typeof body.role === 'string' ? { role: body.role } : {}),
    },
  };
};

export function adminUserRoutes({ accounts, adminUsers, activity, corsOrigins = [] }) {
  const router = Router();
  router.use(staffRequest(corsOrigins), requireAbility('users.manage'));

  /** Resolved once, here, so a route added later cannot forget it. */
  router.param('id', async (req, res, next, id) => {
    try {
      req.target = await adminUsers.load(id);
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get('/', audited('user.listed'), async (req, res) => {
    res.json(
      await adminUsers.list({
        limit: toInt(req.query.limit),
        skip: toInt(req.query.skip),
        name: str(req.query.name),
        email: str(req.query.email),
        role: str(req.query.role),
        twoStep: str(req.query.twoStep),
      }),
    );
  });

  router.post(
    '/',
    audited('user.invited', (req) => ({ target: { type: 'user', label: str(req.body?.email) ?? '' } })),
    async (req, res) => {
      const { user, invitationSent } = await accounts.invite(req.body ?? {}, req.user);
      res.status(201).json({ ...adminUsers.read(user), invitationSent });
    },
  );

  router.get('/:id', audited('user.viewed', aboutTarget), (req, res) => {
    res.json(adminUsers.read(req.target));
  });

  router.patch('/:id', audited('user.updated', aboutUpdate), async (req, res) => {
    res.json(await adminUsers.update(req.target, req.body ?? {}, req.user));
  });

  router.delete('/:id', audited('user.deleted', aboutTarget), async (req, res) => {
    res.json(await adminUsers.remove(req.target, req.user));
  });

  router.post('/:id/two-step/reset', audited('twoStep.reset', aboutTarget), async (req, res) => {
    res.json(await adminUsers.resetTwoStep(req.target));
  });

  router.post('/:id/invite', audited('user.invite.sent', aboutTarget), async (req, res) => {
    res.json(await adminUsers.resendInvitation(req.target, req.user));
  });

  router.post('/:id/reset', audited('user.reset.sent', aboutTarget), async (req, res) => {
    res.json(await adminUsers.sendReset(req.target, req.user));
  });

  router.get('/:id/activity', audited('user.activity.viewed', aboutTarget), async (req, res) => {
    res.json(
      await activity.list({
        userId: req.target.id,
        action: str(req.query.action),
        before: str(req.query.before),
        limit: toInt(req.query.limit),
      }),
    );
  });

  return router;
}
