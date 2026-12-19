import crypto from 'node:crypto';

const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error('AUTH_SECRET is not set (see .env.example)');

/** A whole number above zero from the environment, or the default; anything else stops the boot. */
function positiveWhole(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a whole number above 0`);
  return value;
}

/**
 * A session ends after this long without activity (TOR §5: "automatic session
 * timeout after configurable inactivity"). Each token lives this long; the
 * browser trades it for a fresh one while the person is active.
 */
export const IDLE_SECONDS = positiveWhole('SESSION_IDLE_MINUTES', 30) * 60;

/** However active the person is, a session ends this long after sign-in. */
export const MAX_SECONDS = positiveWhole('SESSION_MAX_HOURS', 12) * 3600;

if (IDLE_SECONDS > MAX_SECONDS) throw new Error('SESSION_IDLE_MINUTES must not be longer than SESSION_MAX_HOURS');

const sign = (data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');
const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * token = base64url(claims) + "." + HMAC-SHA256 of that, signed with AUTH_SECRET.
 *
 * `exp` is when the token lapses for want of activity; `max` is when the
 * session ends regardless. A renewed token carries the first one's `max`
 * forward, so renewing never stretches a session past it. Both are signed.
 *
 * `purpose` says what the token is for, and `verifyToken` only accepts the
 * purpose it is asked for: a session ('session', the default) is never a
 * two-step challenge, nor a challenge a session. A token for anything but a
 * session takes `seconds`, its fixed lifetime, instead of the session limits.
 *
 * Claims are signed, not encrypted: anyone holding the token can read them.
 * Only put in what the client may see: id, name and role.
 *
 * @param {object} claims
 * @param {{ endsAt?: number, purpose?: string, seconds?: number }} [options] `endsAt` is the
 *   session's `max`, when renewing one
 */
export function createToken(claims, { endsAt, purpose = 'session', seconds } = {}) {
  const now = nowSeconds();
  const max = seconds ? now + seconds : (endsAt ?? now + MAX_SECONDS);
  const exp = seconds ? max : Math.min(now + IDLE_SECONDS, max);
  const payload = Buffer.from(JSON.stringify({ ...claims, purpose, exp, max })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/**
 * Returns the claims, or null if the signature is wrong, the token lapsed or
 * the session ended, or it was made for another purpose.
 *
 * @param {string} token
 * @param {string} [purpose]
 */
export function verifyToken(token, purpose = 'session') {
  const [payload, signature] = String(token).split('.');
  if (!payload || !signature) return null;

  const expected = sign(payload);
  // Byte length, not string length: a multibyte character would otherwise pass
  // this check and make timingSafeEqual throw on mismatched buffer sizes.
  if (Buffer.byteLength(signature) !== Buffer.byteLength(expected)) return null;
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const now = nowSeconds();
    return claims.purpose === purpose && claims.exp > now && claims.max > now ? claims : null;
  } catch {
    return null;
  }
}
