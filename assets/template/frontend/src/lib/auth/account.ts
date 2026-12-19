/**
 * /admin/account: who you are, and your own two-step login. Turning it on
 * reuses the sign-in's setup and backup-codes screens (two-step.ts) with the
 * session instead of a challenge. Turning it off and new backup codes each
 * take a code from the app; turning it off is not offered when the
 * administrator requires it (the API refuses it too, 403).
 */
import { t } from "../i18n/dictionary";
import { roleLabelKey } from "./roles";
import { apiFetch, readAuth, staffRole, updateStoredUser } from "./session";
import { appCode, codeFailure, mountSetup, sessionPost, showBackupCodes } from "./two-step";

type Status = { enabled: boolean; required: boolean; backupCodesLeft: number };

export async function mountAccount(): Promise<void> {
  const auth = readAuth();
  const role = staffRole(auth);
  if (!auth || !role) return;
  const q = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

  q('[data-account-field="name"]').textContent = auth.user.name;
  q('[data-account-field="role"]').textContent = t(roleLabelKey(role));

  const summary = q("[data-two-step-summary]");
  const statusEl = q("[data-status]");
  const notice = q("[data-notice]");
  const form = q<HTMLFormElement>("[data-code-form]");
  const input = q<HTMLInputElement>("#account-code");
  const error = form.querySelector<HTMLElement>("[data-error]")!;
  const twoStepRoot = q("[data-two-step]");
  let asking: "turn-off" | "new-codes" = "turn-off";

  const say = (message: string | null) => {
    error.textContent = message ?? "";
    error.hidden = !message;
  };

  /** Asks the API where things stand, and shows what can be done from there. */
  async function load(message?: string): Promise<void> {
    summary.hidden = false;
    form.hidden = true;
    notice.hidden = true;
    let status: Status;
    try {
      const response = await apiFetch("/auth/two-step");
      if (!response.ok) throw new Error();
      status = (await response.json()) as Status;
    } catch {
      statusEl.removeAttribute("data-i18n");
      statusEl.textContent = t("account.two-step.load-failed");
      return;
    }
    statusEl.removeAttribute("data-i18n");
    updateStoredUser({ twoStep: status.enabled });
    // The top bar's badge and the account menu say the same.
    const onOff = t(status.enabled ? "shell.two-step.on" : "shell.two-step.off");
    document.querySelectorAll("[data-two-step-badge], [data-account-two-step]").forEach((badge) => (badge.textContent = onOff));
    statusEl.textContent = t(status.enabled ? "account.two-step.status-on" : "account.two-step.status-off");
    q("[data-required]").hidden = !status.required;
    q("[data-codes-left]").hidden = !status.enabled;
    q("[data-codes-left]").textContent = t("account.two-step.codes-left", { count: status.backupCodesLeft });
    q("[data-turn-on]").hidden = status.enabled;
    q('[data-ask="new-codes"]').hidden = !status.enabled;
    q('[data-ask="turn-off"]').hidden = !status.enabled || status.required;
    notice.textContent = message ?? "";
    notice.hidden = !message;
  }

  q("[data-turn-on]").addEventListener("click", () => {
    summary.hidden = true;
    mountSetup(twoStepRoot, {
      post: sessionPost,
      required: false,
      onActivated: () => updateStoredUser({ twoStep: true }),
      onDone: () => void load(t("account.two-step.turned-on")),
      onCancel: () => {
        twoStepRoot.hidden = true;
        void load();
      },
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-ask]").forEach((button) =>
    button.addEventListener("click", () => {
      asking = button.dataset.ask as typeof asking;
      q("[data-code-lead]").textContent = t(
        asking === "turn-off" ? "account.two-step.turn-off-lead" : "account.two-step.new-codes-lead",
      );
      input.value = "";
      say(null);
      notice.hidden = true;
      form.hidden = false;
      input.focus();
    }),
  );
  q("[data-code-cancel]").addEventListener("click", () => {
    form.hidden = true;
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = appCode(input.value);
    if (!code) {
      say(t("two-step.error.format"));
      return;
    }
    say(null);
    const buttons = [...form.querySelectorAll("button")];
    buttons.forEach((button) => (button.disabled = true));
    try {
      const response =
        asking === "turn-off"
          ? await apiFetch("/auth/two-step", {
              method: "DELETE",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ code }),
            })
          : await sessionPost("/auth/two-step/backup-codes", { code });
      if (!response.ok) {
        const failure = await codeFailure(response);
        say(failure === "restart" ? t("two-step.error.failed") : failure);
        return;
      }
      if (asking === "turn-off") {
        updateStoredUser({ twoStep: false });
        await load(t("account.two-step.turned-off"));
      } else {
        const { backupCodes } = (await response.json()) as { backupCodes: string[] };
        summary.hidden = true;
        showBackupCodes(twoStepRoot, backupCodes, () => void load());
      }
    } catch {
      say(t("admin-shared.unreachable-retry"));
    } finally {
      buttons.forEach((button) => (button.disabled = false));
    }
  });

  await load();
}
