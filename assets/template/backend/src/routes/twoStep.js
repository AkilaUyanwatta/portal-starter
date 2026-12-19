/**
 * Two-step login: the second step of signing in, and each person's own
 * settings. Mounted at /auth/two-step; the rules live in services/twoStep.js.
 *
 * API contract
 *
 *   Sign-in path (a challenge from /auth/login or /auth/set-password, no session):
 *
 *   POST /two-step/setup     { challenge } -> { secret, otpauthUrl }
 *   POST /two-step/activate  { challenge, code } -> { ...Session, backupCodes }
 *   POST /two-step/verify    { challenge, code } -> Session
 *     code: a 6-digit authenticator code, or an unused backup code (then spent).
 *     400 { error: 'invalid code' }; 401 the challenge is bad, lapsed, or has had
 *     5 wrong codes, or the account may no longer sign in (sign in again);
 *     409 setup/activate when two-step is already on; 429 too many attempts.
 *
 *   Self-service (Bearer session, trusted origin, no-store):
 *
 *   POST   /two-step/setup         (no body) -> { secret, otpauthUrl }
 *   POST   /two-step/activate      { code } -> { backupCodes }
 *   GET    /two-step               { enabled, required, backupCodesLeft }
 *   DELETE /two-step              { code } turns it off -> { enabled: false }.
 *     403 required for this account; 400 bad code; 409 not on
 *   POST   /two-step/backup-codes  { code } -> { backupCodes } (a new set, the old void); 400 bad code; 409 not on
 *
 *   setup makes a new pending secret every call; activate confirms the latest.
 *   Backup codes ('xxxx-xxxx', 10) are shown once.
 */
import { Router } from 'express';
import { sessionFor } from '../services/sessions.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireTrustedOrigin } from '../middleware/staff.js';

export function twoStepRoutes({ twoStep, audit, corsOrigins = [], limit }) {
  const router = Router();
  const sameSite = requireTrustedOrigin(corsOrigins);
  router.use((req, res, next) => {
    res.set('cache-control', 'no-store');
    res.vary('Authorization');
    next();
  });

  const record = (req, user, action, extra = {}) =>
    audit?.record({ actor: { id: user.id, name: user.name }, action, ip: req.ip, status: 200, ...extra });

  /** The sign-in path carries a challenge; without one, the caller needs a session. */
  const challengeOrSession = (req, res, next) =>
    typeof req.body?.challenge === 'string' ? next() : requireAuth(req, res, next);

  router.post('/setup', limit, sameSite, challengeOrSession, async (req, res) => {
    res.json(await twoStep.setup(req.user ? { userId: req.user.id } : { challenge: req.body.challenge }));
  });

  router.post('/activate', limit, sameSite, challengeOrSession, async (req, res) => {
    const code = req.body?.code;
    const { user, backupCodes } = await twoStep.activate(req.user ? { userId: req.user.id, code } : { challenge: req.body.challenge, code });
    record(req, user, 'twoStep.enabled');
    if (req.user) return res.json({ backupCodes });

    record(req, user, 'auth.signin', { meta: { twoStep: true } });
    limit.forget?.(req.ip);
    res.json({ ...sessionFor(user), backupCodes });
  });

  router.post('/verify', limit, sameSite, async (req, res) => {
    let user;
    try {
      user = await twoStep.verify(req.body?.challenge, req.body?.code);
    } catch (error) {
      // The code itself is never recorded.
      if (error.user) record(req, error.user, 'twoStep.verify.failed', { status: 400, outcome: 'denied' });
      throw error;
    }
    record(req, user, 'auth.signin', { meta: { twoStep: true } });
    limit.forget?.(req.ip);
    res.json(sessionFor(user));
  });

  const own = Router();
  own.use(requireAuth, sameSite);
  own.get('/', async (req, res) => {
    res.json(await twoStep.status(req.user.id));
  });
  own.delete('/', async (req, res) => {
    await twoStep.disable(req.user.id, req.body?.code);
    record(req, req.user, 'twoStep.disabled');
    res.json({ enabled: false });
  });
  own.post('/backup-codes', async (req, res) => {
    res.json(await twoStep.renewBackupCodes(req.user.id, req.body?.code));
  });
  router.use(own);

  return router;
}
