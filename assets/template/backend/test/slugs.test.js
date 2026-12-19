import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { ConflictError } from '../src/db/errors.js';
import { createWithFreeSlug, slugify } from '../src/services/slugs.js';

describe('slugify', () => {
  test('lower case, accents gone, words joined by dashes', () => {
    assert.equal(slugify('Heavy Truck Driver (Riyadh)'), 'heavy-truck-driver-riyadh');
    assert.equal(slugify('  Café  Chef!! '), 'cafe-chef');
  });

  test('at most 60 characters, never ending in a dash', () => {
    const slug = slugify(`${'word '.repeat(30)}`);
    assert.ok(slug.length <= 60);
    assert.ok(!slug.endsWith('-'));
  });

  test('the fallback when nothing Latin is left', () => {
    assert.equal(slugify('سائق', 'job'), 'job');
    assert.equal(slugify('', 'job'), 'job');
    assert.equal(slugify(undefined), 'item');
  });
});

describe('createWithFreeSlug', () => {
  test('the base slug when it is free', async () => {
    assert.equal(await createWithFreeSlug('driver', async (slug) => slug), 'driver');
  });

  test('base-2, base-3... past the taken ones', async () => {
    const taken = new Set(['driver', 'driver-2']);
    const create = async (slug) => {
      if (taken.has(slug)) throw new ConflictError();
      return slug;
    };
    assert.equal(await createWithFreeSlug('driver', create), 'driver-3');
  });

  test('any other failure is not retried', async () => {
    let calls = 0;
    await assert.rejects(
      createWithFreeSlug('driver', async () => {
        calls += 1;
        throw new Error('down');
      }),
      /down/,
    );
    assert.equal(calls, 1);
  });

  test('a conflict after fifty tries', async () => {
    await assert.rejects(
      createWithFreeSlug('driver', async () => {
        throw new ConflictError();
      }),
      (error) => error instanceof ConflictError && /no free slug/.test(error.message),
    );
  });
});
