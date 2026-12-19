import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { importSrc } from './setup.js';

/** GET /sitemap.xml over HTTP, with a service that answers or fails on demand. */
const { createApp } = await importSrc('app.js');

let server;
let base;
let answer;

before(async () => {
  const service = { xml: async () => (answer instanceof Error ? Promise.reject(answer) : answer) };
  server = createApp({ usersService: {}, sitemap: { service } }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

describe('GET /sitemap.xml', () => {
  test('200 as XML, cacheable for ten minutes', async () => {
    answer = '<?xml version="1.0"?><urlset/>';
    const res = await fetch(`${base}/sitemap.xml`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^application\/xml/);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=600');
    assert.equal(await res.text(), answer);
  });

  test('503 with a retry hint when it cannot be built, and nothing internal in the body', async () => {
    answer = new Error('mongodb://secret@host refused');
    const quiet = console.error;
    console.error = () => {};
    try {
      const res = await fetch(`${base}/sitemap.xml`);
      assert.equal(res.status, 503);
      assert.equal(res.headers.get('retry-after'), '60');
      const body = await res.text();
      assert.ok(!body.includes('mongodb'));
    } finally {
      console.error = quiet;
    }
  });
});
