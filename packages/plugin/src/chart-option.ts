// Builds the ECharts option for `bar`, `timeseries` and `pie` from core's mapped chart (pure: no
// DOM, no ECharts import), together with the geometry the pointer needs and the text of the
// readout and the accessible label. Rules 10-17 of design decision 10 are decided here:
//
//   10  bars from zero; at most five round y ticks; 1 px solid gridlines (theme); one y axis
//   11  no unit on ticks: the unit goes in the readout and the label
//   12  readable period labels on a few ticks, never ISO weeks, never rotated
//   13  the current, incomplete period lighter
//   14  one thin labelled goal line; bars that meet it in the accent, the others neutral
//   15  direct end labels for lines where they fit, a legend otherwise; at most five series
//   16  zero drawn as zero; a period with no data a gap
//   17  no animation

import type { ChartLabel, SeriesChart } from "@exoglia/core";
import { fillPeriods, niceTicks, thinLabels, tickText, valueText, type Ticks } from "./chart-math.ts";
import { humanLabel } from "./format.ts";
import type { ChartOptions } from "./renderers.ts";
import type { Palette } from "./theme.ts";

/** Most series a line or bar chart draws (rule 15). */
export const MAX_SERIES = 5;
/** Most pie slices before the rest fold into "Other" (rule 29's pie stays available). */
export const MAX_SLICES = 5;
/** Opacity of the current, incomplete period (rule 13). */
export const CURRENT_OPACITY = 0.45;
/** Bars are at most this wide (px). */
export const MAX_BAR = 24;

export type Size = { width: number; height: number };

/** Text helpers the option needs from the panel (period names) and the screen (text widths). */
export type TextKit = {
  /** Tick label of a period ("Nov 16"); `full` for the readout ("Nov 16-22"). */
  period(label: ChartLabel, full?: boolean): string;
  /** Rendered width of `text` in px at the chart's font. */
  width(text: string): number;
};

// ---- Series model --------------------------------------------------------------------------

export type SeriesModel = {
  type: "bar" | "timeseries";
  labels: ChartLabel[];
  series: { name: string; values: (number | null)[] }[];
  /** Series that were not drawn (rule 15: at most five). */
  hidden: number;
  /** Index of the current, incomplete period, or -1. */
  current: number;
  goal: number | null;
  unit: string | null;
  title: string | null;
  hasPeriod: boolean;
  /**
   * Daily lines join consecutive measurements across days without one (weigh-ins are not daily),
   * with a dot on every real measurement; weekly and monthly lines and all bars keep their gaps.
   */
  connect: boolean;
};

/** Gaps filled in, at most five series (the ones with the most data, in their original order). */
export function prepareSeries(chart: SeriesChart, o: ChartOptions): SeriesModel {
  const filled = fillPeriods(chart.labels, chart.series, o.period, { from: o.from, to: o.to, today: o.today });
  let series = filled.series;
  let hidden = 0;
  if (series.length > MAX_SERIES) {
    const weight = (s: { values: (number | null)[] }): [number, number] => [
      s.values.filter((v) => v !== null).length,
      s.values.reduce<number>((a, v) => a + Math.abs(v ?? 0), 0),
    ];
    const keep = new Set(
      series
        .map((s, i) => ({ i, w: weight(s) }))
        .sort((a, b) => b.w[0] - a.w[0] || b.w[1] - a.w[1] || a.i - b.i)
        .slice(0, MAX_SERIES)
        .map((x) => x.i),
    );
    hidden = series.length - MAX_SERIES;
    series = series.filter((_, i) => keep.has(i));
  }
  const cur = o.period ? currentOf(filled.labels, o) : -1;
  return {
    type: chart.type === "timeseries" ? "timeseries" : "bar",
    labels: filled.labels,
    series,
    hidden,
    current: cur,
    goal: o.goal ?? chart.goal,
    unit: o.unit ?? chart.unit,
    title: o.title,
    hasPeriod: o.period !== null && filled.labels.every((l) => typeof l === "string"),
    connect: chart.type === "timeseries" && o.period === "day",
  };
}

function currentOf(labels: readonly ChartLabel[], o: ChartOptions): number {
  if (o.currentLabel !== null) {
    const i = labels.indexOf(o.currentLabel);
    if (i >= 0) return i;
  }
  return -1;
}

