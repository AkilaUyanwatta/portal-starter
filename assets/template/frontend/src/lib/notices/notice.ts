/**
 * Site notices administrators edit (GET /notices/:key): read once per page
 * however many places show one, and painted into a notice's shell. A notice
 * the API cannot deliver keeps the text the page was built with.
 *
 * Read in the visitor's language; a notice with no translation in it comes
 * back in English and is marked so (lang="en").
 */
import { apiUrl, markFallback } from "../i18n/lang";

export type Notice = {
  key: string;
  text: string;
  reviewed: boolean;
  updatedAt: string | null;
  /** ["text"] when the text came back in English although another language was asked for. */
  fallback?: string[];
};

const pending = new Map<string, Promise<Notice | null>>();

export function loadNotice(key: string): Promise<Notice | null> {
  if (!pending.has(key)) {
    pending.set(
      key,
      fetch(apiUrl(`/notices/${encodeURIComponent(key)}`), { cache: "no-cache" })
        .then(async (response) => (response.ok ? ((await response.json()).notice as Notice) : null))
        .catch(() => null),
    );
  }
  return pending.get(key)!;
}

/** A blank line starts a new paragraph. */
export const paragraphs = (text: string): string[] =>
  text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);

/**
 * Fills every `[data-notice="<key>"]` on the page: its `[data-notice-body]`
 * gets the text, and `data-reviewed` is set once legal has approved it, which
 * the shell's styles use to drop the sample warning.
 */
export async function paintNotices(): Promise<void> {
  const shells = [...document.querySelectorAll<HTMLElement>("[data-notice]")];
  for (const key of new Set(shells.map((shell) => shell.dataset.notice!))) {
    const notice = await loadNotice(key);
    if (!notice) continue;
    for (const shell of shells.filter((candidate) => candidate.dataset.notice === key)) {
      const body = shell.querySelector<HTMLElement>("[data-notice-body]")!;
      body.replaceChildren(
        ...paragraphs(notice.text).map((text) => Object.assign(document.createElement("p"), { textContent: text })),
      );
      markFallback(body, "text", notice.fallback);
      shell.toggleAttribute("data-reviewed", notice.reviewed);
    }
  }
}
