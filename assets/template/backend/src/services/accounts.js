import { ConflictError, ForbiddenError, ValidationError } from '../db/errors.js';
import { TOKEN_LIFETIMES_MS } from './accountTokens.js';
import { ROLES } from './access.js';
import { hashPassword } from './passwords.js';
import { hasExpired } from './users.js';
import { parseExpiry, requireString } from './validation.js';

/** Long enough that a passphrase is the easy choice. */
export const MIN_PASSWORD_LENGTH = 10;

const normaliseEmail = (email) => email.trim().toLowerCase();

/** Never log a message or a stack from here: either can quote an address. */
const describe = (error) => `${error?.name ?? 'Error'}${error?.code ? ` (${error.code})` : ''}`;

/**
 * The life of an account: invited, activated, recovered.
 *
 * Nobody ever types anybody else's password. An administrator creates the
 * account and the person chooses their own credential from a one-time link, so
 * a password exists only in the head of the person it belongs to and, hashed,
 * in the database.
 *
 * @param {object} deps
 * @param {any} deps.users users repository
 * @param {any} deps.tokens the account tokens service
 * @param {any} deps.emails the account emails service
 */
export function createAccountsService({ users, tokens, emails }) {
  /**
   * Sends a link, and reports whether it left. A send that fails must not undo
   * an account that was created — the admin re-sends instead, which is exactly
   * what the resend button is for.
   */
  const deliver = async (kind, user, purpose, actorId) => {
    const { token } = await tokens.issue(user.id, purpose, actorId);
    const to = user.identities.find((identity) => identity.provider === 'email')?.subject;
    if (!to) return false;

    try {
      await emails[kind]({
        to,
        name: user.name,
        token,
        lifetimeMs: TOKEN_LIFETIMES_MS[purpose],
      });
      return true;
    } catch (error) {
      console.error(`accounts: the ${purpose} email could not be sent: ${describe(error)}`);
      return false;
    }
  };

  const sendInvitation = (user, actorId) =>
    deliver('sendInvitation', user, 'invite', actorId);
  const sendReset = (user, actorId) =>
    deliver('sendPasswordReset', user, 'reset', actorId);

  return {
    /**
     * Creates an account and invites the person to it. Who may is the route's
     * question (users.manage).
     *
     * There is no password parameter by design: see the note above.
     */
    async invite(input, actor) {
      const name = requireString(input?.name, 'name', { max: 120 });
      const email = normaliseEmail(requireString(input?.email, 'email', { max: 254 }));
      if (!email.includes('@')) throw new ValidationError('email is not a valid address');
      if (!ROLES.includes(input?.role)) throw new ValidationError(`role must be one of ${ROLES.join(', ')}`);
      if (input?.twoStepRequired !== undefined && typeof input.twoStepRequired !== 'boolean') {
        throw new ValidationError('twoStepRequired must be true or false');
      }

      let user;
      try {
        user = await users.create({
          name,
          status: 'invited',
          // No passwordHash: there is no password until the invitation is redeemed,
          // which is also what stops an invited account from signing in.
          identities: [{ provider: 'email', subject: email }],
          role: input.role,
          expiresAt: input?.expiresAt === undefined ? null : parseExpiry(input.expiresAt),
          twoStepRequired: input?.twoStepRequired === true,
        });
      } catch (error) {
        // The repository can only say "already exists". This is the one place
        // that knows which thing, and an administrator needs to be told.
        if (error instanceof ConflictError) {
          throw new ConflictError(`${email} already has an account`);
        }
        throw error;
      }

      return { user, invitationSent: await sendInvitation(user, actor.id) };
    },

    /**
     * Sends an invitation to an account that has just been put back to
     * `invited`, whatever the copy of it the caller holds says.
     */
    sendInvitationTo: (user, actorId) => sendInvitation(user, actorId),

    /** Sends the invitation again, retiring the previous link. */
    async resendInvitation(user, actor) {
      if (user.status !== 'invited') {
        throw new ValidationError('that account has already been set up');
      }
      return { invitationSent: await sendInvitation(user, actor.id) };
    },

    /**
     * Retires any outstanding invite or reset link for this account without
     * sending a new one. The address it was in flight to has just stopped
     * being theirs, so a link already sent must not still work.
     */
    async revokeLinks(userId) {
      await Promise.all([tokens.revoke(userId, 'invite'), tokens.revoke(userId, 'reset')]);
    },

    /** Admin-triggered recovery, for someone who cannot receive or use the link. */
    async sendPasswordReset(user, actor) {
      if (user.status === 'invited') {
        return { sent: await sendInvitation(user, actor.id) };
      }
      return { sent: await sendReset(user, actor.id) };
    },

    /**
     * Self-service recovery. Answers the same whatever happens, so the endpoint
     * cannot be used to find out which addresses have accounts. Everything
     * below therefore returns quietly rather than throwing.
     */
    async requestPasswordReset(email) {
      if (typeof email !== 'string') return;

      const subject = normaliseEmail(email);
      const user = await users.findByIdentity({ provider: 'email', subject });
      if (!user) return;

      // A disabled or lapsed account is not recoverable by its own holder; an
      // admin has to act first. Sending nothing is the honest answer, and the
      // caller cannot tell it apart from success.
      if (user.status === 'disabled' || hasExpired(user)) return;

      // Someone who never finished setting up needs their invitation again,
      // not a reset for a password that does not exist.
      if (user.status === 'invited') {
        await sendInvitation(user, user.id);
        return;
      }

      await sendReset(user, user.id);
    },

    /** Is this link still usable? Answers without spending it. */
    async checkToken(token) {
      const record = await tokens.peek(token);
      if (!record) return null;

      const user = await users.findById(record.user);
      if (!user) return null;

      return { purpose: record.purpose, name: user.name };
    },

    /**
     * Spends a link and sets the password on it.
     */
    async setPassword(token, password) {
      // The password is checked first, on purpose. Typing a short one is a
      // slip, and spending the link on it would force the person to ask for a
      // whole new invitation. Nothing here touches the database, so a bad
      // password costs an attacker nothing either way.
      if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
        throw new ValidationError(
          `password must be at least ${MIN_PASSWORD_LENGTH} characters`,
        );
      }

      // From here the link is spent whatever happens, so a forwarded one
      // cannot be tried repeatedly against an account that is not usable.
      const record = await tokens.redeem(token);
      if (!record) throw new ValidationError('that link has expired or has already been used');

      const user = await users.findById(record.user);
      if (!user) throw new ValidationError('that link has expired or has already been used');

      // An account disabled or expired since the link was sent must not let
      // itself back in with it.
      if (user.status === 'disabled' || hasExpired(user)) {
        throw new ForbiddenError('that account is not active — ask an administrator');
      }

      const subject = user.identities.find((identity) => identity.provider === 'email')?.subject;
      if (!subject) throw new ValidationError('that account cannot use a password');

      const updated = await users.setPassword(
        user.id,
        { provider: 'email', subject },
        await hashPassword(password),
      );
      if (!updated) throw new ValidationError('that link has expired or has already been used');

      return updated;
    },
  };
}
