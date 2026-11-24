// Unit tests for the drawn panels (task 4.3): the pure parts (ticks, label thinning, gaps, heatmap
// steps and layout, colour normalisation, option building from core's mapped chart) and both
// renderers drawn into happy-dom with a fake ChartContext.
//
// happy-dom has no layout and no canvas: widths and heights come from the context, text is measured
// by estimate, and colours are normalised by arithmetic (the canvas path is not exercised here).

import { beforeAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { mapPanelResult, type HeatmapChart, type SeriesChart } from "@exoglia/core";
import {
  CURRENT_OPACITY,
  indexAt,
  layoutPie,
  layoutSeries,
  pieAriaLabel,
  pieOption,
  pieReadout,
  pieSlices,
  prepareSeries,
  seriesAriaLabel,
  seriesOption,
  seriesReadout,
  sliceAt,
  yOf,
  type TextKit,
} from "../src/chart-option.ts";
import { estimateTextWidth, fillPeriods, heatBuckets, heatStep, niceTicks, thinLabels, tickText, valueText } from "../src/chart-math.ts";
import { normaliseColour, parseColour, toHex } from "../src/colour.ts";
import { periodLabel } from "../src/format.ts";
import { cellOf, dayAt, heatmapRenderer, layoutHeatmap, monthLabels } from "../src/heatmap.ts";
import type { ChartContext, ChartOptions, ChartRenderer } from "../src/renderers.ts";
import type { Palette } from "../src/theme.ts";

const TODAY = "2026-11-24"; // a Tuesday in 2026-W48

const kit = (period: ChartOptions["period"] = "week"): TextKit => ({
  period: (l, full) => periodLabel(l, period, full),
  width: (s) => estimateTextWidth(s, 12),
});

const P: Palette = {
  text: "#111111",
  muted: "#555555",
  faint: "#999999",
  rule: "#dddddd",
  background: "#ffffff",
  accent: "#7744ee",
  neutral: "#aaaaaa",
  selection: "#eeeeee",
  series: ["#0000ff", "#ff8800", "#00aa00", "#aa00aa", "#00aaaa", "#ff00aa", "#cccc00", "#ff0000"],
  family: "",
  fontSize: 12,
};

function options(over: Partial<ChartOptions> = {}): ChartOptions {
  return {
    type: "bar",
    title: "Boxing minutes per week",
    unit: "min",
    goal: null,
    range: "12w",
    from: "2026-09-07",
    to: TODAY,
    today: TODAY,
    period: "week",
    currentLabel: null,
    ...over,
  };
}

function series(type: "bar" | "timeseries" | "pie", columns: string[], rows: unknown[][], goal: number | null = null, unit: string | null = "min"): SeriesChart {
  const r = mapPanelResult(type, columns, rows, { goal, unit });
  if (!r.ok || r.value.kind !== "series") throw new Error("not a series chart");
  return r.value;
}

// 12 weeks W37..W48 with W42 missing, a zero in W40, W48 current and partial.
const WEEKS: [string, number][] = [
  ["2026-W37", 195], ["2026-W38", 225], ["2026-W39", 150], ["2026-W40", 0], ["2026-W41", 260], ["2026-W42", -1],
  ["2026-W43", 120], ["2026-W44", 210], ["2026-W45", 300], ["2026-W46", 180], ["2026-W47", 240], ["2026-W48", 90],
];
const goalBar = (): SeriesChart => series("bar", ["week", "minutes"], WEEKS.filter(([, v]) => v >= 0), 210);

describe("y ticks (rule 10)", () => {
  test("at most five round ticks; bars from zero", () => {
    expect(niceTicks(0, 300, { zero: true }).values).toEqual([0, 100, 200, 300]);
    expect(niceTicks(0, 255, { zero: true }).values).toEqual([0, 100, 200, 300]);
    expect(niceTicks(0, 1234, { zero: true }).values).toEqual([0, 500, 1000, 1500]);
    expect(niceTicks(40, 90, { zero: true }).values[0]).toBe(0);
    for (const [lo, hi] of [[0, 7], [0, 13], [3, 97], [0, 0.35], [-30, 40], [81.3, 83.1], [0, 99999]] as const) {
      const t = niceTicks(lo, hi, { zero: lo <= 0 });
      expect(t.values.length).toBeLessThanOrEqual(5);
      expect(t.min).toBeLessThanOrEqual(lo);
      expect(t.max).toBeGreaterThanOrEqual(hi);
      const m = t.step / Math.pow(10, Math.floor(Math.log10(t.step)));
      expect([1, 2, 5]).toContain(Math.round(m));
    }
  });

  test("a line hugs its data; a flat or all-zero series still gets an axis", () => {
    const t = niceTicks(81.3, 83.1);
    expect(t.min).toBeGreaterThan(70);
    expect(t.values).toEqual([81, 82, 83, 84]);
    expect(niceTicks(0, 0, { zero: true }).values).toEqual([0, 1]);
    expect(niceTicks(82.4, 82.4).values.length).toBeGreaterThanOrEqual(2);
    expect(niceTicks(-20, -5, { zero: true }).max).toBe(0);
  });

  test("tick and value text: no unit on ticks, compact from 10,000", () => {
    expect(["0", "1,500", "2.5", "25K", "1.2M"]).toEqual([0, 1500, 2.5, 25000, 1_200_000].map(tickText));
    expect(valueText(180, "min")).toBe("180 min");
    expect(valueText(82.44, "kg")).toBe("82.4 kg");
    expect(valueText(12000, null)).toBe("12,000");
    expect(valueText(null, "min")).toBe("no data");
  });
});

describe("x labels (rule 12)", () => {
  test("a few evenly spaced labels, the most recent always shown", () => {
    const shown = thinLabels(12, 420, 40);
    expect(shown[shown.length - 1]).toBe(11);
    expect(shown.length).toBeLessThanOrEqual(6);
    const gaps = shown.slice(1).map((v, i) => v - shown[i]!);
    expect(new Set(gaps).size).toBe(1);
    expect(thinLabels(90, 300, 40).length).toBeLessThanOrEqual(6);
    expect(thinLabels(3, 600, 40)).toEqual([0, 1, 2]);
    expect(thinLabels(0, 300, 40)).toEqual([]);
  });

  test("week labels read as dates, never ISO weeks", () => {
    expect(periodLabel("2026-W47", "week")).toBe("Nov 16");
    expect(periodLabel("2026-W47", "week", true)).toBe("Nov 16-22");
  });
});

describe("gaps (rule 16)", () => {
  test("a missing week becomes a gap (null), a zero stays zero", () => {
    const c = goalBar();
    const f = fillPeriods(c.labels, c.series, "week", { from: "2026-09-07", to: TODAY, today: TODAY });
    expect(f.labels.length).toBe(12);
    expect(f.labels[5]).toBe("2026-W42");
    expect(f.series[0]!.values[5]).toBeNull();
    expect(f.series[0]!.values[3]).toBe(0);
  });

  test("the axis runs over the panel's range (not past the current period); days and months fill too", () => {
    const one = fillPeriods(["2026-W48"], [{ name: "m", values: [45] }], "week", { from: "2026-09-07", to: TODAY, today: TODAY });
    expect(one.labels.length).toBe(12);
    expect(one.series[0]!.values.filter((v) => v !== null)).toEqual([45]);
    const future = fillPeriods(["2026-11-02"], [{ name: "m", values: [1] }], "day", { from: "2026-11-01", to: "2026-11-30", today: TODAY });
    expect(future.labels[future.labels.length - 1]).toBe(TODAY);
    const months = fillPeriods(["2025-11", "2026-02"], [{ name: "m", values: [1, 2] }], "month", { from: "", to: "", today: TODAY });
    expect(months.labels).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(months.series[0]!.values).toEqual([1, null, null, 2]);
  });

  test("labels that are not increasing periods, or outside the range, are left as they are", () => {
    const unsorted = fillPeriods(["2026-W40", "2026-W38"], [{ name: "m", values: [1, 2] }], "week", { from: "", to: "", today: TODAY });
    expect(unsorted.labels).toEqual(["2026-W40", "2026-W38"]);
    const names = fillPeriods(["bench", "squat"], [{ name: "kg", values: [1, 2] }], null, { from: "", to: "", today: TODAY });
    expect(names.labels).toEqual(["bench", "squat"]);
    const outside = fillPeriods(["2025-W01", "2025-W03"], [{ name: "m", values: [1, 2] }], "week", { from: "2026-09-07", to: TODAY, today: TODAY });
    expect(outside.labels).toEqual(["2025-W01", "2025-W02", "2025-W03"]);
  });
});

describe("heatmap steps (rule 21)", () => {
  test("small counts are their own steps; larger values split at quarter points, the top step never empty", () => {
    expect(heatBuckets([1, 2, 3])!.labels).toEqual(["1", "2", "3", "4"]);
    expect(heatBuckets([1, 9, 4, 0, null])!.labels).toEqual(["1-3", "4-5", "6-7", "8-9"]);
    expect(heatBuckets([5])!.labels).toEqual(["1-2", "3", "4", "5"]);
    const b = heatBuckets([10, 100])!;
    expect(b.labels).toEqual(["1-25", "26-50", "51-75", "76-100"]);
    expect([0, 1, 25, 26, 75, 76, 100].map((v) => heatStep(v, b))).toEqual([0, 1, 1, 2, 3, 4, 4]);
    expect(heatBuckets([0.5, 2])!.labels).toEqual(["up to 0.5", "up to 1", "up to 1.5", "over 1.5"]);
    expect(heatBuckets([0, 0, null])).toBeNull();
    expect(heatStep(0, null)).toBe(0);
  });

  test("layout: 26 weeks when narrow, up to 53 when wide, never before `from`", () => {
    const range = { from: "2025-12-01", to: TODAY, today: TODAY };
    const narrow = layoutHeatmap(340, 150, range, null);
    expect(narrow.weeks).toBe(26);
    expect(narrow.pitch).toBeGreaterThanOrEqual(11);
    const wide = layoutHeatmap(800, 150, { ...range, from: "2025-01-01" }, null);
    expect(wide.weeks).toBe(53);
    const year = layoutHeatmap(800, 150, range, null);
    expect(year.first).toBe("2025-12-01");
    expect(year.end).toBe(TODAY);
    const short = layoutHeatmap(800, 150, { from: "2026-11-01", to: "2026-11-30", today: TODAY }, null);
    expect(short.weeks).toBe(5);
    expect(short.end).toBe(TODAY); // the future of the month is not drawn
  });

  test("cells: weeks are columns, rows start on Monday; hit testing and month labels", () => {
    const l = layoutHeatmap(800, 150, { from: "2025-12-01", to: TODAY, today: TODAY }, null);
    expect(cellOf(l, "2026-11-23").row).toBe(0); // Monday
    expect(cellOf(l, TODAY).row).toBe(1);
    expect(cellOf(l, TODAY).col).toBe(l.weeks - 1);
    const { col, row } = cellOf(l, "2026-06-10");
    expect(dayAt(l, 30 + col * l.pitch + 2, 16 + row * l.pitch + 2)).toBe("2026-06-10");
    expect(dayAt(l, 0, 0)).toBeNull();
    const months = monthLabels(l);
    expect(months.map((m) => m.month)).toEqual([11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(months.slice(1).every((m, i) => m.col - months[i]!.col >= 3)).toBe(true);
  });
});

describe("colour normalisation", () => {
  test("hex, rgb, hsl, oklch, oklab, color() and transparent become sRGB hex", () => {
    expect(toHex(parseColour("#abc")!)).toBe("#aabbcc");
    expect(toHex(parseColour("#11223380")!)).toBe("#11223380");
    expect(toHex(parseColour("rgb(10, 20, 30)")!)).toBe("#0a141e");
    expect(toHex(parseColour("rgba(10, 20, 30, 0.5)")!)).toBe("#0a141e80");
    expect(toHex(parseColour("rgb(10 20 30 / 50%)")!)).toBe("#0a141e80");
    expect(toHex(parseColour("hsl(258, 88%, 66%)")!)).toBe("#8a5cf5");
    expect(toHex(parseColour("hsl(0 100% 50%)")!)).toBe("#ff0000");
    expect(toHex(parseColour("oklch(0.6279 0.2577 29.23)")!)).toBe("#ff0000");
    expect(toHex(parseColour("oklch(62.79% 0.2577 29.23deg / 0.5)")!)).toBe("#ff000080");
    expect(toHex(parseColour("oklab(1 0 0)")!)).toBe("#ffffff");
    expect(toHex(parseColour("color(srgb 0 0.5 1)")!)).toBe("#0080ff");
    expect(toHex(parseColour("color(display-p3 1 0 0)")!)).toBe("#ff0000"); // clipped to sRGB
    expect(toHex(parseColour("transparent")!)).toBe("#00000000");
    for (const bad of ["", "nope", "#12", "rgb(1, 2)", "lab(50 20 30)", "color-mix(in hsl, #000000, #ffffff)"]) expect(parseColour(bad)).toBeNull();
  });

  test("color-mix in srgb and oklab, as the neutral and heatmap tokens resolve", () => {
    expect(toHex(parseColour("color-mix(in srgb, #000000 50%, #ffffff)")!)).toBe("#808080");
    expect(toHex(parseColour("color-mix(in srgb, #5c5c5c 50%, #ababab)")!)).toBe("#848484");
    expect(toHex(parseColour("color-mix(in srgb, hsl(0 100% 50%) 25%, rgb(255, 255, 255))")!)).toBe("#ffbfbf");
    expect(toHex(parseColour("color-mix(in srgb, #ff0000 50%, transparent)")!)).toBe("#ff000080");
    expect(toHex(parseColour("color-mix(in oklab, #ffffff, #ffffff)")!)).toBe("#ffffff");
  });

  test("without a canvas an unknown colour stays as written (SVG still paints it); empty is null", () => {
    const doc = new Window().document as unknown as Document;
    expect(normaliseColour(" hsl(0, 0%, 0%) ", doc)).toBe("#000000");
    expect(normaliseColour("color-mix(in lch, red 50%, blue)", doc)).toBe("color-mix(in lch, red 50%, blue)");
    expect(normaliseColour("", doc)).toBeNull();
  });
});

describe("option building (rules 10-17)", () => {
  const size = { width: 480, height: 200 };

  function goalModel() {
    const o = options({ goal: 210, currentLabel: "2026-W48" });
    const m = prepareSeries(goalBar(), o);
    const l = layoutSeries(m, size, 12, kit());
    return { m, l, opt: seriesOption(m, l, P, null, kit()) as any };
  }

  test("a 12-week bar with a goal: zero-based round ticks, a gap, goal colours, current lighter, labelled goal line", () => {
    const { m, l, opt } = goalModel();
    expect(m.labels.length).toBe(12);
    expect(m.current).toBe(11);
    expect(opt.animation).toBe(false);
    expect(opt.tooltip).toBeUndefined();
    expect(opt.dataZoom).toBeUndefined();
    expect(opt.yAxis.min).toBe(0);
    expect(l.ticks.values.length).toBeLessThanOrEqual(5);
    expect(opt.yAxis.axisLabel.formatter(1500)).toBe("1,500");
    const data = opt.series[0].data;
    expect(data[5]).toBe("-"); // W42: no data, a gap
    expect(data[3].value).toBe(0); // W40: a zero, drawn as zero
    expect(opt.series[0].barMinHeight).toBeGreaterThan(0);
    expect(data.filter((d: any) => d !== "-").length).toBe(11);
    expect(data[4].itemStyle.color).toBe(P.accent); // 260 >= 210
    expect(data[0].itemStyle.color).toBe(P.neutral); // 195 < 210
    expect(data[7].itemStyle.color).toBe(P.accent); // exactly 210 meets the goal
    expect(data[11].itemStyle.opacity).toBe(CURRENT_OPACITY);
    expect(data[10].itemStyle.opacity).toBeUndefined();
    expect(data[4].itemStyle.borderRadius).toEqual([4, 4, 0, 0]);
    expect(opt.series[0].barWidth).toBeLessThanOrEqual(24);
    expect(opt.series[0].markLine.data).toEqual([{ yAxis: 210 }]);
    expect(opt.series[0].markLine.label.formatter).toBe("Goal 210");
    expect(opt.series[0].markLine.lineStyle.width).toBe(1);
    expect(opt.yAxis.max).toBeGreaterThanOrEqual(210);
    expect(opt.legend.show).toBe(false);
  });

  test("x labels: a few readable dates, not rotated, the latest included", () => {
    const { l, opt } = goalModel();
    const ax = opt.xAxis.axisLabel;
    expect(ax.rotate).toBe(0);
    const shown = [...Array(12).keys()].filter((i) => ax.interval(i));
    expect(shown).toEqual(l.shown);
    expect(shown).toContain(11);
    expect(shown.length).toBeLessThanOrEqual(6);
    expect(shown.map((i) => ax.formatter("", i)).every((t: string) => /^[A-Z][a-z]{2} \d{1,2}$/.test(t))).toBe(true);
  });

  test("selection: the axis pointer shows the selected period and the other bars recede", () => {
    const { m, l } = goalModel();
    const opt = seriesOption(m, l, P, 4, kit()) as any;
    expect(opt.xAxis.axisPointer).toMatchObject({ status: "show", value: 4, type: "shadow", triggerOn: "none" });
    expect(opt.series[0].data[4].itemStyle.opacity).toBeUndefined();
    expect(opt.series[0].data[0].itemStyle.opacity).toBeLessThan(1);
    expect((seriesOption(m, l, P, null, kit()) as any).xAxis.axisPointer.status).toBe("hide");
  });

  test("readout and accessible label: full period, unit, goal, gap, current", () => {
    const { m } = goalModel();
    expect(seriesReadout(m, 10, kit())).toBe("Nov 16-22: 240 min, goal 210");
    expect(seriesReadout(m, 5, kit())).toBe("Oct 12-18: no data");
    expect(seriesReadout(m, 11, kit())).toBe("Nov 23-29 (so far): 90 min, goal 210");
    expect(seriesAriaLabel(m, kit())).toBe("Bar chart of Boxing minutes per week from Sep 7-13 to Nov 23-29; latest Nov 23-29 (so far): 90 min, goal 210.");
  });

  test("pointer: the whole plot is the hit area; bars by band, lines by nearest point", () => {
    const { l } = goalModel();
    const band = l.plotWidth / 12;
    expect(indexAt(l, l.left + band * 4.5)).toBe(4);
    expect(indexAt(l, l.left + 1)).toBe(0);
    expect(indexAt(l, l.width - l.right - 1)).toBe(11);
    expect(indexAt(l, -100)).toBeNull();
    const line = { ...l, boundaryGap: false };
    expect(indexAt(line, l.left + (l.plotWidth / 11) * 3.4)).toBe(3);
    expect(yOf(l, 0)).toBe(l.top + l.plotHeight);
  });

  test("two series as bars: series colours in order and a legend", () => {
    const c = series("bar", ["week", "boxing", "basketball"], [["2026-W47", 120, 60], ["2026-W48", 30, 0]]);
    const m = prepareSeries(c, options({ currentLabel: "2026-W48", from: "2026-11-16" }));
    const l = layoutSeries(m, size, 12, kit());
    const opt = seriesOption(m, l, P, null, kit()) as any;
    expect(opt.legend).toMatchObject({ show: true, selectedMode: false, data: ["boxing", "basketball"] });
    expect(opt.series.map((s: any) => s.data[0].itemStyle.color)).toEqual([P.series[0], P.series[1]]);
    expect(l.legend).toBe(true);
    expect(seriesReadout(m, 0, kit())).toBe("Nov 16-22: boxing 120 min, basketball 60 min");
  });

  test("lines: a gap stays a gap, the current period is a lighter segment, end labels when they fit", () => {
    const rows: unknown[][] = [];
    for (let w = 37; w <= 48; w++)
      for (const [name, base] of [["Bench", 80], ["Squat", 140], ["Row", 30]] as const) if (!(name === "Row" && w === 42)) rows.push([`2026-W${w}`, name, base + w]);
    const c = series("timeseries", ["week", "series", "top_kg"], rows, null, "kg");
    const m = prepareSeries(c, options({ type: "timeseries", currentLabel: "2026-W48", unit: "kg" }));
    const l = layoutSeries(m, size, 12, kit());
    const opt = seriesOption(m, l, P, null, kit()) as any;
    expect(l.endLabels).toBe(true);
    expect(opt.legend.show).toBe(false);
    expect(opt.yAxis.min).toBeGreaterThan(0); // a line's axis is not forced to zero
    const main = opt.series.filter((s: any) => !s.id.endsWith("-current"));
    const ghosts = opt.series.filter((s: any) => s.id.endsWith("-current"));
    expect(main.length).toBe(3);
    expect(ghosts.length).toBe(3);
    expect(ghosts[0].lineStyle.opacity).toBe(CURRENT_OPACITY);
    const row = main.find((s: any) => s.name === "Row");
    expect(row.connectNulls).toBe(false);
    expect(row.data[5]).toBe("-");
    expect(row.data[11]).toBe("-"); // the current point is drawn by the lighter segment
    const ghostRow = ghosts.find((s: any) => s.name === "Row");
    expect(ghostRow.data[11].label.formatter).toBe("Row");
    expect(main.every((s: any) => s.lineStyle.width === 2)).toBe(true);
  });

  test("a daily line joins measurements across missing days, with a dot on each; the readout still says no data", () => {
    const c = series("timeseries", ["date", "kg"], [["2026-11-18", 82.6], ["2026-11-21", 82.1], ["2026-11-22", 82.0], ["2026-11-24", 81.8]], null, "kg");
    const m = prepareSeries(c, options({ type: "timeseries", period: "day", from: "2026-11-18", currentLabel: TODAY, unit: "kg" }));
    expect(m.connect).toBe(true);
    expect(m.labels.length).toBe(7); // Nov 18..24, the missing days filled as nulls
    const opt = seriesOption(m, layoutSeries(m, size, 12, kit("day")), P, null, kit("day")) as any;
    const [main, ghost] = opt.series;
    expect(main.connectNulls).toBe(true);
    const real = main.data.filter((d: any) => d !== "-");
    expect(real.length).toBe(3); // the current day is drawn by the lighter segment
    expect(real.every((d: any) => d.symbol === "circle")).toBe(true);
    expect(ghost.id).toBe("s0-current");
    expect(ghost.data.map((d: any) => (d === "-" ? "-" : d.value))).toEqual(["-", "-", "-", "-", 82.0, "-", 81.8]); // from Nov 22 across Nov 23
    expect(seriesReadout(m, 1, kit("day"))).toBe("Thu Nov 19: no data");
    // Weekly lines keep their gaps.
    const w = prepareSeries(series("timeseries", ["week", "kg"], [["2026-W46", 1], ["2026-W48", 2]], null, "kg"), options({ type: "timeseries", from: "2026-11-09" }));
    expect(w.connect).toBe(false);
    expect((seriesOption(w, layoutSeries(w, size, 12, kit()), P, null, kit()) as any).series[0].connectNulls).toBe(false);
  });

  test("more than five series: five drawn (the fullest), the label says so; crowded end labels fall back to a legend", () => {
    const rows: unknown[][] = [];
    for (let w = 40; w <= 47; w++) for (let s = 0; s < 7; s++) if (s < 5 || w % 2 === 0) rows.push([`2026-W${w}`, `ex${s}`, s < 3 ? 100 : 100 + s * 20]);
    const c = series("timeseries", ["week", "series", "kg"], rows, null, "kg");
    const m = prepareSeries(c, options({ type: "timeseries", from: "2026-09-28" }));
    expect(m.series.map((s) => s.name)).toEqual(["ex0", "ex1", "ex2", "ex3", "ex4"]);
    expect(m.hidden).toBe(2);
    expect(seriesAriaLabel(m, kit())).toContain("showing 5 of 7 series");
    const l = layoutSeries(m, size, 12, kit());
    expect(l.endLabels).toBe(false); // three of the five end at the same height
    expect(l.legend).toBe(true);
  });

  test("an all-zero bar has an axis and zero stubs; one point is drawn as a dot", () => {
    const zeros = series("bar", ["week", "minutes"], [["2026-W47", 0], ["2026-W48", 0]]);
    const m = prepareSeries(zeros, options({ from: "2026-11-16" }));
    const l = layoutSeries(m, size, 12, kit());
    expect(l.ticks.values).toEqual([0, 1]);
    const opt = seriesOption(m, l, P, null, kit()) as any;
    expect(opt.series[0].data.map((d: any) => d.value)).toEqual([0, 0]);
    const one = series("timeseries", ["date", "kg"], [["2026-11-21", 82.4]], null, "kg");
    const m1 = prepareSeries(one, options({ type: "timeseries", period: "day", from: "2026-11-21" }));
    const o1 = seriesOption(m1, layoutSeries(m1, size, 12, kit("day")), P, null, kit("day")) as any;
    const dot = o1.series[0].data.find((d: any) => d !== "-");
    expect(dot.symbol).toBe("circle");
  });

  test("pie: five slices plus Other (neutral), direct labels, hit test, readout", () => {
    const c = series("pie", ["sport", "minutes"], [["Boxing", 420], ["Basketball", 300], ["Gym", 260], ["Running", 140], ["Swimming", 90], ["Yoga", 45], ["Climbing", 30]]);
    const slices = pieSlices(c);
    expect(slices.map((s) => s.name)).toEqual(["Boxing", "Basketball", "Gym", "Running", "Swimming", "Other"]);
    expect(slices[5]).toEqual({ name: "Other", value: 75, other: 2 });
    const l = layoutPie(slices, { width: 340, height: 200 }, 12);
    const opt = pieOption(slices, l, P, null) as any;
    expect(opt.animation).toBe(false);
    expect(opt.series[0].label.show).toBe(true);
    expect(opt.series[0].label.formatter({ name: "Boxing", value: 420 })).toBe("Boxing\n33%");
    expect(opt.series[0].data[5].itemStyle.color).toBe(P.neutral);
    expect(opt.series[0].data[0].itemStyle.color).toBe(P.series[0]);
    expect(sliceAt(l, l.cx + 1, l.cy - l.r / 2)).toBe(0); // just right of 12 o'clock
    expect(sliceAt(l, l.cx - 1, l.cy - l.r / 2)).toBe(5); // just left: the last slice
    expect(sliceAt(l, 0, 0)).toBeNull();
    expect(pieReadout(slices, 5, "min")).toBe("Other (2 categories): 75 min (5.8%)");
    expect(pieAriaLabel("Training", "minutes", slices, "min")).toBe("Pie chart of Training in 6 slices; largest Boxing: 420 min (33%).");
    expect(pieSlices(series("pie", ["a", "b"], [["x", 1], ["y", 2], ["z", 3], ["u", 4], ["v", 5], ["w", 6]])).length).toBe(6);
  });
});

// ---- Renderers in happy-dom ------------------------------------------------------------------

type Ctx = ChartContext & { selected: (string | null)[] };

function setup() {
  const win = new Window({ url: "http://localhost/" });
  const doc = win.document as unknown as Document;
  const style = doc.createElement("style");
  style.textContent = `.exo-panel { --exo-text: #111111; --exo-text-muted: oklch(0.5 0 0); --exo-text-faint: #999999; --exo-rule: rgba(0, 0, 0, 0.1);
    --exo-accent: hsl(258, 88%, 66%); --exo-neutral: #aaaaaa; --exo-background: #ffffff; --exo-selection: #eeeeee;
    --exo-series-1: #0000ff; --exo-series-2: #ff8800; --exo-size-smaller: 12px; font-family: TestSans; }`;
  doc.head.append(style);
  const panel = doc.createElement("div");
  panel.className = "exo-panel";
  const body = doc.createElement("div");
  panel.append(body);
  doc.body.append(panel);
  const ctx = (o: ChartOptions, width = 480, height = 200): Ctx => {
    const selected: (string | null)[] = [];
    return {
      selected,
      options: o,
      width,
      height,
      select: (t) => selected.push(t),
      token: (n) => win.getComputedStyle(panel as any).getPropertyValue(n).trim(),
      periodLabel: (l, full) => periodLabel(l, o.period, full),
      reducedMotion: false,
    };
  };
  return { win, doc, panel, body, style, ctx };
}

describe("ECharts renderer (happy-dom)", () => {
  let echartsRenderer: ChartRenderer;
  beforeAll(async () => {
    // ECharts reads the environment when it loads: install a DOM first.
    const win = new Window();
    const g = globalThis as any;
    for (const k of ["window", "document", "navigator"]) if (g[k] === undefined) g[k] = (win as any)[k];
    ({ echartsRenderer } = await import("../src/echarts-renderer.ts"));
  });

  test("draws SVG with concrete colours, role img and a label; selection, theme change, resize, destroy", () => {
    const s = setup();
    const o = options({ goal: 210, currentLabel: "2026-W48" });
    const ctx = s.ctx(o);
    const h = echartsRenderer.render(s.body as any, goalBar(), ctx) as any;
    const root = s.body.querySelector(".exo-chart")!;
    expect(root.getAttribute("role")).toBe("img");
    expect(root.getAttribute("aria-label")).toMatch(/^Bar chart of Boxing minutes per week .*; latest Nov 23-29 \(so far\): 90 min, goal 210\.$/);
    expect((root as HTMLElement).style.touchAction).toBe("pan-y");
    const svg = root.querySelector("svg")!;
    expect(svg.getAttribute("width")).toBe("480");
    const fills = () => [...svg.querySelectorAll("path")].map((p) => p.getAttribute("fill"));
    const accent = "#8a5cf5"; // hsl(258, 88%, 66%)
    expect(fills().filter((f) => f === accent).length).toBe(5); // 225, 260, 210, 300, 240
    expect(fills().filter((f) => f === "#aaaaaa").length).toBe(6); // the rest, the zero and the current week
    expect(svg.textContent).toContain("Goal 210");
    expect(svg.textContent).not.toContain("W4");
    expect([...svg.querySelectorAll("text")].some((t) => t.textContent === "Nov 23")).toBe(true);
    expect(svg.querySelector("text")!.getAttribute("style")).toContain("TestSans");

    h.selection.set(10);
    expect(ctx.selected.at(-1)).toBe("Nov 16-22: 240 min, goal 210");
    root.dispatchEvent(new (s.win as any).KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(ctx.selected.at(-1)).toBe("Nov 9-15: 180 min, goal 210");
    root.dispatchEvent(new (s.win as any).KeyboardEvent("keydown", { key: "Escape" }));
    expect(ctx.selected.at(-1)).toBeNull();

    // A theme change re-reads the tokens and repaints in place.
    s.style.textContent = s.style.textContent!.replace("hsl(258, 88%, 66%)", "#00aa00");
    h.themeChanged(ctx);
    expect(fills().filter((f) => f === "#00aa00").length).toBe(5);
    expect(fills().filter((f) => f === accent).length).toBe(0);

    h.resize(320, { ...ctx, width: 320 });
    expect(root.querySelector("svg")!.getAttribute("width")).toBe("320");
    h.destroy();
    expect(h.ec).toBeNull();
    expect(s.body.querySelector(".exo-chart")).toBeNull();
  });

  test("a pie draws its slices with direct labels", () => {
    const s = setup();
    const c = series("pie", ["sport", "minutes"], [["Boxing", 420], ["Basketball", 300], ["Gym", 260], ["Running", 140], ["Swimming", 90], ["Yoga", 45], ["Climbing", 30]]);
    const h = echartsRenderer.render(s.body as any, c, s.ctx(options({ type: "pie", period: null, title: "Training" }), 340)) as any;
    const text = s.body.querySelector("svg")!.textContent!;
    for (const name of ["Boxing", "Basketball", "Other"]) expect(text).toContain(name);
    expect(text).not.toContain("Yoga");
    h.destroy();
  });
});

describe("heatmap renderer (happy-dom)", () => {
  function chart(): HeatmapChart {
    const days: HeatmapChart["days"] = [];
    for (let i = 1; i < 200; i++) {
      if (i % 6 === 2) continue; // no row: no data
      const d = new Date(Date.UTC(2026, 10, 24) - i * 86_400_000).toISOString().slice(0, 10);
      days.push({ date: d, value: i % 11 === 3 ? 0 : ((i * 7) % 9) + 1 });
    }
    return { kind: "heatmap", dateName: "date", valueName: "sessions", days, min: 0, max: 9, goal: null, unit: null };
  }

  test("cells, no-data and zero classes, today outlined, legend, selection, no work on a theme change", () => {
    const s = setup();
    const o = options({ type: "heatmap", period: "day", from: "2025-12-01", title: "Training" });
    const ctx = s.ctx(o, 340, 150);
    const h = heatmapRenderer.render(s.body as any, chart(), ctx) as any;
    const root = s.body.querySelector(".exo-heatmap")!;
    expect(root.getAttribute("role")).toBe("img");
    expect(root.getAttribute("aria-label")).toMatch(/^Calendar heatmap of Training per day from .* to Tue Nov 24; latest Mon Nov 23: \d+ sessions\.$/);
    const cells = root.querySelectorAll("rect[data-date]");
    expect(h.layout.weeks).toBe(26);
    expect(cells.length).toBe(25 * 7 + 2); // 25 full weeks and Mon-Tue of this one
    expect(root.querySelectorAll("rect[data-date].exo-heat-none").length).toBeGreaterThan(0);
    expect(root.querySelectorAll("rect[data-date].exo-heat-zero").length).toBeGreaterThan(0);
    const today = root.querySelector(`rect[data-date="${TODAY}"]`)!;
    expect(today.getAttribute("class")).toContain("exo-heat-today");
    expect(today.getAttribute("class")).toContain("exo-heat-none");
    const legend = [...root.querySelectorAll(".exo-heat-legend-text")].map((t) => t.textContent);
    expect(legend).toEqual(["no data", "0", "1-3", "4-5", "6-7", "8-9", "sessions"]);
    const svgBefore = root.querySelector("svg");
    h.themeChanged(ctx);
    expect(root.querySelector("svg")).toBe(svgBefore); // nothing redrawn

    const cell = root.querySelector('rect[data-date="2026-11-23"]')!;
    const x = Number(cell.getAttribute("x")) + 2;
    const y = Number(cell.getAttribute("y")) + 2;
    root.dispatchEvent(new (s.win as any).PointerEvent("pointerdown", { clientX: x, clientY: y, pointerType: "touch" }));
    expect(ctx.selected.at(-1)).toMatch(/^Mon Nov 23: \d+ sessions$/);
    expect(cell.getAttribute("class")).toContain("exo-heat-selected");
    root.dispatchEvent(new (s.win as any).KeyboardEvent("keydown", { key: "ArrowDown" }));
    expect(ctx.selected.at(-1)).toBe("Tue Nov 24 (today): no data");
    s.doc.body.dispatchEvent(new (s.win as any).PointerEvent("pointerdown", { bubbles: true }));
    expect(ctx.selected.at(-1)).toBeNull();
    h.resize(800, { ...ctx, width: 800 });
    expect(h.layout.weeks).toBe(52); // from 2025-12-01: the week of Dec 1 to this week
    h.destroy();
    expect(s.body.querySelector(".exo-heatmap")).toBeNull();
  });
});