// ---- Layout --------------------------------------------------------------------------------

export type SeriesLayout = {
  kind: "series";
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  plotWidth: number;
  plotHeight: number;
  n: number;
  /** Bars sit in bands; a line's points sit on the band edges. */
  boundaryGap: boolean;
  ticks: Ticks;
  /** Indices of the x labels that are printed. */
  shown: number[];
  legend: boolean;
  endLabels: boolean;
};

export type PieLayout = {
  kind: "pie";
  width: number;
  height: number;
  cx: number;
  cy: number;
  r: number;
  /** Cumulative end fraction of each slice, clockwise from 12 o'clock. */
  ends: number[];
};

export type Layout = SeriesLayout | PieLayout;

/** The category index under x (px from the chart's left edge); null outside the plot. */
export function indexAt(l: SeriesLayout, x: number, y?: number): number | null {
  if (l.n === 0) return null;
  if (x < l.left - 8 || x > l.width - l.right + 8) return null;
  if (y !== undefined && (y < 0 || y > l.height)) return null;
  const px = Math.min(l.plotWidth, Math.max(0, x - l.left));
  if (l.boundaryGap) return Math.min(l.n - 1, Math.floor(px / (l.plotWidth / l.n)));
  if (l.n === 1) return 0;
  return Math.min(l.n - 1, Math.max(0, Math.round(px / (l.plotWidth / (l.n - 1)))));
}

/** The pie slice under (x, y), or null outside the pie. */
export function sliceAt(l: PieLayout, x: number, y: number): number | null {
  const dx = x - l.cx;
  const dy = y - l.cy;
  if (Math.hypot(dx, dy) > l.r + 8 || l.ends.length === 0) return null;
  let a = Math.atan2(dx, -dy) / (2 * Math.PI);
  if (a < 0) a += 1;
  const i = l.ends.findIndex((e) => a <= e);
  return i < 0 ? l.ends.length - 1 : i;
}

/** The pixel y of a value. */
export function yOf(l: SeriesLayout, v: number): number {
  const span = l.ticks.max - l.ticks.min || 1;
  return l.top + l.plotHeight * (1 - (v - l.ticks.min) / span);
}

function lastIndex(values: readonly (number | null)[]): number {
  for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return i;
  return -1;
}

/** The x tick text of category `i`: a period name ("Nov 16"), else the label shortened to 14 characters. */
export function tickLabel(m: SeriesModel, kit: TextKit, i: number): string {
  const l = m.labels[i] ?? null;
  if (m.hasPeriod) return kit.period(l);
  const s = l === null ? "—" : String(l);
  return s.length > 14 ? `${s.slice(0, 13)}…` : s;
}

/** Plans the plot: margins from the measured labels, ticks, which x labels print, legend or end labels. */
export function layoutSeries(m: SeriesModel, size: Size, fontSize: number, kit: TextKit): SeriesLayout {
  const n = m.labels.length;
  const isBar = m.type === "bar";
  const all = m.series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  if (m.goal !== null) all.push(m.goal);
  const ticks = niceTicks(all.length ? Math.min(...all) : 0, all.length ? Math.max(...all) : 0, { zero: isBar, maxTicks: 5 });
  const left = Math.max(...ticks.values.map((v) => kit.width(tickText(v)))) + 8;
  const top = Math.ceil(fontSize * (m.goal !== null ? 1.2 : 0.6)) + 4;
  const xLabelRow = fontSize + 10;
  const multi = m.series.length > 1;
  const boundaryGap = isBar || n === 1;

  // End labels (lines with several series) when they fit; else a legend (rule 15).
  let endLabels = false;
  let endWidth = 0;
  const names = m.series.map((s) => s.name);
  if (multi && !isBar && size.width >= 300) {
    endWidth = Math.max(...names.map((s) => kit.width(s)));
    if (endWidth <= size.width * 0.28) endLabels = true;
  }
  const legendRows = multi && !endLabels ? legendRowCount(names, size.width, fontSize, kit) : 0;
  const bottom = xLabelRow + legendRows * (fontSize + 8);
  const labelTexts = Array.from({ length: n }, (_, i) => tickLabel(m, kit, i));
  const labelWidth = Math.max(0, ...labelTexts.map((t) => kit.width(t)));
  let right = endLabels ? endWidth + 14 : 8;
  if (isBar && n > 0) right = Math.max(right, Math.ceil(kit.width(labelTexts[n - 1]!) / 2 - (size.width - left) / n / 2) + 2);
  const plotWidth = Math.max(10, size.width - left - right);
  const plotHeight = Math.max(10, size.height - top - bottom);
  const shown = thinLabels(n, plotWidth, labelWidth);
  const layout: SeriesLayout = { kind: "series", width: size.width, height: size.height, left, right, top, bottom, plotWidth, plotHeight, n, boundaryGap, ticks, shown, legend: legendRows > 0, endLabels };

  if (endLabels) {
    // Collision check on the end points' heights: fall back to the legend when two are too close.
    const ys = m.series
      .map((s) => {
        const i = lastIndex(s.values);
        return i < 0 ? null : yOf(layout, s.values[i]!);
      })
      .filter((y): y is number => y !== null)
      .sort((a, b) => a - b);
    const tooClose = ys.some((y, i) => i > 0 && y - ys[i - 1]! < fontSize + 2);
    if (tooClose) {
      const rows = legendRowCount(names, size.width, fontSize, kit);
      return layoutWith(layout, { endLabels: false, legend: true, right: 8, bottom: xLabelRow + rows * (fontSize + 8) }, labelWidth);
    }
  }
  return layout;
}

