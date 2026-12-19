/**
 * The "Translations" panel on a staff editor: a record's translatable fields in
 * every other enabled language, one language tab at a time.
 *
 * Each field shows its English for reference and a box for the translation.
 * An empty box means visitors in that language see the English. A translation
 * made before the English last changed is marked "Needs updating" until it is
 * saved again.
 *
 * The tabs are the enabled languages other than English (lang.ts's cached
 * list, redrawn once the API has answered), plus any language the record
 * already has translations in, named by its code when it is not enabled.
 *
 * Reused by every editor: it knows nothing of notices or other records, only
 * fields, the current English, the translations the API sent, and how to save.
 */
import { t } from "./dictionary";
import { knownLanguages, type Language, type LanguageInfo } from "./lang";
import { loadLanguages } from "./sync";

export type TranslatedLanguage = Language;

export type TranslatableField = { name: string; label: string; max: number; multiline?: boolean };

/** As the admin API sends it: `{ ar: { title: { text, stale } } }`. */
export type EditorTranslations = Partial<Record<TranslatedLanguage, Record<string, { text: string; stale: boolean }>>>;

export type TranslationPanelOptions = {
  fields: TranslatableField[];
  /** The English as it stands now; read whenever the panel is drawn. */
  english: () => Record<string, string | null | undefined>;
  translations: EditorTranslations;
  /**
   * Saves one language: `values` has every field, null for an emptied one.
   * Resolves with the translations as now stored, or rejects with a message.
   */
  save: (language: TranslatedLanguage, values: Record<string, string | null>) => Promise<EditorTranslations>;
  /** A smaller panel without its heading, for one caption or one name. */
  compact?: boolean;
  /** Set false while the caller may not edit (a viewer); the panel then only shows. */
  editable?: boolean;
};

type Tab = Pick<LanguageInfo, "code" | "name" | "englishName" | "dir">;

let panels = 0;

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/**
 * Draws the panel into `container` (emptied first). Returns `refresh`, for an
 * editor to call after it saves the English, so the reference text and the
 * "Needs updating" marks follow.
 */
