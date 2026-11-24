// Pure geometry for the hand-written SVG chart renderer (OpenSpec change try-svg-chart-renderer,
// design decisions 1 and 3): linear, band and point scales, bar outlines rounded at the data end,
// and ring and pie arcs. No DOM, no colour, no text.
//
// The tick, label and period helpers the SVG renderer also needs are the ones the ECharts renderer
// already uses, re-exported here so both renderers hold the same values: `niceTicks` (at most five
// round ticks), `thinLabels` (at most six x labels, evenly spaced, never rotated), `tickText` and
// `periodLabel` (a week as its Monday, "Nov 17").

export { niceTicks, thinLabels, tickText, type Ticks } from "./chart-math.ts";
export { periodLabel } from "./format.ts";

// ---- Scales --------------------------------------------------------------------------------

export type LinearScale = {
  (v: number): number;
  invert(px: number): number;
  domain: [number, number];
  range: [number, number];
};

/**
 * Maps `domain` onto `range` linearly (range may run backwards, as a y axis does). An empty domain
 * (both ends equal) maps everything to the middle of the range instead of dividing by zero.
 */
export function linearScale(domain: [number, number], range: [number, number]): LinearScale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0;
  const f = ((v: number): number => (span === 0 ? (r0 + r1) / 2 : r0 + ((v - d0) / span) * (r1 - r0))) as LinearScale;
  f.invert = (px: number): number => (r1 === r0 ? d0 : d0 + ((px - r0) / (r1 - r0)) * span);
  f.domain = [d0, d1];
  f.range = [r0, r1];
  return f;
}

export type BandScale = {
  n: number;
  /** Width of one band (px). */
  band: number;
  /** Left edge and centre of band `i`. */
  start(i: number): number;
  center(i: number): number;
  /** The band under `x`, clamped to the bands; null when there are none. */
  indexAt(x: number): number | null;
};

/** `n` equal bands over [start, start + width] (bars: each category owns a band). */
export function bandScale(n: number, start: number, width: number): BandScale {
  const band = n > 0 ? width / n : width;
  return {
    n,
    band,
    start: (i) => start + band * i,
    center: (i) => start + band * (i + 0.5),
    indexAt: (x) => (n <= 0 ? null : Math.min(n - 1, Math.max(0, Math.floor((x - start) / band)))),
  };
}

export type PointScale = {
  n: number;
  /** Distance between neighbouring points (px); the whole width for a single point. */
  step: number;
  x(i: number): number;
  /** The nearest point to `x`; null when there are none. */
  indexAt(x: number): number | null;
};

/**
 * `n` points from the left to the right edge of [start, start + width] (lines: the first and last
 * period sit on the plot's edges). A single point sits in the middle.
 */
export function pointScale(n: number, start: number, width: number): PointScale {
  if (n <= 1) return { n, step: width, x: () => start + width / 2, indexAt: () => (n === 1 ? 0 : null) };
  const step = width / (n - 1);
  return {
    n,
    step,
    x: (i) => start + step * i,
    indexAt: (x) => Math.min(n - 1, Math.max(0, Math.round((x - start) / step))),
  };
}

// ---- Bars ----------------------------------------------------------------------------------

/** Shortest bar drawn (px): a zero stays visible as a stub (rule 16). */
export const MIN_BAR_HEIGHT = 2;

/**
 * The outline of a bar from `y0` (the zero line) to `y1` (the value), `width` wide at `x`, with the
 * two corners at the data end rounded by `r` (capped at half the width and the height) and the base
 * square. A bar shorter than MIN_BAR_HEIGHT is drawn that tall, upwards unless `y1` is below `y0`.
 */
