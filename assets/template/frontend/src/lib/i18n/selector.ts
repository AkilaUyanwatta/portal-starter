/**
 * Fills components/LanguageSelector.astro: the enabled languages, as cached and
 * then as the API answers (sync.ts). Choosing fetches that language's texts
 * first, then opens the page again in it.
 */
import { currentLanguage, knownLanguages, type LanguageInfo } from "./lang";
import { chooseLanguage, loadLanguages } from "./sync";

const BUTTON_LIMIT = 4;

export function mountLanguageSelector(): void {
  const box = document.querySelector<HTMLElement>("#site-language-box");
  const buttons = document.querySelector<HTMLElement>("#site-language-buttons");
  const select = document.querySelector<HTMLSelectElement>("#site-language");
  if (!box || !buttons || !select) return;

  async function choose(code: string): Promise<void> {
    if (code === currentLanguage()) return;
    box!.setAttribute("aria-busy", "true");
    if (!(await chooseLanguage(code))) {
      // Its texts could not be fetched: stay as we are.
      box!.removeAttribute("aria-busy");
      select!.value = currentLanguage();
    }
  }

  function fill(languages: LanguageInfo[]): void {
    const current = currentLanguage();
    const asButtons = languages.length <= BUTTON_LIMIT;
    buttons!.hidden = !asButtons;
    select!.hidden = asButtons;
    buttons!.replaceChildren(
      ...(asButtons ? languages : []).map((language) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = language.name;
        button.lang = language.code;
        button.dir = language.dir;
        button.title = language.englishName;
        button.setAttribute("aria-pressed", String(language.code === current));
        button.className = box!.dataset.buttonClass ?? "";
        button.addEventListener("click", () => void choose(language.code));
        return button;
      }),
    );
    select!.replaceChildren(
      ...languages.map((language) => {
        const option = new Option(language.name, language.code);
        option.lang = language.code;
        option.dir = language.dir;
        option.title = language.englishName;
        option.className = "text-ink";
        return option;
      }),
    );
    select!.value = current;
    box!.hidden = languages.length < 2;
  }

  fill(knownLanguages());
  void loadLanguages().then((languages) => languages && fill(languages));
  select.addEventListener("change", () => void choose(select.value));
}
