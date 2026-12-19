import assert from 'node:assert/strict';
import sharp from 'sharp';
import test, { describe } from 'node:test';
import { deleteImageAsset, storeImageAsset, toRenderableImage } from '../src/lib/images/assets.js';
import { getProfile } from '../src/lib/images/profiles.js';

const profile = getProfile('standard');

const fakeStorage = (overrides = {}) => {
  const objects = new Map();
  return {
    objects,
    putObject: async (key, body, contentType, cacheControl) =>
      objects.set(key, { contentType, cacheControl, bytes: body.length }),
    deleteObjects: async (keys) => keys.forEach((key) => objects.delete(key)),
    publicUrl: (key) => `https://cdn.example/${key}`,
    ...overrides,
  };
};

const jpeg = (width = 2000, height = 1200) =>
  sharp({ create: { width, height, channels: 3, background: '#883322' } })
    .jpeg()
    .toBuffer();

describe('storeImageAsset', () => {
  test('writes one immutable object per variant under the namespace', async () => {
    const storage = fakeStorage();
    const asset = await storeImageAsset(
      { namespace: 'global-images/hero', input: await jpeg(), profile },
      { storage },
    );

    assert.equal(asset.namespace, 'global-images/hero');
    assert.equal(asset.profile, 'standard');
    assert.equal(asset.format, 'webp');
    assert.equal(asset.variants.length, 3);

    for (const variant of asset.variants) {
      const stored = storage.objects.get(variant.key);
      assert.ok(stored, `${variant.key} was not written`);
      assert.equal(stored.cacheControl, 'public, max-age=31536000, immutable');
      assert.equal(stored.contentType, 'image/webp');
      assert.equal(variant.key, `global-images/hero/${asset.contentHash}/${variant.width}.webp`);
    }
  });

  test('the same bytes produce the same keys, so re-uploading overwrites nothing new', async () => {
    const input = await jpeg();
    const first = await storeImageAsset({ namespace: 'a/b', input, profile }, { storage: fakeStorage() });
    const second = await storeImageAsset({ namespace: 'a/b', input, profile }, { storage: fakeStorage() });

    assert.equal(first.contentHash, second.contentHash);
    assert.deepEqual(
      first.variants.map((variant) => variant.key),
      second.variants.map((variant) => variant.key),
    );
  });

  test('refuses a namespace that could reach outside its own prefix', async () => {
    const input = await jpeg(400, 400);
    const unsafe = ['../escape', 'global-images/../../etc', '/leading', 'Upper/Case', 'trailing/', 'a//b', ''];

    for (const namespace of unsafe) {
      await assert.rejects(
        storeImageAsset({ namespace, input, profile }, { storage: fakeStorage() }),
        /Unsafe image namespace/,
        namespace,
      );
    }
  });

  test('removes what it already wrote when a later write fails', async () => {
    let calls = 0;
    const storage = fakeStorage();
    const failing = {
      ...storage,
      putObject: async (...args) => {
        calls += 1;
        if (calls === 2) throw new Error('bucket is unreachable');
        return storage.putObject(...args);
      },
      deleteObjects: storage.deleteObjects,
    };

    await assert.rejects(
      storeImageAsset({ namespace: 'a/b', input: await jpeg(), profile }, { storage: failing }),
      /bucket is unreachable/,
    );
    assert.equal(storage.objects.size, 0, 'a half written asset was left behind');
  });
});

describe('deleteImageAsset', () => {
  test('removes every object of the asset', async () => {
    const storage = fakeStorage();
    const asset = await storeImageAsset(
      { namespace: 'a/b', input: await jpeg(), profile },
      { storage },
    );

    await deleteImageAsset(asset, { storage });
    assert.equal(storage.objects.size, 0);
  });

  test('does nothing, rather than failing, for an asset with no variants', async () => {
    const storage = fakeStorage({
      deleteObjects: async () => assert.fail('should not have been called'),
    });
    await deleteImageAsset({ variants: [] }, { storage });
    await deleteImageAsset(undefined, { storage });
  });
});

describe('toRenderableImage', () => {
  const asset = {
    variants: [
      { width: 1600, height: 1000, key: 'a/b/hash/1600.webp' },
      { width: 400, height: 250, key: 'a/b/hash/400.webp' },
      { width: 800, height: 500, key: 'a/b/hash/800.webp' },
    ],
  };

  test('uses the largest variant as src and lists them all in order', () => {
    const image = toRenderableImage(asset, undefined, undefined, { storage: fakeStorage() });

    assert.equal(image.src, 'https://cdn.example/a/b/hash/1600.webp');
    assert.equal(
      image.srcset,
      'https://cdn.example/a/b/hash/400.webp 400w, https://cdn.example/a/b/hash/800.webp 800w, https://cdn.example/a/b/hash/1600.webp 1600w',
    );
    assert.equal(image.width, 1600);
    assert.equal(image.height, 1000);
  });

  test('leaves alt and sizes out unless they are given, since the caller owns them', () => {
    const storage = fakeStorage();
    const bare = toRenderableImage(asset, undefined, undefined, { storage });
    assert.equal('alt' in bare, false);
    assert.equal('sizes' in bare, false);

    const full = toRenderableImage(asset, 'A temple', '100vw', { storage });
    assert.equal(full.alt, 'A temple');
    assert.equal(full.sizes, '100vw');
  });

  test('refuses an asset with no variants rather than rendering a broken image', () => {
    assert.throws(
      () => toRenderableImage({ variants: [] }, undefined, undefined, { storage: fakeStorage() }),
      /no variants/,
    );
  });
});
