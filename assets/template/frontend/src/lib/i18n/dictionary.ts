/**
 * The site's fixed text. English is the master: it lives in code, in the files
 * under dictionaries/, one per area of the site, each default-exporting a flat
 * `{ "area.name": "English" }` map. They are all loaded here, so adding a file
 * needs no registration; a key in two files, or a malformed key, stops the build.
 *
 * Every other language's texts come from the API (`GET /i18n/texts/:lang`,
 * fetched by sync.ts) and are cached in this browser, so `lookup` and `t`
 * stay synchronous. A key that language has no text for shows the English
 * (marked lang="en").
 *
 * Two ways in:
 * - markup: `data-i18n="key"` on an element whose text is the English (the
 *   page is built with it, so English costs nothing), `data-i18n-attr="placeholder=key;aria-label=key"`
 *   for attributes. apply.ts swaps them when the page opens, and in anything a
 *   script adds later.
 * - scripts: `t("key")` or `t("key", { count: 3 })` for text built in the browser.
 */
import { STORAGE_PREFIX } from "../../data/site";
import { currentLanguage, readStored, writeStored, type Language } from "./lang";

export const KEY_PATTERN = /^[a-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

function mergeDictionaries(files: Record<string, { default: Record<string, string> }>): Record<string, string> {
  const merged: Record<string, string> = {};
  const origin: Record<string, string> = {};
  for (const [file, module] of Object.entries(files)) {
    for (const [key, text] of Object.entries(module.default)) {
      if (!KEY_PATTERN.test(key)) throw new Error(`i18n: "${key}" in ${file} is not a valid key ("area.name")`);
      if (key in merged) throw new Error(`i18n: "${key}" is in both ${origin[key]} and ${file}`);
      merged[key] = text;
      origin[key] = file;
    }
  }
  return merged;
}

/** Every key the site uses, with its English. The translations admin page lists these. */
export const ENGLISH_TEXTS: Readonly<Record<string, string>> = mergeDictionaries(
  import.meta.glob<{ default: Record<string, string> }>("./dictionaries/*.ts", { eager: true }),
);

const textsKey = (language: Language) => `${STORAGE_PREFIX}.texts.${language}`;

/** Texts read from storage once per page, per language. */
const loaded = new Map<Language, Record<string, string>>();

/** The cached texts of a language, or null when this browser has none yet. */
export function cachedTexts(language: Language): Record<string, string> | null {
  if (language === "en") return {};
  if (!loaded.has(language)) {
    const stored = readStored<Record<string, string>>(textsKey(language));
    if (!stored || typeof stored !== "object") return null;
    loaded.set(language, stored);
  }
  return loaded.get(language)!;
}

/** Caches a language's texts (null forgets them). Returns whether they differ from what was cached. */
export function storeTexts(language: Language, texts: Record<string, string> | null): boolean {
  const before = cachedTexts(language);
  const changed = JSON.stringify(before) !== JSON.stringify(texts);
  if (texts) loaded.set(language, texts);
  else loaded.delete(language);
  if (changed) writeStored(textsKey(language), texts);
  return changed;
}

/** The text of `key` in `language`, or null when that language has none (the English then shows). */
export function lookup(key: string, language: Language = currentLanguage()): string | null {
  if (language === "en") return ENGLISH_TEXTS[key] ?? null;
  return cachedTexts(language)?.[key] ?? null;
}

const fill = (text: string, vars?: Record<string, string | number>) =>
  vars ? text.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole)) : text;

/** Fixed text for a script: this language's, else the English, else the key itself (a missing key shows up). */
export function t(key: string, vars?: Record<string, string | number>): string {
  return fill(lookup(key) ?? ENGLISH_TEXTS[key] ?? key, vars);
}
