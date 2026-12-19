import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { createPrivateStorage, createStorage, privateStorageConfigFromEnv, storageConfigFromEnv } from '../src/lib/storage/index.js';

const CONFIG = {
  endpoint: 'https://example.r2.cloudflarestorage.com',
  region: 'auto',
  bucket: 'portal-images',
  accessKeyId: 'key',
  secretAccessKey: 'secret',
  publicBaseUrl: 'https://images.portal.example',
  forcePathStyle: false,
};

const VALID_ENV = {
  STORAGE_ENDPOINT: CONFIG.endpoint,
  STORAGE_BUCKET: CONFIG.bucket,
  STORAGE_ACCESS_KEY_ID: CONFIG.accessKeyId,
  STORAGE_SECRET_ACCESS_KEY: CONFIG.secretAccessKey,
  STORAGE_PUBLIC_BASE_URL: CONFIG.publicBaseUrl,
};

/** Records every command sent to it instead of reaching out over the network. */
function fakeClient(responses = []) {
  const sent = [];
  return {
    sent,
    send: async (command) => {
      sent.push(command);
      return responses.shift() ?? {};
    },
  };
}

describe('createStorage/putObject', () => {
  test('sends the bucket, key, content type and cache control', async () => {
    const client = fakeClient();
    const storage = createStorage(CONFIG, { client });
    const body = Buffer.from('image bytes');

    await storage.putObject('photos/a.jpg', body, 'image/jpeg', 'public, max-age=60');

    assert.equal(client.sent.length, 1);
    assert.equal(client.sent[0].constructor.name, 'PutObjectCommand');
    assert.deepEqual(client.sent[0].input, {
      Bucket: CONFIG.bucket,
      Key: 'photos/a.jpg',
      Body: body,
      ContentType: 'image/jpeg',
      CacheControl: 'public, max-age=60',
    });
  });
});

describe('createStorage/deleteObjects', () => {
  test('makes no call at all for an empty array', async () => {
    const client = fakeClient();
    const storage = createStorage(CONFIG, { client });

    await storage.deleteObjects([]);

    assert.equal(client.sent.length, 0);
  });

  test('issues one DeleteObjects call for up to 1000 keys', async () => {
    const client = fakeClient();
    const storage = createStorage(CONFIG, { client });
    const keys = Array.from({ length: 1000 }, (_, i) => `k${i}`);

    await storage.deleteObjects(keys);

    assert.equal(client.sent.length, 1);
    assert.equal(client.sent[0].constructor.name, 'DeleteObjectsCommand');
    assert.equal(client.sent[0].input.Bucket, CONFIG.bucket);
    assert.equal(client.sent[0].input.Delete.Objects.length, 1000);
    assert.equal(client.sent[0].input.Delete.Quiet, true);
  });

  test('chunks above 1000 keys into multiple calls', async () => {
    const client = fakeClient();
    const storage = createStorage(CONFIG, { client });
    const keys = Array.from({ length: 1500 }, (_, i) => `k${i}`);

    await storage.deleteObjects(keys);

    assert.equal(client.sent.length, 2);
    assert.equal(client.sent[0].input.Delete.Objects.length, 1000);
    assert.equal(client.sent[1].input.Delete.Objects.length, 500);
  });

  test('rejects when the S3 call itself fails', async () => {
    const client = { send: async () => { throw new Error('network down'); } };
    const storage = createStorage(CONFIG, { client });

    await assert.rejects(() => storage.deleteObjects(['a']), /network down/);
  });

  test('rejects when a quiet-mode response reports per-key failures', async () => {
    const client = fakeClient([{ Errors: [{ Key: 'a', Code: 'AccessDenied' }] }]);
    const storage = createStorage(CONFIG, { client });

    await assert.rejects(() => storage.deleteObjects(['a']), /a/);
  });
});

describe('createStorage/publicUrl', () => {
  test('joins the base url and the key', () => {
    const storage = createStorage(CONFIG, { client: fakeClient() });
    assert.equal(
      storage.publicUrl('photos/a.jpg'),
      'https://images.portal.example/photos/a.jpg',
    );
  });

  test('does not double the slash when the base url ends with one', () => {
    const storage = createStorage(
      { ...CONFIG, publicBaseUrl: 'https://images.portal.example/' },
      { client: fakeClient() },
    );
    assert.equal(
      storage.publicUrl('photos/a.jpg'),
      'https://images.portal.example/photos/a.jpg',
    );
  });

  test('does not double the slash when the key starts with one', () => {
    const storage = createStorage(CONFIG, { client: fakeClient() });
    assert.equal(
      storage.publicUrl('/photos/a.jpg'),
      'https://images.portal.example/photos/a.jpg',
    );
  });
});

