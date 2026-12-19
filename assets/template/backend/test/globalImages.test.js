import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, describe, mock } from 'node:test';
import { ConflictError, ValidationError } from '../src/db/errors.js';
import { createGlobalImagesRepository } from '../src/db/repositories/globalImages.js';
import { createGlobalImagesService } from '../src/services/globalImages.js';

/** Everything the layer logs, captured so a failing path stays quiet in the
 * test output and so the tests can assert on what was written. */
let logged = [];

beforeEach(() => {
  logged = [];
  mock.method(console, 'error', (...args) => logged.push(args.join(' ')));
});

afterEach(() => mock.restoreAll());

const asset = (overrides = {}) => ({
  namespace: 'global-images/hero',
  contentHash: 'abc123',
  profile: 'wide',
  format: 'webp',
  originalWidth: 2400,
  originalHeight: 1350,
  variants: [{ width: 800, height: 450, key: 'global-images/hero/abc123/800.webp' }],
  ...overrides,
});

const record = (slot, overrides = {}) => ({
  slot,
  asset: asset(),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedBy: 'user1',
  ...overrides,
});

/** Stands in for toRenderableImage, which is still a stub. Shape only: this
 * layer's job is to decide which slots get rendered, not how. */
const fakeRenderer = (source) => ({
  src: source.variants.at(-1).key,
  srcset: source.variants.map((variant) => `${variant.key} ${variant.width}w`).join(', '),
  width: source.variants.at(-1).width,
  height: source.variants.at(-1).height,
  alt: '',
});

/** A repository that counts its reads, so the cache can be observed. */
function fakeRepository(result) {
  return {
    reads: 0,
    async list() {
      this.reads += 1;
      if (result instanceof Error) throw result;
      return typeof result === 'function' ? result() : result;
    },
  };
}

/** A clock the tests move by hand rather than sleeping. */
function fakeClock(start = 1_000) {
  let value = start;
  return { now: () => value, advance: (ms) => (value += ms) };
}

const serviceWith = (repository, options = {}) =>
  createGlobalImagesService({ repository, toRenderable: fakeRenderer, ...options });

describe('global images service: reading', () => {
  test('a slot with no record is simply absent, which the site reads as its default', async () => {
    const payload = await serviceWith(fakeRepository([])).readAll();
    assert.deepEqual(payload, { slots: {} });
  });

  test('a slot with a record is rendered into the payload', async () => {
    const payload = await serviceWith(fakeRepository([record('hero')])).readAll();

    assert.deepEqual(Object.keys(payload.slots), ['hero']);
    assert.equal(payload.slots.hero.src, 'global-images/hero/abc123/800.webp');
    assert.equal(payload.slots.hero.width, 800);
  });

  test('an unreachable database answers with an empty payload rather than throwing', async () => {
    const payload = await serviceWith(
      fakeRepository(Object.assign(new Error('connection timed out'), { name: 'MongoNetworkError' })),
    ).readAll();

    assert.deepEqual(payload, { slots: {} });
    assert.equal(logged.length, 1);
    assert.match(logged[0], /MongoNetworkError/);
  });

  test('never logs the connection string a driver error carries in its message', async () => {
    const error = new Error('failed to connect to mongodb+srv://admin:hunter2@cluster.example.net');
    error.name = 'MongooseServerSelectionError';

    await serviceWith(fakeRepository(error)).readAll();

    assert.equal(logged.length, 1);
    assert.ok(!logged[0].includes('hunter2'), logged[0]);
    assert.ok(!logged[0].includes('mongodb+srv'), logged[0]);
  });

  test('a record whose asset has no variants is dropped, and the slot falls back to its default', async () => {
    const payload = await serviceWith(
      fakeRepository([record('hero', { asset: asset({ variants: [] }) })]),
    ).readAll();

    assert.deepEqual(payload, { slots: {} });
    assert.match(logged.join('\n'), /hero/);
  });

  test('a record with no asset at all is dropped rather than crashing the read', async () => {
    const payload = await serviceWith(
      fakeRepository([record('hero', { asset: undefined })]),
    ).readAll();
    assert.deepEqual(payload, { slots: {} });
  });

  test('a record for a slot no longer in the registry is ignored', async () => {
    const payload = await serviceWith(fakeRepository([record('retired-slot')])).readAll();
    assert.deepEqual(payload, { slots: {} });
  });

  test('never logs the document, which would put storage keys into the log for every read', async () => {
    await serviceWith(fakeRepository([record('hero', { asset: asset({ variants: [] }) })])).readAll();
    assert.ok(!logged.join('\n').includes('abc123'), logged.join('\n'));
  });

  test('a renderer that throws costs that slot its image, not the response', async () => {
    const throwing = () => {
      throw new Error('not implemented');
    };
    const payload = await serviceWith(fakeRepository([record('hero')]), {
      toRenderable: throwing,
    }).readAll();

    assert.deepEqual(payload, { slots: {} });
  });

  test('the real toRenderableImage is wired in, and its stub degrades to the defaults', async () => {
    // Left deliberately without a fake renderer: until the image layer lands,
    // toRenderableImage throws, and the site must still render.
    const payload = await createGlobalImagesService({
      repository: fakeRepository([record('hero')]),
    }).readAll();

    assert.equal(typeof payload.slots, 'object');
  });
});

