/**
 * The Playwright browser tests in e2e/. They start their own API and site
 * against a throwaway database, so they need MongoDB on localhost:27017; the
 * photo-upload tests also need the S3 emulator and skip themselves without it.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { moduleFor } from '../model.js';
import { REPO_ROOT, portOpen, run, stripAnsi } from '../lib/system.js';

const E2E = path.join(REPO_ROOT, 'e2e');

const META = {
  id: 'e2e',
  title: 'End-to-end browser tests',
  description:
    'A real browser clicking through a freshly built copy of the site, backed by its own API and a ' +
    'throwaway database: signing in, invitations, user administration, the activity log and galleries.',
};

const MAX_MESSAGE = 1500;

function statusOf(test) {
  const last = test.results?.at(-1);
  if (test.status === 'skipped' || last?.status === 'skipped') return 'skipped';
  if (test.status === 'expected' || test.status === 'flaky') return 'passed';
  return 'failed';
}

/** Playwright's nested suites and specs, flattened to one row per test. */
function collect(suite, trail, rows) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      const status = statusOf(test);
      const row = {
        path: trail,
        name: spec.title,
        status,
        durationMs: (test.results ?? []).reduce((sum, result) => sum + (result.duration ?? 0), 0),
      };
      const skip = test.annotations?.find((annotation) => annotation.type === 'skip');
      if (status === 'skipped' && skip?.description) row.skipReason = skip.description;
      if (test.status === 'flaky') row.note = 'passed on a retry';
      const error = test.results?.at(-1)?.error;
      if (status === 'failed' && error) {
        row.error = {
          message: stripAnsi(error.message ?? String(error.value ?? 'failed')).slice(0, MAX_MESSAGE),
          stack: error.stack ? stripAnsi(error.stack).split('\n').filter((line) => line.includes(' at ')).slice(0, 3).join('\n') : undefined,
        };
      }
      rows.push(row);
    }
  }
  for (const child of suite.suites ?? []) collect(child, [...trail, child.title], rows);
  return rows;
}

export async function runE2e({ rawDir }) {
  const bail = (status, reason, extra = {}) => ({ ...META, status, reason, durationMs: 0, modules: [], ...extra });

  if (!existsSync(path.join(E2E, 'node_modules'))) {
    return bail('not-run', 'e2e dependencies are not installed (cd e2e && npm install && npm run install:browsers)');
  }
  if (!(await portOpen('localhost', 27017))) {
    return bail('not-run', 'MongoDB is not running on localhost:27017, which the browser tests need');
  }
  const storageUp = await portOpen('localhost', 3900);

  const output = path.join(rawDir, 'e2e.json');
  rmSync(output, { force: true });
  console.log('\n▶ End-to-end browser tests (under a minute)\n');
  const result = await run(path.join(E2E, 'node_modules/.bin/playwright'), ['test', '--reporter=line,json'], {
    cwd: E2E,
    env: { PLAYWRIGHT_JSON_OUTPUT_NAME: output, FORCE_COLOR: '0' },
  });

  if (!existsSync(output)) {
    return bail('error', `Playwright produced no results (exit code ${result.code})`, { durationMs: result.durationMs, log: result.log });
  }

  const report = JSON.parse(readFileSync(output, 'utf8'));
  const modules = (report.suites ?? [])
    .map((file) => moduleFor(path.join('e2e/tests', file.file ?? file.title), collect(file, [], []), 'e2e:'))
    .sort((a, b) => a.file.localeCompare(b.file));

  const suite = { ...META, status: 'ran', durationMs: report.stats?.duration ?? result.durationMs, modules };
  if (!storageUp) suite.note = 'The S3 emulator was not running (docker compose up -d), so the photo-upload tests skipped themselves.';

  const globalErrors = (report.errors ?? []).map((error) => stripAnsi(error.message ?? String(error)));
  if (globalErrors.length) {
    suite.log = globalErrors.join('\n\n').slice(0, 4000);
    if (modules.every((module) => module.tests.length === 0)) {
      return { ...suite, status: 'error', reason: 'Playwright could not start the tests (see the log)' };
    }
  }
  return suite;
}
