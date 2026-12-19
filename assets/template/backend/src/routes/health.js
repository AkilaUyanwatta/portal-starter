import { Router } from 'express';

/**
 * Liveness must not depend on MongoDB: if it did, a database blip would make an
 * orchestrator kill and restart a perfectly healthy process. Readiness is the
 * check that says "this instance can serve traffic right now".
 */
export function healthRoutes({ db } = {}) {
  const router = Router();

  const live = (req, res) => res.json({ status: 'ok' });
  router.get('/health', live);
  router.get('/health/live', live);

  router.get('/health/ready', async (req, res) => {
    if (!db) return res.json({ status: 'ok', db: 'not configured' });

    if (db.readyState !== 1) {
      return res.status(503).json({ status: 'unavailable', db: 'disconnected' });
    }

    try {
      await db.ping();
      return res.json({ status: 'ok', db: 'connected' });
    } catch {
      return res.status(503).json({ status: 'unavailable', db: 'ping failed' });
    }
  });

  return router;
}
