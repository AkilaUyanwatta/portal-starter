/** Every brand value lives here, so re-branding the portal is an edit to this one file. */
export const SITE_NAME = "Starter App";
export const SITE_TAGLINE = "A starting point for your next project";
export const SITE_DESCRIPTION =
  "A website with a staff back office: sign-in, roles, languages, analytics and site images.";

/** Prefix for this site's localStorage keys ("portal.auth", "portal.lang"). */
export const STORAGE_PREFIX = "portal";

/** Google Fonts stylesheet for the site's typeface. */
export const FONT_HREF = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap";

/** `label` is the English, which pages pass as Header's `active`; `key` is its dictionary key (lib/i18n). */
export type NavItem = { label: string; key: string; href: string };

/** Single source of truth for site navigation. */
export const NAV_ITEMS: NavItem[] = [
  { label: "Home", key: "common.nav.home", href: "/" },
  { label: "About", key: "common.nav.about", href: "/about" },
];

/**
 * The preview password's SHA-256 (hex) from PUBLIC_SITE_PASSWORD_HASH, or ""
 * when the site is open. Set while the project is in progress; `npm run
 * site-password -- "<password>"` prints the value. See components/SiteGate.astro.
 */
export const SITE_PASSWORD_HASH = (() => {
  const value = (import.meta.env.PUBLIC_SITE_PASSWORD_HASH ?? "").trim().toLowerCase();
  if (value !== "" && !/^[0-9a-f]{64}$/.test(value)) {
    throw new Error("PUBLIC_SITE_PASSWORD_HASH must be a SHA-256 hex digest: npm run site-password -- \"<password>\"");
  }
  return value;
})();
