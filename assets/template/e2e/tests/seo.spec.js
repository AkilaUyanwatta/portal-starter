import { expect, test } from '../support/fixtures.js';
import { API, SITE } from '../support/env.js';

/**
 * What search engines are given: robots.txt from the build, the sitemap from
 * the API, and schema.org data on the home page. Which pages the sitemap
 * lists, and how, is the backend's unit tests.
 */

const jsonLd = (page, selector) =>
  page.locator(selector).evaluateAll((scripts) => scripts.map((script) => JSON.parse(script.textContent)).flat());

test('robots.txt keeps staff pages out and names the API\'s sitemap', async ({ anonymous: page }) => {
  const response = await page.request.get(`${SITE}/robots.txt`);
  expect(response.status()).toBe(200);
  const text = await response.text();
  for (const line of ['User-agent: *', 'Disallow: /admin/', 'Disallow: /login', 'Disallow: /set-password', `Sitemap: ${API}/sitemap.xml`]) {
    expect(text).toContain(line);
  }
});

test('the sitemap lists the public pages, at the site\'s own address', async ({ api }) => {
  const response = await api.request.get(`${API}/sitemap.xml`);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^application\/xml/);
  const xml = await response.text();
  const locations = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
  expect(locations).toEqual([`${SITE}/`]);
});

test('the home page describes the site and the organisation that runs it', async ({ anonymous: page }) => {
  await page.goto('/');
  const data = await jsonLd(page, 'script[type="application/ld+json"]');
  expect(data.map((item) => item['@type']).sort()).toEqual(['Organization', 'WebSite']);

  const site = data.find((item) => item['@type'] === 'WebSite');
  const organization = data.find((item) => item['@type'] === 'Organization');
  expect(site.url).toBe(`${SITE}/`);
  expect(site.name).toBeTruthy();
  expect(site.potentialAction).toBeUndefined();
  expect(organization).toMatchObject({ name: site.name, url: `${SITE}/` });
});
