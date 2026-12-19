import { expect, test } from '../support/fixtures.js';

/**
 * Languages beyond the public pages: staff pages translate and offer the
 * selector like any other, and the API refuses a language that is not
 * enabled (the seeded French is switched off).
 */

test('staff pages translate too, and offer the language selector', async ({ page, admin, signIn }) => {
  await page.goto('/');
  await page.locator('#site-language-buttons').getByRole('button', { name: 'العربية' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('#site-language-box')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'من نحن' })).toBeVisible();

  await signIn(admin, '/admin');
  await expect(page.locator('#admin-content')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('#site-language-buttons').getByRole('button', { name: 'العربية' })).toHaveAttribute('aria-pressed', 'true');
  // The selector is the shell's own (no public header here), translated like the rest.
  await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
  await expect(page.locator('#site-language-buttons')).toHaveAttribute('aria-label', 'اللغة');
});

test('a public read in a language that is not enabled is refused', async ({ api }) => {
  expect((await api.call('GET', '/global-images?lang=ar')).status).toBe(200);
  expect((await api.call('GET', '/global-images?lang=fr')).status).toBe(400);
  expect((await api.call('GET', '/global-images?lang=xx')).status).toBe(400);

  const languages = await api.call('GET', '/i18n/languages');
  expect(languages.body.languages.map((language) => language.code)).toEqual(expect.arrayContaining(['en', 'ar', 'hi']));
  expect(languages.body.languages.map((language) => language.code)).not.toContain('fr');

  const arabic = await api.call('GET', '/i18n/texts/ar');
  expect(arabic.status).toBe(200);
  expect(arabic.body.texts['common.nav.about']).toBe('من نحن');
  expect((await api.call('GET', '/i18n/texts/fr')).status).toBe(404);
});
