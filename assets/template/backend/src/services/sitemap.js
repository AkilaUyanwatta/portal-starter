/**
 * The site's sitemap: its public pages. Served by this API, not the site; the
 * site's robots.txt points to it, which the sitemap protocol allows for a
 * sitemap on another host.
 */

/** The site's own pages worth a crawler's time: not sign-in or admin. */
export const SECTION_PAGES = ['/'];

const escapeXml = (text) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

/**
 * @param {string} siteBaseUrl the site's origin, e.g. https://www.example.com
 * @param {string[]} [itemPaths] more public pages, e.g. one per published record
 * @returns {string} the sitemap XML
 */
export function buildSitemap(siteBaseUrl, itemPaths = []) {
  const base = siteBaseUrl.replace(/\/+$/, '');
  const paths = [...SECTION_PAGES, ...itemPaths];
  const entries = paths.map((path) => `<url><loc>${escapeXml(`${base}${path}`)}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`;
}

/**
 * @param {{ siteBaseUrl: string, itemPaths?: () => Promise<string[]> }} deps
 *   itemPaths: the project's public item pages (e.g. from a service); without it, the section pages only
 */
export function createSitemapService({ siteBaseUrl, itemPaths }) {
  return { xml: async () => buildSitemap(siteBaseUrl, itemPaths ? await itemPaths() : []) };
}