describe('global images service: cache', () => {
  test('a burst of page renders costs one read', async () => {
    const repository = fakeRepository([record('hero')]);
    const service = serviceWith(repository, { now: fakeClock().now });

    const first = await service.readAll();
    const second = await service.readAll();

    assert.equal(repository.reads, 1);
    assert.equal(second, first); // the same payload object, not a rebuilt copy
  });

  test('a read past the TTL goes back to the database', async () => {
    const clock = fakeClock();
    const repository = fakeRepository([record('hero')]);
    const service = serviceWith(repository, { now: clock.now, ttlMs: 30_000 });

    await service.readAll();
    clock.advance(29_999);
    await service.readAll();
    assert.equal(repository.reads, 1);

    clock.advance(1);
    await service.readAll();
    assert.equal(repository.reads, 2);
  });

  test('a failed read is cached too, so a database that is down is not hammered', async () => {
    const repository = fakeRepository(new Error('down'));
    const service = serviceWith(repository, { now: fakeClock().now });

    await service.readAll();
    await service.readAll();

    assert.equal(repository.reads, 1);
  });

  test('invalidate() makes the next read see the new image', async () => {
    let records = [];
    const repository = fakeRepository(() => records);
    const service = serviceWith(repository, { now: fakeClock().now });

    assert.deepEqual((await service.readAll()).slots, {});

    records = [record('hero')];
    assert.deepEqual((await service.readAll()).slots, {}, 'still the cached payload');

    service.invalidate();
    assert.deepEqual(Object.keys((await service.readAll()).slots), ['hero']);
    assert.equal(repository.reads, 2);
  });
});

/**
 * The repository is exercised against a fake model rather than a real MongoDB:
 * what is worth pinning here is the mapping and the query options, not the
 * driver.
 */
function fakeModel({ result = null, error = null } = {}) {
  const calls = [];
  const query = () => {
    const chain = {
      maxTimeMS(ms) {
        calls.at(-1).maxTimeMS = ms;
        return chain;
      },
      lean() {
        calls.at(-1).lean = true;
        return chain;
      },
      async exec() {
        if (error) throw error;
        return result;
      },
    };
    return chain;
  };

  return {
    calls,
    findById(id) {
      calls.push({ op: 'findById', id });
      return query();
    },
    find(filter) {
      calls.push({ op: 'find', filter });
      return query();
    },
    findOneAndUpdate(filter, update, options) {
      calls.push({ op: 'findOneAndUpdate', filter, update, options, maxTimeMS: options?.maxTimeMS });
      return query();
    },
    findOneAndDelete(filter, options) {
      calls.push({ op: 'findOneAndDelete', filter, options, maxTimeMS: options?.maxTimeMS });
      return query();
    },
  };
}

