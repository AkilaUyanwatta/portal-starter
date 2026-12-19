import assert from 'node:assert/strict';
import test, { after, before, beforeEach, describe } from 'node:test';
import { audited, outcomeOf } from '../src/middleware/audit.js';
import { FIXTURE_USERS, TEST_ADMIN, TEST_EDITOR } from './fakes.js';
import { postJson, startServer, tokenFor } from './setup.js';

/**
 * What gets recorded, and what deliberately does not. Everything goes through
 * real HTTP; the events are read straight out of the in-memory repository.
 */
const ORIGIN = 'http://localhost:4321';

let request;
let close;
let audit;
let auditEvents;
let mailer;
let adminToken;
let editorToken;

before(async () => {
  ({ request, close, audit, auditEvents, mailer } = await startServer({ users: FIXTURE_USERS }));
  adminToken = await tokenFor(request, TEST_ADMIN.email, TEST_ADMIN.password);
  editorToken = await tokenFor(request, TEST_EDITOR.email, TEST_EDITOR.password);
});

after(() => close());
beforeEach(async () => {
  await new Promise((resolve) => setImmediate(resolve));
  await audit.flush();
  auditEvents.rows.length = 0;
});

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

/**
 * An event is recorded when the response *finishes*, which can be a moment
 * after the client already has the reply. Let it land before looking.
 */
const settle = () => new Promise((resolve) => setImmediate(resolve));

const recorded = async () => {
  await settle();
  await audit.flush();
  return [...auditEvents.rows];
};

/** Forget everything so far, once the setup requests have finished recording. */
const clear = async () => {
  await recorded();
  auditEvents.rows.length = 0;
};

const invite = async (role = 'editor', token = adminToken) => {
  const res = await call('POST', '/admin/users', token, {
    name: 'Audit Person',
    email: `test-audit-${Math.random().toString(36).slice(2)}@test.invalid`,
    role,
  });
  assert.equal(res.status, 201);
  return (await res.json()).user;
};

describe('outcomeOf', () => {
  test('reads a status as what happened', () => {
    assert.equal(outcomeOf(200), 'ok');
    assert.equal(outcomeOf(201), 'ok');
    assert.equal(outcomeOf(302), 'ok');
    assert.equal(outcomeOf(401), 'denied');
    assert.equal(outcomeOf(403), 'denied');
    for (const status of [400, 404, 409, 500]) assert.equal(outcomeOf(status), 'failed');
  });
});

describe('audited', () => {
  test('names the request, and carries what it describes', () => {
    const req = {};
    audited('thing.done', () => ({ target: { type: 't' } }))(req, {}, () => {});
    assert.deepEqual(req.audit, { action: 'thing.done', target: { type: 't' } });
  });

  test('a description may rename the request', () => {
    const req = {};
    audited('thing.done', () => ({ action: 'thing.special' }))(req, {}, () => {});
    assert.equal(req.audit.action, 'thing.special');
  });

  test('keeps the name when the description cannot be built, rather than stopping the request', () => {
    const req = {};
    let continued = false;
    audited('thing.done', () => {
      throw new Error('req.target was not there');
    })(req, {}, () => (continued = true));

    assert.deepEqual(req.audit, { action: 'thing.done' });
    assert.equal(continued, true);
  });
});

