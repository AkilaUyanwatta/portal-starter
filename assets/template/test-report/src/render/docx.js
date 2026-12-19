/** The report as a Word document: the same content as the Markdown, formatted for reading and printing. */
import {
  AlignmentType, BorderStyle, Document, Footer, HeadingLevel, Header, Packer, PageNumber, Paragraph,
  ShadingType, Table, TableCell, TableOfContents, TableRow, TextRun, VerticalAlign, WidthType,
} from 'docx';
import { STATUS_LABEL, counts, formatDuration } from '../model.js';
import { fullName, summarize } from '../summary.js';
import { PRODUCT_NAME } from '../brand.js';

const FONT = 'Calibri';
const NAVY = '1F3A5F', TEAL = '23756F', AMBER = 'A86A12', GREY = '5B6470', ZEBRA = 'F5F7FA';
const STATUS_COLOR = { passed: '1E7B45', failed: 'B42318', skipped: '6B7280', todo: AMBER };
const CONTENT_W = 9638; // A4 with 0.75" side margins, in DXA

const border = { style: BorderStyle.SINGLE, size: 4, color: 'D0D5DD' };
const borders = { top: border, bottom: border, left: border, right: border };

const text = (value, opts = {}) => new TextRun({ text: String(value ?? ''), ...opts });
const para = (children, opts = {}) =>
  new Paragraph({ spacing: { after: 120, line: 276 }, ...opts, children: Array.isArray(children) ? children : [text(children)] });
const heading = (value, level) => new Paragraph({ heading: level, children: [text(value)] });

/**
 * A table sized to the page. `cells` are strings or { text, color, bold, mono };
 * `size` is the body text size in half-points.
 */
function table(headers, rows, widths, { size = 18 } = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cols = widths.map((w) => Math.floor((w / total) * CONTENT_W));
  cols[cols.length - 1] += CONTENT_W - cols.reduce((a, b) => a + b, 0);
  const cell = (value, i, fill, head) => {
    const c = value && typeof value === 'object' ? value : { text: value };
    return new TableCell({
      borders,
      width: { size: cols[i], type: WidthType.DXA },
      verticalAlign: VerticalAlign.CENTER,
      shading: { type: ShadingType.CLEAR, color: 'auto', fill },
      margins: { top: 50, bottom: 50, left: 90, right: 90 },
      children: String(c.text ?? '').split('\n').map((line) => new Paragraph({
        spacing: { after: 0, line: 240 },
        children: [text(line, { size: head ? size : c.size ?? size, bold: head || c.bold, color: head ? 'FFFFFF' : c.color, font: c.mono ? 'Consolas' : undefined })],
      })),
    });
  };
  return new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: cols,
    rows: [
      new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(h, i, NAVY, true)) }),
      ...rows.map((row, r) => new TableRow({ cantSplit: true, children: row.map((v, i) => cell(v, i, r % 2 ? ZEBRA : 'FFFFFF')) })),
    ],
  });
}

const statusCell = (status, extra = '') => ({ text: `${STATUS_LABEL[status]}${extra}`, color: STATUS_COLOR[status], bold: true });
const gap = () => new Paragraph({ spacing: { after: 160 }, children: [] });
const quote = (value, color = AMBER) =>
  new Paragraph({
    spacing: { after: 120 },
    indent: { left: 200 },
    border: { left: { style: BorderStyle.SINGLE, size: 18, color, space: 8 } },
    children: [text(value, { italics: true, color: GREY, size: 20 })],
  });
const codeBlock = (value) =>
  String(value).split('\n').slice(0, 40).map((line) => new Paragraph({
    spacing: { after: 0, line: 240 },
    shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F2F4F7' },
    children: [text(line || ' ', { font: 'Consolas', size: 16 })],
  }));

