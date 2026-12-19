/**
 * The site's sitemap, for search engines.
 *
 * API contract
 *
 *   GET /sitemap.xml
 *     Public, cached 10 minutes. The site's public pages. The site's
 *     robots.txt names this address.
 *     200 application/xml; 503 when it has never been built and cannot be now
 */
import { Router } from 'express';

/** @param {{ service: any }} deps */
export function sitemapRoutes({ service }) {
  const router = Router();

  router.get('/sitemap.xml', async (req, res) => {
    let xml;
    try {
      xml = await service.xml();
    } catch (error) {
      console.error(`sitemap: could not be built: ${error?.name ?? 'Error'}`);
      res.set('retry-after', '60');
      return res.status(503).type('text/plain').send('The sitemap is not available just now.');
    }
    res.set('cache-control', 'public, max-age=600');
    res.type('application/xml').send(xml);
  });

  return router;
}
