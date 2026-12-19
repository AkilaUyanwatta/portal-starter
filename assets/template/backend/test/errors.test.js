import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  mapDbError,
} from '../src/db/errors.js';

describe('domain errors', () => {
  test('carry the HTTP status the API answers with', () => {
    assert.equal(new ConflictError().status, 409);
    assert.equal(new ValidationError().status, 400);
    assert.equal(new ForbiddenError().status, 403);
    assert.equal(new NotFoundError().status, 404);
  });

  test('are real errors, so they survive throw and instanceof', () => {
    assert.ok(new ConflictError() instanceof Error);
    assert.throws(() => {
      throw new ValidationError('name is required');
    }, /name is required/);
  });
});

describe('mapDbError', () => {
  test('turns a duplicate key error into a conflict', () => {
    const error = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    const mapped = mapDbError(error);
    assert.ok(mapped instanceof ConflictError);
    assert.equal(mapped.status, 409);
  });

  test('turns mongoose validation and cast errors into validation errors', () => {
    for (const name of ['ValidationError', 'CastError', 'StrictModeError']) {
      const mapped = mapDbError(Object.assign(new Error('...'), { name }));
      assert.ok(mapped instanceof ValidationError, `${name} was not mapped`);
    }
  });

  test('never lets the driver message through, since it can quote the document', () => {
    const error = Object.assign(new Error('E11000 dup key: { email: "someone@example.com" }'), {
      code: 11000,
    });
    assert.ok(!mapDbError(error).message.includes('someone@example.com'));
  });

  test('returns anything it does not recognise untouched, to surface as a 500', () => {
    const error = new Error('connection reset');
    assert.equal(mapDbError(error), error);
    assert.equal(mapDbError(undefined), undefined);
  });
});
