// A hand-written SVG renderer for `bar`, `timeseries` and `pie` (OpenSpec change
// try-svg-chart-renderer), next to the ECharts one so that the two can be compared panel by panel.
// No dependency: elements are built with the DOM API, the geometry is in svg-geometry.ts.
//
// Both renderers read the same mapped structure through chart-option.ts: the series model (gaps
// filled, at most five series, the current period, the goal), the layout (margins, the y ticks and
// axis range, which x labels print, end labels or a legend), the pie slices and their layout, and
// the readout and accessible label. Only the drawing differs.
//
// Every mark and label carries a class; styles.css maps the classes to the `--exo-*` tokens (series
// through the same nested var() chain as ECharts' palette), so nothing here reads or writes a colour
// or a font. A theme or light/dark switch restyles the chart by itself; on `css-change` only the
// text is re-measured, and the chart is laid out again only when the measurements changed. Text is
// measured with a hidden span styled like the labels (its box, not its computed style).
//
// Selection works as for ECharts (interaction.ts): one transparent hit rectangle over the chart,
// `touch-action: pan-y`, the value under the pointer or finger in the footer line.

import type { HeatmapChart, SeriesChart } from "@exoglia/core";
import {
  barSizes,
  indexAt,
  layoutPie,
  layoutSeries,
  linePlan,
  meetsGoal,
  percent,
  pieAriaLabel,
  pieReadout,
  pieSlices,
  prepareSeries,
  seriesAriaLabel,
  seriesReadout,
  sliceAt,
  tickLabel,
  type PieLayout,
  type SeriesLayout,
  type SeriesModel,
  type Slice,
  type TextKit,
} from "./chart-option.ts";
import { estimateTextWidth, valueText } from "./chart-math.ts";
import { Selection } from "./interaction.ts";
import { bodyHeight, type ChartContext, type ChartHandle, type ChartRenderer, type DrawnChart } from "./renderers.ts";
import { arcPath, bandScale, barPath, linearScale, pointScale, polar, shares, tickText } from "./svg-geometry.ts";

const NS = "http://www.w3.org/2000/svg";
/** Tick size when nothing can be measured (headless); the panel's real size otherwise. */
const FALLBACK_FONT_SIZE = 12;
/** Bars are rounded this much at the data end (design decision 3). */
const BAR_RADIUS = 2;
/** Inner radius of the pie ring, as a share of the outer one. */
const RING_INNER = 0.58;
/** The selected slice moves out by this much (px), as in the ECharts pie. */
const SLICE_OFFSET = 6;
/** The stacked-bar form of a pie: bar height (px). */
const PIE_BAR_HEIGHT = 22;

/** The stacked-bar form of a pie (when the ring's labels do not fit). */
export type PieBarLayout = { kind: "pie-bar"; width: number; height: number; top: number; barHeight: number; ends: number[] };
export type SvgLayout = SeriesLayout | PieLayout | PieBarLayout;

type Model = { kind: "series"; m: SeriesModel } | { kind: "pie"; slices: Slice[]; valueName: string; title: string | null; unit: string | null };

/** Rendered text widths from a hidden span with the labels' class; estimates when there is no layout. */
class TextMeasure {
  fontSize = FALLBACK_FONT_SIZE;
  private measured = false;
  private readonly cache = new Map<string, number>();
  private readonly probe: HTMLElement;

  constructor(root: HTMLElement) {
    this.probe = root.ownerDocument.createElement("span");
    this.probe.className = "exo-svg-probe";
    this.probe.setAttribute("aria-hidden", "true");
    root.append(this.probe);
    this.reset();
  }

  /** Forget everything and read the label size again (after a theme or font change). */
  reset(): void {
    this.cache.clear();
    const h = this.box("0").height;
    this.measured = h > 0;
    this.fontSize = this.measured ? Math.round(h * 100) / 100 : FALLBACK_FONT_SIZE;
  }