function layoutWith(l: SeriesLayout, patch: Partial<SeriesLayout>, labelWidth: number): SeriesLayout {
  const next = { ...l, ...patch };
  next.plotWidth = Math.max(10, next.width - next.left - next.right);
  next.plotHeight = Math.max(10, next.height - next.top - next.bottom);
  next.shown = thinLabels(next.n, next.plotWidth, labelWidth);
  return next;
}

function legendRowCount(names: string[], width: number, fontSize: number, kit: TextKit): number {
  let rows = 1;
  let x = 0;
  for (const name of names) {
    const w = 10 + 5 + kit.width(name) + 14;
    if (x > 0 && x + w > width) {
      rows++;
      x = 0;
    }
    x += w;
  }
  return Math.min(rows, 3);
}

// ---- Marks shared by both renderers -------------------------------------------------------

/** Bar width and the gap between grouped bars (px), shared by both renderers. */
export function barSizes(m: SeriesModel, l: SeriesLayout): { barWidth: number; gap: number } {
  const k = m.series.length;
  const band = l.plotWidth / Math.max(1, l.n);
  const gap = k > 1 ? 2 : 0;
  return { barWidth: Math.max(2, Math.min(MAX_BAR, k === 1 ? band * 0.62 : (band * 0.72 - gap * (k - 1)) / k)), gap };
}

/** Rule 14: with one series and a goal, bars that meet it take the accent (null: no goal colouring). */
export function meetsGoal(m: SeriesModel, v: number): boolean | null {
  return m.series.length === 1 && m.goal !== null ? v >= m.goal : null;
}

/** Where a line's lighter last segment starts and which points get a dot of what size (px across). */
export type LinePlan = {
  /** Rule 13: the segment from this index into the current, last period is lighter; -1 for none. */
  ghostFrom: number;
  /** Index of the last value, which gets the end dot and the end label; -1 for none. */
  last: number;
  dot(i: number): { size: number; thin: boolean; hollow: boolean } | null;
};

/**
 * The marks of one line (shared by both renderers): the segment into the current period starts at
 * the previous point (the previous measurement when a daily line joins across missing days); a dot
 * marks the selected point, the end, an isolated point, and every measurement of a daily line.
 */
export function linePlan(m: SeriesModel, values: readonly (number | null)[], selected: number | null): LinePlan {
  const n = m.labels.length;
  let prev = n - 2;
  if (m.connect) while (prev >= 0 && values[prev] === null) prev--;
  const ghost = m.current === n - 1 && n >= 2 && prev >= 0 && values[n - 1] !== null && values[prev] !== null;
  const last = lastIndex(values);
  return {
    ghostFrom: ghost ? prev : -1,
    last,
    dot(i) {
      if (values[i] === null || values[i] === undefined) return null;
      const isolated = (i === 0 || values[i - 1] === null) && (i === n - 1 || values[i + 1] === null);
      const isSel = selected === i;
      const isEnd = i === last;
      if (!(isSel || isEnd || isolated || m.connect)) return null;
      return { size: isSel ? 9 : isEnd ? 7 : m.connect ? 4 : 5, thin: m.connect && !isSel && !isEnd, hollow: i === m.current };
    },
  };
}

