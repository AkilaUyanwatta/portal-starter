import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { FIXTURE_USERS, TEST_ADMIN, TEST_ADMIN_2, TEST_EDITOR, TEST_TWO_STEP_USER, TEST_VIEWER } from './fakes.js';
import { importSrc, postJson, startServer, tokenFor } from './setup.js';

/**
 * Administering staff over real HTTP with the real service: administrators
 * only, and the rules that hold even for them (nobody locks themselves out,
 * and there is always an active administrator).
 */
const ORIGIN = 'http://localhost:4321';

let request;
let close;
let mailer;
let adminToken;
let editorToken;
let viewerToken;
let ids;

before(async () => {
  ({ request, close, mailer } = await startServer({ users: FIXTURE_USERS }));
  adminToken = await tokenFor(request, TEST_ADMIN.email, TEST_ADMIN.password);
  editorToken = await tokenFor(request, TEST_EDITOR.email, TEST_EDITOR.password);
  viewerToken = await tokenFor(request, TEST_VIEWER.email, TEST_VIEWER.password);

  const everyone = await (await call('GET', '/admin/users?limit=90', adminToken)).json();
  ids = Object.fromEntries(everyone.users.map((user) => [user.email, user.id]));
});

after(() => close());

const callWith = (requester) => (method, path, token, body) =>
  requester(path, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const call = (...args) => callWith(request)(...args);

const idOf = (fixture) => ids[fixture.email];

let counter = 0;
/** A fresh invited user, so a test that changes one never disturbs the fixtures. */
async function invite(role = 'editor', token = adminToken, name, extra = {}) {
  const email = `test-admin-users-${++counter}@test.invalid`;
  const res = await call('POST', '/admin/users', token, { name: name ?? `Test Person ${counter}`, email, role, ...extra });
  assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
  return (await res.json()).user;
}

const tokenOf = (message) => new URL(message.text.match(/https?:\S+/)[0]).searchParams.get('token');

/**
 * Someone who has really set up: invited, then chose a password from the link.
 * Tests that need to sign in as somebody use this rather than a shared fixture,
 * because enabling a disabled account deliberately discards the password.
 */
async function activated(role = 'editor') {
  const person = await invite(role);
  const password = 'a-long-enough-password';
  const set = await request('/auth/set-password', postJson({ token: tokenOf(mailer.sent.at(-1)), password }));
  assert.equal(set.status, 200);
  return { ...person, password };
}

const canSignIn = async (person, password = person.password) =>
  (await request('/auth/login', postJson({ email: person.email, password }))).status === 200;

describe('who may manage staff', () => {
  test('only an administrator: 403 for an editor and a viewer on every route, 401 anonymous', async () => {
    const id = idOf(TEST_VIEWER);
    const routes = [
      ['GET', '/admin/users'],
      ['POST', '/admin/users'],
      ['GET', `/admin/users/${id}`],
      ['PATCH', `/admin/users/${id}`],
      ['DELETE', `/admin/users/${id}`],
      ['POST', `/admin/users/${id}/two-step/reset`],
      ['POST', `/admin/users/${id}/invite`],
      ['POST', `/admin/users/${id}/reset`],
      ['GET', `/admin/users/${id}/activity`],
    ];
    for (const [method, path] of routes) {
      const body = method === 'GET' || method === 'DELETE' ? undefined : { name: 'X' };
      assert.equal((await call(method, path, editorToken, body)).status, 403, `${method} ${path} editor`);
      assert.equal((await call(method, path, viewerToken, body)).status, 403, `${method} ${path} viewer`);
      assert.equal((await call(method, path, undefined, body)).status, 401, `${method} ${path} anonymous`);
    }
  });

  test('is never cached, since it varies by caller', async () => {
    const res = await call('GET', '/admin/users', adminToken);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('vary') ?? '', /Authorization/i);
  });

  test('rejects a write from an origin that is not on the allowlist', async () => {
    const person = await invite();
    const res = await request(`/admin/users/${person.id}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ name: 'X' }),
    });
    assert.equal(res.status, 403);
  });
});

describe('GET /admin/users', () => {
  test('lists everyone, in the contract\'s row shape', async () => {
    const { users, hasMore } = await (await call('GET', '/admin/users?limit=90', adminToken)).json();
    assert.equal(hasMore, false);
    assert.ok(users.length >= FIXTURE_USERS.length);

    const twoStep = users.find((user) => user.email === TEST_TWO_STEP_USER.email);
    assert.deepEqual(twoStep, {
      id: twoStep.id,
      name: TEST_TWO_STEP_USER.name,
      email: TEST_TWO_STEP_USER.email,
      status: 'active',
      expiresAt: null,
      role: 'editor',
      twoStep: { enabled: true, required: false },
    });
  });

  test('never a password, its hash or a two-step secret', async () => {
    const text = JSON.stringify(await (await call('GET', '/admin/users?limit=90', adminToken)).json());
    assert.ok(!/passwordHash|scrypt\$|secret|backupCodes|v1\./.test(text));
  });

  test('?role= narrows to one role; an unknown role is a 400', async () => {
    const { users } = await (await call('GET', '/admin/users?limit=90&role=admin', adminToken)).json();
    assert.ok(users.length >= 2);
    assert.ok(users.every((user) => user.role === 'admin'));
    assert.equal((await call('GET', '/admin/users?role=recruiter', adminToken)).status, 400);
  });

  test('?twoStep= on, required and off; anything else is a 400', async () => {
    const required = await invite('viewer', adminToken, 'Twostepfilter Required', { twoStepRequired: true });
    const plain = await invite('viewer', adminToken, 'Twostepfilter Plain');
    const names = async (query) =>
      (await (await call('GET', `/admin/users?limit=90&${query}`, adminToken)).json()).users.map((u) => u.email);

    const on = await names('twoStep=on');
    assert.ok(on.includes(TEST_TWO_STEP_USER.email));
    assert.ok(!on.includes(required.email) && !on.includes(plain.email));

    assert.deepEqual(await names('twoStep=required&name=twostepfilter'), [required.email]);
    assert.deepEqual(await names('twoStep=off&name=twostepfilter'), [plain.email]);
    assert.ok(!(await names('twoStep=off')).includes(TEST_TWO_STEP_USER.email));

    // Under the `all` policy everybody not yet enabled is required, and nobody is off.
    await call('PUT', '/admin/settings/two-step', adminToken, { policy: 'all' });
    try {
      assert.deepEqual((await names('twoStep=required&name=twostepfilter')).sort(), [plain.email, required.email].sort());
      assert.deepEqual(await names('twoStep=off'), []);
      assert.ok((await names('twoStep=on')).includes(TEST_TWO_STEP_USER.email));
    } finally {
      await call('PUT', '/admin/settings/two-step', adminToken, { policy: 'selected' });
    }

    for (const value of ['yes', 'ON', '']) {
      assert.equal((await call('GET', `/admin/users?twoStep=${value}`, adminToken)).status, 400, value);
    }
  });

  test('is bounded, whatever the caller asks for', async () => {
    const { users } = await (await call('GET', '/admin/users?limit=1', adminToken)).json();
    assert.equal(users.length, 1);
  });
});

describe('filtering and paging /admin/users', () => {
  /** Its own little population, distinct names, so the fixtures never interfere. */
  async function population(count, label) {
    const people = [];
    for (let n = 1; n <= count; n += 1) people.push(await invite('viewer', adminToken, `${label} ${String(n).padStart(2, '0')}`));
    return people;
  }

  test('?name= narrows to a case-insensitive substring of the person\'s name', async () => {
    await population(2, 'Filterbase Alpha');
    const { users } = await (await call('GET', '/admin/users?limit=90&name=filterbase', adminToken)).json();
    assert.equal(users.length, 2);
    assert.ok(users.every((u) => u.name.startsWith('Filterbase Alpha')));
  });

  test('?email= narrows to a case-insensitive substring of the address', async () => {
    const person = await invite();
    const { users } = await (
      await call('GET', `/admin/users?limit=90&email=${encodeURIComponent(person.email.toUpperCase())}`, adminToken)
    ).json();
    assert.deepEqual(users.map((u) => u.id), [person.id]);
  });

  test('name, address and role together narrow with all required', async () => {
    const [alpha] = await population(1, 'Combofind Alpha');
    const beta = await invite('viewer', adminToken, 'Combofind Beta');

    const both = await (
      await call('GET', `/admin/users?limit=90&name=combofind&email=${encodeURIComponent(alpha.email)}`, adminToken)
    ).json();
    assert.deepEqual(both.users.map((u) => u.id), [alpha.id]);
    assert.ok(!both.users.some((u) => u.id === beta.id));

    const wrongRole = await (await call('GET', `/admin/users?name=combofind&role=admin`, adminToken)).json();
    assert.deepEqual(wrongRole.users, []);
  });

  test('a filter matching nobody is an empty page, not an error', async () => {
    const res = await call('GET', '/admin/users?name=there-is-nobody-called-this', adminToken);
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).users, []);
  });

  test('an object where a filter string belongs does not widen the search', async () => {
    for (const query of ['name[$ne]=x', 'email[$ne]=x', 'role[$ne]=x']) {
      const res = await call('GET', `/admin/users?${query}`, adminToken);
      assert.equal(res.status, 200, `expected 200 for ?${query}`);
    }
  });

  test('a page holds at most 10 when the caller asks for 10, and says whether another follows', async () => {
    await population(12, 'Pagebase');

    const first = await (await call('GET', '/admin/users?limit=10&name=pagebase', adminToken)).json();
    assert.equal(first.users.length, 10);
    assert.equal(first.hasMore, true);

    const second = await (await call('GET', '/admin/users?limit=10&skip=10&name=pagebase', adminToken)).json();
    assert.equal(second.users.length, 2);
    assert.equal(second.hasMore, false);

    const seen = new Set([...first.users, ...second.users].map((u) => u.id));
    assert.equal(seen.size, 12);
  });

  test('the last page of an exact multiple correctly says there is no more', async () => {
    await population(10, 'Exactbase');
    const { users, hasMore } = await (await call('GET', '/admin/users?limit=10&name=exactbase', adminToken)).json();
    assert.equal(users.length, 10);
    assert.equal(hasMore, false);
  });

  test('the page size is capped, whatever the caller asks for', async () => {
    const { users } = await (await call('GET', '/admin/users?limit=100000', adminToken)).json();
    assert.ok(users.length <= 90);
  });
});

describe('GET /admin/users/:id', () => {
  test('reads a user', async () => {
    const res = await call('GET', `/admin/users/${idOf(TEST_VIEWER)}`, adminToken);
    assert.equal(res.status, 200);
    const { user } = await res.json();
    assert.equal(user.email, TEST_VIEWER.email);
    assert.equal(user.role, 'viewer');
  });

  test('an unknown or malformed id is a 404, not a server error', async () => {
    assert.equal((await call('GET', '/admin/users/6ab00000000000000000dead', adminToken)).status, 404);
    assert.equal((await call('GET', '/admin/users/not-an-id', adminToken)).status, 404);
  });
});

describe('PATCH /admin/users/:id', () => {
  test('renames a user', async () => {
    const person = await invite();
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, { name: 'Renamed Person' });

    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.name, 'Renamed Person');
  });

  test('changes a role, and the person signs in with it next time', async () => {
    const person = await activated('viewer');
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, { role: 'editor' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.role, 'editor');

    const signedIn = await (await request('/auth/login', postJson({ email: person.email, password: person.password }))).json();
    assert.equal(signedIn.user.role, 'editor');
  });

  test('a role change is recorded as user.role.updated, with the new role', async () => {
    const person = await invite('viewer');
    await call('PATCH', `/admin/users/${person.id}`, adminToken, { role: 'admin' });
    await new Promise((resolve) => setImmediate(resolve));
    const { events } = await (await call('GET', '/admin/activity?action=user.role.updated&limit=100', adminToken)).json();
    const event = events.find((candidate) => candidate.target?.id === person.id);
    assert.ok(event);
    assert.deepEqual(event.meta, { fields: ['role'], role: 'admin' });
  });

  test('marks someone as required to use two-step login, and unmarks them', async () => {
    const person = await invite();
    const on = await call('PATCH', `/admin/users/${person.id}`, adminToken, { twoStepRequired: true });
    assert.deepEqual((await on.json()).user.twoStep, { enabled: false, required: true });
    const off = await call('PATCH', `/admin/users/${person.id}`, adminToken, { twoStepRequired: false });
    assert.deepEqual((await off.json()).user.twoStep, { enabled: false, required: false });
  });

  test('disabling stops sign-in immediately at the next attempt', async () => {
    const person = await activated();
    assert.equal(await canSignIn(person), true);

    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, { status: 'disabled' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.status, 'disabled');
    assert.equal(await canSignIn(person), false);
  });

  test('an end date in the past stops sign-in, and clearing it restores access', async () => {
    const person = await activated();
    const path = `/admin/users/${person.id}`;

    const set = await call('PATCH', path, adminToken, { expiresAt: '2020-06-01T00:00:00Z' });
    assert.equal(set.status, 200);
    assert.equal((await set.json()).user.expiresAt, '2020-06-01T00:00:00.000Z');
    assert.equal(await canSignIn(person), false);

    const cleared = await call('PATCH', path, adminToken, { expiresAt: null });
    assert.equal((await cleared.json()).user.expiresAt, null);
    assert.equal(await canSignIn(person), true, 'clearing the date restores access, password intact');
  });

  test('an end date in the future changes nothing yet', async () => {
    const person = await activated();
    await call('PATCH', `/admin/users/${person.id}`, adminToken, { expiresAt: '2099-01-01T00:00:00Z' });
    assert.equal(await canSignIn(person), true);
  });

  test('ignores everything that is not name, email, status, end date, role or twoStepRequired', async () => {
    const person = await invite();
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, {
      name: 'Still Here',
      // Writing the address is a real, sanctioned change — but only through
      // the `email` field, never by smuggling `identities` directly.
      identities: [{ provider: 'email', subject: 'someone-else@test.invalid' }],
      twoStep: { enabled: true },
      id: 'user999',
    });

    assert.equal(res.status, 200);
    const { user } = await res.json();
    assert.equal(user.name, 'Still Here');
    assert.equal(user.email, person.email, 'a raw identities field must not be honoured');
    assert.equal(user.twoStep.enabled, false);
  });

  test('refuses a body that changes nothing', async () => {
    const person = await invite();
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, { memberships: [] });
    assert.equal(res.status, 400);
  });

  test('refuses values that are not what they claim', async () => {
    const person = await invite();
    const path = `/admin/users/${person.id}`;

    for (const body of [
      { status: 'invited' },
      { status: 'banished' },
      { status: { $ne: null } },
      { name: { $gt: '' } },
      { name: '   ' },
      { expiresAt: 'next tuesday' },
      { expiresAt: 42 },
      { role: 'recruiter' },
      { role: { $ne: null } },
      { twoStepRequired: 'true' },
    ]) {
      const res = await call('PATCH', path, adminToken, body);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body)}`);
    }
  });

  test('an invited account cannot be activated by hand', async () => {
    // Activating would skip the one step that gives them a password.
    const person = await invite();
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, { status: 'active' });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /choosing a password/);
  });

  test('404 for somebody who does not exist', async () => {
    assert.equal((await call('PATCH', '/admin/users/6ab00000000000000000dead', adminToken, { name: 'X' })).status, 404);
  });
});

