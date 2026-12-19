import crypto from 'node:crypto';

/**
 * Authenticator app codes: TOTP (RFC 6238) over HOTP (RFC 4226), HMAC-SHA1,
 * 30 second steps, 6 digits, which is what every authenticator app expects
 * from an otpauth:// address that names no other settings. node:crypto only.
 */

export const STEP_SECONDS = 30;
export const DIGITS = 6;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32, upper case, no padding: how authenticator apps take a secret. */
export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** The bytes of a base32 string; case, spaces and padding are forgiven. Throws on any other character. */
export function base32Decode(text) {
  const clean = String(text).toUpperCase().replace(/[\s=]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) throw new Error('not base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new random secret, 160 bits (the HMAC-SHA1 block's natural size), as base32. */
export const newSecret = () => base32Encode(crypto.randomBytes(20));

/** The time step a moment falls in. */
export const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SECONDS);

/**
 * The code for one time step. `secret` is the raw bytes (a Buffer) or base32.
 *
 * @param {Buffer | string} secret
 * @param {number} step
 * @param {number} [digits]
 */
export function codeAt(secret, step, digits = DIGITS) {
  const key = Buffer.isBuffer(secret) ? secret : base32Decode(secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/**
 * The step a code was made for, or null. A code is good in the current step
 * and one either side (clocks drift; people type slowly), and only in a step
 * after `after`, the last one accepted for this person, so a code that has
 * been used once is never accepted again.
 *
 * @param {string} secret base32
 * @param {string} code
 * @param {{ now?: number, after?: number | null }} [options]
 */
export function matchingStep(secret, code, { now = Date.now(), after = null } = {}) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  const current = stepAt(now);
  for (const step of [current - 1, current, current + 1]) {
    if (after !== null && step <= after) continue;
    const expected = codeAt(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code))) return step;
  }
  return null;
}
