// Pure helpers for the drawn panels: y ticks, x label thinning, filling missing periods with gaps,
// heatmap steps, number formatting and text width estimates. No DOM, no chart library.

import { addDays, formatAmount, isDate, isoWeek, weekRange, type ChartLabel } from "@exoglia/core";
import type { Period } from "./format.ts";

// ---- Y ticks (rule 10) ---------------------------------------------------------------------

export type Ticks = { min: number; max: number; step: number; values: number[] };

const STEPS = [1, 2, 5];

/**
 * At most `maxTicks` round ticks (1, 2 or 5 times a power of ten) covering [lo, hi]. With
 * `zero` the axis starts at zero (bars); a line's axis hugs its data. Equal or missing bounds
 * still give a usable axis.
 */
export function niceTicks(lo: number, hi: number, opts: { zero?: boolean; maxTicks?: number } = {}): Ticks {
  const maxTicks = Math.max(2, opts.maxTicks ?? 5);
  let a = Number.isFinite(lo) ? lo : 0;
  let b = Number.isFinite(hi) ? hi : 0;
  if (a > b) [a, b] = [b, a];
  if (opts.zero) {
    a = Math.min(0, a);
    b = Math.max(0, b);
  }
  if (a === b) {
    if (a === 0) return { min: 0, max: 1, step: 1, values: [0, 1] };
    else if (opts.zero) a > 0 ? (a = 0) : (b = 0);
    else {
      const pad = Math.abs(a) * 0.1 || 1;
      a -= pad;
      b += pad;
    }
  }
  const span = b - a;
  let power = Math.pow(10, Math.floor(Math.log10(span / (maxTicks - 1))) - 1);
  for (let guard = 0; guard < 40; guard++) {
    for (const m of STEPS) {
      const step = m * power;
      const min = Math.floor(a / step + 1e-9) * step;
      const max = Math.ceil(b / step - 1e-9) * step;
      const count = Math.round((max - min) / step) + 1;
      if (count <= maxTicks) {
        const values = Array.from({ length: count }, (_, i) => round(min + i * step, step));
        return { min: values[0]!, max: values[values.length - 1]!, step, values };
      }
    }
    power *= 10;
  }
  return { min: a, max: b, step: span, values: [a, b] };
}

function round(v: number, step: number): number {
  const digits = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  const r = Number(v.toFixed(Math.min(10, digits)));
  return Object.is(r, -0) ? 0 : r;
}

/** A tick: "0", "250", "1,500", "2.5", and compact from 10,000 on ("10K", "1.2M"). */
export function tickText(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e6) return `${trim(v / 1e6)}M`;
  if (abs >= 1e4) return `${trim(v / 1e3)}K`;
  return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

const trim = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 1 });

/** A value in a readout or label: as `exo status` prints it (integers, else one decimal), with thousands. */
export function valueText(v: number | null, unit: string | null): string {
  if (v === null) return "no data";
  const s = Number.isInteger(v) ? v.toLocaleString("en-US") : formatAmount(v);
  return unit ? `${s} ${unit}` : s;
}

// ---- X labels (rule 12) --------------------------------------------------------------------

/**
 * Which of `n` category labels to print on a plot `plotWidth` px wide when a label needs
 * `labelWidth` px: evenly spaced, the most recent always shown, at most `maxLabels`.
 */
export function thinLabels(n: number, plotWidth: number, labelWidth: number, maxLabels = 6, gap = 14): number[] {
  if (n <= 0) return [];
  const slot = plotWidth / n;
  let step = Math.max(1, Math.ceil((labelWidth + gap) / Math.max(1, slot)));
  step = Math.max(step, Math.ceil(n / Math.max(1, maxLabels)));
  const out: number[] = [];
  for (let i = n - 1; i >= 0; i -= step) out.push(i);
  return out.reverse();
}

/** Rough width of `text` at `fontSize` px when no canvas can measure it (average glyph 0.6 em). */
export function estimateTextWidth(text: string, fontSize: number): number {
  return Math.ceil(text.length * fontSize * 0.6);
}

// ---- Periods and gaps (rule 16) ------------------------------------------------------------

const WEEK_RE = /^\d{4}-W\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

function periodOfDate(period: Period, date: string): string {
  if (period === "week") return isoWeek(date);
  if (period === "month") return date.slice(0, 7);
  return date;
}

function nextPeriod(period: Period, label: string): string {
  if (period === "day") return addDays(label, 1);
  if (period === "week") return isoWeek(addDays(weekRange(label).start, 7));
  const y = Number(label.slice(0, 4));
  const m = Number(label.slice(5, 7));
  return m === 12 ? `${String(y + 1).padStart(4, "0")}-01` : `${label.slice(0, 5)}${String(m + 1).padStart(2, "0")}`;
}

