import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { importSrc } from './setup.js';

/** The sitemap, called directly. */
const { SECTION_PAGES, buildSitemap, createSitemapService } = await importSrc('services/sitemap.js');

const SITE = 'https://portal.test';
const locs = (xml) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);

describe('buildSitemap', () => {
  const xml = buildSitemap(`${SITE}/`);

  test('a sitemaps.org urlset', () => {
    assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
    assert.match(xml, /<\/urlset>\n$/);
  });

  test('every public page, on the site\'s own origin', () => {
    assert.deepEqual(locs(xml), SECTION_PAGES.map((path) => `${SITE}${path}`));
    assert.deepEqual(SECTION_PAGES, ['/']);
  });

  test('item pages follow the section pages', () => {
    assert.deepEqual(locs(buildSitemap(SITE, ['/items/one', '/items/a&b'])).slice(SECTION_PAGES.length), [
      `${SITE}/items/one`,
      `${SITE}/items/a&amp;b`,
    ]);
  });

  test('XML special characters in an address are escaped', () => {
    const escaped = buildSitemap('https://a.test/?q=1&r=<2>');
    assert.ok(escaped.includes('&amp;r=&lt;2&gt;'));
    assert.ok(!/&r=/.test(escaped));
  });
});

describe('createSitemapService', () => {
  test('answers the sitemap for its site', async () => {
    const service = createSitemapService({ siteBaseUrl: SITE });
    assert.equal(await service.xml(), buildSitemap(SITE));
  });

  test('with itemPaths, lists the item pages as they are now', async () => {
    let slugs = ['/first'];
    const service = createSitemapService({ siteBaseUrl: SITE, itemPaths: async () => slugs });
    assert.equal(await service.xml(), buildSitemap(SITE, ['/first']));
    slugs = ['/first', '/second'];
    assert.equal(await service.xml(), buildSitemap(SITE, ['/first', '/second']));
  });

  test('a failing itemPaths read rejects, so the route answers 503', async () => {
    const service = createSitemapService({ siteBaseUrl: SITE, itemPaths: async () => Promise.reject(new Error('down')) });
    await assert.rejects(service.xml(), /down/);
  });
});
