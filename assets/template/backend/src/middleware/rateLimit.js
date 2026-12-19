/**
 * A sliding-window limiter, in process and without a dependency.
 *
 * This is one Express host, so an in-process counter is the honest scope: it
 * is per process, and it resets on restart. That is enough for what it guards
 * — password guessing and mail flooding from one source — and a shared store
 * would be a database round trip on the unauthenticated path it is meant to
 * protect.
 *
 * It keys on `req.ip`, which is only the caller's address when Express has been
 * told how many proxies to trust (TRUST_PROXY, wired in app.js). Left unset
 * behind a proxy, every caller shares the proxy's address and one burst locks
 * everyone out — which is why the default is 0 rather than `true`, and why
 * `true` is never right: it would take any client-supplied X-Forwarded-For.
 */

/** Stops a flood of distinct keys from growing the map without limit. */
const MAX_KEYS = 10_000;

/**
 * @param {object} options
 * @param {number} options.windowMs how far back to look
 * @param {number} options.max hits allowed in that window
 * @param {(req: any) => string | null} [options.key] null means "do not limit this one"
 * @param {() => number} [options.now] injectable clock, so tests do not sleep
 */
export function rateLimit({ windowMs, max, key = (req) => req.ip ?? 'unknown', now = Date.now }) {
  /** @type {Map<string, number[]>} */
  const hits = new Map();

  const record = (id, at) => {
    const recent = (hits.get(id) ?? []).filter((seen) => seen > at - windowMs);
    recent.push(at);
    hits.set(id, recent);
    return recent.length;
  };

  /** Sweeps whatever has aged out. Cheap, and only when the map is large. */
  const prune = (at) => {
    for (const [id, seen] of hits) {
      if (seen[seen.length - 1] <= at - windowMs) hits.delete(id);
    }
  };

  const middleware = (req, res, next) => {
    const id = key(req);
    if (id === null || id === undefined) return next();

    const at = now();
    if (hits.size > MAX_KEYS) prune(at);

    if (record(String(id), at) > max) {
      res.set('retry-after', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: 'too many requests, please wait and try again' });
    }

    next();
  };

  // Exposed for the tests, and for a successful sign-in to forget the failures
  // that preceded it.
  middleware.forget = (id) => hits.delete(String(id));
  middleware.size = () => hits.size;
  return middleware;
}
