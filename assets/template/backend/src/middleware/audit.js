/**
 * Recording what signed-in staff do.
 *
 * Two halves, deliberately separate:
 *
 *  - `audited(action, describe)` is placed on a route and says *what this route
 *    is called*. Action names are stated, not derived: reverse-engineering them
 *    from `req.route` breaks on every error path (Express unwinds `baseUrl`
 *    before the response finishes) and would silently rename an action whenever
 *    a route moved.
 *  - `auditMiddleware(log)` runs once for the whole app and records a tagged
 *    request when its response finishes.
 *
 * Only requests with a signed-in caller are recorded. The public site is
 * anonymous, and its traffic — `GET /global-images` fires on every page view —
 * would bury the rows that answer "what did this person do".
 */

/** 401 and 403 are somebody being refused; anything else that failed is a failure. */
export const outcomeOf = (status) => {
  if (status < 400) return 'ok';
  return status === 401 || status === 403 ? 'denied' : 'failed';
};

/**
 * Names a route for the log.
 *
 * `describe` may read anything the route has resolved by then (`req.target`,
 * `req.someItem`) and returns `{ target, meta }`, or `action` to name this
 * request differently from the route's default (a PATCH that changes a role,
 * say). It runs
 * before the handler, so a request that is later refused is still recorded,
 * with the target it was aimed at.
 *
 * @param {string} action
 * @param {(req: any) => { action?: string, target?: object, meta?: object }} [describe]
 */
export const audited = (action, describe) => (req, res, next) => {
  try {
    req.audit = { action, ...(describe ? describe(req) : {}) };
  } catch {
    // A description that cannot be built must not stop the request. The action
    // alone is still worth recording.
    req.audit = { action };
  }
  next();
};

/** @param {{ record: (event: object) => void }} auditLog */
export function auditMiddleware(auditLog) {
  return (req, res, next) => {
    res.on('finish', () => {
      const tagged = req.audit;
      if (!tagged || !req.user) return;

      auditLog.record({
        actor: { id: req.user.id, name: req.user.name },
        action: tagged.action,
        target: tagged.target,
        meta: tagged.meta,
        ip: req.ip,
        status: res.statusCode,
        outcome: outcomeOf(res.statusCode),
      });
    });
    next();
  };
}
