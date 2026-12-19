/**
 * Puts the chosen language on the page: `lang` and `dir` on <html>, the
 * language's font, and every `data-i18n` / `data-i18n-attr` element (see
 * dictionary.ts), including ones scripts add later and ones inside <template>s.
 *
 * With the language and its texts cached (the usual case), BaseLayout's inline
 * head script has already set lang, dir and font before the first paint, and
 * the text is translated at once. Then both are refreshed from the API in the
 * background, and the page is translated again if the texts changed.
 *
 * With nothing cached yet (the first visit after site data was cleared), the
 * page shows English until the texts arrive. Text a script built with `t()`
 * before then stays English until the next page.
 */
import { SITE_NAME } from "../../data/site";
import { cachedTexts, lookup } from "./dictionary";
import { currentLanguage, languageInfo, type LanguageInfo } from "./lang";
import { forgetLanguage, loadLanguages, loadTexts } from "./sync";

const FONT_LINK_ID = "language-font";
const FONT_HOST = /^https:\/\/fonts\.googleapis\.com\//;
const FONT_FAMILY = /^[\p{L}\p{N} _-]+$/u;

function translateElement(element: Element): void {
  const key = element.getAttribute("data-i18n");
  if (key) {
    const text = lookup(key);
    if (text !== null) {
      element.textContent = text;
      element.removeAttribute("lang");
      if (element.getAttribute("dir") === "auto") element.removeAttribute("dir");
    } else {
      element.setAttribute("lang", "en");
      element.setAttribute("dir", "auto");
    }
  }
  const attributes = element.getAttribute("data-i18n-attr");
  if (attributes) {
    for (const pair of attributes.split(";")) {
      const [name, attributeKey] = pair.split("=").map((part) => part.trim());
      const text = attributeKey ? lookup(attributeKey) : null;
      if (name && text !== null) element.setAttribute(name, text);
    }
  }
}

/** Translates `root` and everything in it, templates included. */
export function translateTree(root: ParentNode): void {
  if (root instanceof Element) translateElement(root);
  root.querySelectorAll("[data-i18n], [data-i18n-attr]").forEach(translateElement);
  root.querySelectorAll("template").forEach((template) => translateTree(template.content));
}

/** lang, dir and font on <html>; the same job as BaseLayout's inline head script, for when it had nothing cached. */
function setDocumentLanguage(language: LanguageInfo): void {
  const root = document.documentElement;
  root.lang = language.code;
  root.dir = language.dir === "rtl" ? "rtl" : "ltr";
  const font = language.font;
  let link = document.getElementById(FONT_LINK_ID) as HTMLLinkElement | null;
  if (font && FONT_HOST.test(font.href) && FONT_FAMILY.test(font.family)) {
    root.style.setProperty("--language-font", JSON.stringify(font.family));
    if (!link) document.head.append((link = Object.assign(document.createElement("link"), { id: FONT_LINK_ID, rel: "stylesheet" })));
    if (link.href !== font.href) link.href = font.href;
  } else {
    root.style.removeProperty("--language-font");
    link?.remove();
  }
}

let observing = false;

function translateDocument(): void {
  translateTree(document);
  // The tab's title, where the page named its key (BaseLayout's `titleKey`).
  const titleKey = document.documentElement.dataset.titleKey;
  const title = titleKey ? lookup(titleKey) : null;
  if (title !== null) document.title = `${title} | ${SITE_NAME}`;
  if (observing) return;
  observing = true;
  // Whatever scripts add from here on: rows, cards, messages.
  new MutationObserver((records) => {
    for (const record of records) {
      record.addedNodes.forEach((node) => {
        if (node instanceof Element) translateTree(node);
      });
    }
  }).observe(document.body, { childList: true, subtree: true });
}

/** Called once per page by BaseLayout. */
export function applyLanguage(): void {
  const language = currentLanguage();
  const info = languageInfo(language);
  if (language !== "en") {
    if (info) setDocumentLanguage(info);
    if (cachedTexts(language)) translateDocument();
  }
  void refresh(language, info);
}

/** The background check against the API. */
async function refresh(language: string, info: LanguageInfo | null): Promise<void> {
  const [languages, texts] = await Promise.all([loadLanguages(), language === "en" ? null : loadTexts(language)]);
  if (language === "en") return;

  const current = languages?.find((entry) => entry.code === language);
  if (texts === "gone" || (languages && !current)) {
    // No longer offered: English from now on. The page was (partly) in that
    // language, content from the API included, so it is opened again.
    forgetLanguage(language);
    window.location.reload();
    return;
  }
  if (current && JSON.stringify(current) !== JSON.stringify(info)) setDocumentLanguage(current);
  if (texts?.changed) translateDocument();
}
