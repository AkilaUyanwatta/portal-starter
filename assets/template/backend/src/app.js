import express from 'express';
import { auditMiddleware } from './middleware/audit.js';
import { compressJson } from './middleware/compress.js';
import { cors } from './middleware/cors.js';
import { language } from './middleware/language.js';
import { activityRoutes } from './routes/activity.js';
import { analyticsRoutes } from './routes/analytics.js';
import { collectRoutes } from './routes/collect.js';
import { authRoutes } from './routes/auth.js';
import { globalImageRoutes } from './routes/globalImages.js';
import { healthRoutes } from './routes/health.js';
import { i18nRoutes } from './routes/i18n.js';
import { noticeRoutes } from './routes/notices.js';
import { settingsRoutes } from './routes/settings.js';
import { sitemapRoutes } from './routes/sitemap.js';
import { adminUserRoutes } from './routes/adminUsers.js';

const ENGLISH_ONLY = { isEnabled: async (code) => code === 'en' };

/**
 * The express app, with its dependencies passed in: server.js wires the real
 * MongoDB-backed services, tests wire in-memory ones.
 */
export function createApp({
  usersService,
  accounts,
  adminUsers,
  twoStep,
  audit,
  activity,
  globalImages,
  notices,
  sitemap,
  collect,
  analytics,
  languages,
  uiTexts,
  db,
  corsOrigins = [],
  trustProxy = 0,
  rateLimits,
}) {
  const app = express();

  // How many proxy hops in front of this process may be believed about the
  // caller's address. Rate limiting keys on req.ip, so 0 (nothing in front)
  // is the only safe default; see config/env.js.
  app.set('trust proxy', trustProxy);

  app.use(cors(corsOrigins));
  // JSON bodies go out compressed when the caller accepts it (80-90% smaller).
  app.use(compressJson());
  // Saving a language's texts sends up to a thousand of them at once: that one
  // path gets a larger cap, parsed here so the global parser below skips it.
  app.use('/admin/i18n', express.json({ limit: '512kb' }));
  app.use(express.json({ limit: '10kb' }));
  // ?lang= for every request: public reads answer in it (see lib/i18n). With no
  // languages service wired (some tests), English is the only language.
  app.use(language(languages ?? ENGLISH_ONLY));

  // Before the routes, so it sees every response finish. It records nothing by
  // itself: only a request a route has named with `audited(...)`, and only when
  // someone is signed in.
  if (audit) app.use(auditMiddleware(audit));

  app.use(healthRoutes({ db }));
  app.use('/auth', authRoutes({ usersService, accounts, twoStep, audit, corsOrigins, rateLimits }));
  if (accounts && adminUsers) {
    app.use('/admin/users', adminUserRoutes({ accounts, adminUsers, activity, corsOrigins }));
  }
  if (activity) {
    app.use('/admin/activity', activityRoutes({ activity, corsOrigins }));
  }
  if (twoStep) {
    app.use('/admin/settings', settingsRoutes({ twoStep, corsOrigins }));
  }
  if (globalImages) {
    app.use(globalImageRoutes({ ...globalImages, corsOrigins }));
  }
  if (collect) {
    app.use(collectRoutes({ ...collect, corsOrigins }));
  }
  if (analytics) {
    app.use('/admin/analytics', analyticsRoutes({ ...analytics, corsOrigins }));
  }
  if (sitemap) {
    app.use(sitemapRoutes(sitemap));
  }
  if (notices) {
    app.use(noticeRoutes({ ...notices, corsOrigins }));
  }
  if (languages && uiTexts) {
    app.use(i18nRoutes({ languages, uiTexts, corsOrigins }));
  }
  // Add the project's own feature routes here, each behind its service like the ones above.

  app.use(errorHandler);

  return app;
}

/**
 * Domain errors carry the status they deserve. Everything else is logged and
 * answered with a bare 500 — no driver error, stack or connection URI ever
 * reaches a response body.
 */
function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'invalid json' });
  }
  if (error?.status >= 400 && error?.status < 500) {
    return res.status(error.status).json({ error: error.message });
  }

  // Name, message and stack only: a driver or SDK error object can carry hosts,
  // request metadata and other things that do not belong in a log line.
  console.error(`${error?.name ?? 'Error'}: ${error?.message ?? 'unknown'}`);
  if (error?.stack) console.error(error.stack);
  res.status(500).json({ error: 'internal error' });
}
