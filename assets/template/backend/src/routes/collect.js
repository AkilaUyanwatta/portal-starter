/**
 * Where the site's own tracker sends page views and clicks
 * (frontend lib/analytics/tracker.ts).
 *
 * API contract
 *
 *   POST /collect
 *     Public. A JSON body, usually sent as text/plain by navigator.sendBeacon
 *     (a "simple" request: no CORS preflight), at most 2 KB:
 *       { type: "view", path, referrer?, lang? }   lang: an enabled language's code, the
 *                                                language the page was read in (else en)
 *       { type: "event", name, org?, key }
 *     204 always, before anything is written: nothing a caller sends changes
 *     the answer, so nothing can be learnt from it. Bots, Do Not Track, a
 *     foreign origin, and anything that is not one of the site's paths or
 *     events are ignored. 429 past 120 a minute from one address; 413 over 2 KB.
 */
import express, { Router } from 'express';
import { rateLimit } from '../middleware/rateLimit.js';

const MAX_BODY = '2kb';

const parse = (body) => {
  if (typeof body !== 'string') return body && typeof body === 'object' ? body : null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

/**
 * @param {{ collector: ReturnType<import('../services/collect.js').createCollector>, corsOrigins?: string[], limit?: { windowMs: number, max: number } }} deps
 */
export function collectRoutes({ collector, corsOrigins = [], limit = { windowMs: 60_000, max: 120 } }) {
  const router = Router();

  router.post(
    '/collect',
    rateLimit(limit),
    // Its own parsers, so this small route takes beacons (text/plain) and stays under its own size cap.
    express.text({ type: 'text/plain', limit: MAX_BODY }),
    express.json({ limit: MAX_BODY }),
    (req, res) => {
      res.status(204).end();

      const origin = req.get('origin');
      if (origin && !corsOrigins.includes(origin)) return;
      const message = parse(req.body);
      if (!message) return;

      const caller = { address: req.ip, userAgent: req.get('user-agent'), dnt: req.get('dnt') };
      const recording =
        message.type === 'view'
          ? collector.view({ ...caller, path: message.path, referrer: message.referrer, lang: message.lang })
          : message.type === 'event'
            ? collector.event({ ...caller, name: message.name, org: message.org, key: message.key })
            : null;
      recording?.catch((error) => console.error(`analytics: a ${message.type} could not be recorded (${error?.name ?? 'Error'})`));
    },
  );

  return router;
}
