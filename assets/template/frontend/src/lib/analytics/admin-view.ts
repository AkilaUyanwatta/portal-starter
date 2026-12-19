/**
 * /admin/analytics: the whole site, for administrators
 * (GET /admin/analytics/overview). The range is in the URL, so a view can be
 * shared.
 *
 * Figures and tables are drawn first; the charts follow once Chart.js has
 * arrived (charts.ts, a dynamic import), so a slow connection shows the
 * numbers without waiting for the library. Every chart has its numbers in a
 * "Show as table" box beneath it, and a spoken summary.
 */
import { apiFetch, errorMessage } from "../auth/session";
import { t } from "../i18n/dictionary";
import { dateLocale } from "../i18n/lang";

type Charts = typeof import("./charts");
type Draw = (charts: Charts) => { destroy: () => void };
type Cell = string | number | Node;
type Totals = { visitors: number; visits: number; pageviews: number };

/** Each is named by "analytics.range.<value>". */
const RANGES = ["7d", "30d", "90d", "12m"];
const DEVICES = ["phone", "tablet", "computer"];

const q = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") =>
  Object.assign(document.createElement(tag), { className, textContent: text });
const locale = dateLocale();
const number = (value: number) => value.toLocaleString(locale);
const link = (href: string, text: string) =>
  Object.assign(el("a", "text-accent-ink hover:text-accent underline transition-colors", text), { href });

const regionNames = (() => {
  try {
    return new Intl.DisplayNames([locale], { type: "region" });
  } catch {
    return null;
  }
})();
const country = (code: string | null) => (code && regionNames?.of(code)) || code || t("analytics.unknown");
/** The API's device names are a fixed set; anything else shows as sent. */
const device = (name: string) =>
  DEVICES.includes(name) ? t(`analytics.device.${name}`) : name ? name[0].toUpperCase() + name.slice(1) : t("analytics.unknown");