export async function renderDocx(report) {
  const s = summarize(report);
  const pass = s.verdict === 'PASS';
  const body = [];

  // ---------- title ----------
  body.push(
    para([text(PRODUCT_NAME.toUpperCase(), { bold: true, color: TEAL, size: 24, characterSpacing: 40 })], { spacing: { before: 600, after: 60 } }),
    para([text('Test Report', { bold: true, color: NAVY, size: 56 })], {
      spacing: { after: 240 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: AMBER, space: 6 } },
    }),
    table(['Run', ''], [
      ['Generated', report.generatedAt.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })],
      ['Branch / commit', `${report.git.branch ?? '?'} @ ${report.git.commit ?? '?'}${report.git.subject ? ` (${report.git.subject})` : ''}`],
      ['Uncommitted changes', report.git.uncommitted === null ? 'unknown' : `${report.git.uncommitted} file(s)`],
      ['Environment', `Node ${process.versions.node} on ${report.platform}`],
      ['Total run time', formatDuration(report.wallMs)],
    ], [28, 72], { size: 20 }),
    gap(),
    new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }),
  );

  // ---------- summary ----------
  body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children: [text('1. Summary')] }));
  body.push(
    new Table({
      width: { size: CONTENT_W, type: WidthType.DXA },
      columnWidths: [CONTENT_W],
      rows: [new TableRow({ children: [new TableCell({
        width: { size: CONTENT_W, type: WidthType.DXA },
        shading: { type: ShadingType.CLEAR, color: 'auto', fill: pass ? 'ECF7F0' : 'FDECEA' },
        borders: { top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, left: { style: BorderStyle.SINGLE, size: 36, color: pass ? STATUS_COLOR.passed : STATUS_COLOR.failed } },
        margins: { top: 160, bottom: 160, left: 260, right: 260 },
        children: [
          para([text(`Result: ${s.verdict}`, { bold: true, size: 32, color: pass ? STATUS_COLOR.passed : STATUS_COLOR.failed })], { spacing: { after: 60 } }),
          para([text(s.headline, { size: 22 })], { spacing: { after: 0 } }),
        ],
      })] })],
    }),
    gap(),
    table(['Tests', 'Passed', 'Failed', 'Skipped', 'Suites run'], [[
      { text: s.overall.total, bold: true },
      { text: s.overall.passed, color: STATUS_COLOR.passed, bold: true },
      { text: s.overall.failed, color: s.overall.failed ? STATUS_COLOR.failed : undefined, bold: true },
      s.overall.skipped + s.overall.todo,
      s.suitesRan,
    ]], [20, 20, 20, 20, 20], { size: 22 }),
  );

  body.push(heading('By suite', HeadingLevel.HEADING_2));
  body.push(table(['Suite', 'Status', 'Tests', 'Passed', 'Failed', 'Skipped', 'Time'], s.suiteRows.map((row) => [
    { text: row.suite.title, bold: true },
    { text: row.status, color: row.suite.status === 'ran' ? STATUS_COLOR.passed : row.suite.status === 'error' ? STATUS_COLOR.failed : GREY, bold: true },
    row.counts.total, row.counts.passed,
    { text: row.counts.failed, color: row.counts.failed ? STATUS_COLOR.failed : undefined, bold: row.counts.failed > 0 },
    row.counts.skipped + row.counts.todo, row.time,
  ]), [34, 14, 9, 10, 9, 10, 14], { size: 19 }));
  s.notes.forEach((note) => body.push(quote(note)));

  body.push(heading('Failures', HeadingLevel.HEADING_2));
  if (s.failures.length === 0) body.push(para([text('None.', { color: STATUS_COLOR.passed, bold: true })]));
  else body.push(table(['Suite', 'File', 'Test', 'Message'], s.failures.map(({ suite, module, test }) => [
    suite.title, { text: module.file, mono: true, size: 15 }, fullName(test), { text: firstLine(test.error?.message), color: STATUS_COLOR.failed },
  ]), [18, 22, 30, 30], { size: 17 }));

  body.push(heading('By area', HeadingLevel.HEADING_2));
  body.push(table(['Area', 'File', 'Tests', 'Passed', 'Failed', 'Skipped', 'Time'], s.moduleRows.map(({ module, counts: c }) => [
    module.area, { text: module.file.split('/').pop(), mono: true, size: 15 }, c.total, c.passed,
    { text: c.failed, color: c.failed ? STATUS_COLOR.failed : undefined, bold: c.failed > 0 },
    c.skipped + c.todo, formatDuration(c.durationMs),
  ]), [38, 22, 8, 8, 8, 8, 8], { size: 17 }));

  body.push(heading('Slowest tests', HeadingLevel.HEADING_2));
  body.push(table(['#', 'Suite', 'Test', 'Time'], s.slowest.map(({ suite, test }, i) => [i + 1, suite.title, fullName(test), formatDuration(test.durationMs)]), [5, 25, 58, 12], { size: 17 }));

  // ---------- details ----------
  body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children: [text('2. Detailed results')] }));
  body.push(para([
    text('Every test in every suite, grouped by file. Legend: '),
    ...Object.keys(STATUS_LABEL).flatMap((status, i) => [text(i ? ' · ' : ''), text(STATUS_LABEL[status], { bold: true, color: STATUS_COLOR[status] })]),
  ]));

  report.suites.forEach((suite, i) => {
    const c = counts(suite.modules.flatMap((module) => module.tests));
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_2, pageBreakBefore: i > 0, children: [text(`2.${i + 1} ${suite.title}`)] }));
    body.push(para(suite.description));
    body.push(para([
      text(`${s.suiteRows[i].status}: `, { bold: true }),
      text(`${c.total} tests, `),
      text(`${c.passed} passed`, { color: STATUS_COLOR.passed, bold: true }), text(', '),
      text(`${c.failed} failed`, { color: c.failed ? STATUS_COLOR.failed : undefined, bold: c.failed > 0 }), text(', '),
      text(`${c.skipped + c.todo} skipped, ${formatDuration(suite.durationMs)}.`),
    ]));
    if (suite.reason) body.push(quote(`${suite.reason}.`));
    if (suite.note) body.push(quote(suite.note));
    if (suite.log) body.push(para([text('Runner output (last lines):', { bold: true })]), ...codeBlock(suite.log), gap());

    suite.modules.forEach((module, j) => {
      const m = counts(module.tests);
      body.push(heading(`2.${i + 1}.${j + 1} ${module.area}`, HeadingLevel.HEADING_3));
      body.push(para([
        text(module.file, { font: 'Consolas', size: 17, color: GREY }),
        text(`   ${m.total} tests, ${m.passed} passed, ${m.failed} failed, ${m.skipped + m.todo} skipped`, { size: 18, color: GREY }),
      ]));
      body.push(table(['#', 'Group', 'Test', 'Result', 'Time'], module.tests.map((test, k) => [
        k + 1,
        { text: test.path.join(' › '), color: GREY },
        test.name,
        statusCell(test.status, test.skipReason ? `\n(${test.skipReason})` : test.note ? `\n(${test.note})` : ''),
        formatDuration(test.durationMs),
      ]), [5, 27, 46, 12, 10], { size: 16 }));
      module.tests.filter((test) => test.status === 'failed').forEach((test) => {
        body.push(para([text(`Failed: ${fullName(test)}`, { bold: true, color: STATUS_COLOR.failed })], { spacing: { before: 160, after: 60 } }));
        body.push(...codeBlock([test.error?.message ?? 'failed', test.error?.stack].filter(Boolean).join('\n\n')));
      });
      body.push(gap());
    });
  });

  const doc = new Document({
    creator: 'test-report',
    title: `${PRODUCT_NAME}: Test Report`,
    features: { updateFields: true },
    styles: {
      default: { document: { run: { font: FONT, size: 21, color: '1D232B' } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { size: 34, bold: true, color: NAVY, font: FONT },
          paragraph: { spacing: { before: 0, after: 200 }, outlineLevel: 0, border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: AMBER, space: 6 } } } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { size: 27, bold: true, color: TEAL, font: FONT },
          paragraph: { spacing: { before: 300, after: 120 }, outlineLevel: 1, keepNext: true } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { size: 22, bold: true, color: NAVY, font: FONT },
          paragraph: { spacing: { before: 240, after: 60 }, outlineLevel: 2, keepNext: true } },
      ],
    },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1080, right: 1134, bottom: 1080, left: 1134 } } },
      headers: { default: new Header({ children: [para([text(`${PRODUCT_NAME} · Test Report · ${s.verdict}`, { color: GREY, size: 16 })], { alignment: AlignmentType.RIGHT })] }) },
      footers: { default: new Footer({ children: [para([text('Page ', { color: GREY, size: 16 }), new TextRun({ children: [PageNumber.CURRENT], color: GREY, size: 16 })], { alignment: AlignmentType.CENTER })] }) },
      children: body,
    }],
  });
  return Packer.toBuffer(doc);
}

const firstLine = (value) => String(value ?? 'failed').trim().split('\n')[0].slice(0, 200);
