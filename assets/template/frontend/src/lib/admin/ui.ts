/** Small DOM helpers shared by the staff pages. */
import { t } from "../i18n/dictionary";
import { dateLocale } from "../i18n/lang";

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), { className, textContent: text });

export const BUTTON =
  "border-accent text-accent hover:bg-accent hover:text-ink-inverse focus-visible:outline-accent-contrast border px-3 py-1.5 text-[0.65rem] tracking-[0.16em] uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-30";
export const FIELD = "border-line bg-surface focus-visible:outline-accent-contrast block w-full border px-2 py-1.5 text-sm";

export const number = (value: number): string => new Intl.NumberFormat(dateLocale()).format(value);

/** A message line: `error` makes it an alert in the warning colour. */
export function say(node: HTMLElement, message: string, error = false): void {
  node.textContent = message;
  node.hidden = !message;
  node.setAttribute("role", error ? "alert" : "status");
  node.classList.toggle("text-warning", error);
}

/** A pill: a status or category chip. */
export function chip(text: string, tone = "border-line text-ink-muted"): HTMLElement {
  return el("span", `rounded-pill inline-block border px-2.5 py-0.5 text-xs ${tone}`, text);
}

/**
 * Wires a Previous / Next pair and the "Showing 1–10 of 42" line under a list.
 * `go(skip)` loads that page; `show` paints the state after each load.
 */
export function pager(root: ParentNode, size: number, go: (skip: number) => void) {
  const prev = root.querySelector<HTMLButtonElement>("[data-page-prev]")!;
  const next = root.querySelector<HTMLButtonElement>("[data-page-next]")!;
  const label = root.querySelector<HTMLElement>("[data-page-label]")!;
  let skip = 0;
  prev.addEventListener("click", () => go(Math.max(skip - size, 0)));
  next.addEventListener("click", () => go(skip + size));
  return {
    show(at: number, count: number, total: number, hasMore: boolean): void {
      skip = at;
      prev.disabled = at === 0;
      next.disabled = !hasMore;
      label.textContent = count
        ? t("admin-shared.showing", { from: number(at + 1), to: number(at + count), total: number(total) })
        : "";
    },
  };
}

/** Replaces the page's query string, leaving out empty values; no new history entry. */
export function setQuery(values: Record<string, string>): void {
  const params = new URLSearchParams(Object.entries(values).filter(([, value]) => value));
  const query = params.toString();
  history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}`);
}

/** Calls `run` once typing has paused. */
export function debounce(run: () => void, ms = 300): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
}

/** `<option>`s for a select from `[value, label]` pairs, keeping its first (placeholder) option. */
export function fillSelect(select: HTMLSelectElement, options: [string, string][]): void {
  const first = select.options[0];
  select.replaceChildren(...(first ? [first] : []), ...options.map(([value, label]) => new Option(label, value)));
}
