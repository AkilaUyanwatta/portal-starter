import { can } from '../services/access.js';
import { requireAuth } from './requireAuth.js';

/** The methods that change something, and so are worth a cross-site check. */
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Rejects a state-changing request whose Origin header names a site that is
 * not on the allowlist, the same list the CORS middleware uses.
 *
 * A missing Origin is allowed on purpose: browsers always send one on a
 * cross-site request, so its absence means a same-origin or non-browser caller
 * (curl, a server, a health check), and those are authenticated by their
 * bearer token rather than by where they claim to come from.
 *
 * @param {string[]} origins
 */
export function requireTrustedOrigin(origins = []) {
  return (req, res, next) => {
    const origin = req.get('origin');
    if (UNSAFE_METHODS.has(req.method) && origin && !origins.includes(origin)) {
      return res.status(403).json({ error: 'forbidden' });
    }

    next();
  };
}

/**
 * The start of every staff route: never cached (answers vary by who asks),
 * signed in (401) and, for a write, from a trusted origin (403). What the
 * caller may then do is `requireAbility`'s question.
 *
 * @param {string[]} corsOrigins
 */
export const staffRequest = (corsOrigins = []) => [
  (req, res, next) => {
    res.set('cache-control', 'no-store');
    res.vary('Authorization');
    next();
  },
  requireAuth,
  requireTrustedOrigin(corsOrigins),
];

/**
 * After staffRequest: 403 unless the caller's role has `ability` (see
 * services/access.js). The only role check a route makes. A refusal is named
 * `access.denied` for the activity log, with the ability and the path asked for.
 *
 * @param {string} ability
 */
export const requireAbility = (ability) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  if (!can(req.user, ability)) {
    req.audit = { action: 'access.denied', meta: { ability, method: req.method, path: req.originalUrl.split('?')[0] } };
    return res.status(403).json({ error: 'forbidden' });
  }
  next();
};
