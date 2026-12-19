import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

/*
 * scrypt from node:crypto — memory-hard, in the standard library, no dependency.
 * Cost parameters are stored with the hash so they can be raised later without
 * invalidating existing passwords.
 */
const COST = { N: 16_384, r: 8, p: 1 };
const KEY_BYTES = 64;
const SALT_BYTES = 16;

/** Returns `scrypt$N$r$p$salt$hash`, all base64. */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const key = await scrypt(password, salt, KEY_BYTES, COST);
  const { N, r, p } = COST;
  return ['scrypt', N, r, p, salt.toString('base64'), key.toString('base64')].join('$');
}

/** Constant-time comparison. Malformed stored values fail closed. */
export async function verifyPassword(password, stored) {
  const [scheme, N, r, p, salt, hash] = String(stored ?? '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;

  const expected = Buffer.from(hash, 'base64');
  let actual;
  try {
    actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
    });
  } catch {
    return false; // nonsense cost parameters
  }

  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
