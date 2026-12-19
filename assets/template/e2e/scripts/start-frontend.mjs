/**
 * Builds the static site against the test API, then serves the files.
 *
 * The site is fully static, so what ships is a folder of files — and testing
 * that folder, rather than the dev server, tests what actually ships. It also
 * means the suite does not care whether a developer has `npm run dev` open:
 * Astro refuses to start a second dev server in the same project, and would
 * have failed every run for anyone who did.
 *
 * The API address is read at build time (PUBLIC_API_BASE_URL is inlined into
 * the client script), which is why the build happens here, with the test API's
 * address, into a directory of its own. The real `frontend/dist` is untouched.
 */
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, FRONTEND_DIR, SITE } from '../support/env.js';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../.tmp/site');

execFileSync('npm', ['run', 'build', '--', '--outDir', OUT], {
  cwd: FRONTEND_DIR,
  stdio: 'inherit',
  // No preview lock in the suite's build, whatever frontend/.env says.
  env: { ...process.env, PUBLIC_API_BASE_URL: API, SITE_URL: SITE, PUBLIC_SITE_PASSWORD_HASH: '' },
});

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

/** A path is served if it is a file, or a directory holding index.html. */
const resolveFile = (pathname) => {
  const target = normalize(join(OUT, decodeURIComponent(pathname)));
  if (!target.startsWith(OUT)) return null; // never walk out of the site folder
  if (existsSync(target) && statSync(target).isFile()) return target;
  const index = join(target, 'index.html');
  return existsSync(index) ? index : null;
};

createServer((request, response) => {
  const file = resolveFile(new URL(request.url, SITE).pathname);
  if (!file) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    return response.end('not found');
  }
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(response);
}).listen(Number(new URL(SITE).port), () => console.log(`serving ${OUT} on ${SITE}`));
