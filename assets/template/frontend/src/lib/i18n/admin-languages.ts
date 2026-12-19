/**
 * /admin/languages: every language, in order, with its enabled switch, its
 * order and an inline edit; and the form that adds one (GET/POST/PATCH
 * /admin/languages). After any change the public list this browser caches is
 * fetched again, so the header's selector follows at once.
 */
import { apiFetch, errorMessage } from "../auth/session";
import { t } from "./dictionary";
import type { LanguageInfo } from "./lang";
import { loadLanguages } from "./sync";

type AdminLanguage = LanguageInfo & { enabled: boolean; position: number };

const FIELD = "border-line bg-surface focus-visible:outline-accent-contrast block w-full border px-2 py-1.5 text-sm";
const BUTTON =
  "border-accent text-accent hover:bg-accent hover:text-ink-inverse focus-visible:outline-accent-contrast border px-3 py-1.5 text-[0.65rem] tracking-[0.16em] uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-30";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), { className, textContent: text });

let rows: HTMLElement;
let status: HTMLElement;
let languages: AdminLanguage[] = [];

function say(message: string, error = false): void {
  status.textContent = message;
  status.setAttribute("role", error ? "alert" : "status");
  status.classList.toggle("text-warning", error);
}

/** `{ family, href }` from two inputs: null when both are empty; throws when only one is filled. */
function fontFrom(family: string, href: string): LanguageInfo["font"] {
  if (!family.trim() && !href.trim()) return null;
  if (!family.trim() || !href.trim()) throw new Error(t("admin-languages.font-pair"));
  return { family: family.trim(), href: href.trim() };
}

async function load(): Promise<void> {
  const response = await apiFetch("/admin/languages");
  if (!response.ok) {
    say(await errorMessage(response, t("admin-languages.load-failed")), true);
    return;
  }
  languages = ((await response.json()) as { languages: AdminLanguage[] }).languages.sort((a, b) => a.position - b.position);
  draw();
}

