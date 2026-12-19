/**
 * Signing in, and the two ways an account is started or recovered.
 *
 * API contract
 *
 *   Session = { token, expiresIn, endsIn, user: { id, name, role, twoStep } }
 *     twoStep: whether two-step login is on for this account. `expiresIn` is
 *     seconds until the token lapses without renewal, `endsIn` until the
 *     session ends regardless.
 *   Step = { twoStep: 'verify' | 'setup', challenge }
 *     The password was right and a second step is due: `verify` a code
 *     (two-step is on), or `setup` (it is required and not set up yet). The
 *     challenge is good for 10 minutes and is not a session. See routes/twoStep.js.
 *
 *   POST /auth/login              { email, password } -> Session | Step
 *     400 missing fields, 401 invalid credentials, 429 too many attempts.
 *     A disabled, expired or not-yet-activated account answers 401 with the
 *     same body as a wrong password: the endpoint is not an account-state oracle.
 *
 *   POST /auth/forgot-password    { email } -> 202, always
 *     Answers identically whether or not the address has an account, so it
 *     cannot be used to find out who is registered. 429 when asked repeatedly.
 *
 *   POST /auth/token-check        { token } -> { purpose, name } | 404
 *     Says whether a one-time link is still good without spending it, so the
 *     page can show "this link has expired" before anyone types a password.
 *     The token travels in the body, never in the url, where it would land in
 *     access logs and browser history.
 *
 *   POST /auth/set-password       { token, password } -> Session | Step
 *     Spends the link, sets the password, activates an invited account, and
 *     answers exactly as a sign-in with it would: someone who must use
 *     two-step sets it up before they get a session.
 *     400 expired/spent link or a password that is too short, 403 the account
 *     is disabled or has lapsed.
 *
 *   POST /auth/refresh            -> Session
 *     Trades a still-valid session token for a fresh one while the person is
 *     active, so a session ends after SESSION_IDLE_MINUTES without activity.
 *     The new token keeps the old one's end (SESSION_MAX_HOURS after sign-in),
 *     and the account is read again: disabled, lapsed or deleted answers 401,
 *     and a changed role is in the new token.
 *
 *   GET  /auth/me                 { user: { id, name, role } }, read from the token
 */
import { Router } from 'express';
import { sessionFor } from '../services/sessions.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireTrustedOrigin } from '../middleware/staff.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { twoStepRoutes } from './twoStep.js';

const MINUTE = 60 * 1000;

/**
 * Password guessing and mail flooding are the two things worth throttling on
 * an unauthenticated surface. Limits are per process; see the middleware.
 * Overridable so a test can exercise the limit deliberately rather than
 * tripping over it while testing something else.
 */
export const DEFAULT_RATE_LIMITS = {
  signIn: { windowMs: 15 * MINUTE, max: 20 },
  /** Sending mail is the expensive, abusable one, so it is the tightest. */
  mail: { windowMs: 15 * MINUTE, max: 5 },
  /**
   * Redeeming a link sends nothing, and the person doing it is usually
   * mid-typo. Sharing the mail budget would lock somebody out of activating
   * their own account because they chose a short password twice.
   */
  setPassword: { windowMs: 15 * MINUTE, max: 15 },
  tokenCheck: { windowMs: 15 * MINUTE, max: 60 },
  /** The second step of signing in is guessing a code, so it is held to the sign-in budget. */
  twoStep: { windowMs: 15 * MINUTE, max: 20 },
};

export function authRoutes({ usersService, accounts, twoStep, audit, corsOrigins = [], rateLimits = {} }) {
  const router = Router();

  const limits = { ...DEFAULT_RATE_LIMITS, ...rateLimits };
  const signInLimit = rateLimit(limits.signIn);
  const mailLimit = rateLimit(limits.mail);
  const setPasswordLimit = rateLimit(limits.setPassword);
  const checkLimit = rateLimit(limits.tokenCheck);

  // A browser sends Origin on every cross-site POST; a missing one means a
  // non-browser caller, which these endpoints are happy to serve.
  const sameSite = requireTrustedOrigin(corsOrigins);

  /** A session, recorded as a sign-in, or the two-step step still to do. */
  const answer = async (req, user) => {
    const result = await twoStep.begin(user);
    if (result.token) audit?.record({ actor: { id: user.id, name: user.name }, action: 'auth.signin', ip: req.ip, status: 200 });
    return result;
  };

  router.post('/login', signInLimit, async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'email and password are required' });
    }

    const user = await usersService.authenticate({ email, password });
    if (!user) {
      // The row worth having: a burst of these against one address is what a
      // guessing attack looks like. There is no actor — nobody has proved who
      // they are — and it is tagged with no organisation, so only the portal
      // sees it. The address is kept only if it is one: a password typed into
      // the wrong box must not end up in a log.
      audit?.record({
        action: 'auth.signin',
        outcome: 'denied',
        ip: req.ip,
        status: 401,
        meta: { email: email.includes('@') ? email.trim().toLowerCase().slice(0, 254) : '(not an address)' },
      });
      return res.status(401).json({ error: 'invalid credentials' });
    }

    // A caller who has just proved their password should not be held to the
    // budget their failed attempts spent.
    signInLimit.forget(req.ip);
    res.json(await answer(req, user));
  });

  router.post('/forgot-password', mailLimit, sameSite, async (req, res) => {
    // Deliberately not awaited for its result, and never inspected: every
    // outcome — unknown address, disabled account, mail failure — has to look
    // the same from out here.
    await accounts.requestPasswordReset(req.body?.email);
    res.status(202).json({ status: 'accepted' });
  });

  router.post('/token-check', checkLimit, async (req, res) => {
    const found = await accounts.checkToken(req.body?.token);
    if (!found) return res.status(404).json({ error: 'that link has expired or has already been used' });

    res.set('cache-control', 'no-store');
    res.json(found);
  });

  router.post('/set-password', setPasswordLimit, sameSite, async (req, res) => {
    const { token, password } = req.body ?? {};
    const user = await accounts.setPassword(token, password);
    audit?.record({ actor: { id: user.id, name: user.name }, action: 'auth.password.set', ip: req.ip, status: 200 });
    res.json(await answer(req, user));
  });

  router.post('/refresh', requireAuth, async (req, res) => {
    const user = await usersService.stillActive(req.user.id);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    res.set('cache-control', 'no-store');
    res.json(sessionFor(user, req.sessionEndsAt));
  });

  router.use('/two-step', twoStepRoutes({ twoStep, audit, corsOrigins, limit: rateLimit(limits.twoStep) }));

  /** Echoes the bearer token's claims: no database round trip. */
  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
