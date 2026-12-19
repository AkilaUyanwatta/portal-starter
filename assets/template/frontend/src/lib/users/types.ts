/** What the admin user API answers with. Mirrors backend/src/services/adminUsers.js. */
import { apiFetch } from "../auth/session";
import { isStaffRole, roleLabelKey, type StaffRole } from "../auth/roles";
import { t } from "../i18n/dictionary";
import { dateLocale } from "../i18n/lang";

export type UserStatus = "active" | "disabled" | "invited";

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  expiresAt: string | null;
  role: StaffRole;
  twoStep: { enabled: boolean; required: boolean };
};

/** A role's name in the page's language; anything that is not a staff role (an old audit row's) as it comes. */
export const roleLabel = (role: string): string => (isStaffRole(role) ? t(roleLabelKey(role)) : role);

/** Whether they must use two-step login: everyone must under the "all" policy, else their own flag. */
export const mustUseTwoStep = (user: AdminUser, policy: TwoStepPolicy): boolean =>
  policy === "all" || user.twoStep.required;

/** "On", "Required" (asked to set it up at the next sign-in) or "Off". */
export const twoStepLabel = (user: AdminUser, policy: TwoStepPolicy): string =>
  t(user.twoStep.enabled ? "users.two-step.on" : mustUseTwoStep(user, policy) ? "users.two-step.required" : "users.two-step.off");

const date = (iso: string) =>
  new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));

export const hasExpired = (user: AdminUser): boolean =>
  !!user.expiresAt && new Date(user.expiresAt).getTime() <= Date.now();

/** One line that says what state an account is really in. */
export function statusLabel(user: AdminUser): string {
  if (user.status === "disabled") return t("users.status.disabled");
  if (user.status === "invited") return t("users.status.invited");
  if (hasExpired(user)) return t("users.status.expired", { date: date(user.expiresAt!) });
  return t("users.status.active");
}

/** The end date for the list's column, or "" when there is none. */
export const endDateLabel = (user: AdminUser): string => (user.expiresAt ? date(user.expiresAt) : "");

/** An end date input's value as the API wants it: the end of the chosen day, so "until Friday" includes Friday. */
export const fromDateInput = (value: string): string | null =>
  value ? new Date(`${value}T23:59:59`).toISOString() : null;

/**
 * The calendar date in the viewer's own timezone, as a date input wants it.
 *
 * Not `iso.slice(0, 10)`: that is the date in UTC, and an end date is stored as
 * "the end of the day you picked, where you are". West of UTC that instant is
 * already tomorrow in UTC, so slicing would show a different day from the one
 * that was chosen.
 */
export function toDateInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export type TwoStepPolicy = "all" | "selected";

/** The two-step login policy (GET /admin/settings/two-step); "selected" when it cannot be read, the API's own default. */
export async function readTwoStepPolicy(): Promise<TwoStepPolicy> {
  try {
    const response = await apiFetch("/admin/settings/two-step");
    if (response.ok) return ((await response.json()) as { policy: TwoStepPolicy }).policy;
  } catch {}
  return "selected";
}