// ---- Option --------------------------------------------------------------------------------

type Obj = Record<string, unknown>;

/** Series colour by position (rule 7): one series takes the accent, several the series tokens. */
function seriesColour(m: SeriesModel, p: Palette, i: number): string {
  return m.series.length === 1 ? p.accent : (p.series[i] ?? p.muted);
}

/** The ECharts option for a bar or line chart, with `selected` emphasised (or null). */
export function seriesOption(m: SeriesModel, l: SeriesLayout, p: Palette, selected: number | null, kit: TextKit): Obj {
  const isBar = m.type === "bar";
  const n = m.labels.length;
  const shown = new Set(l.shown);
  const texts = Array.from({ length: n }, (_, i) => tickLabel(m, kit, i));
  const series: Obj[] = isBar ? barSeries(m, l, p, selected) : lineSeries(m, l, p, selected);
  if (m.goal !== null && series.length > 0) series[0]!.markLine = goalLine(m.goal, p);
  return {
    animation: false,
    grid: { left: l.left, right: l.right, top: l.top, bottom: l.bottom, outerBoundsMode: "none" },
    xAxis: {
      type: "category",
      data: m.labels.map((_, i) => String(i)),
      boundaryGap: l.boundaryGap,
      axisLabel: {
        interval: (i: number) => shown.has(i),
        formatter: (_v: string, i: number) => texts[i] ?? "",
        rotate: 0,
        hideOverlap: false,
        margin: 8,
        ...(l.boundaryGap ? {} : { alignMinLabel: "left", alignMaxLabel: "right" }),
      },
      axisPointer: {
        show: true,
        triggerOn: "none",
        triggerTooltip: false,
        type: isBar ? "shadow" : "line",
        value: selected ?? 0,
        status: selected === null ? "hide" : "show",
        snap: true,
        label: { show: false },
        lineStyle: { color: p.faint, width: 1, type: "solid" },
        shadowStyle: { color: p.selection, opacity: 1 },
        z: 0,
      },
    },
    yAxis: {
      type: "value",
      min: l.ticks.min,
      max: l.ticks.max,
      interval: l.ticks.step,
      axisLabel: { formatter: (v: number) => tickText(v) },
    },
    legend: l.legend
      ? {
          show: true,
          bottom: 0,
          left: 0,
          icon: "roundRect",
          itemWidth: 10,
          itemHeight: 10,
          itemGap: 14,
          selectedMode: false,
          data: m.series.map((s) => s.name),
        }
      : { show: false },
    series,
  };
}

function goalLine(goal: number, p: Palette): Obj {
  return {
    silent: true,
    symbol: "none",
    animation: false,
    lineStyle: { color: p.muted, width: 1, type: "solid" },
    // On a plate of the background: the label stays readable where a bar runs through it.
    label: { show: true, position: "insideEndTop", formatter: `Goal ${valueText(goal, null)}`, color: p.muted, distance: 3, backgroundColor: p.background, padding: [1, 3], borderRadius: 2 },
    emphasis: { disabled: true },
    data: [{ yAxis: goal }],
  };
}

function barSeries(m: SeriesModel, l: SeriesLayout, p: Palette, selected: number | null): Obj[] {
  const { barWidth, gap } = barSizes(m, l);
  const radius = Math.min(4, barWidth / 2);
  const byGoal = m.series.length === 1 && m.goal !== null;
  return m.series.map((s, si) => ({
    type: "bar",
    id: `s${si}`,
    name: s.name,
    silent: true,
    barWidth,
    barGap: `${((gap / barWidth) * 100).toFixed(2)}%`,
    barMinHeight: 2, // a zero stays visible as a stub; a gap ('-') draws nothing (rule 16)
    emphasis: { disabled: true },
    data: s.values.map((v, i) => {
      if (v === null) return "-";
      const colour = byGoal ? (v >= m.goal! ? p.accent : p.neutral) : seriesColour(m, p, si);
      const style: Obj = { color: colour, borderRadius: v >= 0 ? [radius, radius, 0, 0] : [0, 0, radius, radius] };
      if (i === m.current) style.opacity = CURRENT_OPACITY;
      if (selected !== null && i !== selected) style.opacity = (i === m.current ? CURRENT_OPACITY : 1) * 0.55;
      return { value: v, itemStyle: style };
    }),
  }));
}

