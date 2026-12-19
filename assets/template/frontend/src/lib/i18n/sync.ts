/**
 * Keeps this browser's copy of the languages and their texts current (see
 * lang.ts and dictionary.ts for the cache). Every call degrades quietly: with
 * the API down, the site stays usable in English, or in a cached language.
 */
import { API_BASE } from "../auth/session";
import { storeTexts } from "./dictionary";
import { LANGUAGES_KEY, setLanguage, writeStored, type Language, type LanguageInfo } from "./lang";

let languagesRequest: Promise<LanguageInfo[] | null> | null = null;

/**
 * The enabled languages, fetched once per page (shared by every caller) and
 * cached. Null when the API could not be reached; the cache is then left as it was.
 * `fresh` asks again, after an admin changed them.
 */
export function loadLanguages(fresh = false): Promise<LanguageInfo[] | null> {
  if (!languagesRequest || fresh) {
    languagesRequest = fetch(`${API_BASE}/i18n/languages`, fresh ? { cache: "reload" } : undefined)
      .then(async (response) => {
        if (!response.ok) return null;
        const { languages } = (await response.json()) as { languages: LanguageInfo[] };
        if (!Array.isArray(languages)) return null;
        writeStored(LANGUAGES_KEY, languages);
        return languages;
      })
      .catch(() => null);
  }
  return languagesRequest;
}

/**
 * Fetches a language's texts and caches them. "gone" when the API no longer
 * has it (disabled or removed: 404), null when it could not be reached.
 */
export async function loadTexts(language: Language): Promise<{ changed: boolean } | "gone" | null> {
  try {
    const response = await fetch(`${API_BASE}/i18n/texts/${encodeURIComponent(language)}`);
    if (response.status === 404) return "gone";
    if (!response.ok) return null;
    const { texts } = (await response.json()) as { texts: Record<string, string> };
    if (!texts || typeof texts !== "object") return null;
    return { changed: storeTexts(language, texts) };
  } catch {
    return null;
  }
}

/**
 * The header's choice: the texts are fetched and cached before the page is
 * opened again, so the next page translates without waiting. Resolves false
 * (nothing changed) when they could not be fetched.
 */
export async function chooseLanguage(language: Language): Promise<boolean> {
  if (language !== "en") {
    const result = await loadTexts(language);
    if (result === null || result === "gone") return false;
  }
  setLanguage(language);
  window.location.reload();
  return true;
}

/** Forgets a language that is no longer offered: back to English. */
export function forgetLanguage(language: Language): void {
  setLanguage("en");
  storeTexts(language, null);
}
