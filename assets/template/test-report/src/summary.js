/**
 * Everything the summary section says, computed once so the Markdown and the
 * Word report cannot disagree.
 */
import { SUITE_STATUS_LABEL, allTests, counts, failures, formatDuration, testsOf, verdict } from './model.js';

const SLOWEST = 10;

export const fullName = (test) => [...test.path, test.name].join(' › ');

export function summarize(report) {
  const { suites } = report;
  const overall = counts(allTests(suites));
  const ran = suites.filter((suite) => suite.status === 'ran');

  const headline = (() => {
    const failed = overall.failed;
    const broken = suites.filter((suite) => suite.status === 'error').length;
    if (failed === 0 && broken === 0) return `All ${overall.passed} tests that ran passed.`;
    const parts = [];
    if (failed) parts.push(`${failed} test${failed === 1 ? '' : 's'} failed`);
    if (broken) parts.push(`${broken} suite${broken === 1 ? '' : 's'} could not run`);
    return `${parts.join(' and ')}.`;
  })();

  return {
    verdict: verdict(suites),
    headline,
    overall,
    suitesRan: `${ran.length} of ${suites.length}`,
    suiteRows: suites.map((suite) => ({
      suite,
      status: SUITE_STATUS_LABEL[suite.status],
      counts: counts(testsOf(suite)),
      time: formatDuration(suite.durationMs),
    })),
    notes: suites.flatMap((suite) => [
      ...(suite.reason ? [`${suite.title}: ${SUITE_STATUS_LABEL[suite.status].toLowerCase()}, ${suite.reason}.`] : []),
      ...(suite.note ? [`${suite.title}: ${suite.note}`] : []),
    ]),
    moduleRows: suites.flatMap((suite) =>
      suite.modules.map((module) => ({ suite, module, counts: counts(module.tests) }))),
    failures: failures(suites),
    slowest: suites
      .flatMap((suite) => testsOf(suite).map((test) => ({ suite, test })))
      .filter(({ test }) => test.status === 'passed' || test.status === 'failed')
      .sort((a, b) => b.test.durationMs - a.test.durationMs)
      .slice(0, SLOWEST),
  };
}
