import crypto from 'node:crypto';
import { ConflictError, ForbiddenError, UnauthorizedError, ValidationError } from '../db/errors.js';
import { hashToken } from './accountTokens.js';
import { open, seal } from './secretBox.js';
import { sessionFor } from './sessions.js';
import { createToken, verifyToken } from './tokens.js';
import { matchingStep, newSecret } from './totp.js';
import { hasExpired } from './users.js';

/**
 * Two-step login with an authenticator app.
 *
 * Signing in with a password ends in one of three answers (`begin`): a session
 * when two-step is neither on nor required, or a challenge, a short-lived
 * signed token (purpose `two-step`, never a session), with which the person
 * either proves a code (`verify`) or, when required and not yet set up, sets it
 * up (`setup`, `activate`). The same setup runs self-service with a session.
 *
 * Codes: a TOTP code in its 30 s step or one either side, each step accepted
 * once per person; or an unused backup code, spent by using it. Five wrong
 * codes end a challenge.
 */

export const POLICIES = ['all', 'selected'];
const POLICY_KEY = 'two-step';
export const CHALLENGE_SECONDS = 10 * 60;
export const MAX_WRONG_CODES = 5;
const BACKUP_CODES = 10;
const BACKUP_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

const offFields = { enabled: false, enabledAt: null, secret: null, pendingSecret: null, backupCodes: null, lastStep: null };

/** Ten fresh backup codes, `xxxx-xxxx`: the plain ones to show once, the hashes to keep. */
export function newBackupCodes() {
  const codes = Array.from({ length: BACKUP_CODES }, () => {
    const chars = Array.from({ length: 8 }, () => BACKUP_ALPHABET[crypto.randomInt(BACKUP_ALPHABET.length)]).join('');
    return `${chars.slice(0, 4)}-${chars.slice(4)}`;
  });
  return { codes, hashes: codes.map(hashToken) };
}

/** A typed backup code as stored (`xxxx-xxxx`), forgiving case, spaces and a missing dash; else null. */
export function normaliseBackupCode(code) {
  const plain = String(code ?? '').toLowerCase().replace(/[\s-]/g, '');
  return /^[a-z0-9]{8}$/.test(plain) ? `${plain.slice(0, 4)}-${plain.slice(4)}` : null;
}

/**
 * @param {object} deps
 * @param {any} deps.users the users repository
 * @param {any} deps.settings the settings repository
 * @param {string} [deps.portalName] the issuer shown in the authenticator app
 * @param {() => number} [deps.now] injectable clock (ms), so tests do not sleep
 */
