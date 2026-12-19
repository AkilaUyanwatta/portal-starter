/**
 * The visitor's language, chosen in the header and remembered in this browser
 * (localStorage "<STORAGE_PREFIX>.lang", data/site.ts). English is the master
 * language: the site is built in English, and any other language a portal
 * admin enables comes from the API (sync.ts), cached here so every read stays
 * synchronous:
 *   - "<STORAGE_PREFIX>.languages": the enabled languages, English included;
 *   - "<STORAGE_PREFIX>.texts.<code>": that language's texts (dictionary.ts).
 *
 * Pages keep one address in every language: the choice lives here, not in the
 * url. Public reads carry it as ?lang= (see apiUrl), and the API answers each
 * field in that language, or in English where it has no translation, naming
 * those fields in `fallback`.
 */
import { STORAGE_PREFIX } from "../../data/site";
import { API_BASE } from "../auth/session";

/** A language code as the API names it ("en", "ar", ...). */
export type Language = string;

export type LanguageInfo = {
  code: Language;
  /** The language's own name for itself, shown in the selector. */
  name: string;
  englishName: string;
  dir: "ltr" | "rtl";
  /** A Google Fonts stylesheet for its letters, where the site's own font lacks them. */
  font: { family: string; href: string } | null;
};

export const ENGLISH: LanguageInfo = { code: "en", name: "English", englishName: "English", dir: "ltr", font: null };

export const CHOICE_KEY = `${STORAGE_PREFIX}.lang`;
export const LANGUAGES_KEY = `${STORAGE_PREFIX}.languages`;

/** localStorage, but never throwing: storage can be unavailable or full. */
export function readStored<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

/** The enabled languages as last fetched, or null when none were ever fetched in this browser. */
export function cachedLanguages(): LanguageInfo[] | null {
  const list = readStored<LanguageInfo[]>(LANGUAGES_KEY);
  return Array.isArray(list) ? list : null;
}

/** The enabled languages as far as this browser knows: English alone until the API has answered once. */
export const knownLanguages = (): LanguageInfo[] => cachedLanguages() ?? [ENGLISH];

/** One language's details, from the cached list; null when it is not (or no longer) enabled. */
export const languageInfo = (code: Language): LanguageInfo | null =>
  code === "en" ? ENGLISH : (cachedLanguages()?.find((language) => language.code === code) ?? null);

/**
 * The language this page shows: the one chosen in the header, unless the
 * cached list says it is no longer enabled. With no list cached yet the choice
 * is trusted until sync.ts has checked it.
 */
export function currentLanguage(): Language {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(CHOICE_KEY);
  } catch {}
  if (!stored || stored === "en") return "en";
  const list = cachedLanguages();
  return !list || list.some((language) => language.code === stored) ? stored : "en";
}

/** Remembers the choice. The caller reloads, so everything on the page is asked for again. */
export function setLanguage(language: Language): void {
  try {
    if (language === "en") localStorage.removeItem(CHOICE_KEY);
    else localStorage.setItem(CHOICE_KEY, language);
  } catch {}
}

/** The API url for a public read, in the visitor's language. `path` starts with "/" and may carry a query. */
export function apiUrl(path: string): string {
  const language = currentLanguage();
  if (language === "en") return `${API_BASE}${path}`;
  return `${API_BASE}${path}${path.includes("?") ? "&" : "?"}lang=${encodeURIComponent(language)}`;
}

/** The locale dates and numbers are written in: the language code itself (English keeps British dates). */
export function dateLocale(language: Language = currentLanguage()): string {
  if (language === "en") return "en-GB";
  // Arabic in Arabic-Indic digits, as the client's Arabic wireframe shows (docs/ui-hints/1.3);
  // browsers otherwise differ on Arabic's default numbering.
  if (language === "ar") return "ar-u-nu-arab";
  try {
    return Intl.getCanonicalLocales(language)[0] ?? "en-GB";
  } catch {
    return "en-GB";
  }
}

/**
 * Marks an element English when the API sent its field in English although
 * another language was asked for, so screen readers pronounce it correctly.
 * `fallback` is the API's list for the record the element shows.
 */
export function markFallback(element: HTMLElement, field: string, fallback: string[] | undefined): void {
  // dir="auto" lets English inside a right-to-left page keep its own direction (punctuation, numbers).
  if (fallback?.includes(field)) {
    element.lang = "en";
    element.dir = "auto";
  } else {
    element.removeAttribute("lang");
    element.removeAttribute("dir");
  }
}
