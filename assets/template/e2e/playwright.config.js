import { defineConfig, devices } from '@playwright/test';
import { API, SITE } from './support/env.js';

/**
 * Two servers, both started fresh for every run and never reused: the API
 * against a throwaway database (see scripts/start-backend.mjs), and the
 * production build of the site pointed at it (scripts/start-frontend.mjs).
 *
 * Needs MongoDB on localhost:27017. Anything that stores a file (tests tagged
 * @uploads) also needs the local S3 emulator (`docker compose up -d` at the
 * repo root); those tests skip themselves, with the reason, when it is not there.
 */
const EXCLUSIVE = /\.exclusive\.spec\.js$/;

const browser = {
  ...devices['Desktop Chrome'],
  // A Chromium already on the machine, when Playwright's own build cannot be downloaded.
  ...(process.env.E2E_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH } } : {}),
};

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: [['list'], ['html', { open: 'never' }]],

  use: {
    baseURL: SITE,
    // A fixed locale and zone, so dates read the same on every machine. The one
    // test that cares about the zone sets its own.
    locale: 'en-GB',
    timezoneId: 'Asia/Colombo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      testIgnore: EXCLUSIVE,
      use: browser,
    },
    {
      // Tests that change something site-wide (the two-step policy) would
      // change every other test's sign-in while they ran, so they run alone,
      // after the rest, one at a time. Name such a file `*.exclusive.spec.js`.
      name: 'exclusive',
      testMatch: EXCLUSIVE,
      dependencies: ['chromium'],
      fullyParallel: false,
      use: browser,
    },
  ],

  webServer: [
    {
      command: 'node scripts/start-backend.mjs',
      url: `${API}/health/ready`,
      reuseExistingServer: false,
      timeout: 90_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      // Builds the static site against the test API, then serves the files.
      command: 'node scripts/start-frontend.mjs',
      url: `${SITE}/login`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