export function createTwoStepService({ users, settings, portalName = 'Starter App', now = Date.now }) {
  /** Wrong codes per challenge (by its id), in process; entries go when the challenge lapses. */
  const wrongCodes = new Map();

  const prune = () => {
    if (wrongCodes.size < 1000) return;
    for (const [id, entry] of wrongCodes) if (entry.until <= now()) wrongCodes.delete(id);
  };

  const policy = async () => (await settings.get(POLICY_KEY))?.policy ?? 'selected';
  const isRequired = async (user) => user.twoStepRequired === true || (await policy()) === 'all';

  const challengeFor = (user) =>
    createToken({ sub: user.id, jti: crypto.randomBytes(12).toString('base64url') }, { purpose: 'two-step', seconds: CHALLENGE_SECONDS });

  /** Somebody who may still sign in, with their secrets; anything else is a 401. */
  const signInUser = async (id) => {
    const user = id ? await users.findById(id, { withSecrets: true }) : null;
    if (!user || user.status !== 'active' || hasExpired(user)) throw new UnauthorizedError('sign in again');
    return user;
  };

  const fromChallenge = async (challenge) => {
    const claims = typeof challenge === 'string' ? verifyToken(challenge, 'two-step') : null;
    if (!claims) throw new UnauthorizedError('sign in again');
    return { claims, user: await signInUser(claims.sub) };
  };

  /** The person a setup is for: from the challenge on the sign-in path, else the session's. */
  const subject = async ({ challenge, userId }) =>
    challenge !== undefined ? (await fromChallenge(challenge)).user : signInUser(userId);

  /**
   * Whether `code` is good for this person, spending it: a TOTP step is
   * recorded (never accepted again), a backup code removed.
   */
  const spendCode = async (user, code) => {
    if (typeof code !== 'string') return false;
    const secret = open(user.twoStep.secret);
    const step = secret ? matchingStep(secret, code.replace(/\s/g, ''), { now: now(), after: user.twoStep.lastStep }) : null;
    if (step !== null) return users.acceptTwoStepStep(user.id, step);

    const backup = normaliseBackupCode(code);
    return backup !== null && users.spendBackupCode(user.id, hashToken(backup));
  };

  const requireEnabled = (user) => {
    if (!user.twoStep.enabled) throw new ConflictError('two-step login is not on');
  };

  return {
    policy,
    isRequired,

    async setPolicy(input) {
      if (!POLICIES.includes(input?.policy)) throw new ValidationError(`policy must be one of ${POLICIES.join(', ')}`);
      await settings.set(POLICY_KEY, { policy: input.policy });
      return { policy: input.policy };
    },

    /** What a correct password earns: a session, or the two-step step still to do. */
    async begin(user) {
      if (user.twoStep?.enabled) return { twoStep: 'verify', challenge: challengeFor(user) };
      if (await isRequired(user)) return { twoStep: 'setup', challenge: challengeFor(user) };
      return sessionFor(user);
    },

    /** A new pending secret (sealed until activated), for the authenticator app. */
    async setup({ challenge, userId }) {
      const user = await subject({ challenge, userId });
      if (user.twoStep.enabled) throw new ConflictError('two-step login is already on');

      const secret = newSecret();
      await users.updateTwoStep(user.id, { pendingSecret: seal(secret) });
      const email = user.identities.find((identity) => identity.provider === 'email')?.subject ?? user.name;
      const issuer = encodeURIComponent(portalName);
      return {
        secret,
        otpauthUrl: `otpauth://totp/${issuer}:${encodeURIComponent(email)}?secret=${secret}&issuer=${issuer}&period=30&digits=6&algorithm=SHA1`,
      };
    },

    /** Confirms the pending secret with a code and turns two-step on. The backup codes are shown this once. */
    async activate({ challenge, userId, code }) {
      const user = await subject({ challenge, userId });
      if (user.twoStep.enabled) throw new ConflictError('two-step login is already on');

      const pending = open(user.twoStep.pendingSecret);
      if (!pending) throw new ValidationError('set up two-step login first');
      const step = typeof code === 'string' ? matchingStep(pending, code.replace(/\s/g, ''), { now: now() }) : null;
      if (step === null) throw new ValidationError('invalid code');

      const { codes, hashes } = newBackupCodes();
      const updated = await users.updateTwoStep(user.id, {
        enabled: true,
        enabledAt: new Date(now()),
        secret: user.twoStep.pendingSecret,
        pendingSecret: null,
        backupCodes: hashes,
        lastStep: step,
      });
      return { user: updated, backupCodes: codes };
    },

    /**
     * The second step of signing in. Returns the person; a wrong code throws a
     * 400 carrying `user` (for the activity log), the sixth a 401.
     */
    async verify(challenge, code) {
      const { claims, user } = await fromChallenge(challenge);
      prune();
      const entry = wrongCodes.get(claims.jti) ?? { count: 0, until: claims.exp * 1000 };
      if (entry.spent) throw new UnauthorizedError('that sign-in has been used, sign in again');
      if (entry.count >= MAX_WRONG_CODES) throw new UnauthorizedError('too many wrong codes, sign in again');
      if (!user.twoStep.enabled) throw new UnauthorizedError('sign in again');

      if (!(await spendCode(user, code))) {
        entry.count += 1;
        wrongCodes.set(claims.jti, entry);
        throw Object.assign(new ValidationError('invalid code'), { user: { id: user.id, name: user.name } });
      }

      // A challenge is good for one session.
      wrongCodes.set(claims.jti, { ...entry, spent: true });
      return users.findById(user.id);
    },

    async status(userId) {
      const user = await signInUser(userId);
      return {
        enabled: user.twoStep.enabled,
        required: await isRequired(user),
        backupCodesLeft: user.twoStep.enabled ? user.twoStep.backupCodes.length : 0,
      };
    },

    /** Turns one's own two-step off: not when required, and only with a good code. */
    async disable(userId, code) {
      const user = await signInUser(userId);
      requireEnabled(user);
      if (await isRequired(user)) throw new ForbiddenError('two-step login is required for your account');
      if (!(await spendCode(user, code))) throw new ValidationError('invalid code');
      return users.updateTwoStep(user.id, offFields);
    },

    /** A new set of backup codes, the old ones void. */
    async renewBackupCodes(userId, code) {
      const user = await signInUser(userId);
      requireEnabled(user);
      if (!(await spendCode(user, code))) throw new ValidationError('invalid code');
      const { codes, hashes } = newBackupCodes();
      await users.updateTwoStep(user.id, { backupCodes: hashes });
      return { backupCodes: codes };
    },

    /** An administrator turns somebody's two-step off; they set it up again if required. */
    reset: (userId) => users.updateTwoStep(userId, offFields),
  };
}
