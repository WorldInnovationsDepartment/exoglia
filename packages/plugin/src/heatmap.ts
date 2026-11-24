// The calendar heatmap (design decision 4: hand-written SVG, no chart library). Rules 21, 22, 25:
//
//   - weeks are columns, weekdays rows starting on Monday; month labels on top
//   - zero plus four steps of one hue (the accent, mixed in styles.css); "no data" is an empty
//     outlined cell, visibly different from a zero, which is filled; today is outlined
//   - the most recent 26 weeks on a narrow panel at a readable cell size, up to 53 when wide
//   - a small legend that says how the steps are bucketed
//   - tap, click or arrow keys select a day; the date and value go to the footer line
//
// Every colour is a CSS class whose rules use `var(--exo-*)`, so a theme change needs no work.

import { addDays, isDate, isoWeekday, type HeatmapChart } from "@exoglia/core";
import { heatBuckets, heatStep, valueText, type HeatBuckets } from "./chart-math.ts";
import { humanLabel } from "./format.ts";
import { Selection } from "./interaction.ts";
import type { ChartContext, ChartHandle, ChartRenderer, DrawnChart } from "./renderers.ts";

const SVG = "http://www.w3.org/2000/svg";
/** Space for the weekday labels, the month row and the legend row (px). */
export const HEAT_LEFT = 30;
export const HEAT_TOP = 16;
export const HEAT_LEGEND = 22;
/** A readable cell pitch; narrower panels show fewer weeks rather than smaller cells (rule 22). */
export const MIN_PITCH = 12;
export const NARROW_WEEKS = 26;
export const MAX_WEEKS = 53;

const DAY_MS = 86_400_000;
const dayNumber = (d: string): number => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / DAY_MS;
const daysBetween = (a: string, b: string): number => Math.round(dayNumber(b) - dayNumber(a));
const mondayOf = (d: string): string => addDays(d, 1 - isoWeekday(d));

export type HeatLayout = {
  weeks: number;
  pitch: number;
  cell: number;
  /** Monday of the first column. */
  start: string;
  /** First and last day drawn (inclusive). */
  first: string;
  end: string;
  width: number;
  height: number;
};

/**
 * Columns and cell size for a panel `width` × `height`. The last column holds `to` (or today when
 * `to` is later, or the last data day when that is later still); the first is at most 53 weeks
 * earlier and never before the week of `from`.
 */
export function layoutHeatmap(width: number, height: number, range: { from: string; to: string; today: string }, lastData: string | null): HeatLayout {
  let end = isDate(range.to) && isDate(range.today) && range.to > range.today ? range.today : isDate(range.to) ? range.to : range.today;
  if (lastData && lastData > end) end = lastData;
  const endMonday = mondayOf(end);
  const availW = Math.max(0, width - HEAT_LEFT - 4);
  const availH = Math.max(0, height - HEAT_TOP - HEAT_LEGEND);
  const pitchH = Math.max(6, Math.min(18, Math.floor(availH / 7)));
  let weeks = Math.min(MAX_WEEKS, Math.max(NARROW_WEEKS, Math.floor(availW / MIN_PITCH)));
  if (isDate(range.from) && range.from <= end) weeks = Math.min(weeks, daysBetween(mondayOf(range.from), endMonday) / 7 + 1);
  weeks = Math.max(1, weeks);
  const pitch = Math.max(4, Math.min(pitchH, Math.floor(availW / weeks)));
  const start = addDays(endMonday, -7 * (weeks - 1));
  const first = isDate(range.from) && range.from > start ? range.from : start;
  return { weeks, pitch, cell: pitch >= 10 ? pitch - 2 : pitch - 1, start, first, end, width, height };
}

/** Column and row of a day. */
export function cellOf(l: HeatLayout, date: string): { col: number; row: number } {
  return { col: Math.floor(daysBetween(l.start, date) / 7), row: isoWeekday(date) - 1 };
}

/** The day under (x, y), or null outside the drawn days. */
export function dayAt(l: HeatLayout, x: number, y: number): string | null {
  const col = Math.floor((x - HEAT_LEFT) / l.pitch);
  const row = Math.floor((y - HEAT_TOP) / l.pitch);
  if (col < 0 || col >= l.weeks || row < 0 || row > 6) return null;
  const d = addDays(l.start, col * 7 + row);
  return d < l.first || d > l.end ? null : d;
}

