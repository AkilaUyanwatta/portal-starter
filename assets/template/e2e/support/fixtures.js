/**
 * What every test starts from.
 *
 *   api        a client for set-up work, with an address of its own
 *   admin      a signed-in session for TEST_ADMIN (role admin)
 *   editor  the same for TEST_EDITOR, and viewer for TEST_VIEWER
 *   signIn     put a session into a page, the way the sign-in form leaves it
 *   second     a second, separately signed-in browser, for two people at once
 *
 * Sessions come from the API's own sign-in (support/api.js, which also answers
 * a two-step step), never hand-made: a token must carry the claims the API
 * checks today, or the first call refuses it.
 *
 * Sessions are placed in localStorage directly rather than typed into the form:
 * exactly one test exercises the form (tests/auth.spec.js), and every other test
 * would otherwise be a login test as well.
 */
import { test as base, expect } from '@playwright/test';
// The seeded accounts are the dev fixtures, so what the suite signs in as and
// what a developer's own database holds cannot drift apart.
export * from '../../backend/seeds/data.js';
import { TEST_ADMIN, TEST_EDITOR, TEST_VIEWER } from '../../backend/seeds/data.js';
import { Api, uniqueIp } from './api.js';
import { nextCode } from './two-step.js';
export { codeAt, nextCode, stepAt, wrongCode } from './two-step.js';
import { API, SITE } from './env.js';

/**
 * Gives a browser its own apparent address, like a real visitor.
 *
 * The rate limits on the auth endpoints are per address, and every browser in
 * the suite is on localhost. Without this the suite would share one budget and
 * fail on the twentieth sign-in for a reason that has nothing to do with the
 * product. The header is added at the network layer, after the browser has
 * decided what CORS needs, so it does not change what is being tested.
 */
async function ownAddress(context) {
  const ip = uniqueIp();
  await context.route(`${API}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }),
  );
}

/**
 * Answers the site's Google Fonts stylesheet with an empty one, so text falls
 * back to the system fonts and no request leaves the machine.
 *
 * A page's `load` waits for that stylesheet. When Google was slow, three
 * browsers with empty caches waited up to 30 s each for it, and whichever
 * tests were running timed out. The suite checks behaviour, not typefaces.
 * A language's own font (Noto Sans Arabic, ...) is on the same host, so it is
 * answered the same way.
 */
const WEB_FONTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

async function noWebFonts(context) {
  await context.route(WEB_FONTS, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
}

/** Everything a browser context in this suite starts with. */
async function prepare(context, { address = true } = {}) {
  await noWebFonts(context);
  if (address) await ownAddress(context);
}

/** Where lib/auth/session.ts keeps the signed-in session. */
export const AUTH_KEY = 'portal.auth';

/**
 * Puts a session where the sign-in form would have put it, then lands on
 * `path`. The entry is `storeSession`'s shape exactly:
 * `{ token, expiresAt, endsAt, issuedAt, user: { id, name, role, twoStep } }`.
 */
export async function signInPage(page, session, path = '/admin') {
  const { token, expiresAt, endsAt, issuedAt, user } = session;
  // Any page on the site will do: localStorage belongs to the origin.
  await page.goto('/login');
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [AUTH_KEY, JSON.stringify({ token, expiresAt, endsAt, issuedAt, user })],
  );
  await page.goto(path);
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await prepare(context);
    await use(context);
  },

  api: async ({ playwright }, use) => {
    const request = await playwright.request.newContext();
    await use(new Api(request));
    await request.dispose();
  },

  admin: async ({ api }, use) => {
    await use(await api.signIn(TEST_ADMIN));
  },

  editor: async ({ api }, use) => {
    await use(await api.signIn(TEST_EDITOR));
  },

  viewer: async ({ api }, use) => {
    await use(await api.signIn(TEST_VIEWER));
  },

  signIn: async ({ page }, use) => {
    await use((session, path) => signInPage(page, session, path));
  },

  /** A visitor who is not signed in, in a browser of their own. */
  anonymous: async ({ browser }, use) => {
    const context = await browser.newContext({ baseURL: SITE, locale: 'en-GB', timezoneId: 'Asia/Colombo' });
    await prepare(context, { address: false });
    await use(await context.newPage());
    await context.close();
  },

  /**
   * A visitor in an ordinary desktop browser. Headless Chromium names itself
   * "HeadlessChrome", which the analytics rightly counts as a bot; this one
   * is counted, as a person's would be.
   */
  visitor: async ({ browser }, use) => {
    const context = await browser.newContext({
      baseURL: SITE,
      locale: 'en-GB',
      timezoneId: 'Asia/Colombo',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36',
    });
    await prepare(context, { address: false });
    await use(await context.newPage());
    await context.close();
  },

  second: async ({ browser }, use) => {
    const contexts = [];
    await use(async (session, path = '/admin') => {
      const context = await browser.newContext({ baseURL: SITE, locale: 'en-GB', timezoneId: 'Asia/Colombo' });
      contexts.push(context);
      await prepare(context);
      const page = await context.newPage();
      await signInPage(page, session, path);
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export { expect };

/**
 * Accepts every confirm and alert, and remembers what they said. The admin
 * pages use them, and an unhandled dialog would hang the test.
 */
export function collectDialogs(page, { accept = true } = {}) {
  const seen = [];
  page.on('dialog', async (dialog) => {
    seen.push({ type: dialog.type(), message: dialog.message() });
    if (accept) await dialog.accept();
    else await dialog.dismiss();
  });
  return seen;
}

/**
 * Signs in through the real form at /login. Only the files about signing in
 * use it (auth.spec.js, two-step.spec.js); everything else puts a session in place.
 */
export async function signInThroughForm(page, email, password) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/**
 * Signs in through the form as someone with two-step login on: the password,
 * then a fresh code from `secret` (or `backupCode`) on the second step.
 */
export async function signInWithTwoStep(page, { email, password, secret, backupCode }) {
  await signInThroughForm(page, email, password);
  const step = page.locator('[data-two-step-verify]');
  await expect(step).toBeVisible();
  if (backupCode) {
    await step.getByRole('button', { name: 'Use a backup code' }).click();
    await step.getByLabel('Backup code').fill(backupCode);
  } else {
    await step.getByLabel('6-digit code').fill(await nextCode(secret));
  }
  await step.getByRole('button', { name: 'Continue' }).click();
}
