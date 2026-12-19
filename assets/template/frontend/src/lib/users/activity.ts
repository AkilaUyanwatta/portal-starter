/**
 * The activity log in words, newest first: one person's on their page, or
 * everyone's on /admin/activity. The API decides which rows the signed-in admin
 * may see; this only draws them, so a row that is not theirs never arrives.
 */
import { apiFetch, errorMessage } from "../auth/session";
import { t } from "../i18n/dictionary";
import { dateLocale } from "../i18n/lang";
import { roleLabel } from "./types";

type ActivityEvent = {
  id: string;
  at: string;
  actor: { id: string; name: string } | null;
  action: string;
  target: { type: string; id: string; label: string } | null;
  outcome: "ok" | "denied" | "failed";
  meta: {
    fields?: string[];
    status?: string;
    role?: string;
    email?: string;
    reviewed?: boolean;
    policy?: string;
    count?: number;
    path?: string;
  } | null;
  ip?: string;
};

type Page = { events: ActivityEvent[]; next: string | null };

/** One sentence for one event. Anything unrecognised falls back to its raw name. */
export function describe(event: ActivityEvent): string {
  const name = event.target?.label || t("activity.someone");
  const { meta } = event;
  const id = event.target?.id ?? "";

  switch (event.action) {
    case "auth.signin":
      return t(event.outcome === "ok" ? "activity.event.signin" : "activity.event.signin-refused");
    case "auth.password.set":
      return t("activity.event.password-set");
    case "user.listed":
      return t("activity.event.user-listed");
    case "user.viewed":
      return t("activity.event.user-viewed", { name });
    case "user.invited":
      return t("activity.event.user-invited", { name });
    case "user.updated": {
      // Enabling is not a plain flag flip — it re-invites — so say so.
      if (meta?.status === "active") return t("activity.event.user-enabled", { name });
      if (meta?.status === "disabled") return t("activity.event.user-disabled", { name });
      return meta?.fields?.length
        ? t("activity.event.user-changed-fields", { name, fields: list().format(meta.fields) })
        : t("activity.event.user-changed", { name });
    }
    case "user.deleted":
      return t("activity.event.user-deleted", { name });
    case "user.role.updated":
    case "user.membership.set": // older rows, from before one role per person
      return meta?.role
        ? t("activity.event.role-set", { name, role: roleLabel(meta.role) })
        : t("activity.event.user-changed", { name });
    case "user.membership.removed":
      return t("activity.event.membership-removed", { name });
    case "user.invite.sent":
      return t("activity.event.invite-sent", { name });
    case "user.reset.sent":
      return t("activity.event.reset-sent", { name });
    case "user.activity.viewed":
      return t("activity.event.activity-viewed", { name });
    case "notice.updated":
      return t(meta?.reviewed ? "activity.event.notice-updated-reviewed" : "activity.event.notice-updated", { notice: id });
    case "analytics.viewed":
      return id === "overview" ? t("activity.event.analytics-site") : t("activity.event.analytics-item", { name });
    case "globalImage.listed":
      return t("activity.event.images-listed");
    case "globalImage.replaced":
      return t("activity.event.image-replaced", { slot: id });
    case "globalImage.cleared":
      return t("activity.event.image-cleared", { slot: id });
    case "twoStep.enabled":
      return t("activity.event.two-step-enabled");
    case "twoStep.disabled":
      return t("activity.event.two-step-disabled");
    case "twoStep.reset":
      return t("activity.event.two-step-reset", { name });
    case "twoStep.policy.updated":
      return t(meta?.policy === "all" ? "activity.event.two-step-policy-all" : "activity.event.two-step-policy-selected");
    case "twoStep.verify.failed":
      return t("activity.event.two-step-verify-failed");
    case "access.denied": // a staff route this role may not use (middleware/staff.js requireAbility)
      return t("activity.event.access-denied", { path: meta?.path ?? "" });
    case "language.created":
      return t("activity.event.language-created", { name });
    case "language.updated":
      return t("activity.event.language-updated", { name });
    case "translations.updated":
      return t("activity.event.translations-updated", { name, count: meta?.count ?? 0 });
    default:
      return event.action;
  }
}

const list = () => new Intl.ListFormat(dateLocale(), { type: "conjunction" });

/**
 * Loads and draws one page, then wires "Show more" to the next.
 *
 * @param userId whose activity to show; omit for the whole log you may see,
 *   where each row then also names who did it
 */
export async function mountActivity(userId?: string): Promise<void> {
  const q = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const status = q("[data-activity-status]");
  const list = q("[data-activity-list]");
  const more = q<HTMLButtonElement>("[data-activity-more]");
  const template = document.querySelector<HTMLTemplateElement>("#activity-row")!;

  let cursor: string | null = null;
  const when = new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  const load = async (append: boolean): Promise<void> => {
    const params = new URLSearchParams({ limit: "25" });
    if (cursor) params.set("before", cursor);

    const path = userId ? `/admin/users/${encodeURIComponent(userId)}/activity` : "/admin/activity";
    const response = await apiFetch(`${path}?${params}`);
    if (!response.ok) {
      status.textContent = await errorMessage(response, t("activity.failed"));
      status.hidden = false;
      return;
    }

    const page = (await response.json()) as Page;
    status.hidden = page.events.length > 0 || append;
    if (page.events.length === 0 && !append) {
      status.textContent = t("activity.empty");
    }

    const rows = document.createDocumentFragment();
    for (const event of page.events) {
      const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
      row.querySelector("[data-activity-what]")!.textContent = describe(event);

      // On one person's page the actor goes without saying; a refused sign-in has none.
      const who = row.querySelector<HTMLAnchorElement>("[data-activity-who]")!;
      if (userId || !event.actor) who.remove();
      else {
        who.textContent = event.actor.name;
        who.href = `/admin/user?id=${encodeURIComponent(event.actor.id)}`;
      }
      row.querySelector<HTMLTimeElement>("[data-activity-when]")!.textContent = when.format(new Date(event.at));
      row.querySelector<HTMLTimeElement>("[data-activity-when]")!.dateTime = event.at;

      // Anything but a plain success is what an administrator is looking for.
      const outcome = row.querySelector<HTMLElement>("[data-activity-outcome]")!;
      if (event.outcome === "ok") outcome.remove();
      else outcome.textContent = t(event.outcome === "denied" ? "activity.outcome.denied" : "activity.outcome.failed");

      const ip = row.querySelector<HTMLElement>("[data-activity-ip]")!;
      if (event.ip) ip.textContent = event.ip;
      else ip.remove();

      rows.append(row);
    }

    if (append) list.append(rows);
    else list.replaceChildren(rows);

    cursor = page.next;
    more.hidden = cursor === null;
  };

  more.onclick = () => void load(true);
  await load(false);
}
