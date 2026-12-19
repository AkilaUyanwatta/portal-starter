/**
 * /admin/translations?lang=<code>: every key of the site's fixed text
 * (dictionary.ts's ENGLISH_TEXTS) with its English and a box for the
 * translation (GET/PUT /admin/i18n/texts/:lang).
 *
 * A translation keeps the English it was made from: when that differs from
 * the English in code now, it "needs updating". Only edited rows are saved,
 * all in one request, each against the current English.
 */
import { apiFetch, errorMessage } from "../auth/session";
import { ENGLISH_TEXTS, t } from "./dictionary";
import type { LanguageInfo } from "./lang";

type AdminLanguage = LanguageInfo & { enabled: boolean; position: number };
type Stored = Record<string, { text: string; english: string }>;
type Status = "missing" | "stale" | "done";
type Row = { key: string; element: HTMLElement; input: HTMLTextAreaElement; badge: HTMLElement };

const BADGE: Record<Status, string> = {
  missing: "border-line text-ink-muted",
  stale: "border-warning text-warning",
  done: "border-positive text-positive",
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), { className, textContent: text });

export type TranslationsPage = {
  picker: HTMLSelectElement;
  filter: HTMLSelectElement;
  search: HTMLInputElement;
  list: HTMLElement;
  count: HTMLElement;
  status: HTMLElement;
  save: HTMLButtonElement;
};

