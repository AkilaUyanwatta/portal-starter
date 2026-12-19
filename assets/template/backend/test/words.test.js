import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { containsAll, queryWords, searchable } from '../src/lib/search/words.js';

describe('queryWords', () => {
  test('lower case, accents gone, punctuation splits words', () => {
    assert.deepEqual(queryWords('  Café,  LAKE!  '), ['cafe', 'lake']);
    assert.deepEqual(queryWords("Governor's Office"), ['governor', 'office']);
  });

  test('keeps letters in any script, where the directory keeps only a–z', () => {
    assert.deepEqual(queryWords('عمل جديد'), ['عمل', 'جديد']);
    assert.deepEqual(queryWords('नौकरी खोज'), ['नौकरी', 'खोज']);
  });

  test('drops one-character words and duplicates, and keeps at most six words', () => {
    assert.deepEqual(queryWords('a tea a TEA x'), ['tea']);
    assert.deepEqual(queryWords('one two three four five six seven'), ['one', 'two', 'three', 'four', 'five', 'six']);
    assert.deepEqual(queryWords('!!'), []);
    assert.deepEqual(queryWords(undefined), []);
  });
});

describe('searchable and containsAll', () => {
  test('joins the fields that exist, normalised, and matches every word in any order', () => {
    const text = searchable('Hill Café', null, '', 'Lake Town');
    assert.equal(text, 'hill cafe lake town');
    assert.equal(containsAll(text, ['lake', 'cafe']), true);
    assert.equal(containsAll(text, ['lake', 'hotel']), false);
    assert.equal(containsAll(text, ['caf']), true);
  });
});
