import assert from 'node:assert/strict';
import sharp from 'sharp';
import test, { after, before, beforeEach, describe } from 'node:test';
import { TEST_SECRET, importSrc } from './setup.js';

/**
 * The admin routes end to end over HTTP, with an in-memory repository and a
 * fake bucket. Everything else is the real thing: the guard chain, the slot
 * registry, sharp, and the key layout.
 */
const { createApp } = await importSrc('app.js');
const { createToken } = await importSrc('services/tokens.js');
const { createGlobalImagesService } = await importSrc('services/globalImages.js');
const { toRenderableImage } = await importSrc('lib/images/assets.js');

const ORIGIN = 'http://localhost:4321';

/** Records what was written so tests can assert on keys and cache headers. */
function fakeStorage() {
  const objects = new Map();
  return {
    objects,
    putObject: async (key, body, contentType, cacheControl) => {
      objects.set(key, { bytes: body.length, contentType, cacheControl });
    },
    deleteObjects: async (keys) => keys.forEach((key) => objects.delete(key)),
    publicUrl: (key) => `https://images.example/${key}`,
  };
}

function fakeRepository() {
  const rows = new Map();
  return {
    rows,
    get: async (slot) => rows.get(slot) ?? null,
    list: async () => [...rows.values()],
    upsert: async ({ slot, asset, updatedBy }) => {
      const row = { slot, asset, updatedBy, updatedAt: new Date() };
      rows.set(slot, row);
      return row;
    },
    remove: async (slot) => {
      const row = rows.get(slot) ?? null;
      rows.delete(slot);
      return row;
    },
  };
}

const jpeg = (width, height) =>
  sharp({ create: { width, height, channels: 3, background: { r: 120, g: 30, b: 40 } } })
    .jpeg()
    .toBuffer();

const tokenFor = (role) => createToken({ sub: 'user1', name: 'Tester', role });
const SUPER = 'admin';
/** Site images are settings.manage: an editor is refused. */
const OTHER = 'editor';

let request;
let server;
let storage;
let repository;
let service;

before(async () => {
  storage = fakeStorage();
  repository = fakeRepository();
  service = createGlobalImagesService({
    repository,
    storage,
    toRenderable: (asset, alt) => toRenderableImage(asset, alt, undefined, { storage }),
  });

  const app = createApp({
    usersService: {},
    globalImages: { repository, service, storage },
    corsOrigins: [ORIGIN],
  });

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  request = (path, options) => fetch(base + path, options);
});

after(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  repository.rows.clear();
  storage.objects.clear();
  // The read path caches for 30 seconds, and these tests reach past the routes
  // straight into the repository, so the cache has to be dropped by hand.
  service.invalidate();
});

const upload = async (slot, buffer, { token, origin = ORIGIN, filename = 'photo.jpg', type = 'image/jpeg' } = {}) => {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type }), filename);
  return request(`/admin/global-images/${slot}`, {
    method: 'POST',
    body: form,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), origin },
  });
};

describe('GET /global-images', () => {
  test('is public and answers an empty payload when nothing is configured', async () => {
    const res = await request('/global-images');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { slots: {} });
  });

  test('carries a slot once it has a custom image', async () => {
    await upload('hero', await jpeg(1200, 800), { token: tokenFor(SUPER) });

    const { slots } = await (await request('/global-images')).json();
    assert.match(slots.hero.src, /^https:\/\/images\.example\/global-images\/hero\//);
    assert.match(slots.hero.srcset, /800w/);
  });
});

