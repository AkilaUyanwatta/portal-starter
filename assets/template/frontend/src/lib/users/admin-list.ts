/**
 * /admin/users — the staff list, and the form that invites someone new.
 *
 * Nobody types a password here: the person is sent a link and chooses their
 * own. So the form asks for a name, an address, a role, and optionally an end
 * date and whether they must use two-step login (only asked when the policy
 * leaves that to the administrator).
 */
import { apiFetch, errorMessage } from "../auth/session";
import { t } from "../i18n/dictionary";
import { dateLocale } from "../i18n/lang";
import { debounce, setQuery } from "../admin/ui";
import {
  endDateLabel,
  fromDateInput,
  hasExpired,
  readTwoStepPolicy,
  roleLabel,
  statusLabel,
  twoStepLabel,
  type AdminUser,
  type TwoStepPolicy,
} from "./types";

/** Fixed, not caller-configurable: this is what "a page" means on this screen. */
const PAGE_SIZE = 10;

/** Where in the (filtered) list the current page starts. Reset whenever a filter changes. */
let skip = 0;
/** Read once: it decides the invite form's checkbox and what "Required" means in the list. */
let policy: TwoStepPolicy = "selected";

const q = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

/** The filters, read from (and kept in) the page's query string so a link can open the list filtered. */
const FILTERS = {
  name: "[data-filter-name]",
  email: "[data-filter-email]",
  role: "[data-filter-role]",
  twoStep: "[data-filter-two-step]",
} as const;

const filterValues = (): Record<string, string> =>
  Object.fromEntries(
    Object.entries(FILTERS).map(([key, selector]) => [key, q<HTMLInputElement>(selector).value.trim()]),
  );

export async function mountUsers(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const changed = () => {
    // A changed filter is a new search: always back to its first page.
    skip = 0;
    setQuery(filterValues());
    void refresh();
  };
  const typed = debounce(changed);
  for (const [key, selector] of Object.entries(FILTERS)) {
    const input = q<HTMLInputElement>(selector);
    input.value = params.get(key) ?? "";
    input.addEventListener(input.tagName === "SELECT" ? "change" : "input", input.tagName === "SELECT" ? changed : typed);
  }

  q<HTMLButtonElement>("[data-page-prev]").addEventListener("click", () => {
    skip = Math.max(skip - PAGE_SIZE, 0);
    void refresh();
  });
  q<HTMLButtonElement>("[data-page-next]").addEventListener("click", () => {
    skip += PAGE_SIZE;
    void refresh();
  });

  policy = await readTwoStepPolicy();
  setUpInviteForm();
  await refresh();
}

function setUpInviteForm(): void {
  const form = q<HTMLFormElement>("#invite-user");
  const error = form.querySelector<HTMLElement>("[data-invite-error]")!;
  const notice = form.querySelector<HTMLElement>("[data-invite-notice]")!;
  const twoStep = form.querySelector<HTMLElement>("[data-invite-two-step]")!;

  // Under "everyone must use it" the box would say nothing: they all must.
  twoStep.hidden = policy !== "selected";

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;
    notice.hidden = true;

    const data = new FormData(form);
    const expiresAt = fromDateInput(String(data.get("expiresAt") ?? ""));
    const response = await apiFetch("/admin/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: data.get("name"),
        email: data.get("email"),
        role: data.get("role"),
        ...(expiresAt ? { expiresAt } : {}),
        ...(twoStep.hidden ? {} : { twoStepRequired: data.get("twoStepRequired") === "on" }),
      }),
    });

    if (!response.ok) {
      error.textContent = await errorMessage(response, t("users.invite.failed"));
      error.hidden = false;
      return;
    }

    const { user, invitationSent } = (await response.json()) as { user: AdminUser; invitationSent: boolean };
    form.reset();

    // A failed send is not a failed invite: the account exists, and re-sending
    // is one click on their page. Saying so beats a scary generic error.
    notice.textContent = invitationSent
      ? t("users.invite.sent", { email: user.email })
      : t("users.invite.not-sent", { name: user.name });
    notice.hidden = false;
    await refresh();
  });
}

async function refresh(): Promise<void> {
  const status = q("[data-list-status]");
  const list = q("[data-user-list]");
  const template = document.querySelector<HTMLTemplateElement>("#user-row")!;
  const prev = q<HTMLButtonElement>("[data-page-prev]");
  const next = q<HTMLButtonElement>("[data-page-next]");
  const pageLabel = q("[data-page-label]");

  const filters = filterValues();
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), skip: String(skip) });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);

  const response = await apiFetch(`/admin/users?${params}`);
  if (!response.ok) {
    status.textContent = await errorMessage(response, t("users.list.failed"));
    status.hidden = false;
    prev.disabled = true;
    next.disabled = true;
    return;
  }

  const { users, hasMore } = (await response.json()) as { users: AdminUser[]; hasMore: boolean };

  prev.disabled = skip === 0;
  next.disabled = !hasMore;
  const count = new Intl.NumberFormat(dateLocale());
  pageLabel.textContent =
    users.length === 0
      ? ""
      : t("users.list.showing", { from: count.format(skip + 1), to: count.format(skip + users.length) });

  status.hidden = users.length > 0;
  if (users.length === 0) {
    status.textContent = t(Object.values(filters).some(Boolean) ? "users.list.no-match" : "users.list.empty");
    list.replaceChildren();
    return;
  }

  const rows = document.createDocumentFragment();
  for (const user of users) {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const cell = (name: string, text: string) => (row.querySelector(`[data-row-${name}]`)!.textContent = text);

    const link = row.querySelector<HTMLAnchorElement>("[data-row-link]")!;
    link.href = `/admin/user?id=${encodeURIComponent(user.id)}`;
    link.textContent = user.name;
    cell("email", user.email);
    cell("role", roleLabel(user.role));
    cell("status", statusLabel(user));
    cell("two-step", twoStepLabel(user, policy));
    cell("end", endDateLabel(user));
    row.dataset.state = user.status !== "active" || hasExpired(user) ? "inactive" : "active";

    rows.append(row);
  }
  list.replaceChildren(rows);
}
