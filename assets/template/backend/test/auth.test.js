import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import {
  FIXTURE_USERS,
  TEST_ADMIN,
  TEST_DISABLED_USER,
  TEST_EXPIRED_USER,
  TEST_EDITOR,
  TEST_TWO_STEP_USER,
} from './fakes.js';
import { TEST_IDLE_SECONDS, TEST_MAX_SECONDS, importSrc, postJson, startServer, tokenFor } from './setup.js';

const { createToken, verifyToken } = await importSrc('services/tokens.js');

let request;
let close;
let repositories;

before(async () => {
  ({ request, close, repositories } = await startServer({ users: FIXTURE_USERS }));
});

after(() => close());

const login = (body) => request('/auth/login', postJson(body));

describe('POST /auth/login', () => {
  test('returns a token, its lifetime and the user for valid credentials', async () => {
    const res = await login({ email: TEST_EDITOR.email, password: TEST_EDITOR.password });
    assert.equal(res.status, 200);

    const body = await res.json();
    assert.equal(body.expiresIn, TEST_IDLE_SECONDS);
    assert.equal(body.endsIn, TEST_MAX_SECONDS);
    assert.equal(typeof body.token, 'string');
    assert.deepEqual(body.user, { id: 'user3', name: TEST_EDITOR.name, role: 'editor', twoStep: false });
    assert.deepEqual(Object.keys(body).sort(), ['endsIn', 'expiresIn', 'token', 'user']);
    assert.deepEqual(
      (({ sub, name, role, purpose }) => ({ sub, name, role, purpose }))(verifyToken(body.token)),
      { sub: 'user3', name: TEST_EDITOR.name, role: 'editor', purpose: 'session' },
    );
  });

  test('two-step on: no session yet, a verify challenge that is not a session token', async () => {
    const res = await login({ email: TEST_TWO_STEP_USER.email, password: TEST_TWO_STEP_USER.password });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ['challenge', 'twoStep']);
    assert.equal(body.twoStep, 'verify');
    assert.equal(verifyToken(body.challenge), null, 'a challenge is not a session');
    const me = await request('/auth/me', { headers: { authorization: `Bearer ${body.challenge}` } });
    assert.equal(me.status, 401);
  });

  test('never returns the password hash or the identities', async () => {
    const res = await login({ email: TEST_EDITOR.email, password: TEST_EDITOR.password });
    const body = JSON.stringify(await res.json());
    assert.ok(!body.includes('passwordHash'), 'response leaked a password hash');
    assert.ok(!body.includes('identities'), 'response leaked identities');
  });

  test('carries an administrator\'s role', async () => {
    const res = await login({ email: TEST_ADMIN.email, password: TEST_ADMIN.password });
    assert.equal((await res.json()).user.role, 'admin');
  });

  test('accepts an address in a different case', async () => {
    const res = await login({
      email: TEST_EDITOR.email.toUpperCase(),
      password: TEST_EDITOR.password,
    });
    assert.equal(res.status, 200);
  });

  test('rejects a wrong password', async () => {
    const res = await login({ email: TEST_EDITOR.email, password: 'wrong' });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'invalid credentials' });
  });

  test('rejects a password of the same length as the real one', async () => {
    const res = await login({
      email: TEST_EDITOR.email,
      password: 'x'.repeat(TEST_EDITOR.password.length),
    });
    assert.equal(res.status, 401);
  });

  test('rejects an unknown address with the same error as a wrong password', async () => {
    const res = await login({ email: 'test-nobody@test.invalid', password: TEST_EDITOR.password });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'invalid credentials' });
  });

  test('rejects a disabled account holding the right password', async () => {
    const res = await login({ email: TEST_DISABLED_USER.email, password: TEST_DISABLED_USER.password });
    assert.equal(res.status, 401);
  });

  test('rejects missing or non-string fields with 400', async () => {
    const bodies = [
      {},
      { email: TEST_EDITOR.email },
      { password: TEST_EDITOR.password },
      { email: TEST_EDITOR.email, password: 123 },
      { email: null, password: TEST_EDITOR.password },
      // An object where a string belongs is how query operators get injected.
      { email: { $ne: null }, password: { $ne: null } },
    ];

    for (const body of bodies) {
      const res = await login(body);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body)}`);
      assert.deepEqual(await res.json(), { error: 'email and password are required' });
    }
  });

  test('rejects a request with no body at all', async () => {
    const res = await request('/auth/login', { method: 'POST' });
    assert.equal(res.status, 400);
  });
});

describe('GET /auth/me', () => {
  test('returns the caller and their role', async () => {
    const token = await tokenFor(request, TEST_EDITOR.email, TEST_EDITOR.password);
    const res = await request('/auth/me', { headers: { authorization: `Bearer ${token}` } });

    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).user, { id: 'user3', name: TEST_EDITOR.name, role: 'editor' });
  });

  test('rejects requests without an Authorization header', async () => {
    const res = await request('/auth/me');
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'unauthorized' });
  });

  test('rejects a non-Bearer scheme carrying a valid token', async () => {
    const token = await tokenFor(request, TEST_ADMIN.email, TEST_ADMIN.password);
    const res = await request('/auth/me', { headers: { authorization: `Basic ${token}` } });
    assert.equal(res.status, 401);
  });

  test('rejects a bare token with no scheme', async () => {
    const token = await tokenFor(request, TEST_ADMIN.email, TEST_ADMIN.password);
    const res = await request('/auth/me', { headers: { authorization: token } });
    assert.equal(res.status, 401);
  });

  test('rejects a tampered token', async () => {
    const token = await tokenFor(request, TEST_ADMIN.email, TEST_ADMIN.password);
    const [payload, signature] = token.split('.');
    const flipped = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
    const res = await request('/auth/me', {
      headers: { authorization: `Bearer ${payload}.${flipped}` },
    });
    assert.equal(res.status, 401);
  });

  test('rejects a garbage token', async () => {
    const res = await request('/auth/me', { headers: { authorization: 'Bearer garbage' } });
    assert.equal(res.status, 401);
  });
});

describe('POST /auth/refresh', () => {
  const refresh = (token) => request('/auth/refresh', postJson({}, token));
  const idOf = async (email) => (await repositories.users.findByIdentity({ provider: 'email', subject: email })).id;

  test('trades a valid token for a fresh one that keeps the session end', async () => {
    const token = await tokenFor(request, TEST_EDITOR.email, TEST_EDITOR.password);
    const res = await refresh(token);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');

    const body = await res.json();
    assert.equal(body.expiresIn, TEST_IDLE_SECONDS);
    assert.equal(body.user.name, TEST_EDITOR.name);
    assert.equal(verifyToken(body.token).max, verifyToken(token).max);
  });

  test('never renews past the session end: near it, the token lasts only until then', async () => {
    const id = await idOf(TEST_EDITOR.email);
    const endsAt = Math.floor(Date.now() / 1000) + 20;
    const res = await refresh(createToken({ sub: id, name: 'x', role: 'editor' }, { endsAt }));
    assert.equal(res.status, 200);

    const body = await res.json();
    assert.ok(body.expiresIn <= 20 && body.expiresIn >= 19, String(body.expiresIn));
    assert.equal(body.endsIn, body.expiresIn);
    assert.equal(verifyToken(body.token).max, endsAt);
  });

  test('carries a role changed since sign-in into the new token, and answers the session shape', async () => {
    const id = await idOf(TEST_EDITOR.email);
    const stale = createToken({ sub: id, name: 'Old Name', role: 'viewer' });
    const body = await (await refresh(stale)).json();
    assert.equal(verifyToken(body.token).name, TEST_EDITOR.name);
    assert.equal(verifyToken(body.token).role, 'editor');
    assert.deepEqual(body.user, { id, name: TEST_EDITOR.name, role: 'editor', twoStep: false });
  });

  test('401 for a two-step challenge in place of a session', async () => {
    const { challenge } = await (await login({ email: TEST_TWO_STEP_USER.email, password: TEST_TWO_STEP_USER.password })).json();
    assert.equal((await refresh(challenge)).status, 401);
  });

  test('401 for an account disabled since sign-in', async () => {
    const id = await idOf(TEST_DISABLED_USER.email);
    const res = await refresh(createToken({ sub: id, name: 'x', role: 'editor' }));
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'unauthorized' });
  });

  test('401 for an account past its end date', async () => {
    const id = await idOf(TEST_EXPIRED_USER.email);
    assert.equal((await refresh(createToken({ sub: id, name: 'x', role: 'editor' }))).status, 401);
  });

  test('401 for an account that no longer exists', async () => {
    assert.equal((await refresh(createToken({ sub: 'nobody', name: 'x', role: 'editor' }))).status, 401);
  });

  test('401 with no token, or one whose session has ended', async () => {
    assert.equal((await refresh()).status, 401);
    const id = await idOf(TEST_EDITOR.email);
    const ended = createToken({ sub: id, name: 'x', role: 'editor' }, { endsAt: Math.floor(Date.now() / 1000) - 1 });
    assert.equal((await refresh(ended)).status, 401);
  });
});
