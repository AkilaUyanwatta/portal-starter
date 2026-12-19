/**
 * The report as one self-contained HTML page, styled like the Word report.
 * It exists to be printed to PDF (render/pdf.js); nothing else loads it.
 */
import { STATUS_LABEL, counts, formatDuration } from '../model.js';
import { fullName, summarize } from '../summary.js';
import { PRODUCT_NAME } from '../brand.js';

const esc = (value) =>
  String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const table = (headers, rows, { cls = '', widths } = {}) => `
<table class="${cls}">
  ${widths ? `<colgroup>${widths.map((w) => `<col style="width:${w}%">`).join('')}</colgroup>` : ''}
  <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>
</table>`;

const status = (value, extra = '') => `<span class="s-${value}">${STATUS_LABEL[value]}</span>${extra ? `<div class="muted small">${esc(extra)}</div>` : ''}`;
const num = (value, cls) => (value ? `<span class="${cls}">${value}</span>` : String(value));

const CSS = `
  @page { size: A4; margin: 18mm 16mm 18mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: Calibri, "Segoe UI", Helvetica, Arial, sans-serif; color: #1D232B; font-size: 10.5pt; line-height: 1.4; margin: 0; }
  .brand { color: #23756F; font-weight: 700; letter-spacing: .2em; font-size: 11pt; margin-top: 8mm; }
  h1.title { break-before: auto; color: #1F3A5F; font-size: 28pt; margin: 2mm 0 6mm; padding-bottom: 3mm; border-bottom: 2px solid #A86A12; }
  h1 { color: #1F3A5F; font-size: 17pt; margin: 0 0 4mm; padding-bottom: 2mm; border-bottom: 1.5px solid #A86A12; break-before: page; }
  h2 { color: #23756F; font-size: 13.5pt; margin: 7mm 0 2.5mm; break-after: avoid; }
  h2.suite { break-before: page; margin-top: 0; }
  h3 { color: #1F3A5F; font-size: 11pt; margin: 6mm 0 1mm; break-after: avoid; }
  p { margin: 0 0 2.5mm; }
  table { width: 100%; border-collapse: collapse; margin: 1mm 0 4mm; table-layout: fixed; }
  th { background: #1F3A5F; color: #fff; text-align: left; font-weight: 700; padding: 1.4mm 2mm; font-size: 9pt; }
  td { border: 1px solid #D0D5DD; padding: 1.2mm 2mm; vertical-align: top; font-size: 9pt; overflow-wrap: anywhere; }
  tbody tr:nth-child(even) td { background: #F5F7FA; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  table.run { width: 60%; } table.run td:first-child { font-weight: 700; width: 35%; }
  table.big td { font-size: 12pt; font-weight: 700; }
  table.tests td { font-size: 8pt; }
  .verdict { padding: 4mm 6mm; border-left: 6px solid; margin: 0 0 4mm; }
  .verdict.pass { background: #ECF7F0; border-color: #1E7B45; } .verdict.fail { background: #FDECEA; border-color: #B42318; }
  .verdict strong { font-size: 16pt; display: block; }
  .pass strong { color: #1E7B45; } .fail strong { color: #B42318; }
  .note { border-left: 3px solid #A86A12; padding: 1mm 3mm; color: #5B6470; font-style: italic; margin: 0 0 2.5mm; }
  .s-passed { color: #1E7B45; font-weight: 700; } .s-failed { color: #B42318; font-weight: 700; }
  .s-skipped { color: #6B7280; font-weight: 700; } .s-todo { color: #A86A12; font-weight: 700; }
  .muted { color: #5B6470; } .small { font-size: 7.5pt; } code, .mono { font-family: Consolas, Menlo, monospace; font-size: 8pt; }
  pre { background: #F2F4F7; padding: 2mm 3mm; font-size: 7.5pt; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0 0 3mm; }
  .failed-title { color: #B42318; font-weight: 700; margin: 3mm 0 1mm; }
`;

