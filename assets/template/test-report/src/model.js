/**
 * The one shape both renderers read, whatever runner produced it.
 *
 *   Suite  { id, title, description, status: 'ran' | 'not-run' | 'error', reason?, durationMs,
 *            modules: Module[], log? }
 *   Module { file, area, tests: Test[] }
 *   Test   { path: string[], name, status: 'passed' | 'failed' | 'skipped' | 'todo',
 *            durationMs, skipReason?, error?: { message, stack? } }
 *
 * `path` is the chain of describe blocks above the test, outermost first.
 */
import { AREAS } from './areas.js';

export const STATUSES = ['passed', 'failed', 'skipped', 'todo'];

export function counts(tests) {
  const out = { total: tests.length, passed: 0, failed: 0, skipped: 0, todo: 0, durationMs: 0 };
  for (const test of tests) {
    out[test.status] += 1;
    out.durationMs += test.durationMs;
  }
  return out;
}

export const testsOf = (suite) => suite.modules.flatMap((module) => module.tests);
export const allTests = (suites) => suites.flatMap(testsOf);

/** A module, labelled with its plain-language area when one is known. */
export const moduleFor = (file, tests, prefix = '') => {
  const key = file.split('/').pop().replace(/\.(test|spec)\.m?js$/, '');
  return { file, area: AREAS[prefix + key] ?? key, tests };
};

/** Every test in the whole run that failed, with where it lives. */
export const failures = (suites) =>
  suites.flatMap((suite) =>
    suite.modules.flatMap((module) =>
      module.tests.filter((test) => test.status === 'failed').map((test) => ({ suite, module, test }))));

export const verdict = (suites) => {
  const failed = failures(suites).length;
  const broken = suites.filter((suite) => suite.status === 'error').length;
  return failed === 0 && broken === 0 ? 'PASS' : 'FAIL';
};

export function formatDuration(ms) {
  if (ms < 1) return '<1 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  return `${minutes} min ${Math.round((ms % 60_000) / 1000)} s`;
}

export const STATUS_LABEL = { passed: 'Passed', failed: 'Failed', skipped: 'Skipped', todo: 'To do' };
export const SUITE_STATUS_LABEL = { ran: 'Ran', 'not-run': 'Not run', error: 'Could not run' };