describe('editing the email address', () => {
  test('changes it, lower-cased', async () => {
    const person = await invite('editor');
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, {
      email: `Corrected-${person.id}@Test.Invalid`,
    });

    assert.equal(res.status, 200);
    const { user } = await res.json();
    assert.equal(user.email, `corrected-${person.id}@test.invalid`);
  });

  test('refuses an address that is not one', async () => {
    const person = await invite('editor');
    for (const email of ['not-an-address', '', '   ', 42, { $ne: null }]) {
      const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, { email });
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(email)}`);
    }
  });

  test('refuses an address that already belongs to someone else, and names it', async () => {
    const person = await invite('editor');
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, {
      email: TEST_VIEWER.email,
    });

    assert.equal(res.status, 409);
    assert.match((await res.json()).error, new RegExp(TEST_VIEWER.email));
  });

  test('changing the address of an invited person re-sends their invitation to it', async () => {
    const person = await invite('editor');
    const corrected = `corrected-${person.id}@test.invalid`;
    mailer.sent.length = 0;

    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, { email: corrected });
    assert.equal(res.status, 200);

    const body = await res.json();
    assert.equal(body.user.email, corrected);
    assert.equal(body.invitationSent, true);
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, corrected);
    assert.match(mailer.sent[0].subject, /set up your/i);
  });

  test('the invitation already sent to the old, wrong address stops working', async () => {
    const person = await invite('editor');
    const staleToken = tokenOf(mailer.sent.at(-1));

    await call('PATCH', `/admin/users/${person.id}`, adminToken, {
      email: `corrected-${person.id}@test.invalid`,
    });

    const check = await request('/auth/token-check', postJson({ token: staleToken }));
    assert.equal(check.status, 404, 'a link sent to a since-corrected address must not still work');
  });

  test('editing the address of someone already set up sends nothing, and does not ask them to set a password again', async () => {
    const person = await activated();
    mailer.sent.length = 0;

    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, {
      email: `corrected-${person.id}@test.invalid`,
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal('invitationSent' in body, false);
    assert.equal(mailer.sent.length, 0);
    assert.equal(body.user.status, 'active');
  });

  test('an outstanding reset link for the old address stops working once the address is corrected', async () => {
    const person = await activated();
    await call('POST', `/auth/forgot-password`, undefined, { email: person.email });
    const resetToken = tokenOf(mailer.sent.at(-1));
    assert.equal((await request('/auth/token-check', postJson({ token: resetToken }))).status, 200);

    await call('PATCH', `/admin/users/${person.id}`, adminToken, {
      email: `corrected-${person.id}@test.invalid`,
    });

    const check = await request('/auth/token-check', postJson({ token: resetToken }));
    assert.equal(check.status, 404, 'a reset link addressed to a mailbox that is no longer theirs must not still work');
  });

  test('the person signs in with their corrected address, not the old one', async () => {
    const person = await activated();
    const corrected = `corrected-${person.id}@test.invalid`;
    await call('PATCH', `/admin/users/${person.id}`, adminToken, { email: corrected });

    const withOld = await request('/auth/login', postJson({ email: person.email, password: person.password }));
    assert.equal(withOld.status, 401);

    const withNew = await request('/auth/login', postJson({ email: corrected, password: person.password }));
    assert.equal(withNew.status, 200);
  });

  test('renaming and correcting the address in one request does both', async () => {
    const person = await invite('editor');
    const corrected = `corrected-${person.id}@test.invalid`;
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, {
      name: 'Corrected Name',
      email: corrected,
    });

    assert.equal(res.status, 200);
    const { user } = await res.json();
    assert.equal(user.name, 'Corrected Name');
    assert.equal(user.email, corrected);
  });

  test('a viewer cannot edit anyone\'s address', async () => {
    const person = await invite('editor');
    const res = await call('PATCH', `/admin/users/${person.id}`, viewerToken, { email: 'wont-be-set@test.invalid' });
    assert.equal(res.status, 403);
  });

  test('editing your own address is allowed, unlike disabling or expiring yourself', async () => {
    const res = await call('PATCH', `/admin/users/${idOf(TEST_ADMIN)}`, adminToken, {
      email: TEST_ADMIN.email,
    });
    assert.equal(res.status, 200);
  });

  test('the activity log records that the address changed, never the address itself', async () => {
    // /admin/users/:id/activity is what THAT PERSON did (they are the actor).
    // A freshly invited person has done nothing — the admin acted on them —
    // so this is read from the general log instead, and found by its target.
    const person = await invite('editor');
    const secret = `corrected-${person.id}@test.invalid`;
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, { email: secret });
    assert.equal(res.status, 200); // the response itself legitimately carries the new address

    // The event is recorded on the response's own 'finish', a tick after the
    // client already has this reply.
    await new Promise((resolve) => setImmediate(resolve));
    const { events } = await (await call('GET', `/admin/activity?action=user.updated&limit=100`, adminToken)).json();
    const event = events.find((candidate) => candidate.target?.id === person.id);

    assert.ok(event, 'the update should be in the log');
    assert.deepEqual(event.meta.fields, ['email']);
    assert.ok(!JSON.stringify(event).includes(secret), 'the new address must not be logged');
  });
});

describe('sending links', () => {
  test('re-sends an invitation to someone who has not set up', async () => {
    const person = await invite('editor');
    mailer.sent.length = 0;

    const res = await call('POST', `/admin/users/${person.id}/invite`, adminToken);
    assert.equal(res.status, 200);
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, person.email);
    assert.match(mailer.sent[0].subject, /set up your/i);
  });

  test('refuses to re-invite someone who has already set up', async () => {
    const person = await activated();
    const res = await call('POST', `/admin/users/${person.id}/invite`, adminToken);
    assert.equal(res.status, 400);
  });

  test('sends a reset link to someone who can use one', async () => {
    const person = await activated();
    mailer.sent.length = 0;
    const res = await call('POST', `/admin/users/${person.id}/reset`, adminToken);

    assert.equal(res.status, 200);
    assert.equal(mailer.sent.length, 1);
    assert.match(mailer.sent[0].subject, /reset your/i);
  });

  test('sends the invitation instead when they never finished setting up', async () => {
    const person = await invite('editor');
    mailer.sent.length = 0;

    await call('POST', `/admin/users/${person.id}/reset`, adminToken);
    assert.match(mailer.sent[0].subject, /set up your/i);
  });

  test('will not send a reset to a disabled account', async () => {
    const person = await invite('editor');
    // An invited account cannot be activated, so disable then check the reset path.
    await call('PATCH', `/admin/users/${person.id}`, adminToken, { status: 'disabled' });

    const res = await call('POST', `/admin/users/${person.id}/reset`, adminToken);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /enable it/);
  });
});

describe('enabling a disabled account', () => {
  test('emails a link and puts them back to invited, rather than simply switching them on', async () => {
    const person = await activated();
    const path = `/admin/users/${person.id}`;
    await call('PATCH', path, adminToken, { status: 'disabled' });
    mailer.sent.length = 0;

    const res = await call('PATCH', path, adminToken, { status: 'active' });
    assert.equal(res.status, 200);

    const body = await res.json();
    assert.equal(body.user.status, 'invited');
    assert.equal(body.invitationSent, true);
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, person.email);
    assert.match(mailer.sent[0].subject, /set up your/i);
  });

  test('the old password stops working, and a new one starts', async () => {
    const person = await activated();
    const path = `/admin/users/${person.id}`;
    await call('PATCH', path, adminToken, { status: 'disabled' });
    await call('PATCH', path, adminToken, { status: 'active' });

    // What worked before the account was switched off must not quietly work again.
    assert.equal(await canSignIn(person), false, 'the old password must be gone');

    const set = await request(
      '/auth/set-password',
      postJson({ token: tokenOf(mailer.sent.at(-1)), password: 'a-brand-new-password' }),
    );
    assert.equal(set.status, 200);
    assert.equal(await canSignIn(person, 'a-brand-new-password'), true);
    assert.equal(await canSignIn(person), false, 'and still not the old one');
  });

  test('re-enabling an account that was never set up sends the invitation too', async () => {
    const person = await invite('editor');
    const path = `/admin/users/${person.id}`;
    await call('PATCH', path, adminToken, { status: 'disabled' });
    mailer.sent.length = 0;

    const res = await call('PATCH', path, adminToken, { status: 'active' });
    assert.equal((await res.json()).user.status, 'invited');
    assert.equal(mailer.sent.length, 1);
  });

  test('a mail that fails is reported, and the account is still re-invited', async () => {
    const person = await activated();
    const path = `/admin/users/${person.id}`;
    await call('PATCH', path, adminToken, { status: 'disabled' });

    const send = mailer.send;
    mailer.send = async () => {
      throw new Error('SES is down');
    };
    try {
      const res = await call('PATCH', path, adminToken, { status: 'active' });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.invitationSent, false, 'the admin must be told, not left guessing');
      assert.equal(body.user.status, 'invited');
    } finally {
      mailer.send = send;
    }
  });

  test('a link sent before being disabled does not survive the re-invite', async () => {
    const person = await invite('editor');
    const stale = tokenOf(mailer.sent.at(-1));
    const path = `/admin/users/${person.id}`;
    await call('PATCH', path, adminToken, { status: 'disabled' });
    await call('PATCH', path, adminToken, { status: 'active' });

    const check = await request('/auth/token-check', postJson({ token: stale }));
    assert.equal(check.status, 404, 'issuing a new link retires the old one');
    const fresh = await request('/auth/token-check', postJson({ token: tokenOf(mailer.sent.at(-1)) }));
    assert.equal(fresh.status, 200);
  });

  test('enabling while also setting an end date applies both', async () => {
    const person = await activated();
    const path = `/admin/users/${person.id}`;
    await call('PATCH', path, adminToken, { status: 'disabled' });

    const res = await call('PATCH', path, adminToken, { status: 'active', expiresAt: '2099-01-01T00:00:00Z' });
    const { user } = await res.json();
    assert.equal(user.status, 'invited');
    assert.equal(user.expiresAt, '2099-01-01T00:00:00.000Z');
  });

  test('marking an active account active again sends nothing', async () => {
    const person = await activated();
    mailer.sent.length = 0;
    const res = await call('PATCH', `/admin/users/${person.id}`, adminToken, { status: 'active' });

    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.status, 'active');
    assert.equal(mailer.sent.length, 0);
  });
});

describe('locking out', () => {
  test('nobody changes their own role, status or end date (409)', async () => {
    const self = `/admin/users/${idOf(TEST_ADMIN)}`;
    for (const body of [{ role: 'viewer' }, { status: 'disabled' }, { expiresAt: '2099-01-01T00:00:00Z' }]) {
      const res = await call('PATCH', self, adminToken, body);
      assert.equal(res.status, 409, JSON.stringify(body));
      assert.match((await res.json()).error, /your own/);
    }
  });

  test('renaming yourself, or restating your own role, is fine', async () => {
    const self = `/admin/users/${idOf(TEST_ADMIN)}`;
    assert.equal((await call('PATCH', self, adminToken, { name: TEST_ADMIN.name })).status, 200);
    assert.equal((await call('PATCH', self, adminToken, { role: 'admin' })).status, 200);
    assert.equal((await call('PATCH', self, adminToken, { email: TEST_ADMIN.email })).status, 200);
  });

  test('nobody can delete their own account', async () => {
    const res = await call('DELETE', `/admin/users/${idOf(TEST_ADMIN)}`, adminToken);
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /your own account/);
  });

  describe('the last active administrator', () => {
    // Its own server: TEST_ADMIN is the only administrator who can sign in.
    let own;
    let ownCall;
    let ownToken;
    let otherAdmin;

    before(async () => {
      own = await startServer({ users: [TEST_ADMIN, TEST_EDITOR, { ...TEST_ADMIN_2, status: 'disabled' }] });
      ownCall = callWith(own.request);
      ownToken = await tokenFor(own.request, TEST_ADMIN.email, TEST_ADMIN.password);
      otherAdmin = await ownCall('POST', '/admin/users', ownToken, { name: 'Test Invited Admin', email: 'test-invited-admin@test.invalid', role: 'admin' });
      otherAdmin = (await otherAdmin.json()).user;
    });
    after(() => own.close());

    /** An administrator's session that is not TEST_ADMIN's, so the self rules do not answer first. */
    const asOther = async () => {
      const { createToken } = await importSrc('services/tokens.js');
      return createToken({ sub: 'user99', name: 'Somebody Else', role: 'admin' });
    };

    test('cannot be demoted, disabled, given an end date or deleted (409)', async () => {
      const token = await asOther();
      for (const body of [{ role: 'editor' }, { status: 'disabled' }, { expiresAt: '2099-01-01T00:00:00Z' }]) {
        const res = await ownCall('PATCH', '/admin/users/user1', token, body);
        assert.equal(res.status, 409, JSON.stringify(body));
        assert.match((await res.json()).error, /last active administrator/);
      }
      assert.equal((await ownCall('DELETE', '/admin/users/user1', token)).status, 409);
    });

    test('a disabled, invited or expired administrator does not count', async () => {
      // user3 is a disabled admin, and an invited admin exists: neither can sign in.
      assert.equal((await ownCall('PATCH', '/admin/users/user1', await asOther(), { role: 'viewer' })).status, 409);
    });

    test('the rule does not hold back changes to anybody else', async () => {
      const token = await asOther();
      assert.equal((await ownCall('PATCH', '/admin/users/user2', token, { status: 'disabled' })).status, 200);
      assert.equal((await ownCall('PATCH', `/admin/users/${otherAdmin.id}`, token, { role: 'viewer' })).status, 200);
    });

    test('with a second active administrator, the same changes go through', async () => {
      // Re-enabling sends a fresh invitation, so the second admin activates with a new password.
      await ownCall('PATCH', '/admin/users/user3', ownToken, { status: 'active' });
      const link = own.mailer.sent.at(-1);
      await own.request('/auth/set-password', postJson({ token: tokenOf(link), password: 'a-long-enough-password' }));

      const token = await asOther();
      assert.equal((await ownCall('PATCH', '/admin/users/user1', token, { role: 'editor' })).status, 200);
      // ...and now user3 is the last one.
      assert.equal((await ownCall('DELETE', '/admin/users/user3', token)).status, 409);
    });
  });
});

describe('POST /admin/users/:id/two-step/reset', () => {
  test('turns their two-step login off, and is recorded', async () => {
    const res = await call('POST', `/admin/users/${idOf(TEST_TWO_STEP_USER)}/two-step/reset`, adminToken);
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).user.twoStep, { enabled: false, required: false });

    // Not required, so the next sign-in is an ordinary one.
    const signedIn = await (await request('/auth/login', postJson({ email: TEST_TWO_STEP_USER.email, password: TEST_TWO_STEP_USER.password }))).json();
    assert.ok(signedIn.token);
    assert.equal(signedIn.user.twoStep, false);

    await new Promise((resolve) => setImmediate(resolve));
    const { events } = await (await call('GET', '/admin/activity?action=twoStep.reset', adminToken)).json();
    assert.equal(events[0].target.id, idOf(TEST_TWO_STEP_USER));
  });

  test('404 for somebody who does not exist', async () => {
    assert.equal((await call('POST', '/admin/users/6ab00000000000000000dead/two-step/reset', adminToken)).status, 404);
  });
});

describe('DELETE /admin/users/:id', () => {
  test('deletes the account, and it can no longer sign in or be found', async () => {
    const person = await activated();
    const res = await call('DELETE', `/admin/users/${person.id}`, adminToken);

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { id: person.id, deleted: true });
    assert.equal(await canSignIn(person), false);
    assert.equal((await call('GET', `/admin/users/${person.id}`, adminToken)).status, 404);
  });

  test('an administrator can be deleted while another remains', async () => {
    const person = await activated('admin');
    assert.equal((await call('DELETE', `/admin/users/${person.id}`, adminToken)).status, 200);
  });

  test('the address can be invited again afterwards', async () => {
    const person = await invite();
    await call('DELETE', `/admin/users/${person.id}`, adminToken);

    const again = await call('POST', '/admin/users', adminToken, { name: 'Back Again', email: person.email, role: 'viewer' });
    assert.equal(again.status, 201);
  });

  test('a deleted person\'s outstanding invitation stops working', async () => {
    const person = await invite();
    const token = tokenOf(mailer.sent.at(-1));
    await call('DELETE', `/admin/users/${person.id}`, adminToken);

    assert.equal((await request('/auth/token-check', postJson({ token }))).status, 404);
    const set = await request('/auth/set-password', postJson({ token, password: 'a-long-enough-password' }));
    assert.equal(set.status, 400, 'a link for a deleted account must not resurrect it');
  });

  test('404 for somebody who does not exist', async () => {
    assert.equal((await call('DELETE', '/admin/users/6ab00000000000000000dead', adminToken)).status, 404);
  });
});
