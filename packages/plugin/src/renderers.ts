// The interface for the drawn panel types (timeseries, bar, pie, heatmap). The panel shell owns the
// title, the body's fixed height, the footer line and the four states; a renderer only draws the
// full state into the body element it is given. Whether the drawing is ECharts or hand-written SVG
// is the renderer's business: nothing else in the plugin knows.
//
// main.ts registers echarts-renderer.ts for timeseries, bar and pie and heatmap.ts for heatmap. A
// type without a renderer shows its rows as the native table with a quiet note in the footer.

import { isDate, isoWeek, type ChartLabel, type HeatmapChart, type SeriesChart } from "@exoglia/core";
import type { Period } from "./format.ts";

export type DrawnType = "timeseries" | "bar" | "pie" | "heatmap";
export const DRAWN_TYPES: readonly DrawnType[] = ["timeseries", "bar", "pie", "heatmap"];

/** What core's `runPanel` maps a drawn panel's rows to. */
export type DrawnChart = SeriesChart | HeatmapChart;

/** The panel's options as the renderer needs them (all resolved; nothing to parse). */
export type ChartOptions = {
  type: DrawnType;
  title: string | null;
  /** The panel's unit (`min`, `kg`, ...); rule 11: goes in the title or footer, not on every tick. */
  unit: string | null;
  /** The goal in effect (a property reference already resolved), or null. Rule 14. */
  goal: number | null;
  /** The panel's `range` as written (`12w`) and the dates it resolved to (note `from`/`to` win). */
  range: string;
  from: string;
  to: string;
  /** Today's local date `YYYY-MM-DD` (device time zone). Heatmap rule 21 outlines it. */
  today: string;
  /** The period of the x labels: `week` for `2026-W47`, `month` for `2026-11`, `day` for dates; null otherwise. */
  period: Period | null;
  /**
   * The x label of the current, incomplete period when it is among the labels (`2026-W48` while
   * today is in that week), else null. Rule 13: draw it lighter than finished periods.
   */
  currentLabel: ChartLabel;
};

export type ChartContext = {
  options: ChartOptions;
  /** Width of the body in CSS px, resolved by the panel's ResizeObserver; never 0. */
  width: number;
  /** The body's fixed height in CSS px (set per type in styles.css before the query ran). */
  height: number;
  /**
   * Writes the selected value into the panel's footer line (rule 25), e.g. "Nov 16-22: 180 min".
   * `null` clears it and the footer shows the data-as-of stamp and notices again.
   */
  select(text: string | null): void;
  /**
   * Reads a theme token declared in styles.css as a concrete colour, e.g. `token("--exo-series-1")`.
   * Hand-written SVG can use `var(--exo-series-1)` directly and needs no redraw on a theme change.
   */
  token(name: string): string;
  /** Format a period label for a tick ("Nov 16") or, with `full`, for the readout ("Nov 16-22"). */
  periodLabel(label: ChartLabel, full?: boolean): string;
  /** True when the user asked for reduced motion (rule 17). */
  reducedMotion: boolean;
};

export interface ChartHandle {
  /** New data or options for the same panel (a refresh): redraw in place, without flicker. */
  update(chart: DrawnChart, ctx: ChartContext): void;
  /** The body's width changed (never called with 0). */
  resize(width: number, ctx: ChartContext): void;
  /** The theme or light/dark mode changed (workspace `css-change`). */
  themeChanged(ctx: ChartContext): void;
  /** The panel is going away: remove listeners, observers and DOM the renderer added. */
  destroy(): void;
}

export interface ChartRenderer {
  /**
   * Draws `chart` into `el` (the panel body, empty, with its final size). The renderer sets
   * `role="img"` and a one-sentence `aria-label` on its root (rule 27) and `touch-action: pan-y`
   * where it handles pointer input (rule 24).
   */
  render(el: HTMLElement, chart: DrawnChart, ctx: ChartContext): ChartHandle;
}

/** Renderers by panel type. Register before panels render; unregistered types fall back to a table. */
export class ChartRenderers {
  private map = new Map<DrawnType, ChartRenderer>();
  register(types: DrawnType | readonly DrawnType[], renderer: ChartRenderer): void {
    for (const t of typeof types === "string" ? [types] : types) this.map.set(t, renderer);
  }
  get(type: string): ChartRenderer | undefined {
    return this.map.get(type as DrawnType);
  }
  clear(): void {
    this.map.clear();
  }
}

export function isDrawnType(t: string): t is DrawnType {
  return (DRAWN_TYPES as readonly string[]).includes(t);
}

/** The period of a series chart's x labels, from the column name, else from the labels' shape. */
export function periodOf(xName: string, labels: readonly ChartLabel[]): Period | null {
  const n = xName.toLowerCase();
  if (n === "week") return "week";
  if (n === "month") return "month";
  if (n === "date" || n === "day") return "day";
  const first = labels.find((l) => l !== null);
  if (typeof first !== "string") return null;
  if (/^\d{4}-W\d{2}$/.test(first)) return "week";
  if (/^\d{4}-\d{2}$/.test(first)) return "month";
  if (isDate(first)) return "day";
  return null;
}

/** The label of the period containing `today`. */
export function currentPeriodLabel(period: Period, today: string): string {
  if (period === "week") return isoWeek(today);
  if (period === "month") return today.slice(0, 7);
  return today;
}
