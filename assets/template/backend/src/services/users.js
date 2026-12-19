import { verifyPassword } from './passwords.js';

/**
 * A hash to check against when no user matched, so a wrong address and a wrong
 * password take the same time to answer.
 */
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAA==';

const normaliseEmail = (email) => email.trim().toLowerCase();

/**
 * An account may be given an end date. Nothing runs when it passes — there is
 * no scheduler here — so it is enforced the only place it can be: at sign-in.
 * Clearing the date restores access immediately.
 */
export const hasExpired = (user, now = new Date()) =>
  Boolean(user?.expiresAt) && new Date(user.expiresAt) <= now;

export function createUsersService({ users }) {
  return {
    /** Returns the user for valid credentials, or null. Never says which half failed. */
    async authenticate({ email, password }) {
      if (typeof email !== 'string' || typeof password !== 'string') return null;

      const user = await users.findByIdentity(
        { provider: 'email', subject: normaliseEmail(email) },
        { withSecrets: true },
      );

      const identity = user?.identities.find(
        (candidate) => candidate.provider === 'email' && candidate.subject === normaliseEmail(email),
      );

      const correct = await verifyPassword(password, identity?.passwordHash ?? DUMMY_HASH);
      // Every check stays on this side of the await, so a disabled, expired or
      // non-existent account costs exactly as long to refuse as a wrong
      // password. An invited account has no hash and so fails on `correct`.
      if (!user || !correct || user.status !== 'active' || hasExpired(user)) return null;

      return users.findById(user.id); // re-read without the password hash
    },

    /**
     * The person behind a session that is being renewed, read afresh, or null
     * if they may no longer be signed in: deleted, disabled or past their end
     * date. Renewal is where a change made since sign-in takes effect.
     */
    async stillActive(id) {
      const user = await users.findById(id);
      if (!user || user.status !== 'active' || hasExpired(user)) return null;
      return user;
    },
  };
}

/** The user shape the API returns. Identities, hashes and secrets stay server-side. */
export const publicUser = (user) => ({
  id: user.id,
  name: user.name,
  role: user.role,
  twoStep: user.twoStep?.enabled === true,
});