/** Month label columns: where a month's 1st falls, never closer than three columns apart. */
export function monthLabels(l: HeatLayout): { col: number; month: number }[] {
  const out: { col: number; month: number }[] = [];
  for (let c = 0; c < l.weeks; c++) {
    const monday = addDays(l.start, c * 7);
    let month = -1;
    for (let r = 0; r < 7; r++) {
      const d = addDays(monday, r);
      if (d >= l.first && d <= l.end && d.slice(8, 10) === "01") month = Number(d.slice(5, 7)) - 1;
    }
    if (c === 0 && month < 0) month = Number((monday < l.first ? l.first : monday).slice(5, 7)) - 1;
    if (month < 0) continue;
    const prev = out[out.length - 1];
    if (prev && c - prev.col < 3) {
      if (prev.col === 0) out.pop(); // the first column's partial month gives way
      else continue;
    }
    out.push({ col: c, month });
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

class HeatmapHandle implements ChartHandle {
  readonly root: HTMLElement;
  layout!: HeatLayout;
  buckets: HeatBuckets | null = null;
  private values = new Map<string, number | null>();
  private cells = new Map<string, SVGRectElement>();
  private chart: HeatmapChart;
  private ctx: ChartContext;
  private readonly selection: Selection;

  constructor(el: HTMLElement, chart: HeatmapChart, ctx: ChartContext) {
    this.chart = chart;
    this.ctx = ctx;
    this.root = el.ownerDocument.createElement("div");
    this.root.className = "exo-chart exo-heatmap";
    this.root.setAttribute("role", "img");
    this.root.tabIndex = 0;
    el.append(this.root);
    this.selection = new Selection(this.root, {
      pick: (p) => {
        const d = dayAt(this.layout, p.x, p.y);
        return d === null ? null : daysBetween(this.layout.first, d);
      },
      count: () => daysBetween(this.layout.first, this.layout.end) + 1,
      horizontalStep: 7,
      verticalStep: 1,
      apply: (i) => this.showSelection(i),
      startIndex: () => daysBetween(this.layout.first, this.layout.end),
    });
    this.draw();
  }

  update(chart: DrawnChart, ctx: ChartContext): void {
    this.chart = chart as HeatmapChart;
    this.ctx = ctx;
    this.draw();
    this.selection.refresh();
  }

  resize(_width: number, ctx: ChartContext): void {
    this.ctx = ctx;
    this.draw();
    this.selection.refresh();
  }

  /** Nothing to do: every colour is a CSS variable. */
  themeChanged(ctx: ChartContext): void {
    this.ctx = ctx;
  }

  destroy(): void {
    this.selection.destroy();
    this.root.remove();
  }

  private unitText(): string {
    return this.chart.unit ?? this.chart.valueName.replace(/_+/g, " ");
  }

  private readout(date: string): string {
    const v = this.values.has(date) ? this.values.get(date)! : null;
    const today = date === this.ctx.options.today ? " (today)" : "";
    return `${this.ctx.periodLabel(date, true)}${today}: ${valueText(v, this.unitText())}`;
  }

  private draw(): void {
    const doc = this.root.ownerDocument;
    const o = this.ctx.options;
    this.values = new Map(this.chart.days.map((d) => [d.date, d.value]));
    const withData = this.chart.days.filter((d) => d.value !== null).map((d) => d.date).sort();
    const lastData = withData[withData.length - 1] ?? null;
    const height = this.ctx.height > 0 ? this.ctx.height : 150;
    const l = layoutHeatmap(this.ctx.width, height, { from: o.from, to: o.to, today: o.today }, lastData);
    this.layout = l;
    const shownValues = [...this.values.entries()].filter(([d]) => d >= l.first && d <= l.end).map(([, v]) => v);
    this.buckets = heatBuckets(shownValues);

    const svg = doc.createElementNS(SVG, "svg");
    svg.setAttribute("width", String(l.width));
    svg.setAttribute("height", String(l.height));
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "exo-heat-svg");
    const text = (x: number, y: number, s: string, cls: string, anchor = "start"): void => {
      const t = doc.createElementNS(SVG, "text");
      t.setAttribute("x", String(x));
      t.setAttribute("y", String(y));
      t.setAttribute("class", `exo-heat-text ${cls}`);
      t.setAttribute("text-anchor", anchor);
      t.textContent = s;
      svg.append(t);
    };
    const rect = (x: number, y: number, size: number, cls: string): SVGRectElement => {
      const r = doc.createElementNS(SVG, "rect");
      r.setAttribute("x", String(x + 0.5));
      r.setAttribute("y", String(y + 0.5));
      r.setAttribute("width", String(Math.max(1, size - 1)));
      r.setAttribute("height", String(Math.max(1, size - 1)));
      r.setAttribute("rx", String(Math.min(2, size / 4)));
      r.setAttribute("class", cls);
      svg.append(r);
      return r;
    };

    for (const [row, name] of [[0, "Mon"], [2, "Wed"], [4, "Fri"]] as const)
      text(HEAT_LEFT - 6, HEAT_TOP + row * l.pitch + l.cell / 2, name, "exo-heat-weekday", "end");
    for (const m of monthLabels(l)) text(HEAT_LEFT + m.col * l.pitch, HEAT_TOP - 5, MONTHS[m.month]!, "exo-heat-month");

    this.cells = new Map();
    const n = daysBetween(l.first, l.end) + 1;
    for (let i = 0; i < n; i++) {
      const date = addDays(l.first, i);
      const { col, row } = cellOf(l, date);
      const v = this.values.has(date) ? this.values.get(date)! : null;
      let cls = "exo-heat-cell";
      if (v === null) cls += " exo-heat-none";
      else {
        const s = heatStep(v, this.buckets);
        cls += s === 0 ? " exo-heat-zero" : ` exo-heat-${s}`;
      }
      if (date === o.today) cls += " exo-heat-today";
      const r = rect(HEAT_LEFT + col * l.pitch, HEAT_TOP + row * l.pitch, l.cell + 1, cls);
      r.setAttribute("data-date", date);
      this.cells.set(date, r);
    }
    this.legend(l, rect, text);
    this.root.replaceChildren(svg);
    this.root.setAttribute("aria-label", this.ariaLabel(lastData));
  }

  private legend(
    l: HeatLayout,
    rect: (x: number, y: number, size: number, cls: string) => SVGRectElement,
    text: (x: number, y: number, s: string, cls: string, anchor?: string) => void,
  ): void {
    const y = l.height - HEAT_LEGEND + 8;
    const sw = Math.min(10, l.cell);
    const items: [string, string][] = [["exo-heat-none", "no data"], ["exo-heat-zero", "0"]];
    const labels = this.buckets?.labels;
    if (labels) labels.forEach((s, i) => items.push([`exo-heat-${i + 1}`, s]));
    const charW = 6.6; // estimate of a 12 px glyph; items that would not fit are left out
    let x = 0;
    for (const [cls, s] of items) {
      const w = sw + 4 + s.length * charW + 8;
      if (x + w > l.width) break;
      rect(x, y, sw + 1, `exo-heat-cell ${cls}`);
      text(x + sw + 4, y + sw / 2 + 1, s, "exo-heat-legend-text");
      x += w;
    }
    const unit = this.unitText();
    if (x + unit.length * charW <= l.width) text(x, y + sw / 2 + 1, unit, "exo-heat-legend-text");
  }

  private ariaLabel(lastData: string | null): string {
    const l = this.layout;
    const subject = this.ctx.options.title ?? humanLabel(this.chart.valueName);
    const span = `from ${this.ctx.periodLabel(l.first, true)} to ${this.ctx.periodLabel(l.end, true)}`;
    const latest = lastData && lastData >= l.first ? `; latest ${this.readout(lastData)}` : "; no values in this range";
    return `Calendar heatmap of ${subject} per day ${span}${latest}.`;
  }

  private showSelection(i: number | null): void {
    for (const r of this.root.querySelectorAll(".exo-heat-selected")) r.classList.remove("exo-heat-selected");
    if (i === null) return this.ctx.select(null);
    const date = addDays(this.layout.first, i);
    this.cells.get(date)?.classList.add("exo-heat-selected");
    this.ctx.select(this.readout(date));
  }
}

export const heatmapRenderer: ChartRenderer = {
  render(el: HTMLElement, chart: DrawnChart, ctx: ChartContext): ChartHandle {
    if (chart.kind !== "heatmap") throw new Error(`the heatmap renderer got a ${chart.kind} chart`);
    return new HeatmapHandle(el, chart, ctx);
  },
};