describe('storageConfigFromEnv', () => {
  test('reads a fully specified environment', () => {
    assert.deepEqual(storageConfigFromEnv(VALID_ENV), CONFIG);
  });

  test('defaults region to "auto" and force-path-style to false', () => {
    const config = storageConfigFromEnv(VALID_ENV);
    assert.equal(config.region, 'auto');
    assert.equal(config.forcePathStyle, false);
  });

  test('reads an overridden region and force-path-style', () => {
    const config = storageConfigFromEnv({
      ...VALID_ENV,
      STORAGE_REGION: 'us-east-1',
      STORAGE_FORCE_PATH_STYLE: 'true',
    });
    assert.equal(config.region, 'us-east-1');
    assert.equal(config.forcePathStyle, true);
  });

  test('rejects a missing bucket', () => {
    const { STORAGE_BUCKET, ...rest } = VALID_ENV;
    assert.throws(() => storageConfigFromEnv(rest), /STORAGE_BUCKET is not set/);
  });

  test('rejects a missing endpoint', () => {
    const { STORAGE_ENDPOINT, ...rest } = VALID_ENV;
    assert.throws(() => storageConfigFromEnv(rest), /STORAGE_ENDPOINT is not set/);
  });

  test('rejects a missing access key id or secret', () => {
    const { STORAGE_ACCESS_KEY_ID, ...rest } = VALID_ENV;
    assert.throws(() => storageConfigFromEnv(rest), /STORAGE_ACCESS_KEY_ID is not set/);

    const { STORAGE_SECRET_ACCESS_KEY, ...rest2 } = VALID_ENV;
    assert.throws(() => storageConfigFromEnv(rest2), /STORAGE_SECRET_ACCESS_KEY is not set/);
  });

  test('rejects a public base url without a scheme', () => {
    assert.throws(
      () => storageConfigFromEnv({ ...VALID_ENV, STORAGE_PUBLIC_BASE_URL: 'images.portal.example' }),
      /STORAGE_PUBLIC_BASE_URL must start with http/,
    );
  });

  test('rejects a force-path-style flag that is neither true nor false', () => {
    assert.throws(
      () => storageConfigFromEnv({ ...VALID_ENV, STORAGE_FORCE_PATH_STYLE: 'yes' }),
      /STORAGE_FORCE_PATH_STYLE must be "true" or "false"/,
    );
  });
});

describe('createStorage/getObject', () => {
  test('answers the body, type and size of the object', async () => {
    const client = fakeClient([{ Body: 'stream', ContentType: 'application/pdf', ContentLength: 42 }]);
    const storage = createStorage(CONFIG, { client });
    assert.deepEqual(await storage.getObject('cvs/a/cv.pdf'), { body: 'stream', contentType: 'application/pdf', bytes: 42 });
    assert.equal(client.sent[0].constructor.name, 'GetObjectCommand');
    assert.deepEqual(client.sent[0].input, { Bucket: CONFIG.bucket, Key: 'cvs/a/cv.pdf' });
  });

  test('null for a key that is not there, by error name or by status', async () => {
    for (const error of [Object.assign(new Error('x'), { name: 'NoSuchKey' }), Object.assign(new Error('x'), { $metadata: { httpStatusCode: 404 } })]) {
      const storage = createStorage(CONFIG, { client: { send: async () => Promise.reject(error) } });
      assert.equal(await storage.getObject('missing'), null);
    }
  });

  test('rejects on any other failure', async () => {
    const storage = createStorage(CONFIG, { client: { send: async () => Promise.reject(new Error('network down')) } });
    await assert.rejects(storage.getObject('a'), /network down/);
  });
});

describe('createPrivateStorage', () => {
  const PRIVATE = { ...CONFIG, bucket: 'portal-private' };

  test('puts into its own bucket, never cacheable, and has no public url', async () => {
    const client = fakeClient();
    const storage = createPrivateStorage(PRIVATE, { client });
    await storage.putObject('cvs/a/cv.pdf', Buffer.from('x'), 'application/pdf');
    assert.equal(client.sent[0].input.Bucket, 'portal-private');
    assert.equal(client.sent[0].input.CacheControl, 'private, no-store');
    assert.deepEqual(Object.keys(storage).sort(), ['deleteObjects', 'getObject', 'putObject']);
  });

  test('reads and deletes in its own bucket', async () => {
    const client = fakeClient([{ Body: 'b', ContentType: 'image/png', ContentLength: 1 }]);
    const storage = createPrivateStorage(PRIVATE, { client });
    await storage.getObject('k');
    await storage.deleteObjects(['k']);
    assert.deepEqual(client.sent.map((command) => command.input.Bucket), ['portal-private', 'portal-private']);
  });
});

describe('privateStorageConfigFromEnv', () => {
  test('the public settings with the private bucket, and no public base url', () => {
    const { publicBaseUrl, ...shared } = CONFIG;
    assert.deepEqual(privateStorageConfigFromEnv({ ...VALID_ENV, STORAGE_PRIVATE_BUCKET: 'portal-private' }), { ...shared, bucket: 'portal-private' });
  });

  test('rejects a missing private bucket', () => {
    assert.throws(() => privateStorageConfigFromEnv(VALID_ENV), /STORAGE_PRIVATE_BUCKET is not set/);
  });

  test('rejects the public bucket as the private one', () => {
    assert.throws(() => privateStorageConfigFromEnv({ ...VALID_ENV, STORAGE_PRIVATE_BUCKET: CONFIG.bucket }), /must not be the public/);
  });

  test('rejects what the public config rejects', () => {
    const { STORAGE_ENDPOINT, ...rest } = VALID_ENV;
    assert.throws(() => privateStorageConfigFromEnv({ ...rest, STORAGE_PRIVATE_BUCKET: 'p' }), /STORAGE_ENDPOINT is not set/);
  });
});