  width(text: string): number {
    const hit = this.cache.get(text);
    if (hit !== undefined) return hit;
    let w = this.measured ? this.box(text).width : 0;
    w = w > 0 ? Math.ceil(w) : estimateTextWidth(text, this.fontSize);
    this.cache.set(text, w);
    return w;
  }

  /** Changes when a theme or font change would move labels. */
  signature(): string {
    return `${this.fontSize}|${this.width("0123456789")}|${this.width("Goal Nov Sep Other")}`;
  }

  private box(text: string): { width: number; height: number } {
    this.probe.textContent = text;
    try {
      const r = this.probe.getBoundingClientRect();
      return { width: r.width || 0, height: r.height || 0 };
    } catch {
      return { width: 0, height: 0 };
    }
  }
}

/** A small builder for SVG elements with attributes and classes (no presentation attributes). */
function el<K extends keyof SVGElementTagNameMap>(doc: Document, tag: K, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
  const e = doc.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, typeof v === "number" ? String(Math.round(v * 100) / 100) : v);
  parent?.append(e);
  return e;
}

/** Half-pixel aligned, so 1 px lines are sharp. */
const crisp = (v: number): number => Math.round(v) + 0.5;

/** Colour class of series `si` in a model: one series takes the accent, several the series tokens. */
function colourClass(m: SeriesModel, si: number): string {
  return m.series.length === 1 ? "exo-c-accent" : `exo-c-${(si % 8) + 1}`;
}

class SvgHandle implements ChartHandle {
  readonly root: HTMLElement;
  svg: SVGSVGElement | null = null;
  layout: SvgLayout | null = null;
  /** `ring` or `bar` for a pie (the stacked bar is the narrow fallback); `series` otherwise. */
  form: "series" | "ring" | "bar" = "series";
  model: Model;
  /** How many times the SVG was built (tests: a theme change must not rebuild it). */
  draws = 0;
  private ctx: ChartContext;
  private width: number;
  private height: number;
  private readonly measure: TextMeasure;
  private readonly selection: Selection;
  /** Layers for the selection decorations: behind the marks and in front of them. */
  private back: SVGGElement | null = null;
  private front: SVGGElement | null = null;

  constructor(el: HTMLElement, chart: SeriesChart, ctx: ChartContext) {
    this.ctx = ctx;
    const doc = el.ownerDocument;
    this.root = doc.createElement("div");
    this.root.className = "exo-chart exo-svg-chart";
    this.root.setAttribute("role", "img");
    this.root.tabIndex = 0;
    this.root.style.touchAction = "pan-y";
    el.append(this.root);
    this.width = ctx.width;
    this.height = bodyHeight(ctx);
    this.measure = new TextMeasure(this.root);
    this.model = this.modelOf(chart, ctx);
    this.selection = new Selection(this.root, {
      pick: (p) => this.pick(p.x, p.y),
      count: () => (this.model.kind === "pie" ? this.model.slices.length : this.model.m.labels.length),
      apply: (i) => this.showSelection(i),
      startIndex: () => (this.model.kind === "pie" ? 0 : this.latestIndex()),
    });
    this.draw();
  }

  update(chart: DrawnChart, ctx: ChartContext): void {
    this.ctx = ctx;
    this.model = this.modelOf(chart as SeriesChart, ctx);
    this.draw();
    this.selection.refresh();
  }

  resize(width: number, ctx: ChartContext): void {
    this.ctx = ctx;
    this.width = width;
    this.height = bodyHeight(ctx);
    this.draw();
    this.selection.refresh();
  }

  /** Colours follow the theme by themselves; labels are laid out again only if their size changed. */
  themeChanged(ctx: ChartContext): void {
    this.ctx = ctx;
    const before = this.measure.signature();
    this.measure.reset();
    if (this.measure.signature() === before) return;
    this.draw();
    this.selection.refresh();
  }

  destroy(): void {
    this.selection.destroy();
    this.root.remove();
    this.svg = null;
  }

  // -------------------------------------------------------------------------------------------

