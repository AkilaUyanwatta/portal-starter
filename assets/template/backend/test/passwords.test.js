import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { hashPassword, verifyPassword } from '../src/services/passwords.js';

const PASSWORD = 'correct horse battery staple';

describe('hashPassword', () => {
  test('produces a self-describing scrypt string', async () => {
    const [scheme, N, r, p, salt, hash] = (await hashPassword(PASSWORD)).split('$');
    assert.equal(scheme, 'scrypt');
    assert.deepEqual([N, r, p], ['16384', '8', '1']);
    assert.ok(salt.length > 0 && hash.length > 0);
  });

  test('salts, so the same password hashes differently every time', async () => {
    assert.notEqual(await hashPassword(PASSWORD), await hashPassword(PASSWORD));
  });

  test('never stores the password itself', async () => {
    assert.ok(!(await hashPassword(PASSWORD)).includes(PASSWORD));
  });
});

describe('verifyPassword', () => {
  test('accepts the password it was made from', async () => {
    assert.equal(await verifyPassword(PASSWORD, await hashPassword(PASSWORD)), true);
  });

  test('rejects a wrong password', async () => {
    assert.equal(await verifyPassword('wrong', await hashPassword(PASSWORD)), false);
  });

  test('rejects a password differing only in case', async () => {
    assert.equal(await verifyPassword(PASSWORD.toUpperCase(), await hashPassword(PASSWORD)), false);
  });

  test('rejects a hash whose stored digest was altered', async () => {
    const stored = await hashPassword(PASSWORD);
    const parts = stored.split('$');
    parts[5] = (parts[5][0] === 'A' ? 'B' : 'A') + parts[5].slice(1);
    assert.equal(await verifyPassword(PASSWORD, parts.join('$')), false);
  });

  test('fails closed on a malformed or missing stored value', async () => {
    for (const stored of [undefined, null, '', 'not-a-hash', 'scrypt$$$$', 'bcrypt$1$2$3$a$b']) {
      assert.equal(await verifyPassword(PASSWORD, stored), false, `accepted ${String(stored)}`);
    }
  });

  test('fails closed on nonsense cost parameters instead of throwing', async () => {
    const stored = `scrypt$-1$8$1$${Buffer.from('salt').toString('base64')}$${Buffer.from('hash').toString('base64')}`;
    assert.equal(await verifyPassword(PASSWORD, stored), false);
  });
});
