import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { EVENTS, acceptEvent, acceptLanguage, isCountedPath } from '../src/lib/analytics/paths.js';

/** The only shapes analytics will count. */

describe('isCountedPath', () => {
  test('public pages and item pages, as the tracker names them', () => {
    for (const path of ['/', '/jobs', '/jobs/web-developer', '/employers/acme-hiring', '/apply/thanks']) {
      assert.equal(isCountedPath(path), true, path);
    }
  });

  test('never staff pages, never the pages that carry a sign-in, never a query string or anything odd', () => {
    for (const path of ['/admin', '/admin/users', '/login', '/set-password', '/jobs?j=x', '/Jobs', '/a/b/c', 'events', '', '/x'.repeat(100), undefined, 7]) {
      assert.equal(isCountedPath(path), false, String(path));
    }
  });
});

describe('acceptEvent', () => {
  // None are registered yet, so the rules are exercised with two test entries:
  // one that belongs to a department and one that does not.
  const SLUG = /^[a-z0-9-]{1,120}$/;
  before(() => {
    EVENTS['test-dept'] = { org: true, key: (key) => SLUG.test(key) };
    EVENTS['test-site'] = { org: false, key: (key) => typeof key === 'string' && key === key.toLowerCase() };
  });
  after(() => {
    delete EVENTS['test-dept'];
    delete EVENTS['test-site'];
  });

  test('nothing is registered: every event is ignored until one is listed', () => {
    assert.deepEqual(Object.keys(EVENTS).filter((name) => !name.startsWith('test-')), []);
  });

  test("department events need the department; others carry none, whatever was sent", () => {
    assert.deepEqual(acceptEvent({ name: 'test-dept', org: 'council', key: 'lake-walk' }), { name: 'test-dept', org: 'council', key: 'lake-walk' });
    assert.equal(acceptEvent({ name: 'test-dept', key: 'lake-walk' }), null);
    assert.equal(acceptEvent({ name: 'test-dept', org: 'Council!', key: 'licence' }), null);
    assert.deepEqual(acceptEvent({ name: 'test-site', org: 'council', key: 'tea' }), { name: 'test-site', org: null, key: 'tea' });
  });

  test('each key has its shape', () => {
    assert.equal(acceptEvent({ name: 'test-site', key: 'Upper Case' }), null);
    assert.equal(acceptEvent({ name: 'test-dept', org: 'council', key: '../x' }), null);
  });

  test('an event that is not ours is refused, even one named like an object property', () => {
    assert.equal(acceptEvent({ name: 'page-scroll', key: 'x' }), null);
    assert.equal(acceptEvent({ name: 'toString', key: 'x' }), null);
  });
});

describe('acceptLanguage', () => {
  const enabled = new Set(['en', 'ar', 'hi']);

  test('an enabled language as sent; anything else, or nothing, is English', () => {
    assert.deepEqual(['en', 'ar', 'hi'].map((lang) => acceptLanguage(lang, enabled)), ['en', 'ar', 'hi']);
    for (const other of [undefined, null, '', 'fr', 'AR', 'toString', ['ar'], { ar: 1 }]) assert.equal(acceptLanguage(other, enabled), 'en');
  });
});
