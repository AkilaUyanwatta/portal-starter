import { createHash, randomBytes } from 'node:crypto';
import { TOKEN_PURPOSES } from '../db/models/authToken.js';

/**
 * One-time links for starting and recovering an account.
 *
 * The token handed to the user is 256 bits from the platform CSPRNG, base64url
 * so it survives a query string untouched. Only its SHA-256 is stored, so the
 * database never holds anything that could be used as a link — which is why
 * there is no "look up my token" path anywhere: a lost link is replaced, never
 * recovered.
 *
 * No secret is involved, so a plain hash is right here: the token has full
 * entropy, which leaves nothing for an attacker holding the hash to guess.
 */

const TOKEN_BYTES = 32;

/**
 * An invitation has to survive someone being away; a reset should not outlive
 * the few minutes between asking for it and reading the mail.
 */
export const TOKEN_LIFETIMES_MS = {
  invite: 7 * 24 * 60 * 60 * 1000,
  // Two hours, not one: mail queues, and a link that lapsed in transit is a
  // support ticket rather than a security win.
  reset: 2 * 60 * 60 * 1000,
};

export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

/**
 * @param {object} deps
 * @param {any} deps.repository the auth tokens repository
 * @param {() => Date} [deps.now] injectable clock, so tests do not sleep
 */
export function createAccountTokens({ repository, now = () => new Date() }) {
  return {
    /**
     * Issues a link, retiring any outstanding one for the same person and
     * purpose first: re-sending an invitation must make the previous link
     * stop working, or a forwarded email stays usable forever.
     *
     * @returns {Promise<{ token: string, expiresAt: Date }>} the only time the
     *   token exists in readable form
     */
    async issue(userId, purpose, actorId) {
      if (!TOKEN_PURPOSES.includes(purpose)) {
        throw new Error(`Unknown token purpose: ${purpose}`);
      }

      await repository.removeFor(userId, purpose);

      const token = randomBytes(TOKEN_BYTES).toString('base64url');
      const expiresAt = new Date(now().getTime() + TOKEN_LIFETIMES_MS[purpose]);
      await repository.create({
        user: userId,
        purpose,
        tokenHash: hashToken(token),
        expiresAt,
        createdBy: actorId,
      });

      return { token, expiresAt };
    },

    /** Is this link still good? Answers without spending it. */
    async peek(token) {
      if (typeof token !== 'string' || token.length === 0) return null;
      return repository.findLive(hashToken(token), now());
    },

    /** Spends the link. Null means unknown, expired, or already used. */
    async redeem(token) {
      if (typeof token !== 'string' || token.length === 0) return null;
      return repository.redeem(hashToken(token), now());
    },

    /**
     * Retires whatever link of this kind is outstanding, without issuing a
     * replacement. For when the address it was sent to has stopped being
     * theirs to read — an admin correcting the address on an active account,
     * say — and a link already in flight would otherwise still work.
     */
    async revoke(userId, purpose) {
      await repository.removeFor(userId, purpose);
    },
  };
}