  private kit(): TextKit {
    return { period: (label, full) => this.ctx.periodLabel(label, full), width: (t) => this.measure.width(t) };
  }

  private modelOf(chart: SeriesChart, ctx: ChartContext): Model {
    if (chart.type === "pie") {
      return { kind: "pie", slices: pieSlices(chart), valueName: chart.series[0]?.name ?? chart.xName, title: ctx.options.title, unit: ctx.options.unit ?? chart.unit };
    }
    return { kind: "series", m: prepareSeries(chart, ctx.options) };
  }

  private latestIndex(): number {
    if (this.model.kind !== "series") return 0;
    const m = this.model.m;
    for (let i = m.labels.length - 1; i >= 0; i--) if (m.series.some((s) => s.values[i] !== null)) return i;
    return m.labels.length - 1;
  }

  private pick(x: number, y: number): number | null {
    const l = this.layout;
    if (!l) return null;
    if (l.kind === "series") return indexAt(l, x, y);
    if (l.kind === "pie") return sliceAt(l, x, y);
    if (y < 0 || y > l.height || l.ends.length === 0) return null;
    const f = Math.min(1, Math.max(0, x / l.width));
    const i = l.ends.findIndex((e) => f <= e);
    return i < 0 ? l.ends.length - 1 : i;
  }

  private draw(): void {
    const doc = this.root.ownerDocument;
    const svg = el(doc, "svg", { width: this.width, height: this.height, class: "exo-svg", "aria-hidden": "true" });
    this.back = el(doc, "g", { class: "exo-layer-back" }, svg);
    if (this.model.kind === "pie") this.drawPie(svg, this.model.slices);
    else this.drawSeries(svg, this.model.m);
    this.front = el(doc, "g", { class: "exo-layer-front" }, svg);
    el(doc, "rect", { class: "exo-hit", x: 0, y: 0, width: this.width, height: this.height }, svg);
    if (this.svg && this.svg.parentNode === this.root) this.root.replaceChild(svg, this.svg);
    else this.root.append(svg);
    this.svg = svg;
    this.draws++;
    const kit = this.kit();
    this.root.setAttribute(
      "aria-label",
      this.model.kind === "pie" ? pieAriaLabel(this.model.title, this.model.valueName, this.model.slices, this.model.unit) : seriesAriaLabel(this.model.m, kit),
    );
  }

  // ---- bar and timeseries --------------------------------------------------------------------

  private xOf(l: SeriesLayout): (i: number) => number {
    if (l.boundaryGap) {
      const b = bandScale(l.n, l.left, l.plotWidth);
      return (i) => b.center(i);
    }
    const p = pointScale(l.n, l.left, l.plotWidth);
    return (i) => p.x(i);
  }

  private drawSeries(svg: SVGSVGElement, m: SeriesModel): void {
    const doc = svg.ownerDocument;
    const kit = this.kit();
    const fs = this.measure.fontSize;
    const l = layoutSeries(m, { width: this.width, height: this.height }, fs, kit);
    this.layout = l;
    this.form = "series";
    const y = linearScale([l.ticks.min, l.ticks.max], [l.top + l.plotHeight, l.top]);
    const xOf = this.xOf(l);
    const right = l.left + l.plotWidth;
    const bottom = l.top + l.plotHeight;

    // Gridlines on every tick, one y axis of tick labels without a unit (rules 10, 11).
    const grid = el(doc, "g", { class: "exo-grid-layer" }, svg);
    for (const v of l.ticks.values) {
      const yy = crisp(y(v));
      el(doc, "line", { class: "exo-grid", x1: l.left, x2: right, y1: yy, y2: yy }, grid);
      el(doc, "text", { class: "exo-tick exo-tick-y", x: l.left - 8, y: y(v), "text-anchor": "end", "data-value": v }, grid).textContent = tickText(v);
    }
    const zeroY = crisp(y(Math.min(l.ticks.max, Math.max(l.ticks.min, 0))));
    el(doc, "line", { class: "exo-axis", x1: l.left, x2: right, y1: zeroY, y2: zeroY }, grid);

    // A few readable x labels, never rotated (rule 12); a line's end labels align with the plot edges.
    for (const i of l.shown) {
      let anchor = "middle";
      if (!l.boundaryGap && l.n > 1 && i === 0) anchor = "start";
      else if (!l.boundaryGap && l.n > 1 && i === l.n - 1) anchor = "end";
      el(doc, "text", { class: "exo-tick exo-tick-x", x: xOf(i), y: bottom + 8, "text-anchor": anchor, "data-i": i }, grid).textContent = tickLabel(m, kit, i);
    }

    const marks = el(doc, "g", { class: "exo-marks" }, svg);
    if (m.type === "bar") this.drawBars(marks, m, l, y);
    else this.drawLines(marks, m, l, y, xOf);

    if (m.goal !== null) this.drawGoal(svg, m.goal, l, y);
    if (l.legend) this.drawLegend(svg, m.series.map((s, si) => ({ name: s.name, cls: colourClass(m, si) })), this.height - this.legendRows(m) * (fs + 8));
  }

