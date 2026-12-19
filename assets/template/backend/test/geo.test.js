import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import test, { describe } from 'node:test';
import { STALE_AFTER_MS, createCountryLookup, downloadCountryFile, geoipPathFromEnv } from '../src/lib/analytics/geo.js';

/**
 * The country lookup and the upkeep of its file, over a fake reader and a fake
 * download: the real file is fetched from DB-IP, never committed, and no test
 * goes to the network.
 */

const NOW = Date.UTC(2026, 9, 2, 6, 0);
const folder = () => mkdtempSync(join(tmpdir(), 'geo-'));
const quiet = () => ({ lines: [], log(line) { this.lines.push(line); }, warn(line) { this.lines.push(line); } });
/** A reader whose answers depend on what the "file" says, so a swap is visible. */
const open = async (path) => {
  const country = readFileSync(path, 'utf8');
  return { get: (ip) => (ip === '112.134.0.1' ? { country: { iso_code: country } } : ip === '1.1.1.1' ? (() => { throw new Error('corrupt'); })() : null) };
};
const downloadWriting = (country, calls = []) => async (path) => {
  calls.push(path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, country);
  return '2026-10';
};

describe('the lookup', () => {
  test('a public address gives its country; private, loopback, nonsense and broken records give none', async () => {
    const path = join(folder(), 'c.mmdb');
    writeFileSync(path, 'LK');
    const countries = createCountryLookup(path, { open, download: downloadWriting('LK'), now: () => NOW, log: quiet() });
    await countries.start();
    countries.stop();
    assert.equal(countries.lookup('112.134.0.1'), 'LK');
    assert.equal(countries.lookup('::ffff:112.134.0.1'), 'LK');
    for (const address of ['127.0.0.1', '10.0.0.4', '192.168.1.9', '172.20.0.1', '::1', 'fd00::1', 'nope', undefined, '8.8.4.4', '1.1.1.1']) {
      assert.equal(countries.lookup(address), null, String(address));
    }
  });
});

describe('keeping the file current', () => {
  test('missing: answers unknown at once, downloads in the background, then answers', async () => {
    const path = join(folder(), 'sub', 'c.mmdb');
    const calls = [];
    const log = quiet();
    const countries = createCountryLookup(path, { open, download: downloadWriting('LK', calls), now: () => NOW, log });
    await countries.start();
    countries.stop();
    assert.equal(countries.lookup('112.134.0.1'), null);
    await countries.refresh();
    assert.equal(calls.length, 1);
    assert.equal(countries.lookup('112.134.0.1'), 'LK');
    assert.match(log.lines.join('\n'), /2026-10 downloaded/);
  });

  test('fresh: used as it is, nothing downloaded', async () => {
    const path = join(folder(), 'c.mmdb');
    writeFileSync(path, 'LK');
    const calls = [];
    const countries = createCountryLookup(path, { open, download: downloadWriting('IN', calls), now: () => Date.now(), log: quiet() });
    await countries.start();
    await countries.refresh();
    countries.stop();
    assert.deepEqual(calls, []);
    assert.equal(countries.lookup('112.134.0.1'), 'LK');
  });

  test('over a month old: replaced, and the new one swapped in without a restart', async () => {
    const path = join(folder(), 'c.mmdb');
    writeFileSync(path, 'LK');
    const old = (Date.now() - STALE_AFTER_MS - 60_000) / 1000;
    utimesSync(path, old, old);
    const countries = createCountryLookup(path, { open, download: downloadWriting('IN'), now: () => Date.now(), log: quiet() });
    await countries.start();
    await countries.refresh();
    countries.stop();
    assert.equal(countries.lookup('112.134.0.1'), 'IN');
  });

  test('a failed download keeps the current file, logs, and is tried again next time', async () => {
    const path = join(folder(), 'c.mmdb');
    writeFileSync(path, 'LK');
    const old = (Date.now() - STALE_AFTER_MS - 60_000) / 1000;
    utimesSync(path, old, old);
    const log = quiet();
    let attempts = 0;
    const failing = async () => {
      attempts += 1;
      throw new Error('offline');
    };
    const countries = createCountryLookup(path, { open, download: failing, now: () => Date.now(), log });
    await countries.start();
    await countries.refresh();
    await countries.refresh();
    countries.stop();
    assert.equal(countries.lookup('112.134.0.1'), 'LK');
    assert.ok(attempts >= 2);
    assert.match(log.lines.join('\n'), /could not be updated \(offline\); keeping the current one/);
  });

  test('checks running together share one download', async () => {
    const path = join(folder(), 'c.mmdb');
    const calls = [];
    const countries = createCountryLookup(path, { open, download: downloadWriting('LK', calls), now: () => NOW, log: quiet() });
    await Promise.all([countries.refresh(), countries.refresh(), countries.refresh()]);
    assert.equal(calls.length, 1);
  });
});

test('switched off: uses the file that is there and never downloads', async () => {
  const path = join(folder(), 'c.mmdb');
  const calls = [];
  const countries = createCountryLookup(path, { open, download: downloadWriting('LK', calls), now: () => NOW, autoUpdate: false, log: quiet() });
  await countries.start();
  countries.stop();
  assert.deepEqual(calls, []);
  assert.equal(countries.lookup('112.134.0.1'), null);
});

describe('downloadCountryFile', () => {
  test("this month's file when it is out, else last month's; written whole, never half", async () => {
    const path = join(folder(), 'nested', 'c.mmdb');
    const asked = [];
    const fetch = async (url) => {
      asked.push(url);
      return url.includes('2026-10') ? new Response('not yet', { status: 404 }) : new Response(gzipSync(Buffer.from('mmdb bytes')));
    };
    assert.equal(await downloadCountryFile(path, { fetch, now: new Date(NOW) }), '2026-09');
    assert.deepEqual(asked.map((url) => url.split('/').pop()), ['dbip-country-lite-2026-10.mmdb.gz', 'dbip-country-lite-2026-09.mmdb.gz']);
    assert.equal(readFileSync(path, 'utf8'), 'mmdb bytes');
    assert.equal(existsSync(`${path}.download`), false);
  });

  test('nothing to be had: an error, and no file', async () => {
    const path = join(folder(), 'c.mmdb');
    await assert.rejects(downloadCountryFile(path, { fetch: async () => new Response('', { status: 500 }), now: new Date(NOW) }), /no country database could be downloaded/);
    assert.equal(existsSync(path), false);
  });

  test('the file is where GEOIP_DB_PATH says, or in data/geoip by default', () => {
    assert.equal(geoipPathFromEnv({ GEOIP_DB_PATH: '/srv/countries.mmdb' }), '/srv/countries.mmdb');
    assert.match(geoipPathFromEnv({}), /backend\/data\/geoip\/dbip-country-lite\.mmdb$/);
  });
});
