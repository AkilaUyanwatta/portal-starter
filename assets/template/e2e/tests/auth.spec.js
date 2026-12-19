import { createHmac } from 'node:crypto';
import {
  AUTH_KEY,
  TEST_ADMIN,
  TEST_DISABLED_USER,
  TEST_EXPIRED_USER,
  TEST_INVITED_USER,
  TEST_TWO_STEP_USER,
  expect,
  signInThroughForm,
  test,
} from '../support/fixtures.js';
import { RESET, latestMail, mailTo } from '../support/mailbox.js';
import { uniqueEmail } from '../support/api.js';
import { AUTH_SECRET } from '../support/env.js';

/**
 * Signing in, out, and recovering a password — through the real form.
 *
 * This file and two-step.spec.js are the only ones that type credentials into
 * the sign-in page. Every other test puts a session in place, or it would be a
 * login test too.
 */

test.describe('the admin area', () => {
  test('sends a visitor who is not signed in to the sign-in page', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login$/);
  });

  for (const path of [
    '/admin/users', '/admin/user', '/admin/activity', '/admin/global-images', '/admin/notices', '/admin/analytics',
    '/admin/account', '/admin/two-step',
  ]) {
    test(`${path} does the same`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login$/);
    });
  }
});

test.describe('signing in and out', () => {
  test('a valid sign-in lands on the dashboard and shows who you are', async ({ page }) => {
    await signInThroughForm(page, TEST_ADMIN.email, TEST_ADMIN.password);

    await expect(page).toHaveURL('/admin');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Welcome, ${TEST_ADMIN.name}`);
    await page.locator('[data-account-toggle]').click();
    await expect(page.locator('[data-account-name]')).toHaveText(TEST_ADMIN.name);
    // The staff pages have their own shell: no public header or footer.
    await expect(page.locator('#auth-signed-in, #auth-signed-out')).toHaveCount(0);
  });

  test('the browser keeps the session as the API gave it, and it survives a reload', async ({ page }) => {
    await signInThroughForm(page, TEST_ADMIN.email, TEST_ADMIN.password);
    // Wait for the sign-in to finish and navigate: reloading during it aborts it.
    await expect(page).toHaveURL('/admin');

    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), AUTH_KEY);
    expect(Object.keys(stored).sort()).toEqual(['endsAt', 'expiresAt', 'issuedAt', 'token', 'user']);
    expect(stored.user).toEqual({ id: expect.any(String), name: TEST_ADMIN.name, role: 'admin', twoStep: false });

    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Welcome, ${TEST_ADMIN.name}`);
  });

  test('signing out from the account menu ends it, and the admin area is closed again', async ({ page }) => {
    await signInThroughForm(page, TEST_ADMIN.email, TEST_ADMIN.password);
    await expect(page).toHaveURL('/admin');
    await page.locator('[data-account-toggle]').click();
    await page.locator('[data-sign-out]').click();

    await expect(page).toHaveURL(/\/login$/);
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_KEY)).toBeNull();
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('a wrong password is refused, and says so without saying which half was wrong', async ({ page }) => {
    await signInThroughForm(page, TEST_ADMIN.email, 'definitely-not-the-password');

    await expect(page.locator('#login-error')).toHaveText('invalid credentials');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('an address with no account is refused in exactly the same words', async ({ page }) => {
    await signInThroughForm(page, 'nobody-at-all@test.invalid', 'whatever-it-is-123');
    await expect(page.locator('#login-error')).toHaveText('invalid credentials');
  });

  // Four different reasons, one answer: the form is not an account-state oracle.
  for (const [why, account] of [
    ['disabled', TEST_DISABLED_USER],
    ['expired', TEST_EXPIRED_USER],
    ['invited but not yet set up', { ...TEST_INVITED_USER, password: 'anything-at-all-123' }],
  ]) {
    test(`an account that is ${why} is refused with the same message`, async ({ page }) => {
      await signInThroughForm(page, account.email, account.password);
      await expect(page.locator('#login-error')).toHaveText('invalid credentials');
    });
  }

  test('the error clears when you try again', async ({ page }) => {
    await signInThroughForm(page, TEST_ADMIN.email, 'wrong-password-1');
    await expect(page.locator('#login-error')).toBeVisible();

    await page.getByLabel('Password', { exact: true }).fill(TEST_ADMIN.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL('/admin');
  });
});

test.describe('sessions from before staff roles', () => {
  /** A token signed with the right key, in the shape the API issued before roles: no `purpose`, organisations. */
  const oldToken = (user) => {
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(
      JSON.stringify({ sub: user.id, name: user.name, orgs: [{ slug: 'portal-team', role: 'admin' }], super: true, exp: now + 600, max: now + 3600 }),
    ).toString('base64url');
    return `${payload}.${createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url')}`;
  };

  test('the API refuses an old token, and a two-step challenge is no session either', async ({ api, admin }) => {
    expect((await api.call('GET', '/auth/me', { token: admin.token })).status).toBe(200);
    expect((await api.call('GET', '/auth/me', { token: oldToken(admin.user) })).status).toBe(401);
    expect((await api.call('GET', '/admin/users', { token: oldToken(admin.user) })).status).toBe(401);
    expect((await api.call('POST', '/auth/refresh', { token: oldToken(admin.user) })).status).toBe(401);

    const { body } = await api.login(TEST_TWO_STEP_USER);
    expect(body.twoStep).toBe('verify');
    expect((await api.call('GET', '/auth/me', { token: body.challenge })).status).toBe(401);
  });

  test('a browser still holding an old entry is sent to sign in again', async ({ page, admin }) => {
    await page.goto('/login');
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [AUTH_KEY, JSON.stringify({ token: oldToken(admin.user), expiresAt: Date.now() + 600_000, user: { id: admin.user.id, name: admin.user.name, isSuper: true } })],
    );
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('forgotten passwords', () => {
  const CONFIRMATION = /a link to choose a new password is on its way/i;

  const ask = async (page, email) => {
    await page.goto('/login');
    await page.locator('[data-forgot-toggle]').click();
    await page.locator('#forgot-email').fill(email);
    await page.getByRole('button', { name: 'Send me a link' }).click();
  };

  test('the control opens and carries over what you had already typed', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).fill('typed-above@test.invalid');
    await page.locator('[data-forgot-toggle]').click();

    await expect(page.locator('[data-forgot-toggle]')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#forgot-email')).toHaveValue('typed-above@test.invalid');
    await expect(page.locator('#forgot-email')).toBeFocused();
  });

  test('a known address gets a reset link by email', async ({ page, api, admin }) => {
    const person = await api.activatedPerson(admin, { name: 'Forgetful Person' });

    await ask(page, person.email);
    await expect(page.locator('[data-forgot-status]')).toHaveText(CONFIRMATION);
    await expect.poll(() => latestMail(person.email, RESET)?.subject).toMatch(/reset your/i);
  });

  test('an unknown address gets the very same confirmation, and no email', async ({ page }) => {
    const email = uniqueEmail('nobody');
    await ask(page, email);

    await expect(page.locator('[data-forgot-status]')).toHaveText(CONFIRMATION);
    // Give a mistaken send every chance to show up before deciding it did not.
    await page.waitForTimeout(700);
    expect(mailTo(email)).toEqual([]);
  });

  test('a disabled account also sees the same confirmation, and is sent nothing', async ({ page }) => {
    await ask(page, TEST_DISABLED_USER.email);
    await expect(page.locator('[data-forgot-status]')).toHaveText(CONFIRMATION);
    await page.waitForTimeout(700);
    expect(mailTo(TEST_DISABLED_USER.email)).toEqual([]);
  });

  test('someone who never finished setting up is sent their invitation again', async ({ page }) => {
    await ask(page, TEST_INVITED_USER.email);
    await expect(page.locator('[data-forgot-status]')).toHaveText(CONFIRMATION);
    await expect.poll(() => mailTo(TEST_INVITED_USER.email).length).toBeGreaterThan(0);
    expect(mailTo(TEST_INVITED_USER.email).at(-1).subject).toMatch(/set up your/i);
  });
});