/** A bucket's label: "30 Sept" for a day, "Sept 2026" for a month. */
const bucket = (when: string) =>
  when.length === 7
    ? new Date(`${when}-01T00:00:00Z`).toLocaleDateString(locale, { month: "short", year: "numeric", timeZone: "UTC" })
    : new Date(`${when}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });

let destroyers: Array<() => void> = [];
let generation = 0;

// ---------- building blocks ----------

function table(headers: string[], rows: Cell[][]): HTMLTableElement {
  const element = el("table", "mt-3 w-full text-sm");
  const head = el("tr", "border-line border-b text-start");
  headers.forEach((text, index) => head.append(el("th", `text-ink-muted py-2 pe-4 font-normal ${index ? "text-end" : ""}`, text)));
  element.createTHead().append(head);
  const body = element.createTBody();
  for (const row of rows) {
    const tr = el("tr", "border-line border-b align-top");
    row.forEach((cell, index) => {
      const td = el("td", `py-2 pe-4 ${index ? "text-end tabular-nums" : ""}`);
      td.append(typeof cell === "number" ? number(cell) : cell);
      tr.append(td);
    });
    body.append(tr);
  }
  if (rows.length === 0) {
    const tr = el("tr");
    tr.append(Object.assign(el("td", "text-ink-muted py-3 italic", t("analytics.nothing-counted")), { colSpan: headers.length }));
    body.append(tr);
  }
  return element;
}

/**
 * A panel: a heading, a chart when there is something to plot, and its
 * numbers as a table. `draw` runs later, once Chart.js has loaded.
 */
function panel(
  title: string,
  { caption, summary, headers, rows, draw, plotted = rows.length, tall = false }: {
    caption?: string;
    summary: string;
    headers: string[];
    rows: Cell[][];
    draw?: (canvas: HTMLCanvasElement) => Draw;
    /** How many things the chart would show: a table may list items at 0 that a chart leaves out. */
    plotted?: number;
    tall?: boolean;
  },
  pending: Draw[],
): HTMLElement {
  const section = el("section", "border-accent-contrast/60 bg-surface-raised border px-5 py-6 sm:px-6");
  section.append(el("h2", "font-display text-xl font-light tracking-[0.02em]", title));
  if (caption) section.append(el("p", "text-ink-muted mt-1 text-xs", caption));
  const charted = draw !== undefined && plotted > 0;
  if (draw && charted) {
    const box = el("div", `relative mt-4 ${tall ? "h-80" : "h-64"}`);
    const canvas = el("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", summary);
    box.append(canvas);
    section.append(box);
    pending.push(draw(canvas));
  }
  const details = el("details", "mt-3");
  details.open = !charted;
  details.append(el("summary", "text-accent-ink cursor-pointer text-[0.65rem] tracking-[0.2em] uppercase", t("analytics.show-table")), table(headers, rows));
  section.append(details);
  return section;
}

/** What a screen reader hears for a chart: "Views: 120 in total; most for Home (40)." */
const summarise = (title: string, labels: string[], values: number[]) => {
  if (!values.length) return t("analytics.summary.empty", { title });
  const total = values.reduce((sum, value) => sum + value, 0);
  const top = values.indexOf(Math.max(...values));
  return t("analytics.summary", { title, total: number(total), top: labels[top], count: number(values[top]) });
};

function figures(items: Array<{ label: string; value: string; change?: string }>): HTMLElement {
  const grid = el("div", "grid gap-4 sm:grid-cols-2 lg:grid-cols-4");
  for (const item of items) {
    const card = el("div", "border-accent-contrast/60 bg-surface-raised border px-5 py-4");
    card.append(el("p", "text-ink-muted text-[0.6rem] tracking-[0.24em] uppercase", item.label), el("p", "font-display mt-2 text-3xl font-light", item.value));
    if (item.change) card.append(el("p", "text-ink-muted mt-1 text-xs", item.change));
    grid.append(card);
  }
  return grid;
}

/** "+40% on the previous period" */
const change = (current: number, previous: number) => {
  if (!previous) return current ? t("analytics.change.none-before") : "";
  const percent = new Intl.NumberFormat(locale, { style: "percent", signDisplay: "always", maximumFractionDigits: 0 });
  return t("analytics.change", { percent: percent.format((current - previous) / previous) });
};

// ---------- the dashboard ----------

type Languages = Array<{ lang: string; label: string; views: number }>;

/** Page views by the language the visitor read the site in, each named as the API sends it. */
const languagesPanel = (languages: Languages, pending: Draw[]) =>
  panel(t("analytics.languages.title"), {
    caption: t("analytics.languages.caption"),
    summary: summarise(t("analytics.languages.summary"), languages.map((l) => l.label), languages.map((l) => l.views)),
    headers: [t("analytics.languages.language"), t("analytics.pageviews")],
    rows: languages.map((l) => [l.label, l.views]),
    plotted: languages.filter((l) => l.views > 0).length,
    draw: (canvas) => (c) => c.doughnutChart(canvas, languages.map((l) => l.label), languages.map((l) => l.views)),
  }, pending);

type Overview = {
  totals: { current: Totals; previous: Totals };
  series: Array<{ t: string; pageviews: number; visits: number }>;
  pages: Array<{ path: string; title: string; views: number }>;
  countries: Array<{ code: string | null; visits: number }>;
  referrers: Array<{ domain: string; visits: number }>;
  devices: Array<{ device: string; visits: number }>;
  languages: Languages;
};

function overviewPanels(data: Overview, pending: Draw[]): HTMLElement[] {
  const { current, previous } = data.totals;
  const labels = data.series.map((point) => bucket(point.t));
  const top10 = <T>(list: T[]) => list.slice(0, 10);
  const pages = top10(data.pages);
  const countries = top10(data.countries);
  const referrers = top10(data.referrers);

  return [
    figures([
      { label: t("analytics.visitors"), value: number(current.visitors), change: change(current.visitors, previous.visitors) },
      { label: t("analytics.visits"), value: number(current.visits), change: change(current.visits, previous.visits) },
      { label: t("analytics.pageviews"), value: number(current.pageviews), change: change(current.pageviews, previous.pageviews) },
    ]),
    panel(t("analytics.traffic.title"), {
      summary: summarise(t("analytics.pageviews"), labels, data.series.map((p) => p.pageviews)),
      headers: [t("analytics.traffic.period"), t("analytics.visits"), t("analytics.pageviews")],
      rows: data.series.map((p, i) => [labels[i], p.visits, p.pageviews]),
      plotted: current.pageviews,
      draw: (canvas) => (c) => c.lineChart(canvas, labels, [
        { label: t("analytics.pageviews"), data: data.series.map((p) => p.pageviews) },
        { label: t("analytics.visits"), data: data.series.map((p) => p.visits) },
      ]),
      tall: true,
    }, pending),
    panel(t("analytics.pages.title"), {
      caption: t("analytics.pages.caption"),
      summary: summarise(t("analytics.pages.title"), pages.map((p) => p.title), pages.map((p) => p.views)),
      headers: [t("analytics.pages.page"), t("analytics.views")],
      rows: data.pages.map((p) => [link(p.path, p.title), p.views]),
      draw: (canvas) => (c) => c.barChart(canvas, pages.map((p) => p.title), [{ label: t("analytics.views"), data: pages.map((p) => p.views) }]),
      tall: true,
    }, pending),
    panel(t("analytics.devices.title"), {
      summary: summarise(t("analytics.devices.summary"), data.devices.map((d) => device(d.device)), data.devices.map((d) => d.visits)),
      headers: [t("analytics.devices.device"), t("analytics.visits")],
      rows: data.devices.map((d) => [device(d.device), d.visits]),
      draw: (canvas) => (c) => c.doughnutChart(canvas, data.devices.map((d) => device(d.device)), data.devices.map((d) => d.visits)),
    }, pending),
    languagesPanel(data.languages, pending),
    panel(t("analytics.countries.title"), {
      summary: summarise(t("analytics.countries.summary"), countries.map((x) => country(x.code)), countries.map((x) => x.visits)),
      headers: [t("analytics.countries.country"), t("analytics.visits")],
      rows: data.countries.map((x) => [country(x.code), x.visits]),
      draw: (canvas) => (c) => c.barChart(canvas, countries.map((x) => country(x.code)), [{ label: t("analytics.visits"), data: countries.map((x) => x.visits) }]),
    }, pending),
    panel(t("analytics.referrers.title"), {
      caption: t("analytics.referrers.caption"),
      summary: summarise(t("analytics.referrers.summary"), referrers.map((r) => r.domain), referrers.map((r) => r.visits)),
      headers: [t("analytics.referrers.site"), t("analytics.visits")],
      rows: data.referrers.map((r) => [r.domain, r.visits]),
      draw: (canvas) => (c) => c.barChart(canvas, referrers.map((r) => r.domain), [{ label: t("analytics.visits"), data: referrers.map((r) => r.visits) }]),
    }, pending),
  ];
}

// ---------- the page ----------

export async function mountAnalytics(): Promise<void> {
  const status = q("[data-status]");
  const host = q("[data-dashboard]");
  const rangePicker = q<HTMLSelectElement>("[data-range]");

  for (const value of RANGES) rangePicker.append(new Option(t(`analytics.range.${value}`), value));
  const params = new URLSearchParams(window.location.search);
  rangePicker.value = RANGES.includes(params.get("range") ?? "") ? params.get("range")! : "30d";

  const load = async () => {
    const mine = ++generation;
    const url = new URL(window.location.href);
    url.searchParams.set("range", rangePicker.value);
    history.replaceState(null, "", url);

    status.textContent = t("admin-shared.loading");
    status.hidden = false;
    destroyers.forEach((destroy) => destroy());
    destroyers = [];
    host.replaceChildren();

    const response = await apiFetch(`/admin/analytics/overview?range=${rangePicker.value}`);
    if (mine !== generation) return;
    if (!response.ok) {
      status.textContent =
        response.status === 403 || response.status === 404
          ? t("analytics.portal-only")
          : await errorMessage(response, t("analytics.load-failed"));
      return;
    }
    const data = await response.json();
    if (mine !== generation) return;

    const pending: Draw[] = [];
    host.replaceChildren(...overviewPanels(data, pending));
    status.hidden = true;

    // The numbers are on screen; the charts follow when the library has arrived.
    let charts: Charts;
    try {
      charts = await import("./charts");
    } catch {
      // No charts this time (a dropped connection, a stale cache): the tables carry the same numbers.
      if (mine !== generation) return;
      for (const canvas of host.querySelectorAll("canvas")) canvas.parentElement!.remove();
      for (const details of host.querySelectorAll("details")) details.open = true;
      return;
    }
    if (mine !== generation) return;
    destroyers = pending.map((draw) => {
      const chart = draw(charts);
      return () => chart.destroy();
    });
  };

  rangePicker.addEventListener("change", () => void load());
  await load();
}
