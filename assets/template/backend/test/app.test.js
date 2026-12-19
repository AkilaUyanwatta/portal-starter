import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { importSrc, postJson, startServer } from './setup.js';

let request;
let close;

before(async () => {
  ({ request, close } = await startServer());
});

after(() => close());

describe('app', () => {
  test('unknown routes return 404', async () => {
    assert.equal((await request('/nope')).status, 404);
  });

  test('a malformed JSON body is answered with 400, not a stack trace', async () => {
    const res = await request('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"email":',
    });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'invalid json' });
  });

  test('an oversized body is rejected rather than parsed', async () => {
    const res = await request('/auth/login', postJson({ email: 'a'.repeat(20_000), password: 'x' }));
    assert.equal(res.status, 413);
  });

  test('optional feature routes are absent when their dependencies are not wired', async () => {
    // startServer wires the users service and nothing else, which is what lets
    // the rest of the suite run without a bucket or an image pipeline. Making
    // either bundle required would break every one of those files.
    assert.equal((await request('/galleries')).status, 404);
    assert.equal((await request('/events')).status, 404);
    assert.equal((await request('/news')).status, 404);
    assert.equal((await request('/global-images')).status, 404);
    assert.equal((await request('/admin/organizations')).status, 404);
  });
});

describe('CORS', () => {
  test('allows the configured frontend origin', async () => {
    const res = await request('/health', { headers: { origin: 'http://localhost:4321' } });
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:4321');
    // Origin for CORS; Accept-Encoding because JSON may go out compressed.
    assert.equal(res.headers.get('vary'), 'Origin, Accept-Encoding');
  });


  test('answers a preflight for the login request', async () => {
    const res = await request('/auth/login', {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:4321',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    assert.equal(res.status, 204);
    assert.match(res.headers.get('access-control-allow-methods'), /POST/);
    // The admin reset sends DELETE from the site's origin, so the preflight has
    // to allow it or the browser refuses the request before it is sent.
    assert.match(res.headers.get('access-control-allow-methods'), /DELETE/);
    // Editing a gallery sends PATCH, and a request carrying Authorization is
    // always preflighted, so this has to be allowed too.
    assert.match(res.headers.get('access-control-allow-methods'), /PATCH/);
    // Setting a membership, a directory logo or registration, and an
    // organisation's directory access all send PUT. Missing here, the browser
    // refused every one of them before it left the page.
    assert.match(res.headers.get('access-control-allow-methods'), /PUT/);
    assert.match(res.headers.get('access-control-allow-headers'), /authorization/);
    // The directory's public photo upload carries its one-time token in a header.
    assert.match(res.headers.get('access-control-allow-headers'), /x-upload-token/);
  });

  test('exposes Content-Disposition to an allowed origin, so a download can read its file name', async () => {
    const res = await request('/health', { headers: { origin: 'http://localhost:4321' } });
    assert.equal(res.headers.get('access-control-expose-headers'), 'Content-Disposition');
  });

  test('does not echo an origin that is not on the allowlist', async () => {
    const res = await request('/health', { headers: { origin: 'https://evil.example' } });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.equal(res.headers.get('access-control-expose-headers'), null);
  });

  test('never allows credentials, since the API authenticates with a bearer token', async () => {
    const res = await request('/health', { headers: { origin: 'http://localhost:4321' } });
    assert.equal(res.headers.get('access-control-allow-credentials'), null);
  });
});

describe('JSON body limits', () => {
  test('a body larger than 10 KB is refused with 413', async () => {
    const { createApp } = await importSrc('app.js');
    const app = createApp({
      usersService: {},
      corsOrigins: ['http://localhost:4321'],
      rateLimits: { signIn: { windowMs: 1, max: 1000 }, mail: { windowMs: 1, max: 1000 }, setPassword: { windowMs: 1, max: 1000 }, tokenCheck: { windowMs: 1, max: 1000 } },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const body = JSON.stringify({ body: 'x'.repeat(11 * 1024) });
    try {
      const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      assert.equal(login.status, 413);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
