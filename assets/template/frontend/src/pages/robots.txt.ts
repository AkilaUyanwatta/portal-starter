/**
 * robots.txt, written at build time. Staff pages are kept out of search
 * results; the sitemap is served live by the API (GET /sitemap.xml), so it
 * lists items the moment they are published, and naming it here is what lets
 * a sitemap on another host speak for this one.
 */
import type { APIRoute } from "astro";
import { SITE_PASSWORD_HASH } from "../data/site";

const API_BASE = import.meta.env.PUBLIC_API_BASE_URL ?? "http://localhost:4001";

// While the preview password is set, nothing is to be indexed.
export const GET: APIRoute = () =>
  new Response(
    [
      "User-agent: *",
      ...(SITE_PASSWORD_HASH ? ["Disallow: /"] : []),
      "Disallow: /admin/",
      "Disallow: /login",
      "Disallow: /set-password",
      "",
      `Sitemap: ${API_BASE.replace(/\/+$/, "")}/sitemap.xml`,
      "",
    ].join("\n"),
    { headers: { "content-type": "text/plain; charset=utf-8" } },
  );
