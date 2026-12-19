import crypto from 'node:crypto';

/**
 * Encrypts the few values the database must hold but must not reveal on its
 * own: today, two-step secrets. AES-256-GCM with a key derived from
 * AUTH_SECRET (HKDF-SHA256), so a copy of the database without the
 * environment yields nothing usable, and any change to a stored value is
 * detected rather than decrypted into garbage.
 *
 * Stored as `v1.<iv>.<tag>.<ciphertext>`, base64url.
 */

const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error('AUTH_SECRET is not set (see .env.example)');

const key = Buffer.from(crypto.hkdfSync('sha256', secret, 'starter-app', 'secret-box v1', 32));

/** @param {string} plain */
export function seal(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), body].map((part) => (Buffer.isBuffer(part) ? part.toString('base64url') : part)).join('.');
}

/** The plain text, or null for anything tampered with, malformed, or sealed under another key. */
export function open(sealed) {
  const [version, iv, tag, body] = String(sealed ?? '').split('.');
  if (version !== 'v1' || !iv || !tag || body === undefined) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
