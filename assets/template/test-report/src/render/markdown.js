/** The report as Markdown: summary first, then every test, module by module. */
import { STATUS_LABEL, counts, formatDuration } from '../model.js';
import { fullName, summarize } from '../summary.js';
import { PRODUCT_NAME } from '../brand.js';

const ICON = { passed: '✅', failed: '❌', skipped: '⏭️', todo: '📝' };

/** Safe inside a Markdown table cell. */
const cell = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const table = (headers, rows) =>
  [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n');
const anchor = (text) => text.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/\s+/g, '-');
const fence = (text) => ['```text', String(text).replace(/```/g, "'''"), '```'].join('\n');

export function renderMarkdown(report) {
  const s = summarize(report);
  const out = [];
  const push = (...lines) => out.push(...lines, '');

  push(`# Test Report: ${PRODUCT_NAME}`);
  push(
    table(['', ''], [
      ['Generated', report.generatedAt.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })],
      ['Branch / commit', `${report.git.branch ?? '?'} @ ${report.git.commit ?? '?'}${report.git.subject ? ` (${report.git.subject})` : ''}`],
      ['Uncommitted changes', report.git.uncommitted === null ? 'unknown' : `${report.git.uncommitted} file(s)`],
      ['Environment', `Node ${process.versions.node} on ${report.platform}`],
      ['Total run time', formatDuration(report.wallMs)],
    ]),
  );

  // ---------- summary ----------
  push('## Summary');
  push(`**Result: ${s.verdict === 'PASS' ? '✅ PASS' : '❌ FAIL'}**. ${s.headline}`);
  push(
    table(['Tests', 'Passed', 'Failed', 'Skipped', 'Suites run'], [
      [s.overall.total, s.overall.passed, s.overall.failed, s.overall.skipped + s.overall.todo, s.suitesRan],
    ]),
  );

  push('### By suite');
  push(
    table(['Suite', 'Status', 'Tests', 'Passed', 'Failed', 'Skipped', 'Time'], s.suiteRows.map((row, i) => [
      `[${row.suite.title}](#${anchor(`${i + 1}. ${row.suite.title}`)})`, row.status, row.counts.total, row.counts.passed, row.counts.failed, row.counts.skipped + row.counts.todo, row.time,
    ])),
  );
  if (s.notes.length) push(s.notes.map((note) => `> ${note}`).join('\n>\n'));

  push('### Failures');
  if (s.failures.length === 0) push('None.');
  else push(s.failures.map(({ suite, module, test }) => `- **${suite.title}** › \`${module.file}\` › ${fullName(test)}: ${firstLine(test.error?.message)}`).join('\n'));

  push('### By area');
  push(
    table(['Suite', 'Area', 'File', 'Tests', 'Passed', 'Failed', 'Skipped', 'Time'], s.moduleRows.map(({ suite, module, counts: c }) => [
      suite.title, module.area, `\`${module.file}\``, c.total, c.passed, c.failed, c.skipped + c.todo, formatDuration(c.durationMs),
    ])),
  );

  push('### Slowest tests');
  push(table(['#', 'Suite', 'Test', 'Time'], s.slowest.map(({ suite, test }, i) => [i + 1, suite.title, fullName(test), formatDuration(test.durationMs)])));

  // ---------- details ----------
  push('## Detailed results');
  push(`Legend: ${Object.entries(ICON).map(([status, icon]) => `${icon} ${STATUS_LABEL[status]}`).join(' · ')}`);

  report.suites.forEach((suite, i) => {
    const c = counts(suite.modules.flatMap((module) => module.tests));
    push(`### ${i + 1}. ${suite.title}`);
    push(suite.description);
    push(`**${s.suiteRows[i].status}**: ${c.total} tests, ${c.passed} passed, ${c.failed} failed, ${c.skipped + c.todo} skipped, ${formatDuration(suite.durationMs)}.`);
    if (suite.reason) push(`> ${suite.reason}.`);
    if (suite.note) push(`> ${suite.note}`);
    if (suite.log) push('Runner output (last lines):', fence(suite.log));

    suite.modules.forEach((module, j) => {
      const m = counts(module.tests);
      push(`#### ${i + 1}.${j + 1} ${module.area}`);
      push(`\`${module.file}\`: ${m.total} tests, ${m.passed} passed, ${m.failed} failed, ${m.skipped + m.todo} skipped.`);
      push(
        table(['#', 'Group', 'Test', 'Result', 'Time'], module.tests.map((test, k) => [
          k + 1,
          test.path.join(' › '),
          test.name,
          `${ICON[test.status]} ${STATUS_LABEL[test.status]}${test.skipReason ? ` (${test.skipReason})` : ''}${test.note ? ` (${test.note})` : ''}`,
          formatDuration(test.durationMs),
        ])),
      );
      const failed = module.tests.filter((test) => test.status === 'failed');
      failed.forEach((test) => {
        push(`**❌ ${fullName(test)}**`, fence([test.error?.message ?? 'failed', test.error?.stack].filter(Boolean).join('\n\n')));
      });
    });
  });

  return out.join('\n');
}

const firstLine = (text) => String(text ?? 'failed').trim().split('\n')[0].slice(0, 200);
