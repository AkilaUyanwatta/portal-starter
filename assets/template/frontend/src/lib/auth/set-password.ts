/**
 * The page a one-time link leads to: choosing a password, for an invitation
 * and for a reset alike.
 *
 * The link is checked before the form is shown, so somebody arriving with a
 * lapsed or already-spent link is told so rather than being made to type a
 * password first and only then be refused.
 */
import { t } from "../i18n/dictionary";
import { API_BASE } from "./session";
import { continueSignIn, type SignInAnswer } from "./two-step";

/** Mirrors MIN_PASSWORD_LENGTH in backend/src/services/accounts.js. */
const MIN_PASSWORD_LENGTH = 10;

type CheckResponse = { purpose: "invite" | "reset"; name: string };

const post = (path: string, body: unknown) =>
  fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

export async function mountSetPassword(): Promise<void> {
  const q = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const status = q("[data-status]");
  const form = q<HTMLFormElement>("#set-password-form");
  const heading = q("[data-heading]");
  const lead = q("[data-lead]");
  const error = q("[data-error]");
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;

  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  // The token is a live credential. Getting it out of the address bar keeps it
  // out of browser history, and out of any screenshot of this page.
  window.history.replaceState(null, "", window.location.pathname);

  if (!token) {
    status.textContent = t("auth.set.no-token");
    return;
  }

  let check: CheckResponse;
  try {
    const response = await post("/auth/token-check", { token });
    if (!response.ok) {
      status.textContent = t("auth.set.expired");
      return;
    }
    check = (await response.json()) as CheckResponse;
  } catch {
    status.textContent = t("admin-shared.unreachable-retry");
    return;
  }

  const inviting = check.purpose === "invite";
  heading.textContent = t(inviting ? "auth.set.invite-heading" : "auth.set.reset-heading");
  lead.textContent = t(inviting ? "auth.set.invite-lead" : "auth.set.reset-lead", { name: check.name });

  status.hidden = true;
  form.hidden = false;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;

    const password = q<HTMLInputElement>("#password").value;
    const confirmation = q<HTMLInputElement>("#confirm").value;

    // Both checks are here as well as on the server: this one is about telling
    // someone what to fix, not about trusting the browser.
    if (password.length < MIN_PASSWORD_LENGTH) {
      error.textContent = t("auth.set.too-short", { min: MIN_PASSWORD_LENGTH });
      error.hidden = false;
      return;
    }
    if (password !== confirmation) {
      error.textContent = t("auth.set.mismatch");
      error.hidden = false;
      return;
    }

    submit.disabled = true;
    try {
      const response = await post("/auth/set-password", { token, password });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        error.textContent = body?.error ?? t("auth.set.failed");
        error.hidden = false;
        return;
      }

      // Setting the password signs them in (they could sign in with it now
      // anyway), after the two-step step when their account needs one.
      const answer = (await response.json()) as SignInAnswer;
      if (!("token" in answer)) {
        form.hidden = true;
        heading.hidden = lead.hidden = true;
      }
      continueSignIn(answer, {
        root: q("[data-two-step]"),
        // The link is spent and the password saved: what is left is signing in with it.
        onRestart: (message) => {
          heading.hidden = lead.hidden = false;
          status.textContent = message ? t("two-step.error.restart-set") : t("auth.set.saved");
          status.hidden = false;
          q("[data-sign-in-link]").hidden = false;
        },
      });
    } catch {
      error.textContent = t("admin-shared.unreachable-retry");
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
}
