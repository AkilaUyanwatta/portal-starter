/**
 * The back-office sidebar, with only the sections that exist. A page names its entry as AdminLayout's
 * `section`; the dashboard's shortcut cards are these same entries.
 * Labels: "shell.nav.<id>" (lib/i18n/dictionaries/shell.ts).
 */
import type { Ability } from "../../../lib/auth/roles";

export type AdminSection =
  | "dashboard"
  | "analytics"
  | "activity"
  | "users"
  | "two-step"
  | "languages"
  | "translations"
  | "notices"
  | "global-images";

export type NavEntry = { id: AdminSection; href: string; ability?: Ability };
export type NavGroup = { id: string | null; entries: NavEntry[] };

export const ADMIN_NAV: NavGroup[] = [
  {
    id: null,
    entries: [
      { id: "dashboard", href: "/admin" },
      // The project's own sections go here, e.g. { id: "articles", href: "/admin/articles", ability: "content.read" },
      // with "shell.nav.<id>" and "admin-home.<id>.title/.description" in the dictionaries.
    ],
  },
  {
    id: "reports",
    entries: [
      { id: "analytics", href: "/admin/analytics", ability: "reports.read" },
      { id: "activity", href: "/admin/activity", ability: "reports.read" },
    ],
  },
  {
    id: "settings",
    entries: [
      { id: "users", href: "/admin/users", ability: "users.manage" },
      { id: "two-step", href: "/admin/two-step", ability: "settings.manage" },
      { id: "languages", href: "/admin/languages", ability: "settings.manage" },
      { id: "translations", href: "/admin/translations", ability: "settings.manage" },
      { id: "notices", href: "/admin/notices", ability: "settings.manage" },
      { id: "global-images", href: "/admin/global-images", ability: "settings.manage" },
    ],
  },
];
