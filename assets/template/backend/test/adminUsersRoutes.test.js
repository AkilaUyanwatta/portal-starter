import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { FIXTURE_USERS, TEST_ADMIN, TEST_EDITOR, TEST_VIEWER } from './fakes.js';
import { postJson, startServer, tokenFor } from './setup.js';

/** Inviting staff: POST /admin/users, and the invitation it sends, end to end. */
let request;
let close;
let mailer;
let repositories;
let adminToken;
let editorToken;
let viewerToken;

before(async () => {
  ({ request, close, mailer, repositories } = await startServer({ users: FIXTURE_USERS }));
  adminToken = await tokenFor(request, TEST_ADMIN.email, TEST_ADMIN.password);
  editorToken = await tokenFor(request, TEST_EDITOR.email, TEST_EDITOR.password);
  viewerToken = await tokenFor(request, TEST_VIEWER.email, TEST_VIEWER.password);
});

after(() => close());

let counter = 0;
const newUser = (overrides = {}) => ({
  name: 'New Editor',
  email: `test-new${++counter}@test.invalid`,
  // No password: an administrator never sets one. The person chooses their own
  // from the link they are sent.
  role: 'editor',
  ...overrides,
});

const create = (body, token) => request('/admin/users', postJson(body, token));

/** The most recent message, as the recipient would have received it. */
const lastEmail = () => mailer.sent.at(-1);
const linkIn = (message) => message.text.match(/https?:\S+/)[0];
const tokenIn = (message) => new URL(linkIn(message)).searchParams.get('token');

describe('POST /admin/users', () => {
  test('201 { user, invitationSent }: the row the users page shows', async () => {
    const body = newUser({ role: 'viewer' });
    const res = await create(body, adminToken);
    assert.equal(res.status, 201);

    const { user, invitationSent } = await res.json();
    assert.equal(invitationSent, true);
    assert.deepEqual(user, {
      id: user.id,
      name: 'New Editor',
      email: body.email,
      status: 'invited',
      expiresAt: null,
      role: 'viewer',
      twoStep: { enabled: false, required: false },
    });
  });

  test('takes an end date and twoStepRequired', async () => {
    const res = await create(newUser({ expiresAt: '2099-01-01T00:00:00Z', twoStepRequired: true }), adminToken);
    const { user } = await res.json();
    assert.equal(user.expiresAt, '2099-01-01T00:00:00.000Z');
    assert.deepEqual(user.twoStep, { enabled: false, required: true });
  });

  test('403 for an editor or a viewer; 401 anonymous, before any validation', async () => {
    assert.equal((await create(newUser(), editorToken)).status, 403);
    assert.equal((await create(newUser(), viewerToken)).status, 403);
    assert.equal((await create({})).status, 401);
  });

  test('409 for an address that already has an account', async () => {
    const res = await create(newUser({ email: TEST_VIEWER.email }), adminToken);
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, new RegExp(TEST_VIEWER.email));
  });

  test('400 for a missing, unknown or old-style role', async () => {
    for (const role of [undefined, 'recruiter', 'owner', { $ne: null }]) {
      const res = await create(newUser({ role }), adminToken);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(role)}`);
      assert.match((await res.json()).error, /role must be one of admin, editor, viewer/);
    }
  });

  test('400 for a bad end date or twoStepRequired', async () => {
    assert.equal((await create(newUser({ expiresAt: 'soon' }), adminToken)).status, 400);
    assert.equal((await create(newUser({ twoStepRequired: 'yes' }), adminToken)).status, 400);
  });

  test('400 for a missing name or address, or an address that is not one', async () => {
    assert.equal((await create(newUser({ name: '' }), adminToken)).status, 400);
    assert.equal((await create(newUser({ email: undefined }), adminToken)).status, 400);
    const res = await create(newUser({ email: 'not-an-address' }), adminToken);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /valid address/);
  });

  test('rejects objects where strings belong, so no query operator gets through', async () => {
    for (const body of [newUser({ email: { $ne: null } }), newUser({ name: { $gt: '' } })]) {
      assert.equal((await create(body, adminToken)).status, 400, `expected 400 for ${JSON.stringify(body)}`);
    }
  });

  test('ignores a password, and any field it does not know, if sent anyway', async () => {
    const body = newUser({ password: 'a-long-enough-password', twoStep: { enabled: true }, status: 'active' });
    const res = await create(body, adminToken);
    assert.equal(res.status, 201);
    const { user } = await res.json();
    assert.equal(user.status, 'invited');
    assert.equal(user.twoStep.enabled, false);

    const signIn = await request('/auth/login', postJson({ email: body.email, password: 'a-long-enough-password' }));
    assert.equal(signIn.status, 401);
  });

  test('stores the role, so the person signs in with it', async () => {
    const body = newUser({ role: 'admin' });
    const { user } = await (await create(body, adminToken)).json();
    assert.equal((await repositories.users.findById(user.id)).role, 'admin');
  });

  test('sends the new person a link to choose a password', async () => {
    const body = newUser();
    await create(body, adminToken);

    const message = lastEmail();
    assert.equal(message.to, body.email);
    assert.match(message.subject, /set up your/i);
    assert.match(linkIn(message), /^https:\/\/portal\.test\/set-password\?token=/);
  });

  test('the whole invitation, end to end', async () => {
    const body = newUser();
    await create(body, adminToken);
    const token = tokenIn(lastEmail());

    // The page asks whether the link is still good before showing a form.
    const check = await request('/auth/token-check', postJson({ token }));
    assert.equal(check.status, 200);
    assert.deepEqual(await check.json(), { purpose: 'invite', name: 'New Editor' });

    // Choosing a password activates the account and signs them in.
    const set = await request('/auth/set-password', postJson({ token, password: 'a-long-enough-password' }));
    assert.equal(set.status, 200);
    const activated = await set.json();
    assert.ok(activated.token);
    assert.deepEqual(activated.user, { id: activated.user.id, name: 'New Editor', role: 'editor', twoStep: false });

    // And from then on it is an ordinary account.
    const signIn = await request('/auth/login', postJson({ email: body.email, password: 'a-long-enough-password' }));
    assert.equal(signIn.status, 200);

    // The link is spent.
    const again = await request('/auth/set-password', postJson({ token, password: 'another-long-password' }));
    assert.equal(again.status, 400);
  });

  test('someone invited with two-step required sets it up before they get a session', async () => {
    await create(newUser({ twoStepRequired: true }), adminToken);
    const set = await request('/auth/set-password', postJson({ token: tokenIn(lastEmail()), password: 'a-long-enough-password' }));
    assert.equal(set.status, 200);
    const body = await set.json();
    assert.equal(body.twoStep, 'setup');
    assert.equal(typeof body.challenge, 'string');
    assert.equal(body.token, undefined, 'no session yet');
  });

  test('a password that is too short does not burn the invitation', async () => {
    // Typing a weak password is a slip, not an attack. Spending the link on it
    // would make the person ask an administrator for a whole new invitation.
    await create(newUser(), adminToken);
    const token = tokenIn(lastEmail());

    const short = await request('/auth/set-password', postJson({ token, password: 'short' }));
    assert.equal(short.status, 400);
    assert.match((await short.json()).error, /at least 10 characters/);

    const retry = await request('/auth/set-password', postJson({ token, password: 'a-long-enough-password' }));
    assert.equal(retry.status, 200, 'the link should still work after a rejected password');
  });
});
