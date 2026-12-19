/**
 * The administrators' editor for site notices (GET/PUT /admin/notices): one
 * form per notice, with its text and whether the legal team has
 * reviewed it. Drawn from the API's list, so a notice added to the backend
 * registry appears here with no frontend change.
 *
 * Each notice also has its text in the site's other languages, set by the
 * same administrators with no separate review; a translation made before the English last
 * changed shows "Needs updating".
 */
import { apiFetch, errorMessage } from "../auth/session";
import { mountTranslationPanel, type EditorTranslations } from "../i18n/admin-panel";
import { t } from "../i18n/dictionary";
import { dateLocale } from "../i18n/lang";
import type { Notice } from "./notice";

type AdminNotice = Notice & { label: string; maxLength: number; translations: EditorTranslations };

const put = async (notice: AdminNotice, body: Record<string, unknown>): Promise<AdminNotice> => {
  const response = await apiFetch(`/admin/notices/${encodeURIComponent(notice.key)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await errorMessage(response, t("notices.save-failed")));
  return (await response.json()).notice as AdminNotice;
};

const FIELD = "border-line bg-surface focus-visible:outline-accent-contrast mt-2 block w-full border px-3 py-2 text-sm leading-relaxed tracking-normal normal-case";
const SAVE =
  "bg-accent text-ink-inverse focus-visible:outline-accent-contrast px-5 py-2 text-[0.65rem] tracking-[0.2em] uppercase transition-opacity hover:opacity-85 disabled:opacity-50";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") =>
  Object.assign(document.createElement(tag), { className, textContent: text });

export async function mountNotices(host: HTMLElement): Promise<void> {
  const response = await apiFetch("/admin/notices");
  if (!response.ok) {
    host.replaceChildren(el("p", "text-accent text-sm", await errorMessage(response, t("notices.load-failed"))));
    return;
  }
  const { notices } = (await response.json()) as { notices: AdminNotice[] };
  host.replaceChildren(...notices.map(noticeForm));
}

function noticeForm(notice: AdminNotice): HTMLElement {
  /** The notice as last saved: a translation saves against it, never against unsaved English. */
  let saved = notice;
  const wrapper = el("div", "");
  const form = el("form", "mt-5");
  const label = el("label", "text-ink-muted block text-[0.65rem] tracking-[0.24em] uppercase", notice.label);
  const text = Object.assign(el("textarea", FIELD), { name: "text", rows: 7, maxLength: notice.maxLength, required: true, value: notice.text });
  const counter = el("span", "text-ink-muted mt-1 block text-end text-xs tracking-normal");
  const number = new Intl.NumberFormat(dateLocale());
  const count = () =>
    (counter.textContent = t("notices.counter", { count: number.format(text.value.length), max: number.format(notice.maxLength) }));
  text.addEventListener("input", count);
  count();
  label.append(text, counter);

  const hint = el("p", "text-ink-muted mt-1 text-xs", t("notices.hint"));

  const reviewedLabel = el("label", "mt-4 flex items-start gap-3 text-sm");
  const reviewed = Object.assign(document.createElement("input"), { type: "checkbox", name: "reviewed", checked: notice.reviewed });
  reviewed.className = "mt-1";
  reviewedLabel.append(
    reviewed,
    el("span", "", t("notices.reviewed")),
  );

  const status = el("p", "text-ink-muted mt-3 text-sm");
  status.setAttribute("role", "status");
  const save = Object.assign(el("button", `${SAVE} mt-4`, t("notices.save")), { type: "submit" });
  const paintStatus = (saved: AdminNotice) => {
    const wording = saved.reviewed ? "approved" : "sample";
    status.textContent = saved.updatedAt
      ? t(`notices.status.${wording}-saved`, {
          date: new Date(saved.updatedAt).toLocaleString(dateLocale(), { dateStyle: "medium", timeStyle: "short" }),
        })
      : t(`notices.status.${wording}-never`);
  };
  paintStatus(notice);

  form.addEventListener("submit", async (submitEvent) => {
    submitEvent.preventDefault();
    save.disabled = true;
    try {
      saved = await put(notice, { text: text.value, reviewed: reviewed.checked });
      text.value = saved.text;
      count();
      paintStatus(saved);
      status.textContent = t("notices.saved", { status: status.textContent ?? "" });
      translations.refresh(saved.translations);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : t("notices.save-failed");
    } finally {
      save.disabled = false;
    }
  });

  form.append(label, hint, reviewedLabel, save, status);

  const translationHost = el("div", "border-line mt-6 border-t pt-4");
  translationHost.append(
    el("p", "text-ink-muted text-[0.65rem] tracking-[0.24em] uppercase", t("notices.translations")),
    el("p", "text-ink-muted mt-1 text-xs", t("notices.translations-hint")),
  );
  const panel = el("div", "mt-3");
  translationHost.append(panel);
  const translations = mountTranslationPanel(panel, {
    fields: [{ name: "text", label: notice.label, max: notice.maxLength, multiline: true }],
    english: () => ({ text: saved.text }),
    translations: notice.translations ?? {},
    compact: true,
    save: async (language, values) => {
      saved = await put(notice, { text: saved.text, reviewed: saved.reviewed, translations: { [language]: values } });
      return saved.translations;
    },
  });

  wrapper.append(form, translationHost);
  return wrapper;
}
