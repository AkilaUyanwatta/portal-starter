import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  countryCode,
  currencyCode,
  hasMore,
  integerIn,
  isoDate,
  looksLikeEmail,
  oneOf,
  optionalString,
  optionalWholeParam,
  paging,
  requireString,
} from '../src/services/validation.js';

const invalid = (error) => error.status === 400;

describe('requireString / optionalString', () => {
  test('trimmed text within the limits; 400 otherwise', () => {
    assert.equal(requireString('  a  ', 'x'), 'a');
    assert.throws(() => requireString(' ', 'x'), invalid);
    assert.throws(() => requireString('abc', 'x', { max: 2 }), invalid);
    assert.equal(optionalString(undefined, 'x'), undefined);
    assert.throws(() => optionalString(1, 'x'), invalid);
  });
});

describe('countryCode', () => {
  test('an upper-case code naming a region', () => {
    assert.equal(countryCode('AE'), 'AE');
    assert.equal(countryCode('KW'), 'KW');
  });

  test('400 for lower case, three letters, a code naming nothing, or not text', () => {
    for (const value of ['ae', 'ARE', 'XX', 'ZZ', 'AA', 12, null]) assert.throws(() => countryCode(value), invalid, String(value));
  });
});

describe('currencyCode', () => {
  test('an ISO 4217 code Intl knows', () => {
    for (const code of ['AED', 'QAR', 'SAR', 'KWD', 'USD']) assert.equal(currencyCode(code), code);
  });

  test('400 for lower case, a made-up code, or not text', () => {
    for (const value of ['aed', 'XYZ', 'DOLLAR', 5]) assert.throws(() => currencyCode(value), invalid, String(value));
  });
});

describe('integerIn', () => {
  test('a whole number in range; 400 for a fraction, text or out of range', () => {
    assert.equal(integerIn(0, 'n'), 0);
    assert.equal(integerIn(10, 'n', { min: 1, max: 10 }), 10);
    for (const value of [1.5, '3', -1, 11]) assert.throws(() => integerIn(value, 'n', { max: 10 }), invalid, String(value));
  });
});

describe('isoDate', () => {
  test('a real calendar day', () => {
    assert.equal(isoDate('2028-02-29', 'd'), '2028-02-29');
  });

  test('400 for an impossible day, another format, or not text', () => {
    for (const value of ['2026-02-30', '2026-13-01', '20/10/2026', '2026-1-1', 20261020]) assert.throws(() => isoDate(value, 'd'), invalid, String(value));
  });
});

describe('looksLikeEmail / oneOf', () => {
  test('a loose email check', () => {
    assert.equal(looksLikeEmail('a@b.co'), true);
    assert.equal(looksLikeEmail('a@b'), false);
    assert.equal(looksLikeEmail('a b@c.d'), false);
  });

  test('one of the allowed values, else 400 naming them', () => {
    assert.equal(oneOf('open', 'status', ['draft', 'open']), 'open');
    assert.throws(() => oneOf('gone', 'status', ['draft', 'open']), /draft, open/);
  });
});

describe('paging / optionalWholeParam / hasMore', () => {
  test('defaults, given values, and the limit range', () => {
    assert.deepEqual(paging({}), { skip: 0, limit: 50 });
    assert.deepEqual(paging({ skip: '20', limit: '5' }, { limit: 10, max: 50 }), { skip: 20, limit: 5 });
    assert.deepEqual(paging({}, { limit: 10, max: 50 }), { skip: 0, limit: 10 });
  });

  test('400 for a negative, fractional, array or out-of-range value', () => {
    for (const query of [{ skip: '-1' }, { skip: '1.5' }, { limit: '0' }, { limit: '51' }, { limit: ['1', '2'] }, { skip: 'x' }]) {
      assert.throws(() => paging(query, { max: 50 }), invalid, JSON.stringify(query));
    }
  });

  test('an optional whole number', () => {
    assert.equal(optionalWholeParam(undefined, 'n'), undefined);
    assert.equal(optionalWholeParam('', 'n'), undefined);
    assert.equal(optionalWholeParam('3000', 'n'), 3000);
    assert.throws(() => optionalWholeParam('3k', 'n'), invalid);
  });

  test('hasMore: whether rows remain after this page', () => {
    assert.equal(hasMore(0, [1, 2], 3), true);
    assert.equal(hasMore(1, [1, 2], 3), false);
  });
});
