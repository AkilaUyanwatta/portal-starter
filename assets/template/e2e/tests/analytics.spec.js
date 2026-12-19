import { expect, test } from '../support/fixtures.js';
import { API } from '../support/env.js';

/**
 * Analytics end to end, for real: the site's own tracker sends to the test
 * API, which counts into its own throwaway analytics database
 * (scripts/start-backend.mjs), and the dashboard reads those counts back.
 *
 * Other tests visit the same pages, in parallel, so a test here compares
 * counts before and after its own visits rather than expecting exact totals.
 */

/** What the page sends to /collect, as parsed messages. */
function collected(page) {
  const messages = [];
  page.on('request', (request) => {
    if (request.url() === `${API}/collect`) messages.push(JSON.parse(request.postData()));
  });
  return messages;
}

/** Views of one path so far this week, as the administrators' overview counts them. */
async function viewsOf(api, admin, path) {
  const { body } = await api.call('GET', '/admin/analytics/overview?range=7d', { token: admin.token });
  return body.pages.find((p) => p.path === path)?.views ?? 0;
}

test.describe('what the tracker sends', () => {
  test('a page view is sent with its path and language; query strings are dropped', async ({ visitor: page }) => {
    const messages = collected(page);
    await page.goto('/?utm_source=e2e');
    await page.goto('/about?page=2');
    await expect.poll(() => messages.map((m) => m.path)).toEqual(['/', '/about']);
    expect(messages.every((m) => m.type === 'view' && m.lang === 'en')).toBe(true);
    expect(JSON.stringify(messages)).not.toContain('?');
  });

  test('staff pages and the pages that carry a sign-in send nothing', async ({ visitor: page }) => {
    const messages = collected(page);
    await page.goto('/set-password?token=e2e-one-time-secret');
    await page.goto('/login');
    await page.goto('/admin');
    await page.waitForLoadState('networkidle');
    expect(messages).toEqual([]);
  });

  test('a browser asking not to be tracked sends nothing', async ({ visitor: page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => '1' });
    });
    const messages = collected(page);
    await page.goto('/about');
    await page.waitForLoadState('networkidle');
    expect(messages).toEqual([]);
  });

  test('with Data Saver on, nothing is sent', async ({ visitor: page }) => {
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'connection', { get: () => ({ saveData: true }) }));
    const messages = collected(page);
    await page.goto('/about');
    await page.waitForLoadState('networkidle');
    expect(messages).toEqual([]);
  });
});

test.describe('the dashboard, from counts made here', () => {
  test('an administrator sees the whole site, with the pages just visited counted', async ({ visitor, page, admin, api, signIn }) => {
    const before = await viewsOf(api, admin, '/about');
    await visitor.goto('/about');
    await visitor.goto('/about');
    // Counting happens just after the answer: wait until the figure is there.
    await expect.poll(() => viewsOf(api, admin, '/about')).toBeGreaterThanOrEqual(before + 2);

    await signIn(admin, '/admin/analytics?range=7d');
    await expect(page.locator('[data-dashboard] > div').first()).toContainText('Page views');
    const popular = page.locator('[data-dashboard] section').filter({ has: page.getByRole('heading', { name: 'Popular pages', exact: true }) });
    await expect(popular.locator('tr', { hasText: '/about' }).first()).toBeAttached();
    await expect(page.locator('[data-dashboard] canvas').first()).toBeVisible();
  });

  test('only administrators see the figures: anyone else is turned away, and the API refuses them', async ({ page, api, editor, viewer, signIn }) => {
    for (const session of [editor, viewer]) {
      expect((await api.call('GET', '/admin/analytics/overview', { token: session.token })).status).toBe(403);
    }

    await signIn(editor, '/admin/analytics?range=7d');
    await expect(page).toHaveURL(/\/admin\/$/);
    await expect(page.locator('#admin-denied')).toBeVisible();
  });

  test('Chart.js is never loaded by a public page', async ({ visitor: page }) => {
    const charts = [];
    page.on('request', (request) => {
      if (/chart/i.test(new URL(request.url()).pathname)) charts.push(request.url());
    });
    await page.goto('/');
    await page.goto('/about');
    await page.waitForLoadState('networkidle');
    expect(charts).toEqual([]);
  });
});

test('if the chart library cannot load, the numbers are shown as tables instead of empty charts', async ({ page, admin, signIn }) => {
  await page.route(/chart/i, (route) => route.abort());
  await signIn(admin, '/admin/analytics?range=7d');
  await expect(page.locator('[data-dashboard] section').first()).toBeVisible();
  await expect(page.locator('[data-dashboard] canvas')).toHaveCount(0);
  const tables = page.locator('[data-dashboard] details');
  await expect(tables.first()).toHaveAttribute('open', '');
  expect(await tables.evaluateAll((all) => all.every((d) => d.open))).toBe(true);
});
