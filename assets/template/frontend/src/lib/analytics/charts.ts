/**
 * The analytics dashboard's charts: the only module that imports Chart.js.
 * admin-view.ts loads it with a dynamic import, so no public page and no
 * other admin page ever downloads the library.
 *
 * Only what these charts use is registered (line, bar, doughnut), and the
 * colours come from the site's theme. Every chart also has its numbers in a
 * table beside it ("Show as table"): a chart alone would hide them from
 * screen readers.
 */
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from "chart.js";

Chart.register(ArcElement, BarController, BarElement, CategoryScale, DoughnutController, Filler, Legend, LinearScale, LineController, LineElement, PointElement, Tooltip);

const theme = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/** The theme's colours first, then a few that sit beside them, for charts with many parts. */
export function palette(): string[] {
  return [
    theme("--accent", "#8c1c2b"),
    theme("--accent-contrast", "#b08d3f"),
    "#3f6b5e",
    "#5b6f8f",
    theme("--accent-ink", "#7a5d22"),
    "#c26a3d",
    theme("--ink-muted", "#6f5a4e"),
    "#9a7aa0",
  ];
}

Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
Chart.defaults.color = theme("--ink-muted", "#6f5a4e");
Chart.defaults.borderColor = theme("--line", "#d9c9a8");
Chart.defaults.maintainAspectRatio = false;
Chart.defaults.plugins.legend.labels.boxWidth = 12;
// Right-to-left languages: legends and tooltips read from the right.
const rtl = document.dir === "rtl";
Chart.defaults.plugins.legend.rtl = rtl;
Chart.defaults.plugins.tooltip.rtl = rtl;

export type Series = { label: string; data: number[] };

/** Long titles are cut on the axis; the tooltip and the table show them whole. */
const shorten = (label: string, max = 28) => (label.length > max ? `${label.slice(0, max - 1)}…` : label);

export function lineChart(canvas: HTMLCanvasElement, labels: string[], series: Series[]): Chart {
  const colours = palette();
  return new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: series.map((s, index) => ({
        label: s.label,
        data: s.data,
        borderColor: colours[index],
        backgroundColor: `${colours[index]}22`,
        fill: index === 0,
        tension: 0.25,
        pointRadius: labels.length > 40 ? 0 : 2,
      })),
    },
    options: {
      interaction: { mode: "index", intersect: false },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
      plugins: { legend: { display: series.length > 1 } },
    },
  });
}

/** Horizontal bars, one series or several side by side (e.g. views and clicks per event). */
export function barChart(canvas: HTMLCanvasElement, labels: string[], series: Series[]): Chart {
  const colours = palette();
  return new Chart(canvas, {
    type: "bar",
    data: {
      labels,
      datasets: series.map((s, index) => ({ label: s.label, data: s.data, backgroundColor: colours[index], borderRadius: 2 })),
    },
    options: {
      indexAxis: "y",
      scales: {
        x: { beginAtZero: true, ticks: { precision: 0 } },
        y: { ticks: { callback: (value) => shorten(labels[Number(value)] ?? "") } },
      },
      plugins: { legend: { display: series.length > 1 } },
    },
  });
}

export function doughnutChart(canvas: HTMLCanvasElement, labels: string[], data: number[]): Chart {
  return new Chart(canvas, {
    type: "doughnut",
    data: { labels, datasets: [{ data, backgroundColor: palette(), borderWidth: 1 }] },
    options: { cutout: "58%", plugins: { legend: { position: rtl ? "left" : "right" } } },
  });
}
