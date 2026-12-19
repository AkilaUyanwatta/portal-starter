/**
 * What is worked out about a visitor, in memory, from one request. None of it
 * is stored as given: the address and the user agent only feed a one-way hash
 * (with a salt that is deleted after its day) and a device type.
 */
import { createHash, randomBytes } from 'node:crypto';

/** Today in the portal's time zone (PORTAL_TIMEZONE), the day every count is filed under, as YYYY-MM-DD. */
export function portalDay(instant = new Date(), timeZone = 'UTC') {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export const newSalt = () => randomBytes(32).toString('hex');

/** The same visitor on the same day gives the same hash; with tomorrow's salt, a different one. */
export const visitorHash = (salt, address, userAgent) =>
  createHash('sha256').update(`${salt}\n${address ?? ''}\n${userAgent ?? ''}`).digest('hex').slice(0, 32);

/** phone, tablet or computer, from the user agent alone. */
export function deviceOf(userAgent) {
  const ua = String(userAgent ?? '');
  if (/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android|Windows Phone|Opera Mini/i.test(ua)) return 'phone';
  return 'computer';
}

/**
 * The referring site's domain, or null when there is none, it is this site,
 * or it is not a web address. "www." is dropped so a site counts once.
 */
export function referrerDomain(referrer, ownHosts = []) {
  if (typeof referrer !== 'string' || !referrer) return null;
  try {
    const url = new URL(referrer);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || ownHosts.some((own) => own.replace(/^www\./, '') === host)) return null;
    return host.slice(0, 100);
  } catch {
    return null;
  }
}