describe('GET /admin/global-images', () => {
  test('rejects an anonymous caller', async () => {
    const res = await request('/admin/global-images');
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'unauthorized' });
  });

  test('rejects a caller without settings.manage (an editor)', async () => {
    const res = await request('/admin/global-images', {
      headers: { authorization: `Bearer ${tokenFor(OTHER)}` },
    });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'forbidden' });
  });

  test('forbids a shared cache from holding an answer that varies by caller', async () => {
    const res = await request('/admin/global-images', {
      headers: { authorization: `Bearer ${tokenFor(SUPER)}` },
    });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('vary') ?? '', /Authorization/i);
  });

  test('tells the client the size limit, so the two cannot drift apart', async () => {
    const res = await request('/admin/global-images', {
      headers: { authorization: `Bearer ${tokenFor(SUPER)}` },
    });
    const { slots } = await res.json();
    for (const slot of slots) assert.equal(slot.maxBytes, 10 * 1024 * 1024);
  });

  test('lists every registered slot with its current source', async () => {
    const res = await request('/admin/global-images', {
      headers: { authorization: `Bearer ${tokenFor(SUPER)}` },
    });
    assert.equal(res.status, 200);

    const { slots } = await res.json();
    assert.deepEqual(
      slots.map((slot) => [slot.key, slot.source]),
      [
        ['hero', 'default'],
      ],
    );
    assert.equal(slots[0].label, 'Home hero');
  });
});

describe('POST /admin/global-images/:slot', () => {
  test('stores every variant and answers with the rendered image', async () => {
    const res = await upload('hero', await jpeg(3000, 2000), { token: tokenFor(SUPER) });
    assert.equal(res.status, 200);

    const body = await res.json();
    assert.equal(body.slot, 'hero');
    assert.equal(body.source, 'custom');
    assert.equal(body.image.width, 2400);
    assert.match(body.image.srcset, /800w, .*1600w, .*2400w/);

    // The wide profile's three widths, all under the slot's own prefix.
    const keys = [...storage.objects.keys()];
    assert.equal(keys.length, 3);
    for (const key of keys) assert.match(key, /^global-images\/hero\/[0-9a-f]{16}\/\d+\.webp$/);
  });

  test('writes the objects as immutable, since the key carries a content hash', async () => {
    await upload('hero', await jpeg(1200, 800), { token: tokenFor(SUPER) });
    for (const object of storage.objects.values()) {
      assert.equal(object.cacheControl, 'public, max-age=31536000, immutable');
      assert.equal(object.contentType, 'image/webp');
    }
  });

  test('replaces a previous image and removes the objects behind it', async () => {
    await upload('hero', await jpeg(3000, 2000), { token: tokenFor(SUPER) });
    const firstKeys = [...storage.objects.keys()];
    assert.equal(firstKeys.length, 3);

    await upload('hero', await jpeg(2600, 1700), { token: tokenFor(SUPER) });
    await new Promise((resolve) => setImmediate(resolve)); // the delete is best effort and not awaited

    for (const key of firstKeys) assert.equal(storage.objects.has(key), false, key);
    assert.equal(storage.objects.size, 3);
  });

  test('re-uploading the same file keeps the image, since the keys are the same', async () => {
    // The key holds a content hash, so an identical file lands on identical
    // keys. Cleaning up "the previous asset" must not delete what was just
    // written, or the slot would end up pointing at objects that are gone.
    const input = await jpeg(3000, 2000);
    await upload('hero', input, { token: tokenFor(SUPER) });
    const first = [...storage.objects.keys()].sort();

    await upload('hero', input, { token: tokenFor(SUPER) });
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual([...storage.objects.keys()].sort(), first);
    const { slots } = await (await request('/global-images')).json();
    assert.ok(slots.hero, 'the slot lost its image');
  });

  test('rejects an anonymous caller before reading the body', async () => {
    const res = await upload('hero', await jpeg(800, 600));
    assert.equal(res.status, 401);
    assert.equal(storage.objects.size, 0);
  });

  test('rejects a caller without settings.manage (an editor)', async () => {
    const res = await upload('hero', await jpeg(800, 600), { token: tokenFor(OTHER) });
    assert.equal(res.status, 403);
    assert.equal(storage.objects.size, 0);
  });

  test('rejects a request whose Origin is not on the allowlist', async () => {
    const res = await upload('hero', await jpeg(800, 600), {
      token: tokenFor(SUPER),
      origin: 'https://evil.example',
    });
    assert.equal(res.status, 403);
    assert.equal(storage.objects.size, 0);
  });

  test('rejects a slot that is not in the registry', async () => {
    const res = await upload('nope', await jpeg(800, 600), { token: tokenFor(SUPER) });
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'unknown slot' });
    assert.equal(storage.objects.size, 0);
  });

  test('a slot key that tries to walk the path writes nothing', async () => {
    // The url is normalised before routing, so this never matches the route and
    // never reaches the registry. Either way nothing is stored.
    const res = await upload('../../etc/passwd', await jpeg(800, 600), { token: tokenFor(SUPER) });
    assert.equal(res.status, 404);
    assert.equal(storage.objects.size, 0);
  });

  test('rejects a file whose name lies about its type', async () => {
    const res = await upload('hero', Buffer.from('this is not an image'), {
      token: tokenFor(SUPER),
      filename: 'photo.jpg',
      type: 'image/jpeg',
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, 'CORRUPT');
    assert.equal(storage.objects.size, 0);
  });

  test('rejects a real image of a type that is not allowed', async () => {
    const gif = await sharp({
      create: { width: 40, height: 40, channels: 3, background: '#fff' },
    })
      .gif()
      .toBuffer();

    const res = await upload('hero', gif, { token: tokenFor(SUPER), filename: 'a.gif', type: 'image/gif' });
    assert.equal(res.status, 415);
    assert.equal((await res.json()).code, 'UNSUPPORTED_TYPE');
  });

  test('rejects a file over the size limit', async () => {
    // Noise does not compress, so this comfortably exceeds the 10 MB default.
    const noise = Buffer.alloc(11 * 1024 * 1024);
    for (let index = 0; index < noise.length; index += 1) noise[index] = index % 251;

    const res = await upload('hero', noise, { token: tokenFor(SUPER) });
    assert.equal(res.status, 413);
    assert.equal(storage.objects.size, 0);
  });

  test('rejects a multipart body with no file field', async () => {
    const form = new FormData();
    form.append('note', 'no file here');
    const res = await request('/admin/global-images/hero', {
      method: 'POST',
      body: form,
      headers: { authorization: `Bearer ${tokenFor(SUPER)}`, origin: ORIGIN },
    });
    assert.equal(res.status, 415);
  });
});