describe('what is recorded', () => {
  test('a write, with who did it, to what, and where', async () => {
    const person = await invite();
    await clear();

    await call('PATCH', `/admin/users/${person.id}`, adminToken, { name: 'Renamed' });
    const [event] = await recorded();

    assert.equal(event.action, 'user.updated');
    assert.deepEqual(event.actor, { id: 'user1', name: TEST_ADMIN.name });
    assert.deepEqual(event.target, { type: 'user', id: person.id, label: 'Audit Person' });
    assert.equal('organizationSlugs' in event, false, 'organisations are gone from the log');
    assert.equal(event.outcome, 'ok');
    assert.equal(event.status, 200);
  });

  test('records which fields changed, never their values', async () => {
    const person = await invite();
    await clear();

    await call('PATCH', `/admin/users/${person.id}`, adminToken, { name: 'A Private New Name', expiresAt: '2099-01-01T00:00:00Z' });
    const [event] = await recorded();

    assert.deepEqual(event.meta.fields, ['name', 'expiresAt']);
    assert.ok(!JSON.stringify(event).includes('A Private New Name'), 'a name is not activity, and stays out');
  });

  test('a status change records the status, which is the point of it', async () => {
    const person = await invite();
    await clear();

    await call('PATCH', `/admin/users/${person.id}`, adminToken, { status: 'disabled' });
    const [event] = await recorded();
    assert.deepEqual(event.meta, { fields: ['status'], status: 'disabled' });
  });

  test('reading is recorded too', async () => {
    const person = await invite();
    await clear();

    await call('GET', '/admin/users', adminToken);
    await call('GET', `/admin/users/${person.id}`, adminToken);
    const events = await recorded();

    assert.deepEqual(events.map((e) => e.action), ['user.listed', 'user.viewed']);
  });

  test('deleting, inviting and sending links each have their own name', async () => {
    const person = await invite();
    await clear();

    await call('POST', `/admin/users/${person.id}/invite`, adminToken);
    await call('DELETE', `/admin/users/${person.id}`, adminToken);
    assert.deepEqual((await recorded()).map((e) => e.action), ['user.invite.sent', 'user.deleted']);
  });

  test('a refusal is recorded, as denied, with who was refused and what they asked for', async () => {
    const person = await invite();
    await clear();

    const res = await call('PATCH', `/admin/users/${person.id}`, editorToken, { status: 'disabled' });
    assert.equal(res.status, 403);

    const [event] = await recorded();
    assert.equal(event.action, 'access.denied');
    assert.equal(event.outcome, 'denied');
    assert.equal(event.status, 403);
    assert.equal(event.actor.name, TEST_EDITOR.name);
    assert.deepEqual(event.meta, { ability: 'users.manage', method: 'PATCH', path: `/admin/users/${person.id}` });
  });
  test('a request that failed is recorded as failed', async () => {
    const person = await invite();
    await clear();

    await call('PATCH', `/admin/users/${person.id}`, adminToken, { status: 'banished' });
    const [event] = await recorded();
    assert.equal(event.outcome, 'failed');
    assert.equal(event.status, 400);
  });

  test('an invitation names the address it was for', async () => {
    await call('POST', '/admin/users', adminToken, { name: 'Invited', email: 'test-audit-invited@test.invalid', role: 'viewer' });
    const [event] = await recorded();

    assert.equal(event.action, 'user.invited');
    assert.equal(event.target.label, 'test-audit-invited@test.invalid');
  });

  test('a body of the wrong shape does not stop the request or the recording', async () => {
    const res = await call('POST', '/admin/users', adminToken, { role: ['not-a-role'], name: 1 });
    assert.equal(res.status, 400);
    const [event] = await recorded();
    assert.equal(event.action, 'user.invited');
  });
});

describe('what is not recorded', () => {
  test('a request with nobody signed in', async () => {
    await call('GET', '/admin/users');
    await call('DELETE', '/admin/users/user1');
    assert.deepEqual(await recorded(), []);
  });

  test('a preflight or an unnamed route', async () => {
    await request('/admin/users', { method: 'OPTIONS', headers: { origin: ORIGIN } });
    await call('GET', '/health');
    await call('GET', '/auth/me', adminToken);
    assert.deepEqual(await recorded(), []);
  });

  test('a lookup that found nobody, since there is no target to name', async () => {
    await call('GET', '/admin/users/6ab00000000000000000dead', adminToken);
    assert.deepEqual(await recorded(), []);
  });
});

describe('signing in', () => {
  test('a successful sign-in records who', async () => {
    await call('POST', '/auth/login', undefined, { email: TEST_ADMIN.email, password: TEST_ADMIN.password });
    const [event] = await recorded();

    assert.equal(event.action, 'auth.signin');
    assert.equal(event.outcome, 'ok');
    assert.equal(event.actor.name, TEST_ADMIN.name);
  });

  test('a failed sign-in has no actor', async () => {
    await call('POST', '/auth/login', undefined, { email: TEST_ADMIN.email, password: 'definitely-wrong' });
    const [event] = await recorded();

    assert.equal(event.action, 'auth.signin');
    assert.equal(event.outcome, 'denied');
    assert.equal(event.actor, undefined, 'nobody has proved who they are');
    assert.equal(event.meta.email, TEST_ADMIN.email.toLowerCase());
  });

  test('a password typed into the address box is not written to the log', async () => {
    await call('POST', '/auth/login', undefined, { email: 'hunter2-my-actual-password', password: 'x' });
    const [event] = await recorded();

    assert.equal(event.meta.email, '(not an address)');
    assert.ok(!JSON.stringify(event).includes('hunter2'));
  });

  test('a refused account is recorded like any other failed sign-in', async () => {
    await call('POST', '/auth/login', undefined, { email: TEST_EDITOR.email, password: 'wrong' });
    assert.equal((await recorded())[0].outcome, 'denied');
  });

  test('choosing a password is recorded against the person who chose it', async () => {
    const person = await invite();
    const token = new URL(mailer.sent.at(-1).text.match(/https?:\S+/)[0]).searchParams.get('token');
    await clear();

    const res = await call('POST', '/auth/set-password', undefined, { token, password: 'a-long-enough-password' });
    assert.equal(res.status, 200);

    const [event] = await recorded();
    assert.equal(event.action, 'auth.password.set');
    assert.equal(event.actor.id, person.id);
    assert.ok(!JSON.stringify(event).includes('a-long-enough-password'), 'a password never reaches the log');
  });

  test('a failed redemption has nobody to record against, so records nothing', async () => {
    const res = await call('POST', '/auth/set-password', undefined, {
      token: 'not-a-real-token',
      password: 'a-long-enough-password',
    });
    assert.equal(res.status, 400);
    assert.deepEqual(await recorded(), []);
  });
});
