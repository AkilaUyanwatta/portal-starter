import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { createAuditLog } from '../src/services/auditLog.js';

/**
 * The buffered log, against a repository that records what it is given. The
 * promises under test are the ones that matter more than completeness: it must
 * never fail or slow a request, and it must never grow without bound.
 */
let written;
let repository;
let errors;
const log = { error: (line) => errors.push(line) };

beforeEach(() => {
  written = [];
  errors = [];
  repository = { insertMany: async (events) => void written.push(...events) };
});

const make = (options = {}) => createAuditLog({ repository, flushMs: 0, log, ...options });
const event = (overrides = {}) => ({ action: 'user.viewed', actor: { id: 'u1', name: 'A' }, ...overrides });

describe('recording', () => {
  test('waits in memory until flushed, and then writes in one batch', async () => {
    const audit = make();
    audit.record(event());
    audit.record(event());

    assert.equal(written.length, 0, 'nothing should be written per request');
    assert.equal(audit.stats().buffered, 2);

    await audit.flush();
    assert.equal(written.length, 2);
    assert.equal(audit.stats().buffered, 0);
  });

  test('stamps the time from the injected clock', async () => {
    const at = new Date('2026-01-02T03:04:05Z');
    const audit = make({ now: () => at });
    audit.record(event());
    await audit.flush();

    assert.equal(written[0].at, at);
  });

  test('fills in what a caller may leave out', async () => {
    const audit = make();
    audit.record({ action: 'auth.signin' });
    await audit.flush();

    assert.equal(written[0].outcome, 'ok');
    assert.equal('organizationSlugs' in written[0], false);
    assert.equal(written[0].ip, '');
  });

  test('flushes on its own once a batch is waiting', async () => {
    const audit = make({ batchSize: 3 });
    audit.record(event());
    audit.record(event());
    assert.equal(written.length, 0);

    audit.record(event());
    await audit.flush(); // let the triggered flush settle
    assert.equal(written.length, 3);
  });

  test('flushes a refusal promptly, since those are the rows worth having if the process dies', async () => {
    const audit = make();
    audit.record(event({ outcome: 'denied' }));
    await audit.flush();

    assert.equal(written.length, 1);
    assert.equal(written[0].outcome, 'denied');
  });

  test('never throws, whatever it is handed', () => {
    const audit = make();
    for (const junk of [undefined, null, 42, 'text', { get action() { throw new Error('boom'); } }]) {
      assert.doesNotThrow(() => audit.record(junk), `threw for ${String(junk)}`);
    }
  });

  test('never waits: recording returns before the write has even started', async () => {
    let started = false;
    let resolveWrite;
    repository = {
      insertMany: () => {
        started = true;
        return new Promise((resolve) => (resolveWrite = resolve));
      },
    };
    const audit = make({ batchSize: 1 });

    const returned = audit.record(event());
    assert.equal(returned, undefined, 'record is synchronous and hands nothing to await');
    assert.equal(started, false, 'the write must not have begun inside the request');

    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(started, true, 'it starts once the request has moved on');
    resolveWrite();
    await audit.flush();
  });
});

describe('staying bounded', () => {
  test('drops the oldest past the ceiling and counts them', async () => {
    const audit = make({ maxBuffer: 3, batchSize: 1000 });
    for (const n of [1, 2, 3, 4, 5]) audit.record(event({ meta: { n } }));

    assert.equal(audit.stats().buffered, 3);
    assert.equal(audit.stats().dropped, 2);

    await audit.flush();
    assert.deepEqual(written.map((e) => e.meta.n), [3, 4, 5], 'recent activity is what survives');
  });
});

describe('when the database is down', () => {
  test('swallows the failure, logs it by name, and keeps the events for the next try', async () => {
    let failing = true;
    repository = {
      insertMany: async (events) => {
        if (failing) throw Object.assign(new Error('connection string mongodb://user:secret@host'), { name: 'MongoNetworkError' });
        written.push(...events);
      },
    };
    const audit = make();
    audit.record(event({ meta: { n: 1 } }));

    await assert.doesNotReject(audit.flush());
    assert.equal(audit.stats().buffered, 1, 'the event must be kept, not lost to a blip');
    assert.equal(errors.length, 1);
    assert.match(errors[0], /MongoNetworkError/);
    assert.ok(!errors[0].includes('secret'), 'a driver message can carry credentials and must never be logged');

    failing = false;
    await audit.flush();
    assert.equal(written.length, 1, 'and it is written once the database is back');
  });

  test('a long outage cannot grow the buffer without limit', async () => {
    repository = { insertMany: async () => { throw new Error('down'); } };
    const audit = make({ maxBuffer: 4, batchSize: 1000 });

    for (let n = 0; n < 20; n += 1) {
      audit.record(event({ meta: { n } }));
      await audit.flush();
    }
    assert.ok(audit.stats().buffered <= 4);
    assert.ok(audit.stats().dropped > 0);
  });

  test('does not interleave two flushes, so a batch is never written twice', async () => {
    const audit = make();
    audit.record(event());
    audit.record(event());

    await Promise.all([audit.flush(), audit.flush(), audit.flush()]);
    assert.equal(written.length, 2);
  });
});

describe('closing', () => {
  test('writes what is left, which is what stops a restart dropping the tail', async () => {
    const audit = make();
    audit.record(event());
    audit.record(event());

    await audit.close();
    assert.equal(written.length, 2);
  });

  test('stops its timer, and the timer never keeps the process alive', async () => {
    // A timer that is not unref'd would hang the test runner and delay shutdown.
    const audit = createAuditLog({ repository, flushMs: 10, log });
    audit.record(event());
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(written.length, 1, 'the timer should have flushed it');

    await audit.close();
    audit.record(event());
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(written.length, 1, 'and nothing flushes after close');
  });
});
