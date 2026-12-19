import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { KEEP_COUNTS_SECONDS, ensureAnalyticsIndexes, languageDaySchema, registerAnalyticsModels } from '../src/db/analytics/models.js';

/** Start-up index creation over fake models; the real indexes are checked in integration.test.js. */

describe('ensureAnalyticsIndexes', () => {
  test('asks every model to create its missing indexes', async () => {
    const asked = [];
    const model = (name) => ({ createIndexes: async () => asked.push(name) });
    await ensureAnalyticsIndexes({ SiteDay: model('SiteDay'), Seen: model('Seen') }, { warn: () => assert.fail('nothing should be logged') });
    assert.deepEqual(asked.sort(), ['Seen', 'SiteDay']);
  });

  test('one that fails is logged by name and does not stop the others or the server', async () => {
    const warnings = [];
    let created = 0;
    await ensureAnalyticsIndexes(
      {
        SiteDay: { createIndexes: async () => Promise.reject(new Error('index conflict')) },
        Seen: { createIndexes: async () => (created += 1) },
      },
      { warn: (line) => warnings.push(line) },
    );
    assert.equal(created, 1);
    assert.deepEqual(warnings, ['analytics: indexes for SiteDay could not be created (index conflict)']);
  });
});

describe('language counts', () => {
  test('one row per day, page and language, expiring with the other counts', () => {
    const indexes = languageDaySchema.indexes();
    assert.ok(indexes.some(([key, options]) => key.day === 1 && key.path === 1 && key.lang === 1 && options.unique));
    assert.ok(indexes.some(([key, options]) => key.at === 1 && options.expireAfterSeconds === KEEP_COUNTS_SECONDS));
    assert.equal(languageDaySchema.get('collection'), 'language_days');
  });

  test('are registered with the other models, so start-up creates their indexes', () => {
    const connection = { useDb: () => ({ model: (name) => name }) };
    assert.equal(registerAnalyticsModels(connection, 'x').LanguageDay, 'LanguageDay');
  });
});