export async function mountTranslations(page: TranslationsPage): Promise<void> {
  const keys = Object.keys(ENGLISH_TEXTS).sort();
  let language: AdminLanguage | null = null;
  let stored: Stored = {};
  let rows: Row[] = [];

  const say = (message: string, error = false) => {
    page.status.textContent = message;
    page.status.setAttribute("role", error ? "alert" : "status");
    page.status.classList.toggle("text-warning", error);
  };

  const statusOf = (key: string): Status => {
    const entry = stored[key];
    if (!entry) return "missing";
    return entry.english === ENGLISH_TEXTS[key] ? "done" : "stale";
  };
  const edited = (row: Row) => row.input.value.trim() !== (stored[row.key]?.text ?? "");
  const dirty = () => rows.filter(edited);

  function paintRow(row: Row): void {
    const status = statusOf(row.key);
    row.badge.className = `inline-block border px-2 py-0.5 text-[0.6rem] tracking-[0.16em] uppercase ${BADGE[status]}`;
    row.badge.textContent = t(`admin-translations.status.${status}`);
    row.element.dataset.status = status;
    row.element.classList.toggle("bg-accent-soft/40", edited(row));
  }

  function paintCounts(): void {
    const changes = dirty().length;
    page.save.disabled = changes === 0;
    if (changes) say(t("admin-translations.unsaved", { count: changes }));
  }

  function applyFilter(): void {
    const show = page.filter.value;
    const words = page.search.value.trim().toLowerCase();
    let shown = 0;
    for (const row of rows) {
      const visible =
        (show === "all" || row.element.dataset.status === show) &&
        (!words || row.key.toLowerCase().includes(words) || ENGLISH_TEXTS[row.key]!.toLowerCase().includes(words));
      row.element.hidden = !visible;
      if (visible) shown += 1;
    }
    page.count.textContent = t("admin-translations.count", { shown, total: rows.length });
  }

  function drawRows(): void {
    rows = keys.map((key) => {
      const element = el("li", "border-line grid gap-3 border-b px-4 py-4 md:grid-cols-2");
      const source = el("div", "min-w-0");
      const head = el("div", "flex flex-wrap items-center gap-2");
      const badge = el("span");
      head.append(el("code", "text-ink-muted text-xs break-all", key), badge);
      const english = el("p", "mt-2 text-sm whitespace-pre-line", ENGLISH_TEXTS[key]);
      english.lang = "en";
      english.dir = "ltr";
      source.append(head, english);

      const input = el("textarea", "border-line bg-surface focus-visible:outline-accent-contrast block w-full border px-3 py-2 text-sm");
      input.rows = Math.min(8, Math.max(2, Math.ceil(ENGLISH_TEXTS[key]!.length / 60)));
      input.maxLength = 4000;
      input.lang = language!.code;
      input.dir = language!.dir;
      input.value = stored[key]?.text ?? "";
      input.setAttribute("aria-label", `${t("admin-translations.translation")}: ${key}`);
      element.append(source, input);

      const row = { key, element, input, badge };
      input.addEventListener("input", () => {
        paintRow(row);
        paintCounts();
      });
      paintRow(row);
      return row;
    });
    page.list.replaceChildren(...rows.map((row) => row.element));
    applyFilter();
    page.save.disabled = true;
  }

  async function open(next: AdminLanguage): Promise<void> {
    language = next;
    page.picker.value = next.code;
    history.replaceState(null, "", `?lang=${encodeURIComponent(next.code)}`);
    page.list.replaceChildren();
    page.save.disabled = true;
    say(t("admin-translations.loading"));
    const response = await apiFetch(`/admin/i18n/texts/${encodeURIComponent(next.code)}`);
    if (!response.ok) {
      say(await errorMessage(response, t("admin-translations.load-failed")), true);
      return;
    }
    stored = ((await response.json()) as { texts: Stored }).texts ?? {};
    drawRows();
    say("");
  }

  // The languages: every one but English, switched-off ones marked.
  const response = await apiFetch("/admin/languages");
  if (!response.ok) {
    say(await errorMessage(response, t("admin-translations.load-failed")), true);
    return;
  }
  const languages = ((await response.json()) as { languages: AdminLanguage[] }).languages
    .filter((entry) => entry.code !== "en")
    .sort((a, b) => a.position - b.position);
  if (!languages.length) {
    say(t("admin-translations.no-languages"));
    page.picker.disabled = true;
    return;
  }
  page.picker.replaceChildren(
    ...languages.map((entry) => {
      const label = `${entry.englishName} · ${entry.name}`;
      return new Option(entry.enabled ? label : t("admin-translations.language-off", { language: label }), entry.code);
    }),
  );

  page.picker.addEventListener("change", () => {
    const next = languages.find((entry) => entry.code === page.picker.value)!;
    if (dirty().length && !confirm(t("admin-translations.discard"))) {
      page.picker.value = language!.code;
      return;
    }
    void open(next);
  });
  page.filter.addEventListener("change", applyFilter);
  page.search.addEventListener("input", applyFilter);
  window.addEventListener("beforeunload", (event) => {
    if (dirty().length) event.preventDefault();
  });

  page.save.addEventListener("click", async () => {
    const changes = dirty();
    if (!changes.length || !language) return say(t("admin-translations.nothing"));
    const texts = Object.fromEntries(
      changes.map((row) => {
        const text = row.input.value.trim();
        return [row.key, text ? { text, english: ENGLISH_TEXTS[row.key] } : null];
      }),
    );
    page.save.disabled = true;
    say(t("admin-translations.saving"));
    try {
      const response = await apiFetch(`/admin/i18n/texts/${encodeURIComponent(language.code)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ texts }),
      });
      if (!response.ok) throw new Error(await errorMessage(response, t("admin-translations.save-failed")));
      stored = ((await response.json()) as { texts: Stored }).texts ?? {};
      for (const row of rows) {
        row.input.value = stored[row.key]?.text ?? "";
        paintRow(row);
      }
      applyFilter();
      say(t("admin-translations.saved"));
    } catch (error) {
      say(error instanceof Error ? error.message : t("admin-translations.save-failed"), true);
      page.save.disabled = false;
    }
  });

  const wanted = new URLSearchParams(window.location.search).get("lang");
  await open(languages.find((entry) => entry.code === wanted) ?? languages[0]!);
}