export function mountTranslationPanel(container: HTMLElement, options: TranslationPanelOptions): { refresh: (translations?: EditorTranslations) => void } {
  const id = `tr${(panels += 1)}`;
  const editable = options.editable !== false;
  let translations = options.translations;
  let languages = knownLanguages();
  let active: Language | null = null;

  container.replaceChildren();
  container.classList.add("translation-panel");

  if (!options.compact) {
    container.append(
      element("h2", "font-display text-2xl font-light", t("translation-panel.heading")),
      element("p", "text-ink-muted mt-2 text-sm leading-relaxed", t("translation-panel.lead")),
    );
  }

  const tablist = element("div", `flex flex-wrap gap-2 ${options.compact ? "" : "mt-5"}`);
  tablist.setAttribute("role", "tablist");
  tablist.setAttribute("aria-label", t("translation-panel.tablist"));
  const body = element("div", "border-line mt-3 border p-4");
  body.setAttribute("role", "tabpanel");
  const status = element("p", "text-ink-muted mt-3 text-sm");
  status.setAttribute("role", "status");
  container.append(tablist, body, status);

  /** Enabled languages first, in their order, then any other the record has. */
  function tabs(): Tab[] {
    const enabled: Tab[] = languages.filter((language) => language.code !== "en");
    const others = Object.keys(translations)
      .filter((code) => code !== "en" && !enabled.some((tab) => tab.code === code))
      .map((code): Tab => ({ code, name: code, englishName: code, dir: "ltr" }));
    return [...enabled, ...others];
  }

  function draw(): void {
    const list = tabs();
    if (!list.some((tab) => tab.code === active)) active = list[0]?.code ?? null;

    tablist.replaceChildren(
      ...list.map((tab) => {
        const button = element("button", "border-line border px-4 py-2 text-sm aria-selected:bg-accent aria-selected:text-ink-inverse");
        button.type = "button";
        button.id = `${id}-${tab.code}`;
        button.setAttribute("role", "tab");
        button.setAttribute("aria-selected", String(tab.code === active));
        button.tabIndex = tab.code === active ? 0 : -1;
        button.lang = tab.code;
        button.dir = tab.dir;
        button.title = tab.englishName;
        const stale = Object.values(translations[tab.code] ?? {}).some((entry) => entry.stale);
        button.textContent = stale ? `${tab.name} •` : tab.name;
        button.addEventListener("click", () => {
          active = tab.code;
          draw();
        });
        return button;
      }),
    );
    body.replaceChildren();
    tablist.hidden = list.length === 0;

    const tab = list.find((entry) => entry.code === active);
    if (!tab) {
      body.removeAttribute("aria-labelledby");
      body.append(element("p", "text-ink-muted text-sm", t("translation-panel.none")));
      return;
    }
    body.setAttribute("aria-labelledby", `${id}-${tab.code}`);

    const english = options.english();
    const form = element("form", "space-y-5");
    const inputs = new Map<string, HTMLInputElement | HTMLTextAreaElement>();

    for (const field of options.fields) {
      const source = english[field.name] ?? "";
      const current = translations[tab.code]?.[field.name];
      const row = element("div");
      const inputId = `${id}-${tab.code}-${field.name}`;

      const label = element("label", "text-ink-muted block text-[0.7rem] tracking-[0.2em] uppercase", field.label);
      label.htmlFor = inputId;
      row.append(label);

      if (current?.stale) row.append(element("p", "text-warning mt-1 text-xs font-semibold", t("translation-panel.stale")));

      const reference = element("p", "text-ink-muted mt-1 text-xs whitespace-pre-line");
      if (source) {
        reference.append(`${t("translation-panel.english")} `);
        const text = element("span", "", source);
        text.lang = "en";
        text.dir = "ltr";
        reference.append(text);
      } else reference.textContent = t("translation-panel.no-english");
      row.append(reference);

      const input = field.multiline ? element("textarea") : element("input");
      if (input instanceof HTMLTextAreaElement) input.rows = Math.min(12, Math.max(3, Math.ceil(source.length / 90)));
      input.id = inputId;
      input.lang = tab.code;
      input.dir = tab.dir;
      input.maxLength = field.max;
      input.value = current?.text ?? "";
      input.disabled = !editable || !source;
      input.className =
        "bg-surface-raised border-line text-ink focus-visible:outline-accent-contrast mt-2 block w-full border px-3 py-2 text-sm disabled:opacity-60";
      row.append(input);
      inputs.set(field.name, input);
      form.append(row);
    }

    if (editable) {
      const save = element("button", "bg-accent text-ink-inverse px-6 py-2.5 text-[0.7rem] tracking-[0.24em] uppercase disabled:opacity-60");
      save.type = "submit";
      save.textContent = t("translation-panel.save", { language: tab.englishName });
      form.append(save);

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const values = Object.fromEntries(
          [...inputs].filter(([, input]) => !input.disabled).map(([name, input]) => [name, input.value.trim() || null]),
        );
        save.disabled = true;
        status.textContent = t("translation-panel.saving");
        try {
          translations = await options.save(tab.code, values);
          draw();
          status.textContent = t("translation-panel.saved");
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : t("translation-panel.failed");
          save.disabled = false;
        }
      });
    }

    body.append(form);
  }

  draw();
  // The cached list may be missing or out of date: redraw with the API's.
  void loadLanguages().then((fresh) => {
    if (fresh && JSON.stringify(fresh) !== JSON.stringify(languages)) {
      languages = fresh;
      draw();
    }
  });

  tablist.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const list = tabs();
    if (list.length < 2) return;
    // "Forward" is to the right only in a left-to-right page.
    const forward = (event.key === "ArrowRight") === (getComputedStyle(tablist).direction !== "rtl");
    const index = list.findIndex((tab) => tab.code === active);
    active = list[(index + (forward ? 1 : list.length - 1)) % list.length]!.code;
    draw();
    tablist.querySelector<HTMLElement>(`[aria-selected="true"]`)?.focus();
  });

  return {
    refresh(next) {
      if (next) translations = next;
      draw();
    },
  };
}
