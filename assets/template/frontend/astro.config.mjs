// @ts-check
import { defineConfig } from 'astro/config';
import { loadEnv } from 'vite';

import tailwindcss from '@tailwindcss/vite';

// The config file runs before Astro loads .env, so read it here. Resolved
// against this file rather than the working directory so it does not matter
// where the build was started from. The empty mode loads plain .env, the only
// one this project has, and the empty prefix lifts the PUBLIC_ filter: SITE_URL
// is a build input the browser never sees.
const { SITE_URL } = loadEnv('', new URL('.', import.meta.url).pathname, '');

// https://astro.build/config
export default defineConfig({
  // Fully static: every page is prerendered into dist/ and served as a file.
  // Nothing renders per request, so there is no adapter and no server.
  //
  // With no request to read the host from, the canonical url and og:url are
  // only right if the build is told where the site lives. Unset falls back to
  // localhost, which is correct in dev and wrong in production.
  site: SITE_URL,
  vite: {
    plugins: [tailwindcss()],
    // Chart.js (admin analytics) is loaded on demand, so the dev server would
    // only discover it on first use and bundle it then, mid-session. A build in
    // between (the e2e suite runs one) re-bundles it under a new version, and
    // the running dev server then answers the old one with "504 Outdated
    // Optimize Dep": charts silently fail to load. Naming it here bundles it
    // once, when the dev server starts.
    optimizeDeps: { include: ['chart.js'] },
  },
});
