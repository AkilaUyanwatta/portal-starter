import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { FIXTURE_USERS, TEST_ADMIN, TEST_EDITOR, TEST_VIEWER } from './fakes.js';
import { startServer, tokenFor } from './setup.js';

/**
 * Reading the log. Administrators only (reports.read), and they see every row,
 * with its address; editors and viewers see none of it.
 */
const ORIGIN = 'http://localhost:4321';

let request;
let close;
let audit;
let auditEvents;
let adminToken;
let editorToken;
let viewerToken;
let ids;

before(async () => {
  ({ request, close, audit, auditEvents } = await startServer({ users: FIXTURE_USERS }));
  adminToken = await tokenFor(request, TEST_ADMIN.email, TEST_ADMIN.password);
  editorToken = await tokenFor(request, TEST_EDITOR.email, TEST_EDITOR.password);
  viewerToken = await tokenFor(request, TEST_VIEWER.email, TEST_VIEWER.password);

  const everyone = await (await call('GET', '/admin/users?limit=90', adminToken)).json();
  ids = Object.fromEntries(everyone.users.map((u) => [u.email, u.id]));
  auditEvents.rows.length = 0;
});

after(() => close());

const call = (method, path, token, body) =>
  request(path, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

const activity = async (path, token) => (await call('GET', path, token)).json();
const idOf = (fixture) => ids[fixture.email];
const settle = () => new Promise((resolve) => setImmediate(resolve));

const seed = async (event) => {
  audit.record({ actor: { id: 'user9', name: 'Somebody' }, action: 'test.thing', ...event });
  await settle();
  await audit.flush();
};

describe('GET /admin/activity — who sees what', () => {
  test('an administrator sees every row, with its address', async () => {
    await seed({ action: 'test.everything', ip: '203.0.113.7' });
    const { events } = await activity('/admin/activity?action=test.everything', adminToken);
    assert.equal(events.length, 1);
    assert.equal(events[0].ip, '203.0.113.7');
    assert.deepEqual(Object.keys(events[0]).sort(), ['action', 'actor', 'at', 'id', 'ip', 'meta', 'outcome', 'status', 'target']);
  });

  test('an editor and a viewer are refused with 403', async () => {
    assert.equal((await call('GET', '/admin/activity', editorToken)).status, 403);
    assert.equal((await call('GET', '/admin/activity', viewerToken)).status, 403);
  });

  test('rejects an anonymous caller', async () => {
    assert.equal((await call('GET', '/admin/activity')).status, 401);
  });

  test('is never cached, since it varies by caller', async () => {
    const res = await call('GET', '/admin/activity', adminToken);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('vary') ?? '', /Authorization/i);
  });
});

describe('GET /admin/users/:id/activity — one person', () => {
  test('shows what that person did', async () => {
    await call('POST', '/auth/login', undefined, { email: TEST_ADMIN.email, password: TEST_ADMIN.password });
    await call('GET', '/admin/users', adminToken);
    await settle();

    const { events } = await activity(`/admin/users/${idOf(TEST_ADMIN)}/activity`, adminToken);
    const actions = events.map((e) => e.action);
    assert.ok(actions.includes('auth.signin'));
    assert.ok(actions.includes('user.listed'));
    assert.ok(events.every((e) => e.actor.id === idOf(TEST_ADMIN)), 'only their own actions');
  });

  test('404 for somebody who does not exist; 403 for an editor', async () => {
    assert.equal((await call('GET', '/admin/users/user999/activity', adminToken)).status, 404);
    assert.equal((await call('GET', `/admin/users/${idOf(TEST_ADMIN)}/activity`, editorToken)).status, 403);
  });

  test('viewing someone\'s activity is itself recorded', async () => {
    await call('GET', `/admin/users/${idOf(TEST_VIEWER)}/activity`, adminToken);
    await settle();

    const { events } = await activity('/admin/activity?action=user.activity.viewed', adminToken);
    assert.ok(events.length >= 1);
  });

  test('keeps the name a person had when they acted, even after they are deleted', async () => {
    const created = await (
      await call('POST', '/admin/users', adminToken, { name: 'Soon Deleted', email: 'test-soon-deleted@test.invalid', role: 'viewer' })
    ).json();
    const id = created.user.id;

    audit.record({ actor: { id, name: 'Soon Deleted' }, action: 'test.before.delete' });
    await settle();
    await call('DELETE', `/admin/users/${id}`, adminToken);
    await settle();

    const { events } = await activity('/admin/activity?action=test.before.delete', adminToken);
    assert.equal(events[0].actor.name, 'Soon Deleted', 'history outlives the account');
    assert.equal((await call('GET', `/admin/users/${id}`, adminToken)).status, 404);
  });
});

describe('paging and filtering', () => {
  test('newest first, with a cursor for the next page', async () => {
    for (const n of [1, 2, 3, 4, 5]) await seed({ action: 'test.paging', meta: { n } });

    const first = await activity('/admin/activity?action=test.paging&limit=2', adminToken);
    assert.deepEqual(first.events.map((e) => e.meta.n), [5, 4], 'newest first');
    assert.ok(first.next, 'a full page should offer another');

    const second = await activity(`/admin/activity?action=test.paging&limit=2&before=${encodeURIComponent(first.next)}`, adminToken);
    assert.deepEqual(second.events.map((e) => e.meta.n), [3, 2]);

    const third = await activity(`/admin/activity?action=test.paging&limit=2&before=${encodeURIComponent(second.next)}`, adminToken);
    assert.deepEqual(third.events.map((e) => e.meta.n), [1]);
    assert.equal(third.next, null, 'a short page is the last one');
  });

  test('filters by person', async () => {
    const { events } = await activity(`/admin/activity?user=${idOf(TEST_ADMIN)}&limit=100`, adminToken);
    assert.ok(events.length > 0);
    assert.ok(events.every((e) => e.actor.id === idOf(TEST_ADMIN)));
  });

  test('is bounded, whatever the caller asks for', async () => {
    const { events } = await activity('/admin/activity?limit=100000', adminToken);
    assert.ok(events.length <= 100);
  });

  test('refuses a cursor that is not a date', async () => {
    assert.equal((await call('GET', '/admin/activity?before=yesterday-ish', adminToken)).status, 400);
  });

  test('ignores filters that are not plain strings, so nothing reaches a query', async () => {
    const res = await call('GET', '/admin/activity?action[$ne]=x&user[$ne]=y', adminToken);
    assert.equal(res.status, 200);
  });

  test('sees an event the instant it happened, without waiting for a flush', async () => {
    audit.record({ actor: { id: 'user9', name: 'Just Now' }, action: 'test.fresh' });
    // No settle, no manual flush: the read itself has to make it current.
    const { events } = await activity('/admin/activity?action=test.fresh', adminToken);
    assert.equal(events.length, 1);
  });
});

