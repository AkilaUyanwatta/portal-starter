import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { deviceOf, newSalt, portalDay, referrerDomain, visitorHash } from '../src/lib/analytics/visitor.js';

/** What is worked out about a visitor, in memory. */

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';

describe('visitorHash', () => {
  test('the same visitor with the same salt is the same hash; another salt, address or browser is another', () => {
    const salt = newSalt();
    const hash = visitorHash(salt, '203.94.1.1', MAC);
    assert.match(hash, /^[0-9a-f]{32}$/);
    assert.equal(visitorHash(salt, '203.94.1.1', MAC), hash);
    assert.notEqual(visitorHash(newSalt(), '203.94.1.1', MAC), hash);
    assert.notEqual(visitorHash(salt, '203.94.1.2', MAC), hash);
    assert.notEqual(visitorHash(salt, '203.94.1.1', PHONE), hash);
    assert.ok(!hash.includes('203'));
  });

  test('salts are long and random', () => {
    assert.match(newSalt(), /^[0-9a-f]{64}$/);
    assert.notEqual(newSalt(), newSalt());
  });
});

describe('deviceOf', () => {
  test('phone, tablet or computer from real user agents', () => {
    assert.equal(deviceOf(PHONE), 'phone');
    assert.equal(deviceOf(ANDROID_PHONE), 'phone');
    assert.equal(deviceOf(ANDROID_TABLET), 'tablet');
    assert.equal(deviceOf(IPAD), 'tablet');
    assert.equal(deviceOf(MAC), 'computer');
    assert.equal(deviceOf(undefined), 'computer');
  });
});

describe('referrerDomain', () => {
  test('another site, as its domain without "www." or anything after it', () => {
    assert.equal(referrerDomain('https://www.google.com/search?q=private'), 'google.com');
    assert.equal(referrerDomain('http://facebook.com/some/post'), 'facebook.com');
  });

  test('none for this site, a missing, malformed or non-web referrer', () => {
    assert.equal(referrerDomain('https://portal.lk/events', ['www.portal.lk']), null);
    assert.equal(referrerDomain('', []), null);
    assert.equal(referrerDomain('not a url'), null);
    assert.equal(referrerDomain('android-app://com.google.android.gm'), null);
    assert.equal(referrerDomain(undefined), null);
  });
});

describe('portalDay', () => {
  test('the UTC date by default', () => {
    assert.equal(portalDay(new Date('2026-09-30T23:59:00Z')), '2026-09-30');
    assert.equal(portalDay(new Date('2026-10-01T00:00:00Z')), '2026-10-01');
  });

  test('the date in the given time zone', () => {
    assert.equal(portalDay(new Date('2026-09-30T18:29:00Z'), 'Asia/Kolkata'), '2026-09-30');
    assert.equal(portalDay(new Date('2026-09-30T18:30:00Z'), 'Asia/Kolkata'), '2026-10-01');
  });
});