describe('DELETE /admin/global-images/:slot', () => {
  test('clears the slot and removes its objects', async () => {
    await upload('hero', await jpeg(1200, 800), { token: tokenFor(SUPER) });

    const res = await request('/admin/global-images/hero', {
      method: 'DELETE',
      headers: { authorization: `Bearer ${tokenFor(SUPER)}`, origin: ORIGIN },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { slot: 'hero', source: 'default', image: null });

    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(storage.objects.size, 0);
    assert.deepEqual(await (await request('/global-images')).json(), { slots: {} });
  });

  test('is harmless on a slot that has no custom image', async () => {
    const res = await request('/admin/global-images/hero', {
      method: 'DELETE',
      headers: { authorization: `Bearer ${tokenFor(SUPER)}`, origin: ORIGIN },
    });
    assert.equal(res.status, 200);
  });

  test('rejects an anonymous caller', async () => {
    const res = await request('/admin/global-images/hero', { method: 'DELETE' });
    assert.equal(res.status, 401);
  });

  test('rejects a caller without settings.manage (an editor)', async () => {
    const res = await request('/admin/global-images/hero', {
      method: 'DELETE',
      headers: { authorization: `Bearer ${tokenFor(OTHER)}`, origin: ORIGIN },
    });
    assert.equal(res.status, 403);
  });

  test('rejects an unknown slot', async () => {
    const res = await request('/admin/global-images/nope', {
      method: 'DELETE',
      headers: { authorization: `Bearer ${tokenFor(SUPER)}`, origin: ORIGIN },
    });
    assert.equal(res.status, 404);
  });
});
