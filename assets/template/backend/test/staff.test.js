import assert from 'node:assert/strict';
import express from 'express';
import test, { after, before, describe } from 'node:test';
import { importSrc } from './setup.js';

/** The staff guards over real HTTP, on a throwaway app rather than src/app.js's wiring. */
const { requireAbility, requireTrustedOrigin, staffRequest } = await importSrc('middleware/staff.js');
const { createToken } = await importSrc('services/tokens.js');

const ORIGIN = 'http://localhost:4321';

let base;
let server;

before(async () => {
  const app = express();
  // Stands in for requireAuth, so requireAbility's own 401 can be reached.
  app.get('/bare', (req, res, next) => {
    const role = req.get('x-test-role');
    if (role) req.user = { id: 'u', name: 'U', role };
    next();
  }, requireAbility('content.write'), (req, res) => res.json({ ok: true }));

  app.use('/staff', staffRequest([ORIGIN]), requireAbility('users.manage'), (req, res) =>
    res.json({ ok: true, audit: req.audit ?? null }),
  );
  app.use('/origin', requireTrustedOrigin([ORIGIN]), (req, res) => res.json({ ok: true }));

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const bearer = (role) => ({ authorization: `Bearer ${createToken({ sub: 'u1', name: 'U', role })}` });

describe('requireAbility', () => {
  test('lets a role with the ability through', async () => {
    assert.equal((await fetch(`${base}/bare`, { headers: { 'x-test-role': 'editor' } })).status, 200);
  });

  test('403 { error } for a role without it', async () => {
    const res = await fetch(`${base}/bare`, { headers: { 'x-test-role': 'viewer' } });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'forbidden' });
  });

  test('401 when nothing put a caller on the request', async () => {
    assert.equal((await fetch(`${base}/bare`)).status, 401);
  });
});

describe('staffRequest + requireAbility', () => {
  test('200 with the ability, never cached, varying by Authorization', async () => {
    const res = await fetch(`${base}/staff`, { headers: bearer('admin') });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('vary') ?? '', /Authorization/i);
  });

  test('401 signed out, or with a two-step challenge in place of a session', async () => {
    assert.equal((await fetch(`${base}/staff`)).status, 401);
    const challenge = createToken({ sub: 'u1' }, { purpose: 'two-step', seconds: 600 });
    assert.equal((await fetch(`${base}/staff`, { headers: { authorization: `Bearer ${challenge}` } })).status, 401);
  });

  test('403 without the ability, a session with no role among them', async () => {
    assert.equal((await fetch(`${base}/staff`, { headers: bearer('editor') })).status, 403);
    assert.equal((await fetch(`${base}/staff`, { headers: bearer(undefined) })).status, 403);
  });

  test('403 for a write from a foreign origin, even with the ability', async () => {
    const res = await fetch(`${base}/staff`, { method: 'POST', headers: { ...bearer('admin'), origin: 'https://evil.example' } });
    assert.equal(res.status, 403);
  });
});

describe('requireTrustedOrigin', () => {
  test('lets through a write from an allowed origin', async () => {
    assert.equal((await fetch(`${base}/origin`, { method: 'POST', headers: { origin: ORIGIN } })).status, 200);
  });

  test('rejects a write from a foreign origin, every unsafe method', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await fetch(`${base}/origin`, { method, headers: { origin: 'https://evil.example' } });
      assert.equal(res.status, 403, method);
    }
  });

  test('lets through a write with no origin at all, such as curl or a server', async () => {
    assert.equal((await fetch(`${base}/origin`, { method: 'POST' })).status, 200);
  });

  test('leaves a plain get alone whatever the origin says', async () => {
    assert.equal((await fetch(`${base}/origin`, { headers: { origin: 'https://evil.example' } })).status, 200);
  });
});
