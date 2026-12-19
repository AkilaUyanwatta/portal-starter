import { verifyToken } from '../services/tokens.js';
import { toPrincipal } from '../services/access.js';

/**
 * Rejects the request unless it carries a valid, unexpired Bearer token, and
 * puts the caller — id, name, organisations and roles — on `req.user`, and
 * when their session must end (epoch seconds) on `req.sessionEndsAt`.
 */
export function requireAuth(req, res, next) {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  const claims = scheme === 'Bearer' && token ? verifyToken(token) : null;
  if (!claims) return res.status(401).json({ error: 'unauthorized' });

  req.user = toPrincipal(claims);
  req.sessionEndsAt = claims.max;
  next();
}
