/**
 * Runs every test suite in the repo and writes the results as Markdown and
 * Word, and prints a PDF, into test-report/reports/: timestamped files plus
 * `latest.*` copies.
 *
 *   npm run report                 all suites
 *   npm run report -- --skip-e2e   backend only (also: npm run report:backend)
 *   npm run report -- --skip-backend
 *
 * A suite whose prerequisites are missing (MongoDB, the e2e install) is
 * reported as "not run" with the reason, not as a failure. Exits 1 when a
 * test fails or a suite could not run, so it can gate a pipeline.
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verdict } from './model.js';
import { renderDocx } from './render/docx.js';
import { renderMarkdown } from './render/markdown.js';
import { renderPdf } from './render/pdf.js';
import { gitInfo } from './lib/system.js';
import { runBackend } from './suites/backend.js';
import { runE2e } from './suites/e2e.js';

const REPORTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../reports');
const RAW = path.join(REPORTS, 'raw');
const flags = new Set(process.argv.slice(2));
const known = new Set(['--skip-e2e', '--skip-backend']);
const unknown = [...flags].filter((flag) => !known.has(flag));
if (unknown.length) {
  console.error(`Unknown option(s): ${unknown.join(' ')}. Known: ${[...known].join(' ')}`);
  process.exit(2);
}

const skipped = (id, title, description) => ({ id, title, description, status: 'not-run', reason: 'skipped by a command-line option', durationMs: 0, modules: [] });

mkdirSync(RAW, { recursive: true });
const started = Date.now();
const generatedAt = new Date();

// Report order: the browser tests first, then the backend unit and integration tests.
const suites = [
  flags.has('--skip-e2e') ? skipped('e2e', 'End-to-end browser tests', '') : await runE2e({ rawDir: RAW }),
  ...(flags.has('--skip-backend')
    ? [skipped('backend-unit', 'Backend unit tests', ''), skipped('backend-integration', 'Backend integration tests (real MongoDB)', '')]
    : await runBackend({ rawDir: RAW })),
];

const report = {
  generatedAt,
  wallMs: Date.now() - started,
  git: gitInfo(),
  platform: `${os.type()} ${os.release()} (${os.arch()})`,
  suites,
};

// Local time, so the file name matches the "Generated" line inside it.
const pad = (n) => String(n).padStart(2, '0');
const stamp = `${generatedAt.getFullYear()}-${pad(generatedAt.getMonth() + 1)}-${pad(generatedAt.getDate())}_${pad(generatedAt.getHours())}-${pad(generatedAt.getMinutes())}`;
const base = path.join(REPORTS, `test-report-${stamp}`);
writeFileSync(`${base}.md`, renderMarkdown(report));
writeFileSync(`${base}.docx`, await renderDocx(report));
writeFileSync(path.join(RAW, 'report.json'), JSON.stringify(report, null, 2));
copyFileSync(`${base}.md`, path.join(REPORTS, 'latest.md'));
copyFileSync(`${base}.docx`, path.join(REPORTS, 'latest.docx'));

const result = verdict(suites);
const printed = await renderPdf(report, result);
if (printed.pdf) {
  writeFileSync(`${base}.pdf`, printed.pdf);
  copyFileSync(`${base}.pdf`, path.join(REPORTS, 'latest.pdf'));
}
console.log(`\n${result === 'PASS' ? '✅' : '❌'} ${result}`);
for (const suite of suites) {
  const tests = suite.modules.flatMap((module) => module.tests);
  const failed = tests.filter((test) => test.status === 'failed').length;
  console.log(`   ${suite.title}: ${suite.status === 'ran' ? `${tests.length} tests, ${failed} failed` : `${suite.status}${suite.reason ? ` (${suite.reason})` : ''}`}`);
}
const written = ['md', 'docx', ...(printed.pdf ? ['pdf'] : [])];
console.log(`\nReports:\n${written.map((ext) => `   ${path.relative(process.cwd(), `${base}.${ext}`)}`).join('\n')}`);
console.log(`   (also copied to ${written.map((ext) => `reports/latest.${ext}`).join(', ')})`);
if (printed.skipped) console.log(`   PDF skipped: ${printed.skipped}`);
process.exit(result === 'PASS' ? 0 : 1);
