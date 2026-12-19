/**
 * Counting visits, with no third party: each page view is sent to our own API (POST /collect), which adds them to the day's counts
 *. Loaded on every page by BaseLayout.
 *
 * What it never sends:
 *   - anything from /admin, /login or /set-password (whose address carries a
 *     one-time token);
 *   - anything when the browser asks not to be tracked, or has Data Saver on;
 *   - a query string (filters, search words); the page's language goes in the
 *     message instead. An item page told apart only by its query (e.g. /items?i=<slug>)
 *     can be counted under a path of its own (/items/<slug>): list it in ITEM_PAGES.
 *
 * It uses navigator.sendBeacon: a "simple" request (text/plain, no CORS
 * preflight) that is never waited for and still goes out as a page closes.
 */
import { API_BASE } from "../auth/session";
import { currentLanguage } from "../i18n/lang";
import { savingData } from "../search/net";

const NEVER = /^\/(?:admin|login|set-password)(?:\/|$)/;

/** Item pages: the query parameter that names the item, e.g. { "/items": "i" }. */
const ITEM_PAGES: Record<string, string> = {};

/** "/about/" → "/about"; with { "/items": "i" }, "/items?i=one" → "/items/one"; staff and token pages → null. */
export function toCountedPath(pathname: string, search = ""): string | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (NEVER.test(path)) return null;
  const key = ITEM_PAGES[path];
  const slug = key ? new URLSearchParams(search).get(key)?.toLowerCase() : null;
  return slug && /^[a-z0-9-]{1,120}$/.test(slug) ? `${path}/${slug}` : path;
}

/** Whether this page, in this browser, may be counted at all. */
function counting(): boolean {
  const nav = navigator as Navigator & { doNotTrack?: string };
  const doNotTrack = nav.doNotTrack === "1" || (window as unknown as { doNotTrack?: string }).doNotTrack === "1";
  // A visitor still at the preview password form (components/SiteGate.astro) has seen nothing.
  const locked = document.documentElement.classList.contains("site-locked");
  return !locked && !doNotTrack && !savingData() && toCountedPath(window.location.pathname) !== null;
}

function send(message: Record<string, unknown>): void {
  try {
    const body = JSON.stringify(message);
    const url = `${API_BASE}/collect`;
    if (navigator.sendBeacon?.(url, body)) return;
    void fetch(url, { method: "POST", body, keepalive: true, headers: { "content-type": "text/plain" } }).catch(() => {});
  } catch {
    // Counting is never worth an error on the page.
  }
}

/** The path last counted on this page, so a change within the page counts only when it is a different page. */
let lastPath: string | null = null;

/** Counts this page view. Called once per page by BaseLayout. */
export function startCounting(): void {
  if (!counting()) return;
  const path = toCountedPath(window.location.pathname, window.location.search);
  lastPath = path;
  // The referrer is only worth sending when it is another site; this site's own pages carry query strings.
  let referrer = "";
  try {
    if (document.referrer && new URL(document.referrer).origin !== window.location.origin) referrer = new URL(document.referrer).origin;
  } catch {
    // Not a web address: none.
  }
  // The language it was read in, so the dashboards can show how much each one is used.
  send({ type: "view", path, referrer, lang: currentLanguage() });
}

/**
 * A page that changes its address itself (history.pushState, or back/forward
 * within it) calls this after each change: a new item counts as a view, a
 * new filter does not. Never sends a referrer: the visitor is still here.
 */
export function countPageChange(): void {
  if (!counting()) return;
  const path = toCountedPath(window.location.pathname, window.location.search);
  if (path === lastPath) return;
  lastPath = path;
  send({ type: "view", path, referrer: "", lang: currentLanguage() });
}
