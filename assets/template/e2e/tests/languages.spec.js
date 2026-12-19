import { expect, test } from '../support/fixtures.js';

/**
 * The header's language buttons: the enabled languages from the API
 * (GET /i18n/languages), never a disabled one. Choosing one fetches its texts
 * (the seeded DEV_UI_TEXTS, backend/seeds/data.js), opens the page again in
 * it, and is remembered from page to page. Text with no translation stays
 * English and says so (lang="en").
 *
 * Only the seeded keys are asserted on: admin-translations.spec.js adds its
 * own, in parallel, to keys nobody else looks at.
 */

const languageButtons = (page) => page.locator('#site-language-buttons').getByRole('button');

/** Opens `path` with the site's scripts refused: only BaseLayout's inline head script runs. */
async function withoutScripts(page, path) {
  const block = (route) => route.abort();
  await page.route('**/_astro/*.js', block);
  await page.goto(path);
  await page.unroute('**/_astro/*.js', block);
}

test('the header offers the enabled languages, each in its own name, and not a disabled one', async ({ anonymous: page }) => {
  await page.goto('/');
  const buttons = languageButtons(page);
  // A language another test enables comes after these, so only the first three are fixed.
  await expect(buttons.nth(0)).toHaveText('English');
  await expect(buttons.nth(1)).toHaveText('العربية');
  await expect(buttons.nth(2)).toHaveText('हिन्दी');
  await expect(buttons.filter({ hasText: 'Français' })).toHaveCount(0);

  await expect(buttons.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(buttons.nth(1)).toHaveAttribute('aria-pressed', 'false');
  await expect(buttons.nth(1)).toHaveAttribute('lang', 'ar');
  await expect(buttons.nth(1)).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('#site-language')).toBeHidden();
});

test('choosing Arabic turns the page right to left and Arabic, and it is remembered with no flash', async ({ anonymous: page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await languageButtons(page).filter({ hasText: 'العربية' }).click();

  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', 'ar');
  await expect(html).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('link#language-font')).toHaveAttribute('href', /Noto\+Sans\+Arabic/);

  const primary = page.getByRole('navigation', { name: 'Primary' });
  await expect(primary.getByRole('link', { name: 'الرئيسية' })).toHaveAttribute('aria-current', 'page');
  await expect(primary.getByRole('link', { name: 'من نحن' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('نقطة انطلاق لمشروعك القادم');
  await expect(page.getByRole('link', { name: 'ابدأ الآن' })).toBeVisible();
  await expect(page.locator('#auth-signed-out').getByRole('link', { name: 'تسجيل الدخول' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'اللغة' })).toBeVisible();
  await expect(languageButtons(page).filter({ hasText: 'العربية' })).toHaveAttribute('aria-pressed', 'true');

  // No translation: English, and marked as English for screen readers.
  const untranslated = page.getByRole('heading', { level: 2, name: 'Replace this page with your own' });
  await expect(untranslated).toHaveAttribute('lang', 'en');

  // The next page: right to left before any of the site's scripts have run.
  await withoutScripts(page, '/about');
  await expect(html).toHaveAttribute('lang', 'ar');
  await expect(html).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('link#language-font')).toHaveAttribute('href', /Noto\+Sans\+Arabic/);

  // And with them, the text too.
  await page.goto('/about');
  await expect(page.getByRole('heading', { level: 1, name: 'من نحن' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'من نحن' })).toHaveAttribute('aria-current', 'page');
  // Text with no Arabic yet stays English and says so.
  await expect(page.getByText('Back to the home page')).toHaveAttribute('lang', 'en');
});

test('Hindi reads in Hindi, left to right, and English undoes it', async ({ anonymous: page }) => {
  await page.goto('/');
  await languageButtons(page).filter({ hasText: 'हिन्दी' }).click();

  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', 'hi');
  await expect(html).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('link#language-font')).toHaveAttribute('href', /Noto\+Sans\+Devanagari/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('आपकी अगली परियोजना की शुरुआत');
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'हमारे बारे में' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'शुरू करें' })).toBeVisible();
  await expect(page.locator('#auth-signed-out').getByRole('link', { name: 'लॉग इन' })).toBeVisible();

  await withoutScripts(page, '/about');
  await expect(html).toHaveAttribute('lang', 'hi');
  await expect(html).toHaveAttribute('dir', 'ltr');

  await page.goto('/about');
  await expect(page.getByRole('heading', { level: 1, name: 'हमारे बारे में' })).toBeVisible();

  await languageButtons(page).filter({ hasText: 'English' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible();
  await expect(html).toHaveAttribute('lang', 'en');
  await expect(html).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('link#language-font')).toHaveCount(0);
  await expect(languageButtons(page).filter({ hasText: 'English' })).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('A starting point for your next project');
});
