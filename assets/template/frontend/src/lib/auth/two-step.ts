/**
 * Two-step login (an authenticator app's 6-digit codes), driving
 * components/auth/TwoStep.astro.
 *
 * Signing in (POST /auth/login) and choosing a password (POST
 * /auth/set-password) answer either a session or a step: `verify` (type a
 * code) or `setup` (two-step is required but not set up yet). Both carry a
 * `challenge`, a short-lived token that stands in for the password on the
 * calls that follow; it is not a session. `continueSignIn` takes it from there.
 *
 * /admin/account reuses the setup screen and the backup-codes screen with the
 * session's token instead of a challenge (`mountSetup` with `sessionPost`).
 *
 * The secret only ever reaches the screen: the QR code is drawn here
 * (qrcode-generator), never by a web service.
 */
import qrcode from "qrcode-generator";
import { SITE_NAME } from "../../data/site";
import { t } from "../i18n/dictionary";
import { API_BASE, apiFetch, errorMessage, storeSession, type SessionResponse } from "./session";

export type TwoStepStep = { twoStep: "verify" | "setup"; challenge: string };
export type SignInAnswer = SessionResponse | TwoStepStep;

/** POSTs JSON to the API, one way or the other (challenge or session). */
export type Post = (path: string, body?: Record<string, string>) => Promise<Response>;

