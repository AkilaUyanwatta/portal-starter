import { AUTH_KEY, expect, test } from '../support/fixtures.js';

/**
 * The back-office shell every /admin page sits in (layouts/AdminLayout.astro,
 * a sidebar of what your role may use, a top bar with the
 * language selector, the role and two-step badges and the
 * account menu, and the rule that a page you may not use sends you back to
 * the dashboard with a notice.
 */

const ADMIN_ENTRIES = [
  'Dashboard', 'Analytics', 'Audit log',
  'Users', 'Two-step login', 'Languages', 'Translations', 'Privacy notice', 'Site images',
];
const STAFF_ENTRIES = ['Dashboard'];

const sidebar = (page) => page.locator('#admin-sidebar');
const entries = (page) => sidebar(page).locator('li a:visible');

test.describe('the sidebar', () => {
  test('an administrator is offered everything, grouped under Reports and Settings', async ({ page, admin, signIn }) => {
    await signIn(admin);
    await expect(entries(page)).toHaveText(ADMIN_ENTRIES);
    await expect(sidebar(page).getByText('Reports', { exact: true })).toBeVisible();
    await expect(sidebar(page).getByText('Settings', { exact: true })).toBeVisible();
  });

  const dashboardOnly = async (page) => {
    await expect(entries(page)).toHaveText(STAFF_ENTRIES);
    await expect(sidebar(page).getByText('Reports', { exact: true })).toBeHidden();
    await expect(sidebar(page).getByText('Settings', { exact: true })).toBeHidden();
  };

  test('an editor is offered the dashboard only, until the project adds its own sections', async ({ page, editor, signIn }) => {
    await signIn(editor);
    await dashboardOnly(page);
  });

  test('a viewer is offered the same', async ({ page, viewer, signIn }) => {
    await signIn(viewer);
    await dashboardOnly(page);
  });

  test('marks the page you are on', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/users');
    await expect(sidebar(page).locator('[aria-current="page"]')).toHaveText(['Users']);

    await sidebar(page).getByRole('link', { name: 'Audit log' }).click();
    await expect(page).toHaveURL(/\/admin\/activity\/?$/);
    await expect(sidebar(page).locator('[aria-current="page"]')).toHaveText(['Audit log']);

    await sidebar(page).getByRole('link', { name: 'Dashboard' }).click();
    await expect(sidebar(page).locator('[aria-current="page"]')).toHaveText(['Dashboard']);
  });

  test('the public header and footer are not on staff pages', async ({ page, admin, signIn }) => {
    await signIn(admin);
    await expect(page.getByRole('navigation', { name: 'Back office' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
    await expect(page.locator('#auth-signed-in, #auth-signed-out, body > footer')).toHaveCount(0);
  });
});

test.describe('a page your role may not use', () => {
  test('sends an editor back to the dashboard, which says why, once', async ({ page, editor, signIn }) => {
    await signIn(editor, '/admin/users');

    await expect(page).toHaveURL(/\/admin\/$/); // the marker is dropped from the address
    await expect(page.locator('#admin-denied')).toHaveText('You do not have access to that page.');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome, Test Editor');

    await page.reload();
    await expect(page.locator('#admin-denied')).toBeHidden();
  });

  for (const path of ['/admin/analytics', '/admin/activity', '/admin/languages', '/admin/translations', '/admin/two-step', '/admin/global-images', '/admin/notices']) {
    test(`${path} is an administrator's: a viewer is turned away`, async ({ page, viewer, signIn }) => {
      await signIn(viewer, path);
      await expect(page).toHaveURL(/\/admin\/$/);
      await expect(page.locator('#admin-denied')).toBeVisible();
    });
  }
});

test.describe('the top bar', () => {
  test('shows your role and whether two-step login is on', async ({ page, api, admin, viewer, signIn }) => {
    await signIn(admin);
    await expect(page.locator('[data-role-badge]')).toHaveText('Role: Administrator');
    await expect(page.locator('[data-two-step-badge]')).toHaveText('2-step login off');

    await signIn(viewer);
    await expect(page.locator('[data-role-badge]')).toHaveText('Role: Viewer');

    const person = await api.activatedPerson(admin, { name: 'Badge Holder', twoStep: true });
    await signIn(person.session);
    await expect(page.locator('[data-role-badge]')).toHaveText('Role: Editor');
    await expect(page.locator('[data-two-step-badge]')).toHaveText('2-step login on');
    // The badge is the way to your two-step settings.
    await page.locator('[data-two-step-badge]').click();
    await expect(page).toHaveURL(/\/admin\/account\/?$/);
  });

  test('the avatar opens a menu: who you are, your account, and signing out', async ({ page, admin, signIn }) => {
    await signIn(admin);
    const toggle = page.locator('[data-account-toggle]');
    const menu = page.locator('#account-menu');

    await expect(toggle).toContainText('TA');
    await expect(menu).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(menu.locator('[data-account-name]')).toHaveText('Test Administrator');
    await expect(menu.locator('[data-account-role]')).toHaveText('Administrator');
    await expect(menu.locator('[data-account-two-step]')).toHaveText('2-step login off');

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(toggle).toBeFocused();

    await toggle.click();
    await menu.getByRole('link', { name: 'Your account' }).click();
    await expect(page).toHaveURL(/\/admin\/account\/?$/);
    await expect(page.locator('[data-account-field="name"]')).toHaveText('Test Administrator');
    await expect(page.locator('[data-account-field="role"]')).toHaveText('Administrator');

    await page.locator('[data-account-toggle]').click();
    await page.locator('[data-sign-out]').click();
    await expect(page).toHaveURL(/\/login$/);
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_KEY)).toBeNull();
  });
});

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the sidebar is behind a menu button', async ({ page, admin, signIn }) => {
    await signIn(admin);
    const button = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(sidebar(page)).toBeHidden();
    await expect(button).toHaveAttribute('aria-expanded', 'false');

    await button.click();
    await expect(sidebar(page)).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(entries(page)).toHaveText(ADMIN_ENTRIES);

    await page.keyboard.press('Escape');
    await expect(sidebar(page)).toBeHidden();
  });
});

test('in Arabic, the shell reads right to left: the sidebar is on the right', async ({ page, admin, signIn }) => {
  await signIn(admin);
  const before = await sidebar(page).boundingBox();
  expect(before.x).toBeLessThan(10);

  await page.locator('#site-language-buttons').getByRole('button', { name: 'العربية' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  const viewport = page.viewportSize();
  await expect.poll(async () => {
    const box = await sidebar(page).boundingBox();
    return Math.round(box.x + box.width);
  }).toBe(viewport.width);
  await expect(page.locator('#site-language-buttons').getByRole('button', { name: 'العربية' })).toHaveAttribute('aria-pressed', 'true');
});
