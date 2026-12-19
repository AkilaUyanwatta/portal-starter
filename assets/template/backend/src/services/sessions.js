import { toClaims } from './access.js';
import { createToken, verifyToken } from './tokens.js';
import { publicUser } from './users.js';

/**
 * The signed-in answer every sign-in path ends with: a token, how long it
 * lasts without renewal (`expiresIn`) and at most (`endsIn`), and the person.
 * `endsAt` renews a session rather than starting one.
 */
export function sessionFor(user, endsAt) {
  const token = createToken(toClaims(user), { endsAt });
  const { exp, max } = verifyToken(token);
  const now = Math.floor(Date.now() / 1000);
  return { token, expiresIn: exp - now, endsIn: max - now, user: publicUser(user) };
}
