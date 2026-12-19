/**
 * The visitor's country, looked up on this server from DB-IP's free "IP to
 * Country Lite" file (CC BY 4.0, https://db-ip.com). The address never leaves
 * the process and is never stored: only the two-letter country is counted.
 *
 * The file keeps itself current. At start-up, and once a day after, the
 * server checks it: missing, or older than a month and a bit, and the current
 * month's file is downloaded in the background and swapped in, no restart.
 * Until the first download finishes (a fresh host, or a Railway deploy, whose
 * disk starts empty), countries are counted as unknown and nothing else waits.
 */
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import maxmind from 'maxmind';

export const geoipPathFromEnv = (source = process.env) =>
  source.GEOIP_DB_PATH || resolve(import.meta.dirname, '../../../data/geoip/dbip-country-lite.mmdb');

/** DB-IP publishes monthly; a file this old has been replaced. */
export const STALE_AFTER_MS = 35 * 86_400_000;
const CHECK_EVERY_MS = 86_400_000;

/** Loopback, private and link-local addresses have no country. */
const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^::1$/, /^f[cd]/i, /^fe80:/i];
const plain = (address) => String(address ?? '').replace(/^::ffff:/, '');

/** This month and last, as DB-IP names its files ("2026-10"): this month's may not be out yet. */
const recentMonths = (now) =>
  [0, 1].map((back) => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  });

/**
 * Downloads the newest file to `path`, through a temporary name, so a broken
 * download never replaces a working file. Returns the month it got.
 */
export async function downloadCountryFile(path, { fetch = globalThis.fetch, now = new Date() } = {}) {
  for (const month of recentMonths(now)) {
    const response = await fetch(`https://download.db-ip.com/free/dbip-country-lite-${month}.mmdb.gz`);
    if (!response.ok) continue;
    const file = gunzipSync(Buffer.from(await response.arrayBuffer()));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.download`, file);
    renameSync(`${path}.download`, path);
    return month;
  }
  throw new Error('no country database could be downloaded');
}

const isStale = (path, now) => !existsSync(path) || now - statSync(path).mtimeMs > STALE_AFTER_MS;

/**
 * The lookup, and the upkeep that keeps its file current.
 *
 * @param {string} path the .mmdb file
 * @param {object} [options]
 * @param {(path: string) => Promise<{ get: (ip: string) => any }>} [options.open]
 * @param {typeof downloadCountryFile} [options.download]
 * @param {() => number} [options.now]
 * @param {boolean} [options.autoUpdate] false: use whatever file is there, never download (GEOIP_AUTO_UPDATE=false)
 * @param {Pick<Console, 'log' | 'warn'>} [options.log]
 */
export function createCountryLookup(path, { open = (file) => maxmind.open(file), download = downloadCountryFile, now = Date.now, autoUpdate = true, log = console } = {}) {
  let reader = null;
  let refreshing = null;
  let timer = null;

  const load = async () => {
    reader = await open(path);
  };

  /** Downloads and swaps in a new file when it is missing or stale. Never throws: a failure is logged and tried again tomorrow. */
  const refresh = () => {
    refreshing ??= (async () => {
      try {
        let downloaded = false;
        if (isStale(path, now())) {
          const month = await download(path, { now: new Date(now()) });
          log.log(`analytics: country database ${month} downloaded`);
          downloaded = true;
        }
        if ((downloaded || !reader) && existsSync(path)) await load();
      } catch (error) {
        log.warn(`analytics: the country database could not be updated (${error?.message ?? error}); ${reader ? 'keeping the current one' : 'countries are counted as unknown'}`);
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  };

  const lookup = (address) => {
    if (!reader) return null;
    const ip = plain(address);
    if (!isIP(ip) || PRIVATE.some((pattern) => pattern.test(ip))) return null;
    try {
      const code = reader.get(ip)?.country?.iso_code;
      return typeof code === 'string' && /^[A-Z]{2}$/.test(code) ? code : null;
    } catch {
      return null;
    }
  };

  return {
    lookup,
    refresh,
    /** Uses a file already on disk at once, then checks it now and daily, in the background. */
    async start() {
      if (existsSync(path)) {
        try {
          await load();
        } catch (error) {
          log.warn(`analytics: the country database could not be read (${error?.message ?? error})`);
        }
      }
      if (!autoUpdate) return;
      void refresh();
      timer = setInterval(() => void refresh(), CHECK_EVERY_MS);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
    },
  };
}
