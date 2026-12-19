/**
 * The "forgot your password" control on the sign-in page.
 *
 * The confirmation is the same whatever happened — address known or not,
 * account disabled or not — because the API answers the same way. Saying "no
 * such account" here would turn the form into a way of finding out who has one.
 */
import { t } from "../i18n/dictionary";
import { API_BASE } from "./session";

export function mountForgotPassword(): void {
  const q = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const toggle = q<HTMLButtonElement>("[data-forgot-toggle]");
  const panel = q("[data-forgot-panel]");
  const form = q<HTMLFormElement>("#forgot-form");
  const status = q("[data-forgot-status]");
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;

  toggle.addEventListener("click", () => {
    const opening = panel.hidden;
    panel.hidden = !opening;
    toggle.setAttribute("aria-expanded", String(opening));
    if (!opening) return;

    // Carry over whatever they already typed above, so they do not type it twice.
    const signInEmail = document.querySelector<HTMLInputElement>("#email")?.value;
    const field = q<HTMLInputElement>("#forgot-email");
    if (signInEmail && !field.value) field.value = signInEmail;
    field.focus();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;

    const email = q<HTMLInputElement>("#forgot-email").value;
    try {
      await fetch(`${API_BASE}/auth/forgot-password`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
    } catch {
      // Even a network failure gets the same words: the alternative is a form
      // that behaves differently depending on who you ask about.
    }

    form.hidden = true;
    status.textContent = t("auth.forgot.sent");
    status.hidden = false;
    submit.disabled = false;
  });
}
