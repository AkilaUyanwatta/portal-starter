/**
 * Text as search sees it: lower case, accents gone, single spaces, and words
 * are letters and digits in any script, so an Arabic or Hindi query is never
 * reduced to nothing.
 *
 * Matching is done in memory with `includes`, never as a pattern, so a query
 * needs no escaping and can never become a regular expression.
 */

/** Lower case, accents gone, single spaces: "Café" and "cafe" meet in the middle. */
export function normalizeForSearch(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export const MAX_QUERY = 100;
const MAX_WORDS = 6;

/** "Café  Town!" → ["cafe", "town"]. Words of one character are dropped; duplicates too. */
export function queryWords(query) {
  const words = normalizeForSearch(query)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => [...word].length >= 2);
  return [...new Set(words)].slice(0, MAX_WORDS);
}

/** Several fields as one searchable string. */
export const searchable = (...parts) => normalizeForSearch(parts.filter(Boolean).join(' '));

export const containsAll = (text, words) => words.every((word) => text.includes(word));
