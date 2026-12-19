import { TEST_EDITOR, TEST_VIEWER, expect, test } from '../support/fixtures.js';

/**
 * /admin/languages: administrators add a language, which starts
 * switched off, and switch it on for visitors. Other tests run in parallel
 * and rely on the seeded Arabic and Hindi, so this file only ever changes the
 * languages it adds itself (the database is rebuilt every run, so a fixed
 * code per test is unique). At most one of them is ever switched on, so the
 * header keeps its buttons (more than four languages turn them into a list).
 */

const headerButtons = (page) => page.locator('#site-language-buttons').getByRole('button');

test('a new language starts switched off; switching it on offers it in the header', async ({ page, admin, signIn, anonymous }) => {
  await signIn(admin, '/admin/languages');
  await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'العربية' })).toBeVisible();

  const form = page.locator('#add-language');
  await form.getByLabel('Code').fill('de-CH');
  await form.getByLabel('Native name').fill('Schwiizerdütsch');
  await form.getByLabel('English name').fill('Swiss German');
  await form.getByLabel('Direction').selectOption('ltr');
  await form.getByRole('button', { name: 'Add language' }).click();

  await expect(page.locator('[data-languages-status]')).toHaveText('Added Swiss German. It stays switched off until you enable it.');
  const toggle = page.getByLabel('Enable Swiss German');
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeEnabled();

  // Not offered to visitors yet.
  await anonymous.goto('/');
  await expect(headerButtons(anonymous).first()).toHaveText('English');
  await expect(headerButtons(anonymous).filter({ hasText: 'Schwiizerdütsch' })).toHaveCount(0);

  await toggle.check();
  await expect(page.locator('[data-languages-status]')).toHaveText('Saved.');
  await expect(page.getByLabel('Enable Swiss German')).toBeChecked();

  // The admin's own header follows on the next page, and a visitor's at once.
  await page.reload();
  await expect(headerButtons(page).filter({ hasText: 'Schwiizerdütsch' })).toBeVisible();
  await anonymous.reload();
  const offered = headerButtons(anonymous).filter({ hasText: 'Schwiizerdütsch' });
  await expect(offered).toHaveAttribute('lang', 'de-CH');
  await expect(offered).toHaveAttribute('title', 'Swiss German');
});

test('English cannot be switched off', async ({ page, admin, signIn, api }) => {
  await signIn(admin, '/admin/languages');
  await expect(page.getByLabel('Enable English')).toBeDisabled();
  await expect(page.getByLabel('Enable English')).toBeChecked();
  await expect(page.getByLabel('Enable Arabic')).toBeEnabled();

  const { status } = await api.call('PATCH', '/admin/languages/en', { token: admin.token, body: { enabled: false } });
  expect(status).toBe(400);
});

test('an existing code cannot be added twice; a new one is off and has no public texts', async ({ api, admin }) => {
  const taken = await api.call('POST', '/admin/languages', {
    token: admin.token,
    body: { code: 'ar', name: 'العربية', englishName: 'Arabic', dir: 'rtl' },
  });
  expect(taken.status).toBe(409);

  const added = await api.call('POST', '/admin/languages', {
    token: admin.token,
    body: { code: 'pt-BR', name: 'Português', englishName: 'Portuguese', dir: 'ltr' },
  });
  expect(added.status).toBe(201);
  expect(added.body.language).toMatchObject({ code: 'pt-BR', enabled: false });

  expect((await api.call('GET', '/i18n/texts/pt-BR')).status).toBe(404);
  expect((await api.call('GET', '/global-images?lang=pt-BR')).status).toBe(400);
  const { body } = await api.call('GET', '/i18n/languages');
  expect(body.languages.map((language) => language.code)).not.toContain('pt-BR');
});

for (const [who, fixture] of [['an editor', TEST_EDITOR], ['a viewer', TEST_VIEWER]]) {
  test(`only administrators manage languages and translations: ${who} is turned away, and refused by the API`, async ({ page, api, signIn }) => {
    const staff = await api.signIn(fixture);

    await signIn(staff, '/admin/languages');
    await expect(page).toHaveURL(/\/admin\/$/);
    await expect(page.locator('#admin-denied')).toBeVisible();
    await page.goto('/admin/translations?lang=ar');
    await expect(page).toHaveURL(/\/admin\/$/);

    expect((await api.call('GET', '/admin/languages', { token: staff.token })).status).toBe(403);
    const post = await api.call('POST', '/admin/languages', {
      token: staff.token,
      body: { code: 'it', name: 'Italiano', englishName: 'Italian', dir: 'ltr' },
    });
    expect(post.status).toBe(403);
    expect((await api.call('PATCH', '/admin/languages/ar', { token: staff.token, body: { enabled: false } })).status).toBe(403);
    expect((await api.call('GET', '/admin/i18n/texts/ar', { token: staff.token })).status).toBe(403);
    expect((await api.call('GET', '/admin/languages')).status).toBe(401);
  });
}