export function barPath(x: number, width: number, y0: number, y1: number, r: number): string {
  const down = y1 > y0;
  let h = Math.abs(y1 - y0);
  if (h < MIN_BAR_HEIGHT) h = MIN_BAR_HEIGHT;
  const end = down ? y0 + h : y0 - h;
  const rr = Math.max(0, Math.min(r, width / 2, h));
  const f = (n: number): string => String(Math.round(n * 100) / 100);
  const x1 = x + width;
  if (rr === 0) return `M${f(x)},${f(y0)}V${f(end)}H${f(x1)}V${f(y0)}Z`;
  const s = down ? 1 : -1; // direction from the base to the data end
  const sweep = down ? 0 : 1;
  return (
    `M${f(x)},${f(y0)}V${f(end - s * rr)}` +
    `A${f(rr)},${f(rr)} 0 0 ${sweep} ${f(x + rr)},${f(end)}` +
    `H${f(x1 - rr)}` +
    `A${f(rr)},${f(rr)} 0 0 ${sweep} ${f(x1)},${f(end - s * rr)}` +
    `V${f(y0)}Z`
  );
}

// ---- Arcs ----------------------------------------------------------------------------------

/** The point at `frac` of a turn clockwise from 12 o'clock on a circle of radius `r`. */
export function polar(cx: number, cy: number, r: number, frac: number): { x: number; y: number } {
  const a = frac * 2 * Math.PI;
  return { x: cx + r * Math.sin(a), y: cy - r * Math.cos(a) };
}

/**
 * A ring segment from `a0` to `a1` (fractions of a turn, clockwise from 12 o'clock) between radii
 * `r0` (inner) and `r1` (outer). `r0` 0 gives a pie wedge. A full turn is drawn as two halves, since
 * one SVG arc cannot start and end at the same point.
 */
export function arcPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const f = (n: number): string => String(Math.round(n * 100) / 100);
  let span = a1 - a0;
  if (!(span > 0) || r1 <= 0) return "";
  if (span >= 1 - 1e-9) {
    span = 1;
    const mid = a0 + 0.5;
    const outer = `M${f(polar(cx, cy, r1, a0).x)},${f(polar(cx, cy, r1, a0).y)}A${f(r1)},${f(r1)} 0 1 1 ${f(polar(cx, cy, r1, mid).x)},${f(polar(cx, cy, r1, mid).y)}A${f(r1)},${f(r1)} 0 1 1 ${f(polar(cx, cy, r1, a0).x)},${f(polar(cx, cy, r1, a0).y)}Z`;
    if (r0 <= 0) return outer;
    // The hole, drawn the other way round (even-odd and non-zero both leave it empty).
    const inner = `M${f(polar(cx, cy, r0, a0).x)},${f(polar(cx, cy, r0, a0).y)}A${f(r0)},${f(r0)} 0 1 0 ${f(polar(cx, cy, r0, mid).x)},${f(polar(cx, cy, r0, mid).y)}A${f(r0)},${f(r0)} 0 1 0 ${f(polar(cx, cy, r0, a0).x)},${f(polar(cx, cy, r0, a0).y)}Z`;
    return outer + inner;
  }
  const large = span > 0.5 ? 1 : 0;
  const p0 = polar(cx, cy, r1, a0);
  const p1 = polar(cx, cy, r1, a1);
  if (r0 <= 0) return `M${f(cx)},${f(cy)}L${f(p0.x)},${f(p0.y)}A${f(r1)},${f(r1)} 0 ${large} 1 ${f(p1.x)},${f(p1.y)}Z`;
  const q1 = polar(cx, cy, r0, a1);
  const q0 = polar(cx, cy, r0, a0);
  return `M${f(p0.x)},${f(p0.y)}A${f(r1)},${f(r1)} 0 ${large} 1 ${f(p1.x)},${f(p1.y)}L${f(q1.x)},${f(q1.y)}A${f(r0)},${f(r0)} 0 ${large} 0 ${f(q0.x)},${f(q0.y)}Z`;
}

/** Cumulative [start, end) fractions of positive `values` (a zero or negative takes no room). */
export function shares(values: readonly number[]): { start: number; end: number; share: number }[] {
  const total = values.reduce((a, v) => a + (v > 0 ? v : 0), 0);
  let acc = 0;
  return values.map((v) => {
    const share = total > 0 && v > 0 ? v / total : 0;
    const start = acc;
    acc += share;
    return { start, end: acc, share };
  });
}
