/**
 * Prints the HTML report to PDF with the Chromium the e2e suite already
 * installs (e2e/node_modules/@playwright/test), so the PDF needs no install of
 * its own. Returns null when that browser is not available; the caller then
 * skips the PDF and says why, and the Markdown and Word reports still stand.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { REPO_ROOT } from '../lib/system.js';
import { renderHtml } from './html.js';
import { PRODUCT_NAME } from '../brand.js';

function loadChromium() {
  try {
    return createRequire(path.join(REPO_ROOT, 'e2e/package.json'))('@playwright/test').chromium;
  } catch {
    return null;
  }
}

const FOOTER = `<div style="width:100%;font-size:8px;color:#5B6470;text-align:center;font-family:Helvetica,Arial,sans-serif">
  Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`;

/** @returns {Promise<{ pdf: Buffer } | { skipped: string }>} */
export async function renderPdf(report, verdictLabel) {
  const chromium = loadChromium();
  if (!chromium) return { skipped: 'the e2e dependencies are not installed (cd e2e && npm install)' };

  let browser;
  try {
    browser = await chromium.launch();
  } catch {
    return { skipped: 'Chromium is not installed (cd e2e && npm run install:browsers)' };
  }
  try {
    const page = await browser.newPage();
    await page.setContent(renderHtml(report), { waitUntil: 'load' });
    const header = `<div style="width:100%;font-size:8px;color:#5B6470;text-align:right;padding-right:16mm;font-family:Helvetica,Arial,sans-serif">
      ${PRODUCT_NAME} · Test Report · ${verdictLabel}</div>`;
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: header,
      footerTemplate: FOOTER,
      margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' },
    });
    return { pdf };
  } finally {
    await browser.close();
  }
}