const jsonPost = (body: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** The sign-in path: every call carries the challenge. */
const challengePost = (challenge: string): Post => (path, body = {}) =>
  fetch(`${API_BASE}${path}`, jsonPost({ challenge, ...body }));

/** The self-service path: the signed-in session's token. */
export const sessionPost: Post = (path, body = {}) => apiFetch(path, jsonPost(body));

/** A typed code without spaces; `null` when it cannot be a 6-digit code. */
export const appCode = (value: string): string | null => {
  const code = value.replace(/\s/g, "");
  return /^\d{6}$/.test(code) ? code : null;
};

/** Plain words for a refused code, or "restart" when the challenge is spent (too many tries, or lapsed). */
export async function codeFailure(response: Response): Promise<string | "restart"> {
  if (response.status === 400) return t("two-step.error.wrong");
  if (response.status === 401) return "restart";
  if (response.status === 429) return t("two-step.error.too-fast");
  return errorMessage(response, t("two-step.error.failed"));
}

type Screens = ReturnType<typeof screens>;

function screens(root: HTMLElement) {
  const verify = root.querySelector<HTMLFormElement>("[data-two-step-verify]")!;
  const setup = root.querySelector<HTMLFormElement>("[data-two-step-setup]")!;
  const codes = root.querySelector<HTMLElement>("[data-two-step-codes]")!;
  return {
    verify,
    setup,
    codes,
    /** Shows one screen (or none), and moves focus to its first field or heading. */
    show(screen: HTMLElement | null, focus?: HTMLElement) {
      root.hidden = !screen;
      for (const each of [verify, setup, codes]) each.hidden = each !== screen;
      (focus ?? screen?.querySelector<HTMLElement>("h2"))?.focus();
    },
  };
}

const say = (form: HTMLElement, message: string | null) => {
  const error = form.querySelector<HTMLElement>("[data-error]")!;
  error.textContent = message ?? "";
  error.hidden = !message;
};

/** Runs `work` with the form's buttons off, so a double click sends once. */
async function busy(form: HTMLElement, work: () => Promise<void>): Promise<void> {
  const buttons = [...form.querySelectorAll<HTMLButtonElement>("button")];
  buttons.forEach((button) => (button.disabled = true));
  try {
    await work();
  } catch {
    say(form, t("admin-shared.unreachable-retry"));
  } finally {
    buttons.forEach((button) => (button.disabled = false));
  }
}

export type SignInOptions = {
  /** The TwoStep component's root. */
  root: HTMLElement;
  /** Back to the start: the challenge is spent, or the person chose to. `message` says why, when there is a why. */
  onRestart: (message: string | null) => void;
  /** Where to go once signed in. */
  next?: string;
};

/** After a password was accepted: signs in, or shows the step the API asked for. */
export function continueSignIn(answer: SignInAnswer, options: SignInOptions): void {
  const next = options.next ?? "/admin";
  if ("token" in answer) {
    storeSession(answer);
    window.location.href = next;
    return;
  }
  const view = screens(options.root);
  const post = challengePost(answer.challenge);
  const restart = (message: string | null) => {
    view.show(null);
    options.onRestart(message);
  };
  if (answer.twoStep === "verify") {
    mountVerify(view, post, next, restart);
  } else {
    mountSetup(options.root, {
      post,
      required: true,
      onActivated: (body) => storeSession(body as SessionResponse),
      onDone: () => (window.location.href = next),
      onCancel: () => restart(null),
      onRestart: () => restart(t("two-step.error.restart")),
    });
  }
}

function mountVerify(view: Screens, post: Post, next: string, restart: (message: string | null) => void): void {
  const form = view.verify;
  const appInput = form.querySelector<HTMLInputElement>("#two-step-code")!;
  const backupInput = form.querySelector<HTMLInputElement>("#two-step-backup")!;
  let backup = false;

  const setMode = (useBackup: boolean) => {
    backup = useBackup;
    form.querySelectorAll<HTMLElement>("[data-app-only]").forEach((element) => (element.hidden = backup));
    form.querySelectorAll<HTMLElement>("[data-backup-only]").forEach((element) => (element.hidden = !backup));
    say(form, null);
  };

  form.querySelector<HTMLButtonElement>("[data-backup-toggle]")!.onclick = () => {
    setMode(!backup);
    (backup ? backupInput : appInput).focus();
  };
  form.querySelector<HTMLButtonElement>("[data-cancel]")!.onclick = () => restart(null);
  form.onsubmit = (event) => {
    event.preventDefault();
    const code = backup ? backupInput.value.trim().toLowerCase() : appCode(appInput.value);
    if (!code) {
      say(form, t(backup ? "two-step.error.backup-format" : "two-step.error.format"));
      return;
    }
    say(form, null);
    void busy(form, async () => {
      const response = await post("/auth/two-step/verify", { code });
      if (response.ok) {
        storeSession((await response.json()) as SessionResponse);
        window.location.href = next;
        return;
      }
      const failure = await codeFailure(response);
      if (failure === "restart") restart(t("two-step.error.restart"));
      else say(form, failure);
    });
  };

  appInput.value = backupInput.value = "";
  setMode(false);
  view.show(form, appInput);
}

export type SetupOptions = {
  post: Post;
  /** Says it is the administrator's requirement rather than an offer. */
  required: boolean;
  /** The activate answer (with a session on the sign-in path), before the codes are shown. */
  onActivated: (body: unknown) => void;
  /** After "I have saved them". */
  onDone: () => void;
  onCancel: () => void;
  /** The challenge is spent (sign-in path only). */
  onRestart?: () => void;
};

/** The setup screen: a fresh secret as a QR code and as text, then the first code turns it on. */
export function mountSetup(root: HTMLElement, options: SetupOptions): void {
  const view = screens(root);
  const form = view.setup;
  const loading = form.querySelector<HTMLElement>("[data-setup-loading]")!;
  const ready = form.querySelector<HTMLElement>("[data-setup-ready]")!;
  const input = form.querySelector<HTMLInputElement>("#two-step-setup-code")!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;

  form.querySelector<HTMLElement>("[data-required-lead]")!.hidden = !options.required;
  form.querySelector<HTMLElement>("[data-optional-lead]")!.hidden = options.required;
  form.querySelector<HTMLButtonElement>("[data-cancel]")!.onclick = () => options.onCancel();
  loading.hidden = false;
  ready.hidden = true;
  submit.hidden = true;
  input.value = "";
  say(form, null);
  view.show(form);

  const failed = async (response: Response) => {
    const failure = await codeFailure(response);
    if (failure === "restart" && options.onRestart) options.onRestart();
    else say(form, failure === "restart" ? t("two-step.error.failed") : failure);
  };

  void busy(form, async () => {
    const response = await options.post("/auth/two-step/setup");
    if (!response.ok) return failed(response);
    const { secret, otpauthUrl } = (await response.json()) as { secret: string; otpauthUrl: string };

    const qr = qrcode(0, "M");
    qr.addData(otpauthUrl);
    qr.make();
    form.querySelector<HTMLElement>("[data-qr]")!.innerHTML = qr.createSvgTag({ margin: 0, scalable: true });
    form.querySelector<HTMLElement>("[data-secret]")!.textContent = secret.replace(/\s/g, "").match(/.{1,4}/g)!.join(" ");
    loading.hidden = true;
    ready.hidden = false;
    submit.hidden = false;
  });

  form.onsubmit = (event) => {
    event.preventDefault();
    const code = appCode(input.value);
    if (!code) {
      say(form, t("two-step.error.format"));
      input.focus();
      return;
    }
    say(form, null);
    void busy(form, async () => {
      const response = await options.post("/auth/two-step/activate", { code });
      if (!response.ok) return failed(response);
      const body = (await response.json()) as { backupCodes: string[] };
      options.onActivated(body);
      showBackupCodes(root, body.backupCodes, options.onDone);
    });
  };
}

/** The backup codes, shown once: copy, download as a text file, then "I have saved them". */
export function showBackupCodes(root: HTMLElement, codes: string[], onDone: () => void): void {
  const view = screens(root);
  const section = view.codes;
  const status = section.querySelector<HTMLElement>("[data-copy-status]")!;
  const text = `${t("two-step.codes.file-heading", { site: SITE_NAME })}\n\n${codes.join("\n")}\n`;

  section.querySelector("[data-codes]")!.replaceChildren(
    ...codes.map((code) => Object.assign(document.createElement("li"), { textContent: code })),
  );
  status.textContent = "";
  section.querySelector<HTMLButtonElement>("[data-copy]")!.onclick = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      status.textContent = t("two-step.codes.copied");
    } catch {
      status.textContent = t("two-step.codes.copy-failed");
    }
  };
  section.querySelector<HTMLButtonElement>("[data-download]")!.onclick = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    link.download = `${SITE_NAME.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-backup-codes.txt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  section.querySelector<HTMLButtonElement>("[data-done]")!.onclick = () => {
    view.show(null);
    onDone();
  };
  view.show(section);
}
