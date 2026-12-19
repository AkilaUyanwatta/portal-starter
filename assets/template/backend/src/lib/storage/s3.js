/**
 * ObjectStorage (see types.js) implemented over the S3 API. Targets Cloudflare
 * R2 in production and an S3 compatible emulator locally (docker-compose.yml
 * at the repo root) through the same code path: R2 and the emulator both
 * speak plain S3, so there is nothing R2-specific here beyond the client
 * options below.
 */
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

// S3's DeleteObjects caps a single request at 1000 keys.
const DELETE_CHUNK_SIZE = 1000;

function chunk(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

function buildClient(config) {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    // The AWS SDK v3 (from 3.729.0) sends flexible-checksum headers on every
    // write by default. R2 answers those with a NotImplemented error, so both
    // of these are pinned to only add a checksum where the S3 API actually
    // requires one. Verified against Cloudflare's R2 docs and the SDK's own
    // changelog in September 2026; if a future SDK version changes this
    // default, follow whatever R2's docs say at the time instead of this
    // comment.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

/**
 * @param {object} config from storageConfigFromEnv (see index.js)
 * @param {{ client?: import('@aws-sdk/client-s3').S3Client }} [deps] inject a
 *   client in tests instead of talking to a real endpoint.
 * @returns {import('./types.js').ObjectStorage}
 */
export function createStorage(config, { client } = {}) {
  const s3 = client ?? buildClient(config);

  async function putObject(key, body, contentType, cacheControl) {
    await s3.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: cacheControl,
      }),
    );
  }

  async function deleteObjects(keys) {
    if (keys.length === 0) return; // no call at all: nothing to delete, nothing to fail on

    for (const batch of chunk(keys, DELETE_CHUNK_SIZE)) {
      const result = await s3.send(
        new DeleteObjectsCommand({
          Bucket: config.bucket,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      // Quiet mode still reports per-key failures in Errors rather than
      // rejecting the call, so surface those here: best effort for the
      // caller means "reject on any failure", not "swallow partial ones".
      if (result.Errors?.length > 0) {
        const keysFailed = result.Errors.map((e) => e.Key).join(', ');
        throw new Error(`deleteObjects failed for: ${keysFailed}`);
      }
    }
  }

  /**
   * The object and what it is, or null when there is no such key. `body` is
   * the SDK's stream, so a download is piped through and never buffered.
   */
  async function getObject(key) {
    try {
      const result = await s3.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
      return { body: result.Body, contentType: result.ContentType, bytes: result.ContentLength };
    } catch (error) {
      if (error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404) return null;
      throw error;
    }
  }

  function publicUrl(key) {
    // STORAGE_PUBLIC_BASE_URL must be a custom domain attached to the bucket
    // in production, never the *.r2.dev host: that one is rate limited and
    // meant for quick testing, not for serving real traffic.
    const base = config.publicBaseUrl.replace(/\/+$/, '');
    const path = key.replace(/^\/+/, '');
    return `${base}/${path}`;
  }

  return { putObject, deleteObjects, getObject, publicUrl };
}

/**
 * The private bucket (files only staff may read): the same S3 code, with no public url, so nothing
 * stored here can be linked to. Reads go through the API.
 *
 * @param {object} config from privateStorageConfigFromEnv (see index.js)
 * @param {{ client?: import('@aws-sdk/client-s3').S3Client }} [deps]
 * @returns {import('./types.js').PrivateObjectStorage}
 */
export function createPrivateStorage(config, deps) {
  const { putObject, deleteObjects, getObject } = createStorage(config, deps);
  return { putObject: (key, body, contentType) => putObject(key, body, contentType, 'private, no-store'), getObject, deleteObjects };
}
