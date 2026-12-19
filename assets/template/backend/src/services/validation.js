import { ValidationError } from '../db/errors.js';

/**
 * The field checks every service does before anything reaches the data layer.
 *
 * Rejecting a non-string is not only about types: an object arriving where a
 * string belongs is how a query operator gets smuggled into a filter, so this
 * is the first line of that defence as much as it is input validation.
 */

export const requireString = (value, field, { min = 1, max } = {}) => {
  if (typeof value !== 'string' || value.trim().length < min) {
    throw new ValidationError(`${field} is required`);
  }
  const trimmed = value.trim();
  if (max && trimmed.length > max) {
    throw new ValidationError(`${field} must be at most ${max} characters`);
  }
  return trimmed;
};

/** Absent stays absent: undefined means "not given", not "set me to empty". */
export const optionalString = (value, field, { max } = {}) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text`);
  const trimmed = value.trim();
  if (max && trimmed.length > max) {
    throw new ValidationError(`${field} must be at most ${max} characters`);
  }
  return trimmed;
};

const REGIONS = new Intl.DisplayNames(['en'], { type: 'region' });
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

/** An ISO 3166-1 alpha-2 code, upper case, that names a real region ('ZZ' does not). */
export const countryCode = (value, field = 'country') => {
  const name = typeof value === 'string' && /^[A-Z]{2}$/.test(value) ? REGIONS.of(value) : null;
  if (!name || name === value || name === 'Unknown Region') throw new ValidationError(`${field} must be a country code such as "AE"`);
  return value;
};

/** An ISO 4217 code, upper case, that Intl knows. */
export const currencyCode = (value, field = 'currency') => {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value) || !CURRENCIES.has(value)) {
    throw new ValidationError(`${field} must be a currency code such as "AED"`);
  }
  return value;
};

/** A whole number in [min, max]. */
export const integerIn = (value, field, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(`${field} must be a whole number from ${min} to ${max}`);
  }
  return value;
};

/** A real calendar day as 'YYYY-MM-DD'. */
export const isoDate = (value, field) => {
  const day = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  const valid = day !== null && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
  if (!valid) throw new ValidationError(`${field} must be a date as YYYY-MM-DD`);
  return value;
};

/** A loose email check: something@something, no spaces. */
export const looksLikeEmail = (value) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);

/** One of `allowed`. */
export const oneOf = (value, field, allowed) => {
  if (!allowed.includes(value)) throw new ValidationError(`${field} must be one of ${allowed.join(', ')}`);
  return value;
};

const wholeParam = (value, field) => {
  if (typeof value !== 'string' || !/^\d{1,9}$/.test(value)) throw new ValidationError(`${field} must be a whole number`);
  return Number(value);
};

/** `?skip=&limit=` from a query string: skip from 0, limit 1..max, `limit` when absent. */
export const paging = (query, { limit = 50, max = 100 } = {}) => {
  const skip = query?.skip === undefined ? 0 : wholeParam(query.skip, 'skip');
  const size = query?.limit === undefined ? limit : wholeParam(query.limit, 'limit');
  if (size < 1 || size > max) throw new ValidationError(`limit must be from 1 to ${max}`);
  return { skip, limit: size };
};

/** An optional whole-number query parameter. */
export const optionalWholeParam = (value, field) => (value === undefined || value === '' ? undefined : wholeParam(value, field));

/** The page's `hasMore`. */
export const hasMore = (skip, items, total) => skip + items.length < total;

/** An end date (an ISO date string), or null to clear it. Anything else is a mistake worth naming. */
export const parseExpiry = (value) => {
  if (value === null) return null;
  if (typeof value !== 'string') throw new ValidationError('expiresAt must be a date or null');

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new ValidationError('expiresAt is not a valid date');
  return parsed;
};
