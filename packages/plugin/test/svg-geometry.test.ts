// Task 2.1 of try-svg-chart-renderer: the pure geometry of the SVG renderer (scales, ticks, date
// labels, label thinning, bar outlines, arcs), with the awkward inputs: data that is only zeros, a
// single point, negative values and a range of one day.

import { describe, expect, test } from "bun:test";
import { fillPeriods } from "../src/chart-math.ts";
import {
  arcPath,
  bandScale,
  barPath,
  linearScale,
  MIN_BAR_HEIGHT,
  niceTicks,
  periodLabel,
  pointScale,
  polar,
  shares,
  thinLabels,
  tickText,
} from "../src/svg-geometry.ts";

/** The absolute points of a path made of M, L, H, V, A and Z commands (arcs by their end point). */
function points(d: string): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  for (const m of d.matchAll(/([MLHVAZ])([^MLHVAZ]*)/g)) {
    const n = m[2]!.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (m[1] === "M" || m[1] === "L") [x, y] = [n[0]!, n[1]!];
    else if (m[1] === "H") x = n[0]!;
    else if (m[1] === "V") y = n[0]!;
    else if (m[1] === "A") [x, y] = [n[5]!, n[6]!];
    else continue;
    out.push({ x, y });
  }
  return out;
}

describe("scales", () => {
  test("linear: maps and inverts, a y axis runs backwards, an empty domain maps to the middle", () => {
    const y = linearScale([0, 300], [180, 20]);
    expect(y(0)).toBe(180);
    expect(y(300)).toBe(20);
    expect(y(150)).toBe(100);
    expect(y.invert(100)).toBe(150);
    const neg = linearScale([-40, 60], [100, 0]);
    expect(neg(0)).toBe(60);
    expect(neg(-40)).toBe(100);
    expect(linearScale([5, 5], [100, 0])(5)).toBe(50);
  });

  test("band: equal bands, centres, the band under a point (clamped); one band fills the plot", () => {
    const b = bandScale(12, 40, 480);
    expect(b.band).toBe(40);
    expect(b.start(0)).toBe(40);
    expect(b.center(11)).toBe(40 + 40 * 11.5);
    expect(b.indexAt(41)).toBe(0);
    expect(b.indexAt(40 + 40 * 6.9)).toBe(6);
    expect(b.indexAt(9999)).toBe(11);
    expect(b.indexAt(-5)).toBe(0);
    const one = bandScale(1, 40, 300);
    expect(one.center(0)).toBe(190);
    expect(bandScale(0, 0, 100).indexAt(10)).toBeNull();
  });

  test("point: edges to edges, nearest point; a single point sits in the middle", () => {
    const p = pointScale(5, 30, 400);
    expect([0, 1, 4].map(p.x)).toEqual([30, 130, 430]);
    expect(p.indexAt(30 + 149)).toBe(1);
    expect(p.indexAt(30 + 151)).toBe(2);
    expect(p.indexAt(1000)).toBe(4);
    const single = pointScale(1, 30, 400);
    expect(single.x(0)).toBe(230);
    expect(single.indexAt(0)).toBe(0);
    expect(pointScale(0, 30, 400).indexAt(0)).toBeNull();
  });
});

describe("ticks (nice numbers, at most five)", () => {
  test("zero-only data still has an axis 0 to 1", () => {
    expect(niceTicks(0, 0, { zero: true, maxTicks: 5 })).toEqual({ min: 0, max: 1, step: 1, values: [0, 1] });
    expect(niceTicks(0, 0, { maxTicks: 5 }).values).toEqual([0, 1]);
  });

  test("a single value: bars from zero, a line around it", () => {
    const bar = niceTicks(45, 45, { zero: true, maxTicks: 5 });
    expect(bar.min).toBe(0);
    expect(bar.max).toBeGreaterThanOrEqual(45);
    expect(bar.values.length).toBeLessThanOrEqual(5);
    const line = niceTicks(82.4, 82.4, { maxTicks: 5 });
    expect(line.min).toBeLessThan(82.4);
    expect(line.max).toBeGreaterThan(82.4);
  });

  test("negative values: the axis spans them and includes zero for bars; round steps", () => {
    const t = niceTicks(-35, 120, { zero: true, maxTicks: 5 });
    expect(t.min).toBeLessThanOrEqual(-35);
    expect(t.max).toBeGreaterThanOrEqual(120);
    expect(t.values).toContain(0);
    expect(t.values.length).toBeLessThanOrEqual(5);
    expect([1, 2, 5].some((m) => Number.isInteger(t.step / m) && /^10*$/.test(String(t.step / m)))).toBe(true);
    const all = niceTicks(-80, -10, { zero: true, maxTicks: 5 });
    expect(all.max).toBe(0);
    expect(all.min).toBeLessThanOrEqual(-80);
  });

  test("never more than five for any span", () => {
    for (const [lo, hi] of [[0, 7], [0, 13], [0, 999], [3.2, 3.9], [0, 0.07], [-1e6, 2e6], [81.1, 83.6]] as const)
      expect(niceTicks(lo, hi, { zero: true, maxTicks: 5 }).values.length).toBeLessThanOrEqual(5);
    expect(tickText(12000)).toBe("12K");
    expect(tickText(-250)).toBe("-250");
  });
});

