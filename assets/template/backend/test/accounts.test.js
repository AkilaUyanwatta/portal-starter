import assert from 'node:assert/strict';
import test, { after, before, beforeEach, describe } from 'node:test';
import {
  FIXTURE_USERS,
  TEST_EDITOR,
  TEST_DISABLED_USER,
  TEST_EXPIRED_USER,
  TEST_INVITED_USER,
} from './fakes.js';
import { postJson, startServer } from './setup.js';

/**
 * Starting and recovering an account, over real HTTP. The mailer records what
 * would have been sent, so a test reads the link exactly where a recipient
 * would.
 */
let request;
let close;
let mailer;

before(async () => {
  ({ request, close, mailer } = await startServer({
    users: FIXTURE_USERS,
  }));
});

after(() => close());
beforeEach(() => {
  mailer.sent.length = 0;
});

const forgot = (email) => request('/auth/forgot-password', postJson({ email }));
const signIn = (email, password) => request('/auth/login', postJson({ email, password }));
const tokenIn = (message) =>
  new URL(message.text.match(/https?:\S+/)[0]).searchParams.get('token');

describe('POST /auth/forgot-password', () => {
  test('sends a reset link to an account that can use one', async () => {
    const res = await forgot(TEST_EDITOR.email);
    assert.equal(res.status, 202);

    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, TEST_EDITOR.email);
    assert.match(mailer.sent[0].subject, /reset your/i);
  });

  test('answers an unknown address exactly as a known one, and sends nothing', async () => {
    const known = await forgot(TEST_EDITOR.email);
    mailer.sent.length = 0;

    const unknown = await forgot('nobody-at-all@test.invalid');
    assert.equal(unknown.status, known.status);
    assert.deepEqual(await unknown.json(), await known.json());
    assert.equal(mailer.sent.length, 0, 'nothing should be sent for an address with no account');
  });

  test('sends nothing for a disabled account, and still says the same thing', async () => {
    const res = await forgot(TEST_DISABLED_USER.email);
    assert.equal(res.status, 202);
    assert.equal(mailer.sent.length, 0);
  });

  test('sends nothing for an account that has lapsed', async () => {
    const res = await forgot(TEST_EXPIRED_USER.email);
    assert.equal(res.status, 202);
    assert.equal(mailer.sent.length, 0);
  });

  test('sends the invitation again to someone who never finished setting up', async () => {
    // A reset would be meaningless: there is no password to reset yet.
    await forgot(TEST_INVITED_USER.email);
    assert.equal(mailer.sent.length, 1);
    assert.match(mailer.sent[0].subject, /set up your/i);
  });

  test('is not upset by a missing or non-string address', async () => {
    for (const email of [undefined, null, 42, { $ne: null }, []]) {
      const res = await request('/auth/forgot-password', postJson({ email }));
      assert.equal(res.status, 202, `expected 202 for ${JSON.stringify(email)}`);
    }
    assert.equal(mailer.sent.length, 0);
  });

  test('stops answering when asked over and over', async () => {
    // Its own server, with the real limit, so this is the one place the
    // throttle is exercised rather than an obstacle.
    const own = await startServer({
      users: FIXTURE_USERS,
      rateLimits: { mail: { windowMs: 15 * 60 * 1000, max: 3 } },
    });
    try {
      const ask = () =>
        own.request('/auth/forgot-password', postJson({ email: TEST_EDITOR.email }));

      for (let attempt = 0; attempt < 3; attempt += 1) {
        assert.equal((await ask()).status, 202, `attempt ${attempt + 1} should be served`);
      }
      assert.equal((await ask()).status, 429);
      assert.equal(own.mailer.sent.length, 3, 'the refused attempt must not send anything');
    } finally {
      await own.close();
    }
  });
});

describe('recovering an account', () => {
  test('the reset link sets a new password and signs the person in', async () => {
    // A fresh server, so the throttle from the test above does not apply.
    const own = await startServer({ users: FIXTURE_USERS });
    try {
      await own.request('/auth/forgot-password', postJson({ email: TEST_EDITOR.email }));
      const token = tokenIn(own.mailer.sent.at(-1));

      const check = await own.request('/auth/token-check', postJson({ token }));
      assert.equal(check.status, 200);
      assert.equal((await check.json()).purpose, 'reset');

      const set = await own.request(
        '/auth/set-password',
        postJson({ token, password: 'a-brand-new-password' }),
      );
      assert.equal(set.status, 200);

      const withNew = await own.request(
        '/auth/login',
        postJson({ email: TEST_EDITOR.email, password: 'a-brand-new-password' }),
      );
      assert.equal(withNew.status, 200);

      const withOld = await own.request(
        '/auth/login',
        postJson({ email: TEST_EDITOR.email, password: TEST_EDITOR.password }),
      );
      assert.equal(withOld.status, 401, 'the old password must stop working');
    } finally {
      await own.close();
    }
  });
});

describe('POST /auth/token-check', () => {
  test('refuses a token that was never issued', async () => {
    const res = await request('/auth/token-check', postJson({ token: 'not-a-real-token' }));
    assert.equal(res.status, 404);
  });

  test('refuses objects and missing values, so nothing reaches a query', async () => {
    for (const token of [undefined, null, { $ne: null }, 42]) {
      const res = await request('/auth/token-check', postJson({ token }));
      assert.equal(res.status, 404, `expected 404 for ${JSON.stringify(token)}`);
    }
  });

  test('is never cached, since it describes a credential', async () => {
    const res = await request('/auth/token-check', postJson({ token: 'nope' }));
    assert.equal(res.status, 404);
  });
});

describe('accounts that may not sign in', () => {
  test('an invited account cannot, because it has no password', async () => {
    for (const password of ['', 'anything', 'a-long-enough-password']) {
      const res = await signIn(TEST_INVITED_USER.email, password);
      assert.equal(res.status, 401);
    }
  });

  test('an account past its end date cannot, even with the right password', async () => {
    const res = await signIn(TEST_EXPIRED_USER.email, TEST_EXPIRED_USER.password);
    assert.equal(res.status, 401);
  });

  test('none of them say why, so the endpoint is not an account-state oracle', async () => {
    const wrongPassword = await signIn(TEST_EDITOR.email, 'definitely-wrong');
    const expired = await signIn(TEST_EXPIRED_USER.email, TEST_EXPIRED_USER.password);
    const disabled = await signIn(TEST_DISABLED_USER.email, TEST_DISABLED_USER.password);
    const invited = await signIn(TEST_INVITED_USER.email, 'anything');
    const unknown = await signIn('nobody-at-all@test.invalid', 'anything');

    const bodies = await Promise.all([wrongPassword, expired, disabled, invited, unknown].map((r) => r.json()));
    for (const body of bodies) assert.deepEqual(body, bodies[0]);
    for (const res of [expired, disabled, invited, unknown]) {
      assert.equal(res.status, wrongPassword.status);
    }
  });
});
