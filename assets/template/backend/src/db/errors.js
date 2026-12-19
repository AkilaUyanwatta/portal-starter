/**
 * Domain errors. Driver and Mongoose errors are mapped to these at the
 * repository boundary so no MongoServerError, stack trace or connection URI can
 * reach an HTTP response.
 */

export class ConflictError extends Error {
  constructor(message = 'resource already exists') {
    super(message);
    this.name = 'ConflictError';
    this.status = 409;
  }
}

export class ValidationError extends Error {
  constructor(message = 'invalid data') {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
  }
}

/** Not (or no longer) signed in: a sign-in step that has to start again. */
export class UnauthorizedError extends Error {
  constructor(message = 'unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
    this.status = 401;
  }
}

export class ForbiddenError extends Error {
  constructor(message = 'forbidden') {
    super(message);
    this.name = 'ForbiddenError';
    this.status = 403;
  }
}

export class NotFoundError extends Error {
  constructor(message = 'not found') {
    super(message);
    this.name = 'NotFoundError';
    this.status = 404;
  }
}

const VALIDATION_NAMES = new Set(['ValidationError', 'CastError', 'StrictModeError']);

/** Anything unrecognised is returned untouched, and surfaces as a 500. */
export function mapDbError(error) {
  if (error?.code === 11000) return new ConflictError();
  if (VALIDATION_NAMES.has(error?.name)) return new ValidationError();
  return error;
}
