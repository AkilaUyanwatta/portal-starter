import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { importSrc } from './setup.js';
import { fakeAnalyticsRepository } from './analyticsFakes.js';
import { FIXTURE_LANGUAGES, fakeLanguagesRepository } from './fakes.js';

/** /admin/analytics over HTTP: the guard chain and the real service over the in-memory repository. */
const { createApp } = await importSrc('app.js');
const { createToken } = await importSrc('services/tokens.js');
const { createAnalyticsService } = await importSrc('services/analytics.js');
const { createLanguagesService } = await importSrc('services/languages.js');

const ORIGIN = 'http://localhost:4321';
const PORTAL = createToken({ sub: 'p', name: 'Admin', role: 'admin' });
const EDITOR = createToken({ sub: 'r', name: 'Editor', role: 'editor' });
const VIEWER = createToken({ sub: 'v', name: 'Viewer', role: 'viewer' });


let server;
let request;
before(async () => {
  const repository = fakeAnalyticsRepository();
  await repository.recordView({ day: new Date().toISOString().slice(0, 10), path: '/', newVisitor: true, newVisit: true, newPageVisitor: true, device: 'computer' });
  const languages = createLanguagesService({ repository: fakeLanguagesRepository(FIXTURE_LANGUAGES) });
  const service = createAnalyticsService({ repository, languages, ttlMs: 0 });
  const app = createApp({ usersService: {}, analytics: { service }, corsOrigins: [ORIGIN] });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  request = (path, token) => fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
});
after(() => new Promise((resolve) => server.close(resolve)));

describe('/admin/analytics', () => {
  test('GET /overview: 200 for an administrator, never cached; 403 for an editor or viewer; 401 signed out; 400 a bad range', async () => {
    const res = await request('/admin/analytics/overview?range=7d', PORTAL);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.deepEqual(body.pages.map((page) => page.title), ['Home page']);
    assert.deepEqual(body.languages.map((l) => l.lang).sort(), ['ar', 'en', 'hi']);
    assert.equal((await request('/admin/analytics/overview', EDITOR)).status, 403);
    assert.equal((await request('/admin/analytics/overview', VIEWER)).status, 403);
    assert.equal((await request('/admin/analytics/overview')).status, 401);
    assert.equal((await request('/admin/analytics/overview?range=5y', PORTAL)).status, 400);
  });

  test('the department dashboards are gone: 404', async () => {
    assert.equal((await request('/admin/analytics/departments', PORTAL)).status, 404);
    assert.equal((await request('/admin/analytics/departments/council', PORTAL)).status, 404);
  });
});
