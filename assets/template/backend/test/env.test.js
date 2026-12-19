import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { loadEnv, redactUri } from '../src/config/env.js';

const valid = {
  MONGODB_URI: 'mongodb://user:secret@localhost:27017/?authSource=admin',
  MONGODB_DB_NAME: 'starter_app',
};

describe('loadEnv', () => {
  test('fills in defaults around the required values', () => {
    assert.deepEqual(loadEnv(valid), {
      uri: valid.MONGODB_URI,
      dbName: 'starter_app',
      analytics: { enabled: true, dbName: 'starter_app_analytics', cacheSeconds: 60, geoipAutoUpdate: true },
      siteBaseUrl: 'http://localhost:4321',
      portalName: 'Starter App',
      timeZone: 'UTC',
      trustProxy: 0,
      appName: 'starter-app-api',
      slowQueryMs: 200,
      port: 4001,
      seedDevData: false,
      seedAllowRemote: false,
      corsOrigins: ['http://localhost:4321'],
    });
  });

  test('refuses a site base url that is not a url', () => {
    // Invitation links are built from this. A bare host would send people to a
    // relative path on the API instead of the site.
    assert.throws(() => loadEnv({ ...valid, SITE_BASE_URL: 'portal.example.com' }), /SITE_BASE_URL/);
    assert.equal(loadEnv({ ...valid, SITE_BASE_URL: 'https://portal.example.com' }).siteBaseUrl, 'https://portal.example.com');
  });

  test('the portal name: Starter App unless named, never blank', () => {
    assert.equal(loadEnv({ ...valid, PORTAL_NAME: '  Acme Careers ' }).portalName, 'Acme Careers');
    assert.equal(loadEnv({ ...valid, PORTAL_NAME: '   ' }).portalName, 'Starter App');
  });

  test('the time zone: UTC unless named, and refused when it is not a real zone', () => {
    assert.equal(loadEnv({ ...valid, PORTAL_TIMEZONE: 'Europe/London' }).timeZone, 'Europe/London');
    assert.equal(loadEnv({ ...valid, PORTAL_TIMEZONE: '' }).timeZone, 'UTC');
    assert.throws(() => loadEnv({ ...valid, PORTAL_TIMEZONE: 'Mars/Olympus' }), /PORTAL_TIMEZONE/);
  });

  test('analytics: its own database, which may be named but never be the main one', () => {
    assert.equal(loadEnv({ ...valid, ANALYTICS_DB_NAME: 'portal_counts' }).analytics.dbName, 'portal_counts');
    assert.throws(() => loadEnv({ ...valid, ANALYTICS_DB_NAME: 'starter_app' }), /ANALYTICS_DB_NAME/);
    assert.equal(loadEnv({ ...valid, ANALYTICS_ENABLED: 'false' }).analytics.enabled, false);
    assert.equal(loadEnv({ ...valid, ANALYTICS_CACHE_SECONDS: '0' }).analytics.cacheSeconds, 0);
    assert.throws(() => loadEnv({ ...valid, ANALYTICS_CACHE_SECONDS: 'soon' }), /ANALYTICS_CACHE_SECONDS/);
    assert.equal(loadEnv({ ...valid, GEOIP_AUTO_UPDATE: 'false' }).analytics.geoipAutoUpdate, false);
  });

  test('trusts no proxy hops unless told how many', () => {
    // Rate limiting keys on req.ip. "true" is never right: it would trust any
    // client-supplied X-Forwarded-For and hand every caller their own bucket.
    assert.equal(loadEnv(valid).trustProxy, 0);
    assert.equal(loadEnv({ ...valid, TRUST_PROXY: '1' }).trustProxy, 1);
    assert.throws(() => loadEnv({ ...valid, TRUST_PROXY: 'true' }), /TRUST_PROXY/);
  });

  test('leaves dev data off unless the flag says otherwise', () => {
    assert.equal(loadEnv(valid).seedDevData, false);
    assert.equal(loadEnv({ ...valid, SEED_DEV_DATA: 'false' }).seedDevData, false);
    assert.equal(loadEnv({ ...valid, SEED_DEV_DATA: 'true' }).seedDevData, true);
  });

  test('rejects a dev data flag that is neither true nor false', () => {
    // "1", "yes" or "TRUE" would otherwise read as false and quietly skip the
    // dev data, or worse, read as true where it must not.
    for (const value of ['1', 'yes', 'TRUE', 'on']) {
      assert.throws(
        () => loadEnv({ ...valid, SEED_DEV_DATA: value }),
        /SEED_DEV_DATA must be "true" or "false"/,
      );
    }
  });

  test('keeps seeding local-only unless the override says otherwise', () => {
    assert.equal(loadEnv(valid).seedAllowRemote, false);
    assert.equal(loadEnv({ ...valid, SEED_ALLOW_REMOTE: 'false' }).seedAllowRemote, false);
    assert.equal(loadEnv({ ...valid, SEED_ALLOW_REMOTE: 'true' }).seedAllowRemote, true);
  });

  test('rejects a remote-seed flag that is neither true nor false', () => {
    for (const value of ['1', 'yes', 'TRUE', 'on']) {
      assert.throws(
        () => loadEnv({ ...valid, SEED_ALLOW_REMOTE: value }),
        /SEED_ALLOW_REMOTE must be "true" or "false"/,
      );
    }
  });

  test('the two seed flags are independent, so neither implies the other', () => {
    const devOnly = loadEnv({ ...valid, SEED_DEV_DATA: 'true' });
    assert.equal(devOnly.seedAllowRemote, false);

    const remoteOnly = loadEnv({ ...valid, SEED_ALLOW_REMOTE: 'true' });
    assert.equal(remoteOnly.seedDevData, false);
  });

  test('reads the overridable values', () => {
    const env = loadEnv({
      ...valid,
      PORT: '5000',
      MONGODB_APP_NAME: 'starter-app-api-test',
      DB_SLOW_QUERY_MS: '50',
      CORS_ORIGINS: 'https://portal.example , https://staging.portal.example',
    });
    assert.equal(env.port, 5000);
    assert.equal(env.appName, 'starter-app-api-test');
    assert.equal(env.slowQueryMs, 50);
    assert.deepEqual(env.corsOrigins, [
      'https://portal.example',
      'https://staging.portal.example',
    ]);
  });

  test('accepts a mongodb+srv URI', () => {
    assert.doesNotThrow(() => loadEnv({ ...valid, MONGODB_URI: 'mongodb+srv://host/' }));
  });

  test('rejects a URI that is not a MongoDB one', () => {
    for (const uri of ['postgres://localhost/db', 'localhost:27017', 'http://localhost:27017']) {
      assert.throws(() => loadEnv({ ...valid, MONGODB_URI: uri }), /must start with mongodb/);
    }
  });

  test('rejects a missing URI or database name', () => {
    assert.throws(() => loadEnv({ MONGODB_DB_NAME: 'x' }), /MONGODB_URI is not set/);
    assert.throws(() => loadEnv({ MONGODB_URI: valid.MONGODB_URI }), /MONGODB_DB_NAME is not set/);
  });


  test('rejects a port that is not a positive integer', () => {
    for (const port of ['0', '-1', 'http', '4001.5']) {
      assert.throws(() => loadEnv({ ...valid, PORT: port }), /PORT must be a positive integer/);
    }
  });

  test('takes 0 for the slow query threshold, which turns monitoring off', () => {
    assert.equal(loadEnv({ ...valid, DB_SLOW_QUERY_MS: '0' }).slowQueryMs, 0);
  });

  test('rejects a slow query threshold that is negative or not a number', () => {
    for (const threshold of ['-1', 'slow', '200.5']) {
      assert.throws(
        () => loadEnv({ ...valid, DB_SLOW_QUERY_MS: threshold }),
        /DB_SLOW_QUERY_MS must be a positive integer or 0/,
      );
    }
  });
});

describe('redactUri', () => {
  test('removes the credentials', () => {
    assert.equal(
      redactUri('mongodb://user:secret@localhost:27017/?authSource=admin'),
      'mongodb://***:***@localhost:27017/?authSource=admin',
    );
  });

  test('leaves a URI without credentials alone', () => {
    assert.equal(redactUri('mongodb://localhost:27017/'), 'mongodb://localhost:27017/');
  });

  test('never lets a password through, whatever it contains', () => {
    assert.ok(!redactUri('mongodb+srv://u:p@ss/w:rd@cluster.example/db').includes('ss/w'));
  });
});
