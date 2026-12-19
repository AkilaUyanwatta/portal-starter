/**
 * Boot-time configuration. Every value is read and validated here so a bad
 * environment crashes on start-up rather than on the first request.
 *
 * AUTH_SECRET is the exception: services/tokens.js validates it at import time.
 */

const URI_SCHEMES = ['mongodb://', 'mongodb+srv://'];

const boolean = (value, fallback, name) => {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be "true" or "false", got "${value}"`);
};

const wholeNumber = (value, fallback, name, { min }) => {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min) {
    const wanted = min === 0 ? 'a positive integer or 0' : 'a positive integer';
    throw new Error(`${name} must be ${wanted}, got "${value}"`);
  }
  return parsed;
};

const positiveInt = (value, fallback, name) => wholeNumber(value, fallback, name, { min: 1 });

/** For a threshold where 0 is meaningful rather than absurd: it turns the feature off. */
const nonNegativeInt = (value, fallback, name) => wholeNumber(value, fallback, name, { min: 0 });

export function loadEnv(source = process.env) {
  const uri = source.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set (see .env.example)');
  if (!URI_SCHEMES.some((scheme) => uri.startsWith(scheme))) {
    throw new Error('MONGODB_URI must start with mongodb:// or mongodb+srv://');
  }

  const dbName = source.MONGODB_DB_NAME;
  if (!dbName) throw new Error('MONGODB_DB_NAME is not set (see .env.example)');

  // Named to stay distinct from the frontend's own SITE_URL: same value, two
  // workspaces, and confusing them means invitation links pointing at the API.
  const siteBaseUrl = source.SITE_BASE_URL ?? 'http://localhost:4321';
  if (!/^https?:\/\//.test(siteBaseUrl)) {
    throw new Error('SITE_BASE_URL must start with http:// or https://');
  }

  // The day analytics counts are filed under is a day in this zone.
  const timeZone = source.PORTAL_TIMEZONE || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    throw new Error(`PORTAL_TIMEZONE must be an IANA time zone such as "Europe/London", got "${timeZone}"`);
  }

  // Analytics counts live in a database of their own on the same server.
  const analyticsDbName = source.ANALYTICS_DB_NAME || `${dbName}_analytics`;
  if (analyticsDbName === dbName) throw new Error('ANALYTICS_DB_NAME must not be the same database as MONGODB_DB_NAME');

  return {
    uri,
    dbName,
    analytics: {
      enabled: boolean(source.ANALYTICS_ENABLED, true, 'ANALYTICS_ENABLED'),
      dbName: analyticsDbName,
      cacheSeconds: nonNegativeInt(source.ANALYTICS_CACHE_SECONDS, 60, 'ANALYTICS_CACHE_SECONDS'),
      // Fetch the country database when it is missing or a month old, and check daily.
      geoipAutoUpdate: boolean(source.GEOIP_AUTO_UPDATE, true, 'GEOIP_AUTO_UPDATE'),
    },
    siteBaseUrl,
    // The name the portal goes by in the emails it sends.
    portalName: source.PORTAL_NAME?.trim() || 'Starter App',
    timeZone,
    // How many proxy hops to trust for req.ip. Rate limiting keys on it, so
    // behind a proxy an unset value makes every caller share one bucket and the
    // first burst locks out the whole portal. Never "true": that trusts any
    // client-supplied X-Forwarded-For.
    trustProxy: nonNegativeInt(source.TRUST_PROXY, 0, 'TRUST_PROXY'),
    appName: source.MONGODB_APP_NAME ?? 'starter-app-api',
    // 0 disables command monitoring entirely, see db/connection.js.
    slowQueryMs: nonNegativeInt(source.DB_SLOW_QUERY_MS, 200, 'DB_SLOW_QUERY_MS'),
    port: positiveInt(source.PORT, 4001, 'PORT'),
    // Off unless asked for: dev data must never appear in a database by default.
    seedDevData: boolean(source.SEED_DEV_DATA, false, 'SEED_DEV_DATA'),
    // Lifts the "local database only" guard on seeding. Separate from the flag
    // above so the safe default cannot be lost by setting one value: seeding a
    // remote database takes two deliberate choices, not one.
    seedAllowRemote: boolean(source.SEED_ALLOW_REMOTE, false, 'SEED_ALLOW_REMOTE'),
    corsOrigins: (source.CORS_ORIGINS ?? 'http://localhost:4321')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
}

/**
 * Credentials must never reach a log line. Use this on every URI we print.
 *
 * Everything between "//" and the last "@" of the authority goes, rather than
 * the first "@": a password holding an unescaped "@" or "/" is a malformed URI
 * the driver would reject, but redaction still has to fail safe on it.
 */
export function redactUri(uri) {
  const value = String(uri);
  const start = value.indexOf('//');
  if (start === -1) return value;

  const query = value.search(/[?#]/);
  const at = value.lastIndexOf('@', query === -1 ? value.length : query);
  if (at <= start) return value;

  return `${value.slice(0, start + 2)}***:***@${value.slice(at + 1)}`;
}