function lineSeries(m: SeriesModel, l: SeriesLayout, p: Palette, selected: number | null): Obj[] {
  const out: Obj[] = [];
  const n = m.labels.length;
  m.series.forEach((s, si) => {
    const colour = seriesColour(m, p, si);
    const values = s.values;
    const plan = linePlan(m, values, selected);
    const prev = plan.ghostFrom;
    const ghost = prev >= 0;
    const last = plan.last;
    const dot = (i: number, v: number, inGhost: boolean): Obj => {
      const item: Obj = { value: v };
      const d = plan.dot(i);
      if (d) {
        item.symbol = "circle";
        item.symbolSize = d.size;
        item.itemStyle = {
          color: d.hollow ? p.background : colour,
          borderColor: d.hollow ? colour : p.background,
          borderWidth: d.thin ? 1 : 2,
          opacity: 1,
        };
      }
      const isEnd = i === last;
      if (isEnd && l.endLabels) {
        item.label = { show: true, position: "right", distance: 6, formatter: s.name, color: p.muted };
      }
      if (inGhost) item.itemStyle = { ...(item.itemStyle as Obj | undefined), opacity: 1 };
      return item;
    };
    const base = {
      type: "line",
      name: s.name,
      silent: true,
      symbol: "none",
      showSymbol: true,
      showAllSymbol: true,
      connectNulls: m.connect,
      emphasis: { disabled: true },
      lineStyle: { color: colour, width: 2, cap: "round", join: "round" },
      itemStyle: { color: colour },
    };
    out.push({
      ...base,
      id: `s${si}`,
      data: values.map((v, i) => (v === null || (ghost && i === n - 1) ? "-" : dot(i, v, false))),
    });
    if (ghost) {
      out.push({
        ...base,
        id: `s${si}-current`,
        lineStyle: { ...base.lineStyle, opacity: CURRENT_OPACITY },
        data: values.map((v, i) => (i < prev || v === null || (i > prev && i < n - 1) ? "-" : i === prev ? { value: v, symbol: "none" } : dot(i, v, true))),
      });
    }
  });
  return out;
}

// ---- Pie -----------------------------------------------------------------------------------

export type Slice = { name: string; value: number; other: number };

/** Positive values, largest first; past five slices the rest fold into "Other". */
export function pieSlices(chart: SeriesChart): Slice[] {
  const s = chart.series[0];
  if (!s) return [];
  const items = chart.labels
    .map((l, i) => ({ name: l === null ? "—" : String(l), value: s.values[i] ?? null }))
    .filter((x): x is { name: string; value: number } => x.value !== null && x.value > 0)
    .sort((a, b) => b.value - a.value);
  if (items.length <= MAX_SLICES + 1) return items.map((x) => ({ ...x, other: 0 }));
  const head = items.slice(0, MAX_SLICES).map((x) => ({ ...x, other: 0 }));
  const rest = items.slice(MAX_SLICES);
  return [...head, { name: "Other", value: rest.reduce((a, x) => a + x.value, 0), other: rest.length }];
}

export function layoutPie(slices: Slice[], size: Size, fontSize: number): PieLayout {
  const total = slices.reduce((a, x) => a + x.value, 0) || 1;
  let acc = 0;
  const ends = slices.map((x) => (acc += x.value / total));
  const r = Math.max(20, Math.min(size.height / 2 - fontSize, size.width * 0.2));
  return { kind: "pie", width: size.width, height: size.height, cx: size.width / 2, cy: size.height / 2, r, ends };
}