async function patch(code: string, changes: Partial<AdminLanguage>): Promise<void> {
  const response = await apiFetch(`/admin/languages/${encodeURIComponent(code)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  if (!response.ok) throw new Error(await errorMessage(response, t("admin-languages.save-failed")));
}

/** Runs one change, then reloads the table and this browser's public list. */
async function change(work: () => Promise<void>): Promise<void> {
  rows.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input, select").forEach((control) => (control.disabled = true));
  try {
    await work();
    say(t("admin-languages.saved"));
  } catch (error) {
    say(error instanceof Error ? error.message : t("admin-languages.save-failed"), true);
  }
  await load();
  void loadLanguages(true);
}

const dirLabel = (dir: string) => t(dir === "rtl" ? "admin-languages.dir.rtl" : "admin-languages.dir.ltr");

function draw(): void {
  rows.replaceChildren(...languages.map((language, index) => viewRow(language, index)));
}

function viewRow(language: AdminLanguage, index: number): HTMLElement {
  const english = language.code === "en";
  const row = el("tr", "border-line border-b align-middle");
  const cell = (content: string | Node, className = "") => {
    const td = el("td", `px-3 py-3 ${className}`);
    td.append(content);
    row.append(td);
    return td;
  };

  const native = cell(language.name, "font-semibold");
  native.lang = language.code;
  native.dir = language.dir;
  cell(language.englishName);
  cell(language.code, "font-mono text-xs");
  cell(dirLabel(language.dir));
  cell(language.font?.family ?? t("admin-languages.font.none"), language.font ? "" : "text-ink-muted");

  const toggle = Object.assign(document.createElement("input"), { type: "checkbox", checked: language.enabled, disabled: english });
  toggle.setAttribute("aria-label", t("admin-languages.enable", { language: language.englishName }));
  if (english) toggle.title = t("admin-languages.english-locked");
  toggle.addEventListener("change", () => void change(() => patch(language.code, { enabled: toggle.checked })));
  cell(toggle);

  // Swapping two neighbours' positions moves one up or down.
  const move = (offset: number, label: string, arrow: string) => {
    const other = languages[index + offset];
    const button = Object.assign(el("button", BUTTON, arrow), { type: "button", disabled: !other });
    button.setAttribute("aria-label", t(label, { language: language.englishName }));
    button.addEventListener("click", () =>
      void change(async () => {
        await patch(language.code, { position: other!.position });
        await patch(other!.code, { position: language.position });
      }),
    );
    return button;
  };
  const order = el("div", "flex gap-1");
  order.append(move(-1, "admin-languages.up", "↑"), move(1, "admin-languages.down", "↓"));
  cell(order);

  const actions = el("div", "flex flex-wrap gap-2");
  const edit = Object.assign(el("button", BUTTON, t("admin-languages.edit")), { type: "button" });
  edit.addEventListener("click", () => row.replaceWith(editRow(language, index)));
  actions.append(edit);
  if (!english) {
    const translate = el("a", BUTTON, t("admin-languages.translate"));
    translate.href = `/admin/translations?lang=${encodeURIComponent(language.code)}`;
    actions.append(translate);
  }
  cell(actions);
  return row;
}

function editRow(language: AdminLanguage, index: number): HTMLElement {
  const english = language.code === "en";
  const row = el("tr", "border-line bg-surface-raised border-b align-top");
  const input = (value: string, label: string, maxLength: number, type = "text"): HTMLInputElement => {
    const field = el("input", FIELD);
    Object.assign(field, { type, value, maxLength });
    field.setAttribute("aria-label", label);
    return field;
  };

  const name = input(language.name, t("admin-languages.col.native"), 60);
  name.lang = language.code;
  name.dir = language.dir;
  const englishName = input(language.englishName, t("admin-languages.col.english"), 60);
  const dir = el("select", FIELD);
  dir.setAttribute("aria-label", t("admin-languages.col.dir"));
  dir.append(new Option(dirLabel("ltr"), "ltr"), new Option(dirLabel("rtl"), "rtl"));
  dir.value = language.dir;
  dir.disabled = english;
  const family = input(language.font?.family ?? "", t("admin-languages.add.font-family"), 100);
  const href = input(language.font?.href ?? "", t("admin-languages.add.font-href"), 500, "url");
  href.dir = "ltr";

  const fontBox = el("div", "space-y-2");
  fontBox.append(family, href);

  const save = Object.assign(el("button", BUTTON, t("admin-languages.save")), { type: "button" });
  const cancel = Object.assign(el("button", BUTTON, t("admin-languages.cancel")), { type: "button" });
  cancel.addEventListener("click", () => row.replaceWith(viewRow(language, index)));
  save.addEventListener("click", () => {
    let font: LanguageInfo["font"];
    try {
      font = fontFrom(family.value, href.value);
    } catch (error) {
      say((error as Error).message, true);
      return;
    }
    const changes: Partial<AdminLanguage> = { name: name.value.trim(), englishName: englishName.value.trim(), font };
    if (!english) changes.dir = dir.value as LanguageInfo["dir"];
    void change(() => patch(language.code, changes));
  });
  const actions = el("div", "flex flex-wrap gap-2");
  actions.append(save, cancel);

  for (const content of [name, englishName, language.code, dir, fontBox, "", "", actions]) {
    const td = el("td", "px-3 py-3");
    td.append(content);
    row.append(td);
  }
  return row;
}

function setUpAddForm(form: HTMLFormElement): void {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const value = (name: string) => String(data.get(name) ?? "").trim();
    let body: Record<string, unknown>;
    try {
      body = { code: value("code"), name: value("name"), englishName: value("englishName"), dir: value("dir") };
      const font = fontFrom(value("fontFamily"), value("fontHref"));
      if (font) body.font = font;
    } catch (error) {
      say((error as Error).message, true);
      return;
    }
    const submit = form.querySelector<HTMLButtonElement>("[type=submit]")!;
    submit.disabled = true;
    try {
      const response = await apiFetch("/admin/languages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await errorMessage(response, t("admin-languages.save-failed")));
      const { language } = (await response.json()) as { language: AdminLanguage };
      form.reset();
      await load();
      say(t("admin-languages.added", { language: language.englishName }));
    } catch (error) {
      say(error instanceof Error ? error.message : t("admin-languages.save-failed"), true);
    } finally {
      submit.disabled = false;
    }
  });
}

/** Fills the page: `table` is the <tbody> the rows go in, `message` the status line. */
export async function mountLanguages(table: HTMLElement, message: HTMLElement, form: HTMLFormElement): Promise<void> {
  rows = table;
  status = message;
  setUpAddForm(form);
  say(t("admin-languages.loading"));
  await load();
  if (languages.length) say("");
}
