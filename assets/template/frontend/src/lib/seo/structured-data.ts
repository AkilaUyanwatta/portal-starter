/**
 * schema.org structured data (JSON-LD), which search engines read to show
 * richer results for a page.
 *
 * Section pages carry theirs from the build (BaseLayout's `structuredData`).
 * An item page is filled in the browser, so its data is added there once the
 * item has loaded; Google runs a page's JavaScript before reading it.
 */
export type StructuredData = Record<string, unknown>;

/** JSON for inside a <script>: "</" must never close the tag early. */
export const toJsonLd = (data: StructuredData | StructuredData[]): string =>
  JSON.stringify(data).replace(/</g, "\\u003c");

/** Adds this item's data to the page, replacing any an earlier item left. */
export function setItemStructuredData(data: StructuredData): void {
  document.querySelector("script[data-item-structured-data]")?.remove();
  const script = document.createElement("script");
  script.type = "application/ld+json";
  script.dataset.itemStructuredData = "";
  script.textContent = toJsonLd(data);
  document.head.append(script);
}