export function pieOption(slices: Slice[], l: PieLayout, p: Palette, selected: number | null): Obj {
  const total = slices.reduce((a, x) => a + x.value, 0) || 1;
  const labelWidth = Math.max(48, l.width / 2 - l.r - 22);
  return {
    animation: false,
    series: [
      {
        type: "pie",
        silent: true,
        center: [l.cx, l.cy],
        radius: [0, l.r],
        startAngle: 90,
        clockwise: true,
        avoidLabelOverlap: true,
        selectedMode: "single",
        selectedOffset: 6,
        emphasis: { disabled: true },
        itemStyle: { borderColor: p.background, borderWidth: 2 },
        // Labels sit outside the pie at the ends of their leader lines, pushed apart vertically
        // when they would collide, so none covers a slice or another label.
        label: {
          show: true,
          position: "outer",
          alignTo: "labelLine",
          edgeDistance: 6,
          bleedMargin: 4,
          color: p.muted,
          formatter: (x: { name: string; value: number }) => `${x.name}\n${percent(x.value, total)}`,
          width: labelWidth,
          overflow: "truncate",
          lineHeight: Math.round(p.fontSize * 1.25),
        },
        labelLine: { show: true, length: 10, length2: 8, minTurnAngle: 90, lineStyle: { color: p.faint, width: 1 } },
        data: slices.map((x, i) => ({
          name: x.name,
          value: x.value,
          selected: selected === i,
          itemStyle: { color: x.other > 0 ? p.neutral : (p.series[i] ?? p.muted), opacity: selected === null || selected === i ? 1 : 0.55 },
        })),
      },
    ],
  };
}

/** A share as the pie labels and readouts print it: "33%", "5.8%". */
export function percent(v: number, total: number): string {
  const pct = (v / total) * 100;
  return `${pct >= 10 || Number.isInteger(pct) ? Math.round(pct) : pct.toFixed(1)}%`;
}

// ---- Readout and label (rules 25, 27) ------------------------------------------------------

/** The footer readout for index `i`: "Nov 16-22: 180 min", "Nov 23-29 (so far): boxing 90 min, ...". */
export function seriesReadout(m: SeriesModel, i: number, kit: TextKit): string {
  const label = m.labels[i] ?? null;
  const when = (m.hasPeriod ? kit.period(label, true) : label === null ? "—" : String(label)) + (i === m.current ? " (so far)" : "");
  if (m.series.length === 1) {
    const v = m.series[0]!.values[i] ?? null;
    const goal = m.goal !== null && v !== null ? `, goal ${valueText(m.goal, null)}` : "";
    return `${when}: ${valueText(v, m.unit)}${goal}`;
  }
  return `${when}: ${m.series.map((s) => `${s.name} ${valueText(s.values[i] ?? null, m.unit)}`).join(", ")}`;
}

export function pieReadout(slices: Slice[], i: number, unit: string | null): string {
  const total = slices.reduce((a, x) => a + x.value, 0) || 1;
  const x = slices[i]!;
  const name = x.other > 0 ? `Other (${x.other} categories)` : x.name;
  return `${name}: ${valueText(x.value, unit)} (${percent(x.value, total)})`;
}

/** One sentence: what the chart shows and its latest value. */
export function seriesAriaLabel(m: SeriesModel, kit: TextKit): string {
  const kind = m.type === "bar" ? "Bar chart" : "Line chart";
  const subject = m.title ?? m.series.map((s) => humanLabel(s.name)).join(" and ");
  const n = m.labels.length;
  const span = n > 1 && m.hasPeriod ? ` from ${kit.period(m.labels[0]!, true)} to ${kit.period(m.labels[n - 1]!, true)}` : "";
  const hidden = m.hidden > 0 ? `, showing ${m.series.length} of ${m.series.length + m.hidden} series` : "";
  let latest = -1;
  for (let i = n - 1; i >= 0 && latest < 0; i--) if (m.series.some((s) => s.values[i] !== null)) latest = i;
  const tail = latest < 0 ? "; no values" : `; latest ${seriesReadout(m, latest, kit)}`;
  return `${kind} of ${subject}${span}${hidden}${tail}.`;
}

export function pieAriaLabel(title: string | null, valueName: string, slices: Slice[], unit: string | null): string {
  const subject = title ?? humanLabel(valueName);
  if (slices.length === 0) return `Pie chart of ${subject}; no positive values.`;
  return `Pie chart of ${subject} in ${slices.length} slices; largest ${pieReadout(slices, 0, unit)}.`;
}
