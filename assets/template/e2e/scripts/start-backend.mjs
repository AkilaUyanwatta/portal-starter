/**
 * Boots the API for the browser tests, in one process.
 *
 *  1. Drops the throwaway database and rebuilds its indexes, so every run
 *     starts from the same known state. The unique-slug and TTL indexes matter:
 *     autoIndex is off, so without this a test could pass against a database
 *     that would not enforce them.
 *  2. Copies everything the process prints into a file. The console mail
 *     transport prints invitation and reset links, and that file is the
 *     "inbox" the tests read — no test-only endpoint, and nothing changed in
 *     the product to make it possible.
 *  3. Starts the real server, which seeds the dev data (backend/seeds/data.js)
 *     on its own because SEED_DEV_DATA is on.
 *
 * Configuration comes from the environment, not from backend/.env, so a
 * developer's own settings cannot leak into a run. The defaults match the
 * containers in docker-compose.yml and the hand-started mongo-docker.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { API, AUTH_SECRET, BACKEND_DIR, E2E_DB_SUFFIX, MAIL_FILE, SITE, STORAGE_ENDPOINT } from '../support/env.js';

const dbName = process.env.E2E_MONGODB_DB_NAME ?? 'starter_app_e2e';
if (!dbName.endsWith(E2E_DB_SUFFIX)) {
  console.error(`Refusing to run: ${dbName} does not end in "${E2E_DB_SUFFIX}", and this script drops it.`);
  process.exit(1);
}

Object.assign(process.env, {
  AUTH_SECRET,
  SESSION_IDLE_MINUTES: '30',
  PORT: new URL(API).port,
  CORS_ORIGINS: SITE,
  MONGODB_URI:
    process.env.E2E_MONGODB_URI ?? 'mongodb://mongoadmin:mongoadmin@localhost:27017/?authSource=admin',
  MONGODB_DB_NAME: dbName,
  DB_SLOW_QUERY_MS: '0',
  SEED_DEV_DATA: 'true',
  SEED_ADMIN_EMAIL: 'admin@e2e.invalid',
  SEED_ADMIN_PASSWORD: 'e2e-admin-password-not-real',
  STORAGE_ENDPOINT,
  STORAGE_REGION: 'garage',
  STORAGE_BUCKET: 'portal-images',
  STORAGE_PRIVATE_BUCKET: 'portal-private',
  STORAGE_ACCESS_KEY_ID: 'portal-dev',
  STORAGE_SECRET_ACCESS_KEY: 'portal-dev-secret-key-local-only',
  STORAGE_PUBLIC_BASE_URL: 'http://portal-images.web.garage.localhost:3902',
  STORAGE_FORCE_PATH_STYLE: 'true',
  EMAIL_TRANSPORT: 'console',
  SITE_BASE_URL: SITE,
  // The tests reach the API from one address. With one hop trusted they can
  // present a different X-Forwarded-For each, so the (real, unchanged) rate
  // limits apply to each simulated caller rather than to the whole suite.
  TRUST_PROXY: '1',
  // Visits are counted for real, into a database of their own that is dropped
  // with the main one; nothing is remembered between a test's views and its look.
  ANALYTICS_DB_NAME: `${dbName}_analytics${E2E_DB_SUFFIX}`,
  ANALYTICS_CACHE_SECONDS: '0',
  // The suite never leaves the machine: no country database download.
  GEOIP_AUTO_UPDATE: 'false',
});

const backend = (path) => pathToFileURL(resolve(BACKEND_DIR, path)).href;
const { createDbConnection, closeDbConnection } = await import(backend('src/db/connection.js'));
const { loadEnv } = await import(backend('src/config/env.js'));
const { registerModels } = await import(backend('src/db/models/index.js'));
const { registerAnalyticsModels } = await import(backend('src/db/analytics/models.js'));

const connection = createDbConnection(loadEnv());
await connection.asPromise();
await connection.dropDatabase();
const analyticsModels = registerAnalyticsModels(connection, process.env.ANALYTICS_DB_NAME);
await analyticsModels.SiteDay.db.dropDatabase();
for (const model of [...Object.values(registerModels(connection)), ...Object.values(analyticsModels)]) await model.syncIndexes();
await closeDbConnection(connection);

mkdirSync(dirname(MAIL_FILE), { recursive: true });
writeFileSync(MAIL_FILE, '');
for (const level of ['log', 'warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    original(...args);
    appendFileSync(MAIL_FILE, `${args.map(String).join(' ')}\n`);
  };
}

await import(backend('src/server.js'));
