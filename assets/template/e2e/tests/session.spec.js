import { AUTH_KEY, TEST_ADMIN, expect, test } from '../support/fixtures.js';

/**
 * Signing out after a spell without activity (lib/auth/idle.ts), through the
 * real pages on a fake clock: the API's default 30 minutes are skipped over
 * rather than waited out. That the API refuses a lapsed token, and that
 * renewal keeps the session's end, is the backend's unit tests.
 */

const MINUTE = 60_000;
const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), AUTH_KEY);
const warning = (page) => page.getByRole('dialog', { name: 'Are you still there?' });

test.beforeEach(async ({ page }) => {
  await page.clock.install();
});

test('an active person is kept signed in: activity trades the token for a fresh one', async ({ page, api, signIn }) => {
  await signIn(await api.signIn(TEST_ADMIN), '/admin');
  const before = await stored(page);

  await page.clock.fastForward(10 * MINUTE);
  const renewal = page.waitForResponse((response) => response.url().endsWith('/auth/refresh'));
  await page.getByRole('heading', { level: 1 }).click();
  expect((await renewal).status()).toBe(200);

  // On the page's clock, ten minutes on: the idle deadline moved with the renewal.
  await expect.poll(async () => (await stored(page)).expiresAt).toBeGreaterThan(before.expiresAt + 9 * MINUTE);
  await expect(warning(page)).toBeHidden();
});

test('a minute before an idle session lapses there is a warning, and "Stay signed in" keeps it', async ({ page, api, signIn }) => {
  await signIn(await api.signIn(TEST_ADMIN), '/admin');

  await page.clock.fastForward(29 * MINUTE + 30_000);
  await expect(warning(page)).toBeVisible();
  await expect(warning(page)).toContainText(/signed out in 0:\d\d/);

  const renewal = page.waitForResponse((response) => response.url().endsWith('/auth/refresh'));
  await warning(page).getByRole('button', { name: 'Stay signed in' }).click();
  expect((await renewal).status()).toBe(200);
  await expect(warning(page)).toBeHidden();
  await expect(page).toHaveURL(/\/admin$/);
});

test('left idle, a staff page signs out to the sign-in page, which says why', async ({ page, api, signIn }) => {
  await signIn(await api.signIn(TEST_ADMIN), '/admin');

  await page.clock.fastForward(30 * MINUTE + 5_000);
  await expect(page).toHaveURL(/\/login\/?$/);
  await expect(page.getByRole('status').filter({ hasText: 'no activity for a while' })).toBeVisible();
  expect(await stored(page)).toBeNull();
});

test('left idle on a public page, the page stays and shows the visitor signed out', async ({ page, api, signIn }) => {
  await signIn(await api.signIn(TEST_ADMIN), '/about');
  await expect(page.locator('#auth-signed-in')).toBeVisible();

  await page.clock.fastForward(30 * MINUTE + 5_000);
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.locator('#auth-signed-out')).toBeVisible();
});

test('at the session\'s time limit the warning offers no way to stay', async ({ page, api, signIn }) => {
  const session = await api.signIn(TEST_ADMIN);
  await signIn(session, '/admin');
  // As the API would answer near the end: the token lapses when the session does.
  await page.evaluate(([key, entry]) => localStorage.setItem(key, JSON.stringify(entry)), [AUTH_KEY, {
    ...session,
    endsAt: session.expiresAt,
    issuedAt: Date.now(),
  }]);

  await page.clock.fastForward(29 * MINUTE + 30_000);
  await expect(warning(page)).toContainText('time limit');
  await expect(warning(page).getByRole('button', { name: 'Stay signed in' })).toBeHidden();
  await expect(warning(page).getByRole('button', { name: 'Sign out now' })).toBeVisible();
});

test('signing out in one tab signs out the others', async ({ page, context, api, signIn }) => {
  await signIn(await api.signIn(TEST_ADMIN), '/admin');
  const other = await context.newPage();
  await other.goto('/about');
  await other.evaluate((key) => localStorage.removeItem(key), AUTH_KEY);

  await page.clock.fastForward(2_000);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('no activity for a while')).toBeHidden();
});
