/**
 * The object storage interface the image layer depends on. Anything that
 * implements these three functions can back it: R2 over the S3 API in
 * production, an S3 compatible emulator locally, a fake in tests.
 *
 * @typedef {object} ObjectStorage
 * @property {(key: string, body: Buffer, contentType: string, cacheControl: string) => Promise<void>} putObject
 * @property {(keys: string[]) => Promise<void>} deleteObjects
 * @property {(key: string) => string} publicUrl url a browser can fetch, from the public base url
 */

/**
 * The private bucket (files only staff may read). No public url: a file leaves only through the API.
 *
 * @typedef {object} PrivateObjectStorage
 * @property {(key: string, body: Buffer, contentType: string) => Promise<void>} putObject
 * @property {(key: string) => Promise<{ body: any, contentType: string, bytes: number } | null>} getObject
 *   null when there is no such key; body is a stream (S3) or a Buffer (the test fake)
 * @property {(keys: string[]) => Promise<void>} deleteObjects
 */

/** Objects are immutable because their key contains a content hash. */
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
