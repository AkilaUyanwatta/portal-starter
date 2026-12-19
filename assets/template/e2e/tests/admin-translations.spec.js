import { expect, test } from '../support/fixtures.js';

/**
 * /admin/translations: administrators translate the site's fixed text, key
 * by key, and visitors read it. Each test works on a key no other test
 * asserts on (common.hero.lead in Arabic, common.cta.eyebrow in Hindi), so
 * they run in parallel with the language tests.
 */

const row = (page, key) => page.locator('[data-translation-list] li', { has: page.getByText(key, { exact: true }) });

test('a missing translation, typed and saved, is what an Arabic visitor reads', async ({ page, admin, signIn, anonymous }) => {
  const KEY = 'common.hero.lead';
  const ARABIC = 'تسجيل الدخول والأدوار واللغات والتحليلات ولوحة الإدارة جاهزة. ابنِ ميزاتك فوقها.';

  await signIn(admin, '/admin/translations?lang=ar');
  await expect(page.locator('[data-translation-language]')).toHaveValue('ar');
  await expect(row(page, 'common.nav.about')).toHaveAttribute('data-status', 'done');

  await page.locator('[data-translation-filter]').selectOption('missing');
  await expect(row(page, 'common.nav.about')).toBeHidden();
  const lead = row(page, KEY);
  await expect(lead).toBeVisible();
  await expect(lead).toContainText('Missing');

  const puts = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes('/admin/i18n/texts/')) puts.push(request);
  });

  const box = page.getByLabel(`Translation: ${KEY}`, { exact: true });
  await expect(box).toHaveAttribute('dir', 'rtl');
  await box.fill(ARABIC);
  await expect(page.locator('[data-translation-status]')).toHaveText('Unsaved changes: 1');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('[data-translation-status]')).toHaveText('Saved.');

  expect(puts).toHaveLength(1);
  expect(puts[0].url()).toMatch(/\/admin\/i18n\/texts\/ar$/);
  expect(Object.keys(puts[0].postDataJSON().texts)).toEqual([KEY]);
  await expect(lead).toHaveAttribute('data-status', 'done');
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();

  // A visitor choosing Arabic reads it.
  await anonymous.goto('/');
  await anonymous.locator('#site-language-buttons').getByRole('button', { name: 'العربية' }).click();
  await expect(anonymous.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(anonymous.getByText(ARABIC)).toBeVisible();
  await expect(anonymous.getByText(ARABIC)).not.toHaveAttribute('lang', 'en');
});

test('a translation made from older English needs updating, until it is saved again', async ({ page, api, admin, signIn }) => {
  const KEY = 'common.cta.eyebrow';
  const { status } = await api.call('PUT', '/admin/i18n/texts/hi', {
    token: admin.token,
    body: { texts: { [KEY]: { text: 'शुरू हो जाइए', english: 'Get going' } } },
  });
  expect(status).toBe(200);

  await signIn(admin, '/admin/translations?lang=hi');
  await page.locator('[data-translation-filter]').selectOption('stale');
  const eyebrow = row(page, KEY);
  await expect(eyebrow).toBeVisible();
  await expect(eyebrow).toContainText('Needs updating');
  await expect(eyebrow).toContainText('Next steps');
  await expect(row(page, 'common.nav.about')).toBeHidden();

  // Saved again, against the English as it is now.
  await page.getByLabel(`Translation: ${KEY}`, { exact: true }).fill('शुरू करें');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('[data-translation-status]')).toHaveText('Saved.');
  await expect(eyebrow).toHaveAttribute('data-status', 'done');
  await expect(eyebrow).toBeHidden();

  const stored = await api.call('GET', '/admin/i18n/texts/hi', { token: admin.token });
  expect(stored.body.texts[KEY]).toEqual({ text: 'शुरू करें', english: 'Next steps' });
});

test('English has no translations to edit', async ({ api, admin }) => {
  expect((await api.call('GET', '/admin/i18n/texts/en', { token: admin.token })).status).toBe(400);
  expect((await api.call('GET', '/admin/i18n/texts/zz', { token: admin.token })).status).toBe(404);
});
