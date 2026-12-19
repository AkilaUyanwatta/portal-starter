import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { startServer } from './setup.js';

/** Stand-in for the connection view that db/connection.js injects. */
const fakeDb = (readyState, ping = async () => ({ ok: 1 })) => ({ readyState, ping });

describe('liveness', () => {
  let request;
  let close;

  before(async () => {
    ({ request, close } = await startServer({ db: fakeDb(0, async () => {
      throw new Error('should not be called');
    }) }));
  });

  after(() => close());

  test('GET /health reports liveness', async () => {
    const res = await request('/health');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  test('GET /health/live answers 200 even while the database is down', async () => {
    const res = await request('/health/live');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });
});

describe('readiness', () => {
  test('is ready when the connection is up and answers a ping', async () => {
    const { request, close } = await startServer({ db: fakeDb(1) });
    const res = await request('/health/ready');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok', db: 'connected' });
    await close();
  });

  test('is 503 while the connection is not up', async () => {
    const { request, close } = await startServer({ db: fakeDb(0) });
    const res = await request('/health/ready');
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { status: 'unavailable', db: 'disconnected' });
    await close();
  });

  test('is 503 when the ping fails or times out', async () => {
    const { request, close } = await startServer({
      db: fakeDb(1, async () => {
        throw new Error('operation exceeded time limit');
      }),
    });
    const res = await request('/health/ready');
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { status: 'unavailable', db: 'ping failed' });
    await close();
  });

  test('says so plainly when no database is wired in at all', async () => {
    const { request, close } = await startServer();
    const res = await request('/health/ready');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok', db: 'not configured' });
    await close();
  });
});
