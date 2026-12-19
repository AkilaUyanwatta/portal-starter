import assert from 'node:assert/strict';
import test, { after, before, beforeEach, describe } from 'node:test';
import {
  FIXTURE_USERS,
  TEST_ADMIN,
  TEST_EDITOR,
  TEST_TWO_STEP_BACKUP_CODES,
  TEST_TWO_STEP_SECRET,
  TEST_TWO_STEP_USER,
  TEST_VIEWER,
} from './fakes.js';
import { TRUSTED_ORIGIN, importSrc, postJson, startServer, tokenFor } from './setup.js';

/** Two-step login over HTTP: the sign-in path, self-service, and the policy setting. */
const { codeAt, stepAt } = await importSrc('services/totp.js');
const { verifyToken } = await importSrc('services/tokens.js');

let server;
let clock = Date.now();
const code = (secret = TEST_TWO_STEP_SECRET) => codeAt(secret, stepAt(clock));

before(async () => {
  server = await startServer({ users: FIXTURE_USERS, now: () => clock });
});
after(() => server.close());
// Every test in its own time step, so a code used by one is not "already used" in the next.
beforeEach(() => {
  clock += 30_000;
});

const send = (method, path, { token, body, origin = TRUSTED_ORIGIN } = {}) =>
  server.request(path, {
    method,
    headers: {
      ...(origin ? { origin } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
const login = async (fixture, password = fixture.password) =>
  (await server.request('/auth/login', postJson({ email: fixture.email, password }))).json();
const settle = async () => {
  await new Promise((resolve) => setImmediate(resolve));
  await server.audit.flush();
};
const lastEvent = async (action) => {
  await settle();
  return server.auditEvents.rows.filter((row) => row.action === action).at(-1);
};

let counter = 0;
/** A fresh, set-up person, as an administrator would create them. */
async function person({ role = 'viewer', twoStepRequired = false } = {}) {
  const admin = await tokenFor(server.request, TEST_ADMIN.email, TEST_ADMIN.password);
  const email = `test-two-step-${++counter}@test.invalid`;
  await send('POST', '/admin/users', { token: admin, body: { name: `Test Two Step ${counter}`, email, role, twoStepRequired } });
  const link = server.mailer.sent.at(-1).text.match(/https?:\S+/)[0];
  const password = 'a-long-enough-password';
  const set = await (await server.request('/auth/set-password', postJson({ token: new URL(link).searchParams.get('token'), password }))).json();
  return { email, password, set };
}

describe('signing in with two-step on', () => {
  test('verify: a current code gives a session, recorded as a sign-in', async () => {
    const { twoStep, challenge } = await login(TEST_TWO_STEP_USER);
    assert.equal(twoStep, 'verify');

    const res = await send('POST', '/auth/two-step/verify', { body: { challenge, code: code() } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ['endsIn', 'expiresIn', 'token', 'user']);
    assert.deepEqual(body.user, { id: 'user8', name: TEST_TWO_STEP_USER.name, role: 'editor', twoStep: true });
    assert.equal(verifyToken(body.token).role, 'editor');

    const event = await lastEvent('auth.signin');
    assert.deepEqual([event.actor.id, event.meta], ['user8', { twoStep: true }]);
  });

  test('verify: a backup code works, once', async () => {
    const backup = TEST_TWO_STEP_BACKUP_CODES[9];
    const first = await send('POST', '/auth/two-step/verify', { body: { challenge: (await login(TEST_TWO_STEP_USER)).challenge, code: backup } });
    assert.equal(first.status, 200);
    const again = await send('POST', '/auth/two-step/verify', { body: { challenge: (await login(TEST_TWO_STEP_USER)).challenge, code: backup } });
    assert.equal(again.status, 400);
  });

  test('verify: 400 { error: "invalid code" }, recorded without the code', async () => {
    const { challenge } = await login(TEST_TWO_STEP_USER);
    const res = await send('POST', '/auth/two-step/verify', { body: { challenge, code: '012345' } });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'invalid code' });

    const event = await lastEvent('twoStep.verify.failed');
    assert.equal(event.actor.id, 'user8');
    assert.equal(event.outcome, 'denied');
    assert.ok(!JSON.stringify(event).includes('012345'));
  });

  test('verify: after 5 wrong codes, 401 (sign in again)', async () => {
    const { challenge } = await login(TEST_TWO_STEP_USER);
    for (let n = 0; n < 5; n += 1) assert.equal((await send('POST', '/auth/two-step/verify', { body: { challenge, code: '000000' } })).status, 400);
    const res = await send('POST', '/auth/two-step/verify', { body: { challenge, code: code() } });
    assert.equal(res.status, 401);
  });

  test('verify: 401 for a session token, or no challenge at all', async () => {
    const session = await tokenFor(server.request, TEST_EDITOR.email, TEST_EDITOR.password);
    assert.equal((await send('POST', '/auth/two-step/verify', { body: { challenge: session, code: code() } })).status, 401);
    assert.equal((await send('POST', '/auth/two-step/verify', { body: { code: code() } })).status, 401);
  });

  test('verify: 403 from an untrusted origin', async () => {
    const { challenge } = await login(TEST_TWO_STEP_USER);
    assert.equal((await send('POST', '/auth/two-step/verify', { body: { challenge, code: code() }, origin: 'https://evil.example' })).status, 403);
  });

  test('a challenge opens nothing else', async () => {
    const { challenge } = await login(TEST_TWO_STEP_USER);
    assert.equal((await send('GET', '/auth/two-step', { token: challenge })).status, 401);
    assert.equal((await send('GET', '/admin/users', { token: challenge })).status, 401);
    assert.equal((await send('POST', '/auth/refresh', { token: challenge })).status, 401);
  });
});

describe('signing in when two-step is required and not set up', () => {
  test('setup, then activate: a session and the backup codes, shown once', async () => {
    const { set } = await person({ twoStepRequired: true });
    assert.equal(set.twoStep, 'setup');

    const setup = await send('POST', '/auth/two-step/setup', { body: { challenge: set.challenge } });
    assert.equal(setup.status, 200);
    const { secret, otpauthUrl } = await setup.json();
    assert.match(otpauthUrl, /^otpauth:\/\/totp\/Test%20Portal:test-two-step-\d+%40test\.invalid\?secret=[A-Z2-7]+&issuer=Test%20Portal&period=30&digits=6&algorithm=SHA1$/);

    const wrong = await send('POST', '/auth/two-step/activate', { body: { challenge: set.challenge, code: '000000' } });
    assert.equal(wrong.status, 400);

    const res = await send('POST', '/auth/two-step/activate', { body: { challenge: set.challenge, code: code(secret) } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ['backupCodes', 'endsIn', 'expiresIn', 'token', 'user']);
    assert.equal(body.user.twoStep, true);
    assert.equal(body.backupCodes.length, 10);
    assert.ok((await lastEvent('twoStep.enabled')));

    // From now on, signing in asks for a code.
    const again = await send('POST', '/auth/two-step/activate', { body: { challenge: set.challenge, code: code(secret) } });
    assert.equal(again.status, 409);
  });

  test('the `all` policy requires everyone, at their next sign-in', async () => {
    const admin = await tokenFor(server.request, TEST_ADMIN.email, TEST_ADMIN.password);
    await send('PUT', '/admin/settings/two-step', { token: admin, body: { policy: 'all' } });
    try {
      assert.equal((await login(TEST_VIEWER)).twoStep, 'setup');
    } finally {
      await send('PUT', '/admin/settings/two-step', { token: admin, body: { policy: 'selected' } });
    }
    assert.ok((await login(TEST_VIEWER)).token);
  });

  test('setup: 401 for a bad challenge', async () => {
    assert.equal((await send('POST', '/auth/two-step/setup', { body: { challenge: 'garbage' } })).status, 401);
  });
});

describe('self-service', () => {
  test('GET /auth/two-step: 200 { enabled, required, backupCodesLeft }; 401 signed out', async () => {
    const token = await tokenFor(server.request, TEST_EDITOR.email, TEST_EDITOR.password);
    const res = await send('GET', '/auth/two-step', { token });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { enabled: false, required: false, backupCodesLeft: 0 });
    assert.equal((await send('GET', '/auth/two-step')).status, 401);
  });

  test('turning it on, renewing the codes, turning it off', async () => {
    const someone = await person();
    const token = someone.set.token;

    const { secret } = await (await send('POST', '/auth/two-step/setup', { token })).json();
    const on = await send('POST', '/auth/two-step/activate', { token, body: { code: code(secret) } });
    assert.equal(on.status, 200);
    const onBody = await on.json();
    assert.deepEqual(Object.keys(onBody), ['backupCodes'], 'self-service: no new session');
    const { backupCodes } = onBody;
    assert.equal(backupCodes.length, 10);
    assert.deepEqual(await (await send('GET', '/auth/two-step', { token })).json(), { enabled: true, required: false, backupCodesLeft: 10 });

    assert.equal((await send('POST', '/auth/two-step/backup-codes', { token, body: { code: '000000' } })).status, 400);
    const renewed = await send('POST', '/auth/two-step/backup-codes', { token, body: { code: backupCodes[0] } });
    assert.equal(renewed.status, 200);
    const fresh = (await renewed.json()).backupCodes;
    assert.equal(fresh.length, 10);

    assert.equal((await send('DELETE', '/auth/two-step', { token, body: { code: '000000' } })).status, 400);
    const off = await send('DELETE', '/auth/two-step', { token, body: { code: fresh[0] } });
    assert.equal(off.status, 200);
    assert.deepEqual(await off.json(), { enabled: false });
    assert.ok(await lastEvent('twoStep.disabled'));

    assert.equal((await send('DELETE', '/auth/two-step', { token, body: { code: fresh[1] } })).status, 409);
    assert.equal((await send('POST', '/auth/two-step/backup-codes', { token, body: { code: fresh[1] } })).status, 409);
  });

  test('DELETE: 403 when required', async () => {
    const { set } = await person({ twoStepRequired: true });
    const { secret } = await (await send('POST', '/auth/two-step/setup', { body: { challenge: set.challenge } })).json();
    const { token } = await (await send('POST', '/auth/two-step/activate', { body: { challenge: set.challenge, code: code(secret) } })).json();
    const res = await send('DELETE', '/auth/two-step', { token, body: { code: '000000' } });
    assert.equal(res.status, 403);
  });

  test('setup with a session: 401 signed out; 409 already on', async () => {
    assert.equal((await send('POST', '/auth/two-step/setup')).status, 401);
    const { challenge } = await login(TEST_TWO_STEP_USER);
    const { token } = await (await send('POST', '/auth/two-step/verify', { body: { challenge, code: code() } })).json();
    assert.equal((await send('POST', '/auth/two-step/setup', { token })).status, 409);
  });

  test('a write from an untrusted origin is refused', async () => {
    const token = await tokenFor(server.request, TEST_EDITOR.email, TEST_EDITOR.password);
    assert.equal((await send('DELETE', '/auth/two-step', { token, body: { code: '1' }, origin: 'https://evil.example' })).status, 403);
  });
});

describe('/admin/settings/two-step', () => {
  test('GET { policy } (selected by default); PUT sets it, recorded; 400 anything else', async () => {
    const token = await tokenFor(server.request, TEST_ADMIN.email, TEST_ADMIN.password);
    const read = await send('GET', '/admin/settings/two-step', { token });
    assert.equal(read.status, 200);
    assert.equal(read.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await read.json(), { policy: 'selected' });

    const put = await send('PUT', '/admin/settings/two-step', { token, body: { policy: 'all' } });
    assert.deepEqual([put.status, await put.json()], [200, { policy: 'all' }]);
    assert.deepEqual((await lastEvent('twoStep.policy.updated')).meta, { policy: 'all' });
    assert.deepEqual(await (await send('GET', '/admin/settings/two-step', { token })).json(), { policy: 'all' });

    assert.equal((await send('PUT', '/admin/settings/two-step', { token, body: { policy: 'some' } })).status, 400);
    await send('PUT', '/admin/settings/two-step', { token, body: { policy: 'selected' } });
  });

  test('401 signed out; 403 an editor or viewer', async () => {
    assert.equal((await send('GET', '/admin/settings/two-step')).status, 401);
    for (const fixture of [TEST_EDITOR, TEST_VIEWER]) {
      const token = await tokenFor(server.request, fixture.email, fixture.password);
      assert.equal((await send('GET', '/admin/settings/two-step', { token })).status, 403);
      assert.equal((await send('PUT', '/admin/settings/two-step', { token, body: { policy: 'all' } })).status, 403);
    }
  });
});

describe('rate limiting', () => {
  test('verify is held to the sign-in budget: 429 past it', async () => {
    const own = await startServer({ users: FIXTURE_USERS, rateLimits: { twoStep: { windowMs: 60_000, max: 2 } } });
    try {
      const { challenge } = await (await own.request('/auth/login', postJson({ email: TEST_TWO_STEP_USER.email, password: TEST_TWO_STEP_USER.password }))).json();
      const verify = () => own.request('/auth/two-step/verify', postJson({ challenge, code: '000000' }));
      assert.equal((await verify()).status, 400);
      assert.equal((await verify()).status, 400);
      const limited = await verify();
      assert.equal(limited.status, 429);
      assert.ok(limited.headers.get('retry-after'));
    } finally {
      await own.close();
    }
  });
});
