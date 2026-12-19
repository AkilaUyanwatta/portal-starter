/**
 * /admin/user?id=<id> — one person: their details, role, whether they can sign
 * in and until when, their two-step login, and what they have done.
 *
 * The API refuses what may not be done (your own role, status, end date or
 * account; the last administrator) with a sentence written for a person, and
 * that sentence is shown as it comes. The page only hides the controls that
 * could never work on your own account.
 */
import { apiFetch, errorMessage, readAuth } from "../auth/session";
import { mountActivity } from "./activity";
import { t } from "../i18n/dictionary";
import { mustUseTwoStep, readTwoStepPolicy, statusLabel, toDateInput, fromDateInput, type AdminUser, type TwoStepPolicy } from "./types";

let user: AdminUser;
let id = "";
let policy: TwoStepPolicy = "selected";

const q = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const userPath = () => `/admin/users/${encodeURIComponent(id)}`;

/** A line under the heading: what just happened, or why it could not. */
function say(message: string, error = false): void {
  const line = q("[data-person-message]");
  line.textContent = message;
  line.hidden = !message;
  line.setAttribute("role", error ? "alert" : "status");
  line.classList.toggle("text-warning", error);
}

export async function mountUser(): Promise<void> {
  id = new URLSearchParams(window.location.search).get("id") ?? "";
  const status = q("[data-editor-status]");

  if (!id) {
    status.textContent = t("users.person.missing");
    return;
  }

  const [response, current] = await Promise.all([apiFetch(userPath()), readTwoStepPolicy()]);
  policy = current;
  if (!response.ok) {
    status.textContent = await errorMessage(response, t("users.person.unavailable"));
    return;
  }

  ({ user } = await response.json());
  status.hidden = true;
  q("[data-editor-body]").hidden = false;
  wire();
  paint();
  await mountActivity(id);
}

/** Sends a change, and redraws from what the server says is now true. Resolves with the body, or null when refused. */
async function send(method: string, path: string, body: unknown, fallback: string): Promise<Record<string, any> | null> {
  say("");
  const response = await apiFetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });

  if (!response.ok) {
    say(await errorMessage(response, fallback), true);
    paint(); // puts back a select or box the refused change had moved
    return null;
  }

  const payload = (await response.json().catch(() => null)) ?? {};
  if (payload.user) {
    user = payload.user;
    paint();
  }
  return payload;
}

const patch = (change: Partial<Record<keyof AdminUser | "twoStepRequired", unknown>>, fallbackKey: string) =>
  send("PATCH", userPath(), change, t(fallbackKey));

/** Event handlers, once; they read the current `user` when they run. */
function wire(): void {
  const name = q<HTMLInputElement>("[data-name-input]");
  const email = q<HTMLInputElement>("[data-email-input]");
  q<HTMLFormElement>("#details-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (await patch({ name: name.value, email: email.value }, "users.person.details-failed")) say(t("users.person.saved"));
  });

  const role = q<HTMLSelectElement>("[data-role-select]");
  role.addEventListener("change", async () => {
    if (await patch({ role: role.value }, "users.person.role-failed")) say(t("users.person.saved"));
  });

  const expiry = q<HTMLInputElement>("[data-expiry-input]");
  q<HTMLFormElement>("#expiry-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (await patch({ expiresAt: fromDateInput(expiry.value) }, "users.expiry.save-failed")) say(t("users.person.saved"));
  });
  q("[data-expiry-clear]").addEventListener("click", async () => {
    if (await patch({ expiresAt: null }, "users.expiry.clear-failed")) say(t("users.person.saved"));
  });

  const required = q<HTMLInputElement>("[data-two-step-required]");
  required.addEventListener("change", async () => {
    if (await patch({ twoStepRequired: required.checked }, "users.two-step.required-failed")) say(t("users.person.saved"));
  });

  q("[data-two-step-reset]").addEventListener("click", async () => {
    if (!window.confirm(t("users.two-step.confirm-reset", { name: user.name }))) return;
    if (await send("POST", `${userPath()}/two-step/reset`, undefined, t("users.two-step.reset-failed"))) {
      say(t("users.two-step.reset-done", { name: user.name }));
    }
  });

  q("[data-status-toggle]").addEventListener("click", async () => {
    const disabled = user.status === "disabled";
    const question = t(disabled ? "users.status-toggle.confirm-enable" : "users.status-toggle.confirm-disable", { name: user.name });
    if (!window.confirm(question)) return;

    const result = await patch({ status: disabled ? "active" : "disabled" }, "users.status-toggle.failed");
    if (!result) return;
    if (!disabled) say(t("users.person.saved"));
    else
      say(
        result.invitationSent
          ? t("users.status-toggle.enabled-sent", { email: user.email })
          : t("users.status-toggle.enabled-not-sent", { name: user.name }),
      );
  });

  q("[data-resend-invite]").addEventListener("click", async () => {
    if (await send("POST", `${userPath()}/invite`, undefined, t("users.resend.failed"))) say(t("users.resend.sent", { email: user.email }));
  });
  q("[data-send-reset]").addEventListener("click", async () => {
    if (await send("POST", `${userPath()}/reset`, undefined, t("users.reset.failed"))) say(t("users.reset.sent", { email: user.email }));
  });

  q("[data-delete-user]").addEventListener("click", async () => {
    if (!window.confirm(t("users.delete.confirm", { name: user.name }))) return;
    if (await send("DELETE", userPath(), undefined, t("users.delete.failed"))) window.location.href = "/admin/users";
  });
}

function paint(): void {
  // Your own status, end date and account are not yours to change, so those
  // controls are not offered. The role stays: changing your own is refused with
  // the API's reason, which says more than a greyed-out select would.
  const self = user.id === String(readAuth()?.user.id ?? "");

  q("[data-user-name]").textContent = user.name;
  q("[data-user-email]").textContent = user.email;
  q("[data-user-status]").textContent = statusLabel(user);
  q("[data-self-note]").hidden = !self;

  q<HTMLInputElement>("[data-name-input]").value = user.name;
  q<HTMLInputElement>("[data-email-input]").value = user.email;
  const role = q<HTMLSelectElement>("[data-role-select]");
  role.value = user.role;
  q<HTMLInputElement>("[data-expiry-input]").value = toDateInput(user.expiresAt);
  q("[data-expiry-block]").hidden = self;
  q("[data-delete-block]").hidden = self;

  // Under "everyone must use it" a per-person box would say nothing.
  q("[data-two-step-state]").textContent = t(
    user.twoStep.enabled ? "users.two-step.state-on" : mustUseTwoStep(user, policy) ? "users.two-step.state-required" : "users.two-step.state-off",
  );
  q("[data-two-step-required-block]").hidden = policy !== "selected";
  q<HTMLInputElement>("[data-two-step-required]").checked = user.twoStep.required;
  q("[data-two-step-reset]").hidden = !user.twoStep.enabled;

  // Enabling is not switching a flag back on: they are emailed a link and
  // choose a new password, so the label says so.
  const toggle = q<HTMLButtonElement>("[data-status-toggle]");
  const disabled = user.status === "disabled";
  toggle.textContent = t(disabled ? "users.status-toggle.enable" : "users.status-toggle.disable");
  toggle.hidden = self;

  q("[data-resend-invite]").hidden = user.status !== "invited";
  q("[data-send-reset]").hidden = user.status !== "active";
}
