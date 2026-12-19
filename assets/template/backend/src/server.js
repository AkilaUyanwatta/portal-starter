import { loadEnv, redactUri } from './config/env.js';
import { closeDbConnection, createDbConnection, dbHealth } from './db/connection.js';
import { registerModels } from './db/models/index.js';
import { createSettingsRepository } from './db/repositories/settings.js';
import { createSiteNoticesRepository } from './db/repositories/siteNotices.js';
import { createLanguagesRepository } from './db/repositories/languages.js';
import { createUiTextsRepository } from './db/repositories/uiTexts.js';
import { createLanguagesService } from './services/languages.js';
import { createUiTextsService } from './services/uiTexts.js';
import { ensureAnalyticsIndexes, registerAnalyticsModels } from './db/analytics/models.js';
import { createAnalyticsRepository } from './db/repositories/analytics.js';
import { createCountryLookup, geoipPathFromEnv } from './lib/analytics/geo.js';
import { createCollector } from './services/collect.js';
import { createAnalyticsService } from './services/analytics.js';
import { createGlobalImagesRepository } from './db/repositories/globalImages.js';
import { createUsersRepository } from './db/repositories/users.js';
import { createAccountsService } from './services/accounts.js';
import { createActivityService } from './services/activity.js';
import { createAuditLog } from './services/auditLog.js';
import { createAdminUsersService } from './services/adminUsers.js';
import { createAccountEmails } from './services/accountEmails.js';
import { createAccountTokens } from './services/accountTokens.js';
import { createNoticesService } from './services/notices.js';
import { createSitemapService } from './services/sitemap.js';
import { createGlobalImagesService } from './services/globalImages.js';
import { createUsersService } from './services/users.js';
import { seedDatabase, seedTargetRefusal } from './services/seed.js';
import { createTwoStepService } from './services/twoStep.js';
import { createAuditEventsRepository } from './db/repositories/auditEvents.js';
import { createAuthTokensRepository } from './db/repositories/authTokens.js';
import { createMailer, mailerConfigFromEnv } from './lib/email/index.js';
import { createStorage, storageConfigFromEnv } from './lib/storage/index.js';
import { toRenderableImage } from './lib/images/assets.js';
import { createApp } from './app.js';

const env = loadEnv();
const connection = createDbConnection(env);

// A bad URI must crash on deploy, not on the first request.
try {
  await connection.asPromise();
} catch (error) {
  console.error(`could not connect to ${redactUri(env.uri)}: ${error.message}`);
  process.exit(1);
}

const models = registerModels(connection);
const usersRepository = createUsersRepository(models);
const usersService = createUsersService({ users: usersRepository });
const languagesRepository = createLanguagesRepository(models);
const uiTextsRepository = createUiTextsRepository(models);
// The languages the site is read in, from the database; English always.
const languages = createLanguagesService({ repository: languagesRepository });
const uiTexts = createUiTextsService({ repository: uiTextsRepository, languages });

// Mail is validated at boot like everything else: a half-configured SES should
// stop the process here, not on the first invitation.
const mailerConfig = mailerConfigFromEnv();
const mailer = createMailer(mailerConfig);
if (mailer.name === 'console') {
  console.warn(
    'EMAIL_TRANSPORT=console: invitation and reset links will be PRINTED BELOW, not sent. ' +
      'Never run a real deployment this way.',
  );
}

const authTokensRepository = createAuthTokensRepository(models);
const accounts = createAccountsService({
  users: usersRepository,
  tokens: createAccountTokens({ repository: authTokensRepository }),
  emails: createAccountEmails({ mailer, siteBaseUrl: env.siteBaseUrl, portalName: env.portalName }),
});

// Dev data is loaded on purpose only, and by default only into a database on
// this machine. A deployment that sets the flag by mistake must stop here
// rather than write test accounts into a real database.
if (env.seedDevData) {
  const refusal = seedTargetRefusal(env);
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  await seedDatabase({
    users: usersRepository,
    languages: languagesRepository,
    uiTexts: uiTextsRepository,
    devData: true,
  });
}

// Storage is validated at boot like everything else: a bad bucket or endpoint
// should stop the process here, not on the first upload.
const storage = createStorage(storageConfigFromEnv());
const globalImagesRepository = createGlobalImagesRepository(models);
const globalImages = {
  repository: globalImagesRepository,
  service: createGlobalImagesService({
    repository: globalImagesRepository,
    storage,
    // Bound to the one client built above, so the read path does not create a
    // second S3 client of its own.
    toRenderable: (asset, alt) => toRenderableImage(asset, alt, undefined, { storage }),
  }),
  storage,
};

// Texts the portal team edits without a code change (the public forms' privacy notice).
const notices = { service: createNoticesService({ repository: createSiteNoticesRepository(models), languages }) };

const sitemap = { service: createSitemapService({ siteBaseUrl: env.siteBaseUrl }) };

// Visitor counts, in a database of their own on the same server.
// ANALYTICS_ENABLED=false turns off both the recording and the dashboards.
let collect = null;
let analytics = null;
if (env.analytics.enabled) {
  const analyticsModels = registerAnalyticsModels(connection, env.analytics.dbName);
  // Both keep themselves in order with nothing to run by hand: missing indexes
  // (the expiry rules) are created, and the country file is fetched when it is
  // missing or a month old, then checked daily. Neither holds up start-up.
  void ensureAnalyticsIndexes(analyticsModels);
  const countries = createCountryLookup(geoipPathFromEnv(), { autoUpdate: env.analytics.geoipAutoUpdate });
  await countries.start();
  const analyticsRepository = createAnalyticsRepository(analyticsModels);
  const ownHosts = [env.siteBaseUrl, ...env.corsOrigins].map((origin) => new URL(origin).hostname);
  collect = {
    collector: createCollector({ repository: analyticsRepository, lookupCountry: countries.lookup, languages, ownHosts, timeZone: env.timeZone }),
  };
  analytics = {
    service: createAnalyticsService({
      repository: analyticsRepository,
      languages,
      timeZone: env.timeZone,
      ttlMs: env.analytics.cacheSeconds * 1000,
    }),
  };
}

const twoStep = createTwoStepService({
  users: usersRepository,
  settings: createSettingsRepository(models),
  portalName: env.portalName,
});
const adminUsers = createAdminUsersService({
  users: usersRepository,
  accounts,
  authTokens: authTokensRepository,
  twoStep,
});

// The log is written in batches and flushed on shutdown; see services/auditLog.js.
const auditRepository = createAuditEventsRepository(models);
const audit = createAuditLog({ repository: auditRepository });
const activity = createActivityService({
  repository: auditRepository,
  auditLog: audit,
});

const app = createApp({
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
  db: dbHealth(connection),
  corsOrigins: env.corsOrigins,
  trustProxy: env.trustProxy,
});
const server = app.listen(env.port, () => {
  console.log(`Server listening on http://localhost:${env.port}`);
});

/** Stop taking requests, then close the connection; never hang on the way out. */
const shutdown = async (signal) => {
  console.log(`${signal} received, shutting down`);
  const hardExit = setTimeout(() => process.exit(1), 10_000).unref();
  await new Promise((resolve) => server.close(resolve));
  // After the last request has finished, so nothing recorded is left behind,
  // and before the connection closes, so it can still be written.
  await audit.close();
  await closeDbConnection(connection);
  clearTimeout(hardExit);
  process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
