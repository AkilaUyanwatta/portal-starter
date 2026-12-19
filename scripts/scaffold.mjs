#!/usr/bin/env node
/**
 * Creates a new project from the starter template (../assets/template).
 *
 *   node scaffold.mjs <target-dir> --name "Acme Portal" [--slug acme-portal] [--prefix acme] [--git]
 *
 * --name    the product name people see (site title, emails, test report). Required.
 * --slug    lowercase-hyphenated id for package names, the database and the Mongo app name.
 *           Default: made from --name.
 * --prefix  the browser localStorage prefix ("<prefix>.auth"). Default: the slug. Two projects
 *           served from the same origin (both on localhost:4321 in dev) need different prefixes,
 *           or signing in to one signs you in to the other.
 * --git     run `git init` in the new project (no commit is made).
 *
 * Refuses to write into a directory that exists and is not empty. No dependencies: Node 22+ only.
 */
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '../assets/template');

// Never copied: installs, builds and test output, should any exist in the template folder.
const SKIP = new Set(['node_modules', 'dist', '.astro', 'test-results', 'playwright-report', '.tmp', 'reports', '.DS_Store']);
const SKIP_PATHS = new Set(['frontend/public/_img', 'frontend/src/data/generated-images.json']);
const TEXT = new Set(['.js', '.mjs', '.ts', '.astro', '.json', '.md', '.css', '.html', '.yml', '.yaml', '.example', '.command', '.svg', '.txt', '']);

function fail(message) {
  console.error(`scaffold: ${message}`);
  process.exit(1);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' },
    slug: { type: 'string' },
    prefix: { type: 'string' },
    git: { type: 'boolean', default: false },
  },
});

const [targetArg] = positionals;
if (!targetArg) fail('usage: node scaffold.mjs <target-dir> --name "Product Name" [--slug product-name] [--prefix product] [--git]');

const name = values.name?.trim();
if (!name) fail('--name is required, e.g. --name "Acme Portal"');
// The name lands inside single- and double-quoted JS strings and an unquoted .env value.
if (/['"`\\$<>\n]/.test(name)) fail('--name may not contain quotes, backslashes, $, < or >. Set a fancier name in frontend/src/data/site.ts afterwards.');

const slugify = (text) => text.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const slug = values.slug ?? slugify(name);
if (!/^[a-z][a-z0-9-]{1,40}$/.test(slug) || slug.endsWith('-')) {
  fail(`slug "${slug}" must be 2-41 characters of a-z, 0-9 and "-", starting with a letter. Pass --slug.`);
}
const prefix = values.prefix ?? slug;
if (!/^[a-z][a-z0-9-]{0,30}$/.test(prefix)) fail(`prefix "${prefix}" must be lowercase letters, digits and "-".`);
const dbName = slug.replace(/-/g, '_');

const target = resolve(targetArg);
try {
  const entries = await readdir(target);
  if (entries.length) fail(`${target} exists and is not empty`);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

// 1. Copy the template.
await mkdir(target, { recursive: true });
await cp(TEMPLATE, target, {
  recursive: true,
  filter: (source) => {
    const rel = relative(TEMPLATE, source).split('\\').join('/');
    if (!rel) return true;
    if (SKIP_PATHS.has(rel)) return false;
    return !rel.split('/').some((part) => SKIP.has(part));
  },
});

// 2. Rename: the template is a working app called "Starter App" (starter-app / starter_app).
const replacements = [
  ['Starter App', name],
  ['starter-app', slug],
  ['starter_app', dbName],
  // The localStorage prefix: the site's config and the e2e fixtures that read the session.
  ['export const STORAGE_PREFIX = "portal";', `export const STORAGE_PREFIX = "${prefix}";`],
  ['("portal.auth", "portal.lang")', `("${prefix}.auth", "${prefix}.lang")`],
  ["export const AUTH_KEY = 'portal.auth';", `export const AUTH_KEY = '${prefix}.auth';`],
];

async function* files(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (entry.isFile()) yield path;
  }
}

let changed = 0;
for await (const path of files(target)) {
  if (!TEXT.has(extname(path)) && !path.endsWith('.gitignore')) continue;
  const before = await readFile(path, 'utf8');
  let after = before;
  for (const [from, to] of replacements) after = after.split(from).join(to);
  if (after !== before) {
    await writeFile(path, after);
    changed += 1;
  }
}

// 3. Local env files: the backend gets its own signing secret, so no two projects share one.
const backendExample = await readFile(join(target, 'backend/.env.example'), 'utf8');
await writeFile(
  join(target, 'backend/.env'),
  backendExample.replace(/^AUTH_SECRET=.*$/m, `AUTH_SECRET=${randomBytes(32).toString('hex')}`),
);
await writeFile(join(target, 'frontend/.env'), await readFile(join(target, 'frontend/.env.example'), 'utf8'));

if (values.git) {
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: target, stdio: 'inherit' });
  } catch {
    console.warn('scaffold: git init failed; the project is there, initialise it yourself.');
  }
}

const isMac = process.platform === 'darwin';
console.log(`
Created "${name}" in ${target}
  slug ${slug} · database ${dbName} · localStorage prefix ${prefix} · ${changed} files renamed
  backend/.env written with a fresh AUTH_SECRET (git-ignored)

Next:
  cd ${(() => { const rel = relative(process.cwd(), target); return !rel ? '.' : rel.startsWith('..') ? target : rel; })()}
  (cd backend && npm install) && (cd frontend && npm install)
  # MongoDB on localhost:27017, and for uploads: docker compose up -d
  ${isMac ? './start.command        # opens the API (:4001) and the site (:4321)' : '(cd backend && npm run dev) & (cd frontend && npm run dev)'}
  The first run prints the generated administrator password once.
`);

// Sanity: the copy really happened.
await stat(join(target, 'README.md'));