const storedDoc = (id = 'hero') => ({
  _id: id,
  __v: 3,
  asset: { ...asset(), legacyField: 'written by an older version' },
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedBy: 'user1',
});

describe('global images repository', () => {
  test('get() answers with a plain object holding the slot key and nothing internal', async () => {
    const GlobalImage = fakeModel({ result: storedDoc() });
    const found = await createGlobalImagesRepository({ GlobalImage }).get('hero');

    assert.deepEqual(Object.keys(found), ['slot', 'asset', 'updatedAt', 'updatedBy']);
    assert.equal(found.slot, 'hero');
    assert.ok(!('__v' in found));
    assert.ok(!('_id' in found));
    assert.ok(!('legacyField' in found.asset));
    assert.deepEqual(found.asset.variants, [
      { width: 800, height: 450, key: 'global-images/hero/abc123/800.webp' },
    ]);
  });

  test('get() reads lean with a timeout, so no page render waits on a stalled primary', async () => {
    const GlobalImage = fakeModel({ result: storedDoc() });
    await createGlobalImagesRepository({ GlobalImage }).get('hero');

    assert.equal(GlobalImage.calls[0].lean, true);
    assert.ok(GlobalImage.calls[0].maxTimeMS > 0);
  });

  test('get() answers null for a slot with no record', async () => {
    const GlobalImage = fakeModel({ result: null });
    assert.equal(await createGlobalImagesRepository({ GlobalImage }).get('hero'), null);
  });

  test('get() refuses anything that is not a string before it reaches a filter', async () => {
    const GlobalImage = fakeModel({ result: storedDoc() });
    const repository = createGlobalImagesRepository({ GlobalImage });

    assert.equal(await repository.get({ $ne: null }), null);
    assert.equal(await repository.get(undefined), null);
    assert.equal(GlobalImage.calls.length, 0);
  });

  test('list() maps every document', async () => {
    const GlobalImage = fakeModel({ result: [storedDoc('hero'), storedDoc('retired-slot')] });
    const all = await createGlobalImagesRepository({ GlobalImage }).list();

    assert.deepEqual(
      all.map((image) => image.slot),
      ['hero', 'retired-slot'],
    );
  });

  test('upsert() replaces the asset for the slot and returns what was saved', async () => {
    const GlobalImage = fakeModel({ result: storedDoc() });
    const saved = await createGlobalImagesRepository({ GlobalImage }).upsert({
      slot: 'hero',
      asset: asset(),
      updatedBy: 'user1',
    });

    const [call] = GlobalImage.calls;
    assert.deepEqual(call.filter, { _id: 'hero' });
    assert.deepEqual(Object.keys(call.update), ['$set']);
    assert.equal(call.options.upsert, true);
    assert.ok(call.maxTimeMS > 0);
    assert.equal(saved.slot, 'hero');
  });

  test('upsert() maps a driver error to a domain error, so no driver detail reaches a response', async () => {
    const duplicate = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    const invalid = Object.assign(new Error('asset.variants is required'), {
      name: 'ValidationError',
    });

    for (const [error, expected] of [
      [duplicate, ConflictError],
      [invalid, ValidationError],
    ]) {
      const repository = createGlobalImagesRepository({ GlobalImage: fakeModel({ error }) });
      await assert.rejects(
        () => repository.upsert({ slot: 'hero', asset: asset(), updatedBy: 'user1' }),
        expected,
      );
    }
  });

  test('remove() returns the removed document so its objects can be deleted', async () => {
    const GlobalImage = fakeModel({ result: storedDoc() });
    const removed = await createGlobalImagesRepository({ GlobalImage }).remove('hero');

    assert.deepEqual(GlobalImage.calls[0].filter, { _id: 'hero' });
    assert.equal(removed.slot, 'hero');
    assert.equal(removed.asset.variants.length, 1);
  });

  test('remove() answers null when the slot had no custom image', async () => {
    const GlobalImage = fakeModel({ result: null });
    assert.equal(await createGlobalImagesRepository({ GlobalImage }).remove('hero'), null);
  });
});