function isPeriodLabel(period: Period, l: ChartLabel): l is string {
  if (typeof l !== "string") return false;
  if (period === "week") return WEEK_RE.test(l);
  if (period === "month") return MONTH_RE.test(l);
  return isDate(l);
}

/** Most periods a chart is filled to; beyond that the labels are drawn as given. */
export const MAX_FILLED_PERIODS = 400;

export type FilledSeries = { labels: ChartLabel[]; series: { name: string; values: (number | null)[] }[] };

/**
 * Inserts the periods with no row as gaps (null), so a missing week is drawn as a gap and not
 * closed up. When every label lies inside the panel's range, the axis also runs from the period of
 * `from` to the period of `to` (but not past the current period). Labels that are not increasing
 * periods of one kind are returned unchanged.
 */
export function fillPeriods(
  labels: readonly ChartLabel[],
  series: readonly { name: string; values: readonly (number | null)[] }[],
  period: Period | null,
  range: { from: string; to: string; today: string },
): FilledSeries {
  const same = { labels: [...labels], series: series.map((s) => ({ name: s.name, values: [...s.values] })) };
  if (!period || labels.length === 0 || !labels.every((l) => isPeriodLabel(period, l))) return same;
  const ls = labels as string[];
  for (let i = 1; i < ls.length; i++) if (!(ls[i]! > ls[i - 1]!)) return same;
  let first = ls[0]!;
  let last = ls[ls.length - 1]!;
  if (isDate(range.from) && isDate(range.to) && isDate(range.today)) {
    const fromP = periodOfDate(period, range.from);
    const toP = periodOfDate(period, range.to <= range.today ? range.to : range.today);
    if (first >= fromP && last <= periodOfDate(period, range.to)) {
      if (fromP < first) first = fromP;
      if (toP > last) last = toP;
    }
  }
  const all: string[] = [];
  for (let p = first; p <= last; p = nextPeriod(period, p)) {
    all.push(p);
    if (all.length > MAX_FILLED_PERIODS) return same;
  }
  const index = new Map(ls.map((l, i) => [l, i]));
  return {
    labels: all,
    series: series.map((s) => ({ name: s.name, values: all.map((l) => (index.has(l) ? (s.values[index.get(l)!] ?? null) : null)) })),
  };
}

// ---- Heatmap steps (rule 21) ---------------------------------------------------------------

export type HeatBuckets = {
  /** Upper bounds of steps 1-3; step 4 is everything above `bounds[2]`. */
  bounds: [number, number, number];
  /** Legend text per step 1-4, e.g. ["1-3", "4-5", "6-7", "8-9"] or ["up to 0.5", ..., "over 1.5"]. */
  labels: [string, string, string, string];
};

/**
 * Zero plus four steps over the positive values, split at the quarter points of the largest value
 * (integers when every value is an integer). With small counts (largest 4 or less) every count is
 * its own step. Null when there is no positive value.
 */
export function heatBuckets(values: readonly (number | null)[]): HeatBuckets | null {
  const pos = values.filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
  if (pos.length === 0) return null;
  const max = Math.max(...pos);
  const ints = pos.every((v) => Number.isInteger(v));
  if (ints && max <= 4) {
    return { bounds: [1, 2, 3], labels: ["1", "2", "3", "4"] };
  }
  if (ints) {
    // Quarter points of the largest value, rounded up: the top step always holds the largest.
    const b1 = Math.ceil(max / 4);
    const b2 = Math.max(b1 + 1, Math.ceil(max / 2));
    const b3 = Math.max(b2 + 1, Math.min(max - 1, Math.ceil((3 * max) / 4)));
    const span = (lo: number, hi: number): string => (lo === hi ? `${lo}` : `${lo}-${hi}`);
    return { bounds: [b1, b2, b3], labels: [span(1, b1), span(b1 + 1, b2), span(b2 + 1, b3), b3 + 1 === max ? `${max}` : `${b3 + 1}-${max}`] };
  }
  const w = max / 4;
  const r = (n: number): number => Math.round(n * 10) / 10;
  const bounds: [number, number, number] = [r(w), r(2 * w), r(3 * w)];
  return { bounds, labels: [`up to ${bounds[0]}`, `up to ${bounds[1]}`, `up to ${bounds[2]}`, `over ${bounds[2]}`] };
}

/** 0 for zero (or below), 1-4 for the steps. */
export function heatStep(v: number, b: HeatBuckets | null): 0 | 1 | 2 | 3 | 4 {
  if (!(v > 0) || !b) return 0;
  if (v <= b.bounds[0]) return 1;
  if (v <= b.bounds[1]) return 2;
  if (v <= b.bounds[2]) return 3;
  return 4;
}