describe("date-like labels and thinning", () => {
  test("a week reads as its Monday; full form for the readout; months and days", () => {
    expect(periodLabel("2026-W47", "week")).toBe("Nov 16");
    expect(periodLabel("2026-W47", "week", true)).toBe("Nov 16-22");
    expect(periodLabel("2026-W01", "week")).toBe("Dec 29"); // ISO week 1 starts in the year before
    expect(periodLabel("2026-11", "month")).toBe("Nov");
    expect(periodLabel("2026-11-17", "day")).toBe("Nov 17");
    expect(periodLabel("2026-11-17", "day", true)).toBe("Tue Nov 17");
  });

  test("a range of one day: one label, one point in the middle, one band", () => {
    const f = fillPeriods(["2026-11-24"], [{ name: "kg", values: [82.4] }], "day", { from: "2026-11-24", to: "2026-11-24", today: "2026-11-24" });
    expect(f.labels).toEqual(["2026-11-24"]);
    expect(thinLabels(1, 300, 40)).toEqual([0]);
    expect(pointScale(1, 0, 300).x(0)).toBe(150);
    expect(bandScale(1, 0, 300).center(0)).toBe(150);
  });

  test("at most six labels, evenly spaced, the latest always shown; fewer when labels are wide", () => {
    const shown = thinLabels(90, 600, 40);
    expect(shown.length).toBeLessThanOrEqual(6);
    expect(shown.at(-1)).toBe(89);
    const gaps = shown.slice(1).map((v, i) => v - shown[i]!);
    expect(new Set(gaps).size).toBe(1);
    expect(thinLabels(12, 300, 40).length).toBeLessThan(thinLabels(12, 700, 40).length + 1);
    expect(thinLabels(12, 120, 40).length).toBeLessThanOrEqual(2);
    expect(thinLabels(0, 300, 40)).toEqual([]);
  });
});

describe("bars", () => {
  test("from zero up, rounded at the top only", () => {
    const d = barPath(10, 20, 100, 40, 2);
    const pts = points(d);
    expect(pts[0]).toEqual({ x: 10, y: 100 }); // square base on the zero line
    expect(Math.min(...pts.map((p) => p.y))).toBe(40); // reaches the value
    expect(pts.filter((p) => p.y === 100).length).toBe(2); // both base corners square
    expect((d.match(/A/g) ?? []).length).toBe(2);
  });

  test("a negative value grows down from zero, rounded at the bottom", () => {
    const pts = points(barPath(10, 20, 100, 150, 2));
    expect(Math.max(...pts.map((p) => p.y))).toBe(150);
    expect(Math.min(...pts.map((p) => p.y))).toBe(100);
  });

  test("a zero is a stub of MIN_BAR_HEIGHT; the radius never exceeds half the width", () => {
    const pts = points(barPath(10, 20, 100, 100, 2));
    expect(100 - Math.min(...pts.map((p) => p.y))).toBe(MIN_BAR_HEIGHT);
    expect(barPath(0, 2, 100, 50, 4)).toContain("A1,1");
    expect(barPath(0, 10, 100, 50, 0)).not.toContain("A");
  });
});

describe("arcs", () => {
  test("polar: 12 o'clock, then clockwise", () => {
    const top = polar(100, 100, 50, 0);
    expect([Math.round(top.x), Math.round(top.y)]).toEqual([100, 50]);
    const right = polar(100, 100, 50, 0.25);
    expect([Math.round(right.x), Math.round(right.y)]).toEqual([150, 100]);
  });

  test("a ring segment: outer arc, inner arc back; large-arc flag past half a turn", () => {
    const quarter = arcPath(100, 100, 30, 50, 0, 0.25);
    expect(quarter.startsWith("M100,50A50,50 0 0 1 150,100L130,100A30,30 0 0 0 100,70Z")).toBe(true);
    expect(arcPath(100, 100, 30, 50, 0, 0.75)).toContain("A50,50 0 1 1");
    expect(arcPath(100, 100, 0, 50, 0, 0.25)).toBe("M100,100L100,50A50,50 0 0 1 150,100Z");
  });

  test("a full turn is two halves (with the hole for a ring); an empty share draws nothing", () => {
    const full = arcPath(100, 100, 30, 50, 0, 1);
    expect((full.match(/A50,50/g) ?? []).length).toBe(2);
    expect((full.match(/A30,30/g) ?? []).length).toBe(2);
    expect(arcPath(100, 100, 30, 50, 0.3, 0.3)).toBe("");
  });

  test("shares: positive values split the turn and sum to one; zero and negative take no room", () => {
    const s = shares([420, 300, 260, 140, 90, 75]);
    expect(s.at(-1)!.end).toBeCloseTo(1, 12);
    expect(s.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1, 12);
    expect(s[0]!.start).toBe(0);
    expect(shares([5, 0, -3]).map((x) => x.share)).toEqual([1, 0, 0]);
    expect(shares([0, 0]).map((x) => x.share)).toEqual([0, 0]);
  });
});
