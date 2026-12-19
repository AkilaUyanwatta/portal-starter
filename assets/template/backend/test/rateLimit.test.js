import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { rateLimit } from '../src/middleware/rateLimit.js';

/**
 * The clock is injected, so the window is tested by moving time rather than by
 * sleeping through it.
 */
const run = (limiter, ip) =>
  new Promise((resolve) => {
    const res = {
      headers: {},
      set(name, value) {
        this.headers[name] = value;
        return this;
      },
      status(code) {
        this.code = code;
        return this;
      },
      json(body) {
        resolve({ status: this.code, body, headers: this.headers });
      },
    };
    limiter({ ip }, res, () => resolve({ status: 200 }));
  });

describe('rateLimit', () => {
  test('allows up to the limit and then refuses', async () => {
    const limiter = rateLimit({ windowMs: 1000, max: 3, now: () => 0 });

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      assert.equal((await run(limiter, 'a')).status, 200, `attempt ${attempt}`);
    }

    const refused = await run(limiter, 'a');
    assert.equal(refused.status, 429);
    assert.match(refused.body.error, /too many requests/);
    assert.equal(refused.headers['retry-after'], '1', 'should say how long to wait');
  });

  test('counts each caller separately', async () => {
    const limiter = rateLimit({ windowMs: 1000, max: 1, now: () => 0 });

    assert.equal((await run(limiter, 'a')).status, 200);
    assert.equal((await run(limiter, 'a')).status, 429);
    assert.equal((await run(limiter, 'b')).status, 200, 'one caller must not lock out another');
  });

  test('the window slides rather than resetting on a fixed boundary', async () => {
    let clock = 0;
    const limiter = rateLimit({ windowMs: 1000, max: 2, now: () => clock });

    assert.equal((await run(limiter, 'a')).status, 200); // t=0
    clock = 600;
    assert.equal((await run(limiter, 'a')).status, 200); // t=600
    clock = 700;
    assert.equal((await run(limiter, 'a')).status, 429); // three inside one second

    // Once the earlier hits have aged out, the caller is served again. There
    // is no shared boundary everybody's budget resets on.
    clock = 1750;
    assert.equal((await run(limiter, 'a')).status, 200);
  });

  test('a refused attempt is still counted, so hammering does not buy retries', async () => {
    let clock = 0;
    const limiter = rateLimit({ windowMs: 1000, max: 1, now: () => clock });

    assert.equal((await run(limiter, 'a')).status, 200);
    for (clock = 100; clock < 900; clock += 100) {
      assert.equal((await run(limiter, 'a')).status, 429);
    }

    // The retries kept the window full, so the caller has to wait out a whole
    // window of silence — each probe pushes the recovery further away.
    clock = 1500;
    assert.equal((await run(limiter, 'a')).status, 429);
    clock = 2600;
    assert.equal((await run(limiter, 'a')).status, 200);
  });

  test('forgetting a caller clears what they spent', async () => {
    const limiter = rateLimit({ windowMs: 1000, max: 1, now: () => 0 });

    await run(limiter, 'a');
    assert.equal((await run(limiter, 'a')).status, 429);

    limiter.forget('a');
    assert.equal((await run(limiter, 'a')).status, 200);
  });

  test('does not grow without limit when keys never repeat', async () => {
    let clock = 0;
    const limiter = rateLimit({ windowMs: 10, max: 1, now: () => clock });

    for (let i = 0; i < 12_000; i += 1) {
      clock = i;
      await run(limiter, `caller-${i}`);
    }
    assert.ok(limiter.size() < 11_000, `expected pruning, held ${limiter.size()} keys`);
  });

  test('lets a request through when there is no key to count it against', async () => {
    const limiter = rateLimit({ windowMs: 1000, max: 0, key: () => null, now: () => 0 });
    assert.equal((await run(limiter, 'a')).status, 200);
  });
});
