/**
 * Signs a person out after a spell without activity (TOR §5: "automatic
 * session timeout after configurable inactivity").
 *
 * The API decides how long: each token lapses SESSION_IDLE_MINUTES after it was
 * issued, and the session ends SESSION_MAX_HOURS after sign-in however active
 * the person is. This side only keeps an active person's token fresh (at most
 * once a minute, on a click, key, scroll or touch), warns a minute before an
 * idle one lapses, and leaves when it has. The server enforces it either way:
 * a lapsed token is refused whatever this page believes.
 *
 * The session lives in localStorage, so every tab shares it: activity in one
 * keeps all of them signed in, and signing out in one signs out the others.
 */
import { t } from "../i18n/dictionary";
import { clearSession, readAuth, renewSession } from "./session";

const RENEW_AT_MOST_EVERY_MS = 60_000;
const WARN_BEFORE_MS = 60_000;
const ACTIVITY = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** The warning, built once and kept hidden until needed. */
function warningDialog() {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "idle-heading");
  dialog.setAttribute("aria-describedby", "idle-message");
  dialog.className =
    "bg-surface text-ink border-accent-contrast/60 m-auto w-[min(28rem,calc(100%-2rem))] border px-6 py-8 backdrop:bg-black/50 sm:px-8";
  // Fixed English with data-i18n: the page's translator (i18n/apply.ts) swaps it when the dialog is added.
  dialog.innerHTML = `
    <h2 id="idle-heading" data-i18n="auth.idle.heading" class="font-display text-3xl font-light">Are you still there?</h2>
    <p id="idle-message" class="text-ink-muted mt-4 text-sm leading-relaxed">
      <span data-idle-reason></span> <span data-idle-clock></span>
    </p>
    <div class="mt-8 flex flex-wrap gap-3">
      <button type="button" data-idle-stay data-i18n="auth.idle.stay" class="bg-accent text-ink-inverse focus-visible:outline-accent-contrast px-6 py-3 text-[0.7rem] tracking-[0.24em] uppercase transition-opacity hover:opacity-85">Stay signed in</button>
      <button type="button" data-idle-leave data-i18n="auth.idle.leave" class="border-accent text-accent hover:bg-accent hover:text-ink-inverse focus-visible:outline-accent-contrast border px-6 py-3 text-[0.7rem] tracking-[0.24em] uppercase transition-colors">Sign out now</button>
    </div>`;
  document.body.append(dialog);
  return {
    dialog,
    reason: dialog.querySelector<HTMLElement>("[data-idle-reason]")!,
    clock: dialog.querySelector<HTMLElement>("[data-idle-clock]")!,
    stay: dialog.querySelector<HTMLButtonElement>("[data-idle-stay]")!,
    leave: dialog.querySelector<HTMLButtonElement>("[data-idle-leave]")!,
  };
}

/**
 * Starts watching, if someone is signed in. Called on every page by the base
 * layout; costs a timer and four listeners, and nothing at all when signed out.
 */
export function watchSession(): void {
  const first = readAuth();
  if (!first) return;

  let lastExpiresAt = first.expiresAt;
  let renewing = false;
  let warning: ReturnType<typeof warningDialog> | null = null;

  /** Leaves the session: to the sign-in page from staff pages, otherwise the page reloads signed out. */
  const end = (why: "idle" | "elsewhere") => {
    window.clearInterval(timer);
    clearSession();
    if (window.location.pathname.startsWith("/admin")) {
      window.location.href = why === "idle" ? "/login/?ended=idle" : "/login";
    } else {
      window.location.reload();
    }
  };

  const renew = async () => {
    if (renewing) return;
    renewing = true;
    try {
      if ((await renewSession()) === "ended") end("idle");
    } finally {
      renewing = false;
    }
  };

  const onActivity = () => {
    const auth = readAuth();
    if (auth && Date.now() - (auth.issuedAt ?? 0) >= RENEW_AT_MOST_EVERY_MS) void renew();
  };
  for (const name of ACTIVITY) window.addEventListener(name, onActivity, { capture: true, passive: true });

  const tick = () => {
    const auth = readAuth();
    if (!auth) {
      // Lapsed here, or someone signed out in another tab.
      end(lastExpiresAt <= Date.now() ? "idle" : "elsewhere");
      return;
    }
    lastExpiresAt = auth.expiresAt;

    const left = auth.expiresAt - Date.now();
    if (left > WARN_BEFORE_MS) {
      if (warning?.dialog.open) warning.dialog.close();
      return;
    }

    warning ??= (() => {
      const built = warningDialog();
      built.stay.addEventListener("click", () => void renew());
      built.leave.addEventListener("click", () => end("elsewhere"));
      return built;
    })();
    // At the session's hard end, renewing cannot help: say so, and offer only signing out.
    const atHardEnd = auth.endsAt !== undefined && auth.endsAt <= auth.expiresAt;
    warning.reason.textContent = t(atHardEnd ? "auth.idle.hard-end" : "auth.idle.inactive");
    warning.stay.hidden = atHardEnd;
    warning.clock.textContent = t("auth.idle.countdown", { time: clock(left) });
    if (!warning.dialog.open) warning.dialog.showModal();
  };

  const timer = window.setInterval(tick, 1000);
  tick();
}
