import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test, { describe } from 'node:test';
import { DIGITS, STEP_SECONDS, base32Decode, base32Encode, codeAt, matchingStep, newSecret, stepAt } from '../src/services/totp.js';

/** RFC 6238 appendix B, SHA-1: the seed is the ASCII '12345678901234567890'. */
const RFC_SECRET = Buffer.from('12345678901234567890');
const RFC_VECTORS = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('codeAt (RFC 6238, HMAC-SHA1)', () => {
  test('matches every SHA-1 test vector at 8 digits', () => {
    for (const [time, code] of RFC_VECTORS) assert.equal(codeAt(RFC_SECRET, Math.floor(time / 30), 8), code, String(time));
  });

  test('6 digits by default: the last six of the 8-digit vector', () => {
    assert.equal(DIGITS, 6);
    assert.equal(STEP_SECONDS, 30);
    assert.equal(codeAt(RFC_SECRET, 1), '287082');
  });

  test('takes the secret as base32 too', () => {
    assert.equal(codeAt(base32Encode(RFC_SECRET), 1, 8), '94287082');
  });
});

describe('base32', () => {
  test('RFC 4648 vectors, without padding', () => {
    const vectors = { '': '', f: 'MY', fo: 'MZXQ', foo: 'MZXW6', foob: 'MZXW6YQ', fooba: 'MZXW6YTB', foobar: 'MZXW6YTBOI' };
    for (const [plain, encoded] of Object.entries(vectors)) {
      assert.equal(base32Encode(Buffer.from(plain)), encoded);
      assert.equal(base32Decode(encoded).toString(), plain);
    }
  });

  test('round trips random bytes of every length', () => {
    for (let length = 0; length < 41; length += 1) {
      const bytes = crypto.randomBytes(length);
      assert.deepEqual(base32Decode(base32Encode(bytes)), bytes);
    }
  });

  test('forgives case, spaces and padding; throws on anything else', () => {
    assert.equal(base32Decode('mzxw 6ytb oi======').toString(), 'foobar');
    assert.throws(() => base32Decode('MZXW1'), /not base32/);
  });

  test('a new secret is 160 random bits in base32', () => {
    const secret = newSecret();
    assert.match(secret, /^[A-Z2-7]{32}$/);
    assert.equal(base32Decode(secret).length, 20);
    assert.notEqual(newSecret(), secret);
  });
});

describe('matchingStep', () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1_700_000_015_000;
  const current = stepAt(now);

  test('accepts the current step and one either side, and says which', () => {
    for (const step of [current - 1, current, current + 1]) assert.equal(matchingStep(secret, codeAt(secret, step), { now }), step);
  });

  test('refuses two steps away', () => {
    assert.equal(matchingStep(secret, codeAt(secret, current - 2), { now }), null);
    assert.equal(matchingStep(secret, codeAt(secret, current + 2), { now }), null);
  });

  test('refuses a step at or before the last one accepted: no code twice', () => {
    assert.equal(matchingStep(secret, codeAt(secret, current), { now, after: current }), null);
    assert.equal(matchingStep(secret, codeAt(secret, current - 1), { now, after: current - 1 }), null);
    assert.equal(matchingStep(secret, codeAt(secret, current + 1), { now, after: current }), current + 1);
  });

  test('refuses anything that is not six digits', () => {
    for (const code of [undefined, 123456, '12345', '1234567', 'abcdef', ' 123456']) {
      assert.equal(matchingStep(secret, code, { now }), null, String(code));
    }
  });

  test('defaults to the clock', () => {
    assert.equal(matchingStep(secret, codeAt(secret, stepAt())), stepAt());
  });
});
