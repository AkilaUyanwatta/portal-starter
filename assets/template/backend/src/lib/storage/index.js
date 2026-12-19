/**
 * Object storage factory: the only import path the rest of the app should use.
 * `createStorage` is implemented in s3.js against the S3 API (R2 in
 * production, an S3 compatible emulator locally); `types.js` is the contract
 * both it and any test double must satisfy.
 *
 * Config is read and validated here, at boot, the same way src/config/env.js
 * does it: a missing or malformed value throws immediately instead of
 * failing on the first upload.
 */
export { createPrivateStorage, createStorage } from './s3.js';

const boolean = (value, fallback, name) => {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be "true" or "false", got "${value}"`);
};

const required = (source, name) => {
  const value = source[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
};

export function storageConfigFromEnv(source = process.env) {
  const endpoint = required(source, 'STORAGE_ENDPOINT');
  const bucket = required(source, 'STORAGE_BUCKET');
  const accessKeyId = required(source, 'STORAGE_ACCESS_KEY_ID');
  const secretAccessKey = required(source, 'STORAGE_SECRET_ACCESS_KEY');
  const publicBaseUrl = required(source, 'STORAGE_PUBLIC_BASE_URL');

  if (!/^https?:\/\//.test(publicBaseUrl)) {
    throw new Error('STORAGE_PUBLIC_BASE_URL must start with http:// or https://');
  }

  return {
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    publicBaseUrl,
    region: source.STORAGE_REGION ?? 'auto', // R2 ignores region but the SDK requires one
    forcePathStyle: boolean(source.STORAGE_FORCE_PATH_STYLE, false, 'STORAGE_FORCE_PATH_STYLE'),
  };
}

/**
 * The private bucket (files only staff may read): same endpoint and credentials as the public one,
 * its own bucket, never a website. STORAGE_PRIVATE_BUCKET is required, and may
 * not be the public bucket: a private file stored there would be readable by anyone.
 */
export function privateStorageConfigFromEnv(source = process.env) {
  const { publicBaseUrl, ...shared } = storageConfigFromEnv(source);
  const bucket = required(source, 'STORAGE_PRIVATE_BUCKET');
  if (bucket === shared.bucket) throw new Error('STORAGE_PRIVATE_BUCKET must not be the public STORAGE_BUCKET');
  return { ...shared, bucket };
}