  private drawBars(g: SVGGElement, m: SeriesModel, l: SeriesLayout, y: (v: number) => number): void {
    const doc = g.ownerDocument;
    const { barWidth, gap } = barSizes(m, l);
    const k = m.series.length;
    const total = k * barWidth + (k - 1) * gap;
    const band = bandScale(l.n, l.left, l.plotWidth);
    const y0 = y(0);
    m.series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        if (v === null) return; // a period with no data is a gap (rule 16)
        const met = meetsGoal(m, v);
        let cls = `exo-bar ${met === false ? "exo-c-neutral" : colourClass(m, si)}`;
        if (met) cls += " exo-bar--met";
        if (i === m.current) cls += " exo-bar--current";
        const x = band.center(i) - total / 2 + si * (barWidth + gap);
        el(doc, "path", { class: cls, d: barPath(x, barWidth, y0, y(v), BAR_RADIUS), "data-i": i, "data-s": si, "data-value": v }, g);
      });
    });
  }

  private drawLines(g: SVGGElement, m: SeriesModel, l: SeriesLayout, y: (v: number) => number, xOf: (i: number) => number): void {
    const doc = g.ownerDocument;
    const n = m.labels.length;
    const f = (v: number): string => String(Math.round(v * 100) / 100);
    m.series.forEach((s, si) => {
      const cls = colourClass(m, si);
      const plan = linePlan(m, s.values, null);
      // One path per series, broken where a period has no data (a daily line joins across missing
      // days, rule 16); the segment into the current period is its own, lighter path (rule 13).
      let d = "";
      let pen = false;
      const stop = plan.ghostFrom >= 0 ? n - 1 : n;
      for (let i = 0; i < stop; i++) {
        const v = s.values[i] ?? null;
        if (v === null) {
          if (!m.connect) pen = false;
          continue;
        }
        d += `${pen ? "L" : "M"}${f(xOf(i))},${f(y(v))}`;
        pen = true;
      }
      el(doc, "path", { class: `exo-line ${cls}`, d, "data-s": si }, g);
      if (plan.ghostFrom >= 0) {
        const a = plan.ghostFrom;
        const d2 = `M${f(xOf(a))},${f(y(s.values[a]!))}L${f(xOf(n - 1))},${f(y(s.values[n - 1]!))}`;
        el(doc, "path", { class: `exo-line exo-line--current ${cls}`, d: d2, "data-s": si }, g);
      }
      for (let i = 0; i < n; i++) {
        const dot = plan.dot(i);
        const v = s.values[i];
        if (!dot || v === null || v === undefined) continue;
        let c = `exo-dot ${cls}`;
        if (dot.thin) c += " exo-dot--thin";
        if (dot.hollow) c += " exo-dot--current";
        el(doc, "circle", { class: c, cx: xOf(i), cy: y(v), r: dot.size / 2, "data-i": i, "data-s": si, "data-value": v }, g);
      }
      if (l.endLabels && plan.last >= 0) {
        const v = s.values[plan.last]!;
        el(doc, "text", { class: "exo-label exo-end-label", x: xOf(plan.last) + 3.5 + 6, y: y(v), "text-anchor": "start", "data-s": si }, g).textContent = s.name;
      }
    });
  }

  /** One thin line with its value on a plate of the background at the right end (rule 14). */
  private drawGoal(svg: SVGSVGElement, goal: number, l: SeriesLayout, y: (v: number) => number): void {
    const doc = svg.ownerDocument;
    const fs = this.measure.fontSize;
    const g = el(doc, "g", { class: "exo-goal-layer", "data-value": goal }, svg);
    const gy = crisp(y(goal));
    const right = l.left + l.plotWidth;
    el(doc, "line", { class: "exo-goal-line", x1: l.left, x2: right, y1: gy, y2: gy }, g);
    const text = `Goal ${valueText(goal, null)}`;
    const w = this.measure.width(text);
    const ph = fs + 2;
    const py = gy - 3 - ph;
    el(doc, "rect", { class: "exo-goal-plate", x: right - w - 6, y: py, width: w + 6, height: ph, rx: 2 }, g);
    el(doc, "text", { class: "exo-label exo-goal-label", x: right - 3, y: py + ph / 2, "text-anchor": "end" }, g).textContent = text;
  }

  private legendRows(m: SeriesModel): number {
    const l = this.layout;
    if (!l || l.kind !== "series" || !l.legend) return 0;
    return Math.max(1, Math.round((l.bottom - (this.measure.fontSize + 10)) / (this.measure.fontSize + 8)));
  }

  /** Swatch and name per item, wrapping like the layout's row count; `top` is the first row's top. */
  private drawLegend(svg: SVGSVGElement, items: { name: string; cls: string; share?: string }[], top: number, rowHeight = this.measure.fontSize + 8): void {
    const doc = svg.ownerDocument;
    const g = el(doc, "g", { class: "exo-legend" }, svg);
    let x = 0;
    let row = 0;
    for (const it of items) {
      const tw = this.measure.width(it.share === undefined ? it.name : `${it.name} ${it.share}`);
      const w = 10 + 5 + tw + 14;
      if (x > 0 && x + w > this.width) {
        row++;
        x = 0;
      }
      const yc = top + row * rowHeight + rowHeight / 2;
      el(doc, "rect", { class: `exo-swatch ${it.cls}`, x, y: yc - 5, width: 10, height: 10, rx: 2 }, g);
      const t = el(doc, "text", { class: "exo-legend-text", x: x + 15, y: yc, "text-anchor": "start" }, g);
      t.textContent = it.name;
      if (it.share !== undefined) el(doc, "tspan", { class: "exo-slice-share", dx: 4 }, t).textContent = it.share;
      x += w;
    }
  }

  // ---- pie -----------------------------------------------------------------------------------

  private drawPie(svg: SVGSVGElement, slices: Slice[]): void {
    const fs = this.measure.fontSize;
    const size = { width: this.width, height: this.height };
    const ring = layoutPie(slices, size, fs);
    if (this.ringFits(slices, ring)) {
      this.layout = ring;
      this.form = "ring";
      this.drawRing(svg, slices, ring);
    } else {
      this.form = "bar";
      this.drawPieBar(svg, slices);
    }
  }

  private lineHeight(): number {
    return Math.round(this.measure.fontSize * 1.25);
  }

  /** The ring with direct labels fits when each label fits beside it and each side's labels fit in the height. */
  private ringFits(slices: Slice[], l: PieLayout): boolean {
    if (slices.length === 0) return true;
    const total = slices.reduce((a, x) => a + x.value, 0) || 1;
    const space = l.width / 2 - l.r - 22;
    const widest = Math.max(...slices.map((x) => Math.max(this.measure.width(x.name), this.measure.width(percent(x.value, total)))));
    if (widest > space) return false;
    const mids = shares(slices.map((x) => x.value)).map((s) => (s.start + s.end) / 2);
    const rightCount = mids.filter((a) => a < 0.5).length;
    const most = Math.max(rightCount, mids.length - rightCount);
    return most * (2 * this.lineHeight() + 2) <= l.height;
  }

  private sliceClass(x: Slice, i: number): string {
    return x.other > 0 ? "exo-c-neutral" : `exo-c-${(i % 8) + 1}`;
  }

  private drawRing(svg: SVGSVGElement, slices: Slice[], l: PieLayout): void {
    const doc = svg.ownerDocument;
    const total = slices.reduce((a, x) => a + x.value, 0) || 1;
    const sh = shares(slices.map((x) => x.value));
    const g = el(doc, "g", { class: "exo-marks" }, svg);
    const r1 = l.r;
    const r0 = l.r * RING_INNER;
    slices.forEach((x, i) => {
      const s = sh[i]!;
      el(doc, "path", { class: `exo-slice ${this.sliceClass(x, i)}`, d: arcPath(l.cx, l.cy, r0, r1, s.start, s.end), "data-i": i, "data-value": x.value, "data-share": s.share }, g);
    });

    // Direct labels outside the ring at the end of leader lines, pushed apart per side.
    const lh = this.lineHeight();
    const block = 2 * lh + 2;
    type Lab = { i: number; side: 1 | -1; p0: { x: number; y: number }; p1: { x: number; y: number }; y: number };
    const labs: Lab[] = slices.map((_, i) => {
      const s = sh[i]!;
      const mid = (s.start + s.end) / 2;
      const p0 = polar(l.cx, l.cy, r1, mid);
      const p1 = polar(l.cx, l.cy, r1 + 10, mid);
      return { i, side: mid < 0.5 ? 1 : -1, p0, p1, y: p1.y };
    });
    for (const side of [1, -1] as const) {
      const list = labs.filter((a) => a.side === side).sort((a, b) => a.y - b.y);
      for (let k = 0; k < list.length; k++) {
        const lo = k === 0 ? block / 2 : list[k - 1]!.y + block;
        list[k]!.y = Math.max(list[k]!.y, lo);
      }
      const over = list.length ? list[list.length - 1]!.y + block / 2 - l.height : 0;
      if (over > 0) for (const a of list) a.y -= over;
      for (let k = 0; k < list.length; k++) if (list[k]!.y < block / 2) list[k]!.y = block / 2;
    }
    const tg = el(doc, "g", { class: "exo-pie-labels" }, svg);
    for (const a of labs) {
      const x = slices[a.i]!;
      // Labels stand in a column clear of the ring on each side (as ECharts aligns them to the
      // leader lines), so a label pushed up or down never covers a slice.
      const p2 = { x: l.cx + a.side * (r1 + 18), y: a.y };
      el(doc, "polyline", { class: "exo-leader", points: `${a.p0.x},${a.p0.y} ${a.p1.x},${a.p1.y} ${p2.x},${p2.y}`, "data-i": a.i }, tg);
      const anchor = a.side === 1 ? "start" : "end";
      const tx = p2.x + a.side * 4;
      el(doc, "text", { class: "exo-label exo-slice-name", x: tx, y: a.y - lh / 2, "text-anchor": anchor, "data-i": a.i }, tg).textContent = x.name;
      el(doc, "text", { class: "exo-label exo-slice-share", x: tx, y: a.y + lh / 2, "text-anchor": anchor, "data-i": a.i }, tg).textContent = percent(x.value, total);
    }
  }

  /** The narrow form: one stacked horizontal bar and a legend of names and shares under it. */
  private drawPieBar(svg: SVGSVGElement, slices: Slice[]): void {
    const doc = svg.ownerDocument;
    const total = slices.reduce((a, x) => a + x.value, 0) || 1;
    const sh = shares(slices.map((x) => x.value));
    const top = 4;
    this.layout = { kind: "pie-bar", width: this.width, height: this.height, top, barHeight: PIE_BAR_HEIGHT, ends: sh.map((s) => s.end) };
    const g = el(doc, "g", { class: "exo-marks" }, svg);
    slices.forEach((x, i) => {
      const s = sh[i]!;
      el(doc, "rect", { class: `exo-slice exo-slice--bar ${this.sliceClass(x, i)}`, x: s.start * this.width, y: top, width: Math.max(1, s.share * this.width), height: PIE_BAR_HEIGHT, rx: 2, "data-i": i, "data-value": x.value, "data-share": s.share }, g);
    });
    this.drawLegend(
      svg,
      slices.map((x, i) => ({ name: x.name, share: percent(x.value, total), cls: this.sliceClass(x, i) })),
      top + PIE_BAR_HEIGHT + 10,
      this.lineHeight() + 6,
    );
  }

  // ---- selection (rules 24, 25) ----------------------------------------------------------------

  private showSelection(i: number | null): void {
    this.decorate(i);
    if (i === null) return this.ctx.select(null);
    if (this.model.kind === "pie") return this.ctx.select(pieReadout(this.model.slices, i, this.model.unit));
    this.ctx.select(seriesReadout(this.model.m, i, this.kit()));
  }

  /** The selected period's band or guide line and dots, the other marks receding; null clears. */
  private decorate(i: number | null): void {
    const svg = this.svg;
    const l = this.layout;
    if (!svg || !l) return;
    const doc = svg.ownerDocument;
    this.back?.replaceChildren();
    this.front?.replaceChildren();
    for (const e of svg.querySelectorAll(".exo-dim")) e.classList.remove("exo-dim");
    for (const e of svg.querySelectorAll("[transform]")) e.removeAttribute("transform");
    if (i === null) return;
    for (const e of svg.querySelectorAll(".exo-bar, .exo-slice")) if (e.getAttribute("data-i") !== String(i)) e.classList.add("exo-dim");

    if (l.kind === "series" && this.model.kind === "series") {
      const m = this.model.m;
      if (m.type === "bar") {
        const b = bandScale(l.n, l.left, l.plotWidth);
        el(doc, "rect", { class: "exo-band", x: b.start(i), y: l.top, width: b.band, height: l.plotHeight }, this.back!);
        return;
      }
      const x = this.xOf(l)(i);
      const gx = crisp(x);
      el(doc, "line", { class: "exo-guide", x1: gx, x2: gx, y1: l.top, y2: l.top + l.plotHeight }, this.back!);
      const y = linearScale([l.ticks.min, l.ticks.max], [l.top + l.plotHeight, l.top]);
      m.series.forEach((s, si) => {
        const v = s.values[i];
        if (v === null || v === undefined) return;
        const c = `exo-dot exo-dot--selected ${colourClass(m, si)}${i === m.current ? " exo-dot--current" : ""}`;
        el(doc, "circle", { class: c, cx: x, cy: y(v), r: 4.5, "data-i": i, "data-s": si }, this.front!);
      });
      return;
    }
    if (l.kind === "pie") {
      const prev = i === 0 ? 0 : l.ends[i - 1]!;
      const mid = (prev + l.ends[i]!) / 2;
      const p = polar(0, 0, SLICE_OFFSET, mid);
      svg.querySelector(`.exo-slice[data-i="${i}"]`)?.setAttribute("transform", `translate(${Math.round(p.x * 100) / 100},${Math.round(p.y * 100) / 100})`);
    }
  }
}

/** Draws `bar`, `timeseries` and `pie` (core's SeriesChart) as hand-written SVG. */
export const svgRenderer: ChartRenderer = {
  render(el: HTMLElement, chart: DrawnChart, ctx: ChartContext): ChartHandle {
    if (chart.kind !== "series") throw new Error(`the ${ctx.options.type} renderer got a ${(chart as HeatmapChart).kind} chart`);
    return new SvgHandle(el, chart, ctx);
  },
};
