/**
 * Authenticator codes for the tests, computed the way the app on a phone would
 * (backend/src/services/totp.js, the same code the API checks against).
 *
 * The API accepts a code for the current 30 s step or one either side, and
 * never a step it has accepted before for that person. So a second sign-in in
 * the same window has to use a later step: `nextCode` hands out each step once
 * per secret in this worker, waiting for the clock when it has run ahead. Other
 * workers may spend a step of a shared secret (TEST_TWO_STEP_SECRET) too, which
 * is why the sign-in helpers retry a refused code with a fresh step.
 */
import { STEP_SECONDS, codeAt, stepAt } from '../../backend/src/services/totp.js';

export { codeAt, stepAt };

/** The last step handed out per secret, in this worker. */
const spent = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A code the API has not seen yet for this secret (as far as this worker
 * knows): the current step's, or the next one's when the current is spent. The
 * API takes current + 1, so this only waits when two steps ahead are spent.
 */
export async function nextCode(secret) {
  for (;;) {
    const now = stepAt();
    const step = Math.max(now, (spent.get(secret) ?? -Infinity) + 1);
    if (step <= now + 1) {
      spent.set(secret, step);
      return codeAt(secret, step);
    }
    await sleep((now + 1) * STEP_SECONDS * 1000 - Date.now() + 50);
  }
}

/** Marks every step up to now + 1 as spent, so the next `nextCode` waits for a fresh one. */
export function skipSpentSteps(secret) {
  spent.set(secret, Math.max(spent.get(secret) ?? -Infinity, stepAt() + 1));
}

/** A 6-digit code that is certainly not good for this secret right now. */
export function wrongCode(secret) {
  const good = new Set([-1, 0, 1].map((offset) => codeAt(secret, stepAt() + offset)));
  for (let n = 123456; ; n += 1) if (!good.has(String(n))) return String(n);
}