export function renderHtml(report) {
  const s = summarize(report);
  const pass = s.verdict === 'PASS';
  const out = [];

  out.push(`<div class="brand">${esc(PRODUCT_NAME.toUpperCase())}</div><h1 class="title">Test Report</h1>`);
  out.push(table(['Run', ''], [
    ['Generated', esc(report.generatedAt.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' }))],
    ['Branch / commit', esc(`${report.git.branch ?? '?'} @ ${report.git.commit ?? '?'}${report.git.subject ? ` (${report.git.subject})` : ''}`)],
    ['Uncommitted changes', esc(report.git.uncommitted === null ? 'unknown' : `${report.git.uncommitted} file(s)`)],
    ['Environment', esc(`Node ${process.versions.node} on ${report.platform}`)],
    ['Total run time', esc(formatDuration(report.wallMs))],
  ], { cls: 'run' }));

  // ---------- summary ----------
  out.push(`<h1>1. Summary</h1>`);
  out.push(`<div class="verdict ${pass ? 'pass' : 'fail'}"><strong>Result: ${s.verdict}</strong>${esc(s.headline)}</div>`);
  out.push(table(['Tests', 'Passed', 'Failed', 'Skipped', 'Suites run'], [[
    s.overall.total, num(s.overall.passed, 's-passed'), num(s.overall.failed, 's-failed'), s.overall.skipped + s.overall.todo, esc(s.suitesRan),
  ]], { cls: 'big' }));

  out.push(`<h2>By suite</h2>`);
  out.push(table(['Suite', 'Status', 'Tests', 'Passed', 'Failed', 'Skipped', 'Time'], s.suiteRows.map((row) => [
    `<strong>${esc(row.suite.title)}</strong>`,
    `<span class="${row.suite.status === 'ran' ? 's-passed' : row.suite.status === 'error' ? 's-failed' : 's-skipped'}">${esc(row.status)}</span>`,
    row.counts.total, row.counts.passed, num(row.counts.failed, 's-failed'), row.counts.skipped + row.counts.todo, esc(row.time),
  ]), { widths: [34, 14, 9, 10, 9, 10, 14] }));
  s.notes.forEach((note) => out.push(`<p class="note">${esc(note)}</p>`));

  out.push(`<h2>Failures</h2>`);
  out.push(s.failures.length === 0
    ? `<p class="s-passed">None.</p>`
    : table(['Suite', 'File', 'Test', 'Message'], s.failures.map(({ suite, module, test }) => [
      esc(suite.title), `<span class="mono">${esc(module.file)}</span>`, esc(fullName(test)),
      `<span class="s-failed">${esc(String(test.error?.message ?? 'failed').trim().split('\n')[0].slice(0, 200))}</span>`,
    ]), { widths: [18, 22, 30, 30] }));

  out.push(`<h2>By area</h2>`);
  out.push(table(['Area', 'File', 'Tests', 'Passed', 'Failed', 'Skipped', 'Time'], s.moduleRows.map(({ module, counts: c }) => [
    esc(module.area), `<span class="mono">${esc(module.file.split('/').pop())}</span>`, c.total, c.passed,
    num(c.failed, 's-failed'), c.skipped + c.todo, esc(formatDuration(c.durationMs)),
  ]), { widths: [38, 22, 8, 8, 8, 8, 8] }));

  out.push(`<h2>Slowest tests</h2>`);
  out.push(table(['#', 'Suite', 'Test', 'Time'], s.slowest.map(({ suite, test }, i) => [
    i + 1, esc(suite.title), esc(fullName(test)), esc(formatDuration(test.durationMs)),
  ]), { widths: [5, 25, 58, 12] }));

  // ---------- details ----------
  out.push(`<h1>2. Detailed results</h1>`);
  out.push(`<p>Every test in every suite, grouped by file. Legend: ${Object.keys(STATUS_LABEL).map((k) => status(k)).join(' · ')}</p>`);

  report.suites.forEach((suite, i) => {
    const c = counts(suite.modules.flatMap((module) => module.tests));
    out.push(`<h2 class="${i > 0 ? 'suite' : ''}">2.${i + 1} ${esc(suite.title)}</h2>`);
    out.push(`<p>${esc(suite.description)}</p>`);
    out.push(`<p><strong>${esc(s.suiteRows[i].status)}:</strong> ${c.total} tests, <span class="s-passed">${c.passed} passed</span>, ${num(c.failed, 's-failed')} failed, ${c.skipped + c.todo} skipped, ${esc(formatDuration(suite.durationMs))}.</p>`);
    if (suite.reason) out.push(`<p class="note">${esc(suite.reason)}.</p>`);
    if (suite.note) out.push(`<p class="note">${esc(suite.note)}</p>`);
    if (suite.log) out.push(`<p><strong>Runner output (last lines):</strong></p><pre>${esc(suite.log)}</pre>`);

    suite.modules.forEach((module, j) => {
      const m = counts(module.tests);
      out.push(`<h3>2.${i + 1}.${j + 1} ${esc(module.area)}</h3>`);
      out.push(`<p class="muted"><span class="mono">${esc(module.file)}</span> &nbsp; ${m.total} tests, ${m.passed} passed, ${m.failed} failed, ${m.skipped + m.todo} skipped</p>`);
      out.push(table(['#', 'Group', 'Test', 'Result', 'Time'], module.tests.map((test, k) => [
        k + 1, `<span class="muted">${esc(test.path.join(' › '))}</span>`, esc(test.name),
        status(test.status, test.skipReason ?? test.note ?? ''), esc(formatDuration(test.durationMs)),
      ]), { cls: 'tests', widths: [5, 27, 46, 12, 10] }));
      module.tests.filter((test) => test.status === 'failed').forEach((test) => {
        out.push(`<p class="failed-title">Failed: ${esc(fullName(test))}</p>`);
        out.push(`<pre>${esc([test.error?.message ?? 'failed', test.error?.stack].filter(Boolean).join('\n\n'))}</pre>`);
      });
    });
  });

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(PRODUCT_NAME)}: Test Report</title><style>${CSS}</style></head><body>${out.join('\n')}</body></html>`;
}
