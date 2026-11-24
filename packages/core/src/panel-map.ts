// Result mapping: query rows → a plain structure a chart adapter draws. No chart library here.
//
// Rules (design decision 4): the first column is the x axis or label; every other numeric column
// is a series; a column named `series` pivots long-format rows into one series per distinct value.
// `values` shows the first row's numeric columns, with goal progress on the first one. `heatmap`
// takes a date column and one numeric column. `table` passes the rows through.

import { formatAmount } from "./status.ts";
import { isDate } from "./time.ts";
import type { PanelType } from "./panel.ts";
import type { Problem, Result } from "./types.ts";

export type ChartLabel = string | number | null;

/** timeseries, bar and pie. A pie draws `labels` against the first series only. */
export type SeriesChart = {
  kind: "series";
  type: "timeseries" | "bar" | "pie";
  /** Name of the x / label column. */
  xName: string;
  /** One label per point, in row order (first appearance when pivoted). */
  labels: ChartLabel[];
  /** One value per label (null where a pivoted series has no row for that label). */
  series: { name: string; values: (number | null)[] }[];
  /** Reference line, when the panel has a goal. */
  goal: number | null;
  unit: string | null;
};

export type TableChart = { kind: "table"; columns: string[]; rows: unknown[][] };

export type PanelGoalProgress = {
  target: number;
  /** The first value (0 when it is null). */
  current: number;
  /** target - current, never below 0. */
  remaining: number;
  reached: boolean;
  /** "180 of 210, 30 remaining" or "230 of 210, goal reached". */
  text: string;
};

export type ValuesChart = {
  kind: "values";
  /** The first row's numeric (or NULL) columns, labelled by column name (every column, value null, when there are no rows). */
  items: { label: string; value: number | null }[];
  /** Progress of the first item against the panel's goal. */
  goal: PanelGoalProgress | null;
  unit: string | null;
};

export type HeatmapChart = {
  kind: "heatmap";
  dateName: string;
  valueName: string;
  /** One entry per row with a date, in row order. */
  days: { date: string; value: number | null }[];
  /** Smallest and largest non-null value (null when there is none). */
  min: number | null;
  max: number | null;
  goal: number | null;
  unit: string | null;
};

export type PanelChart = SeriesChart | TableChart | ValuesChart | HeatmapChart;

export type MapOptions = { goal?: number | null; unit?: string | null };

function fail(code: string, message: string): Result<never> {
  const p: Problem = { severity: "error", code, message };
  return { ok: false, problems: [p] };
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** A column is numeric when every non-null value is a number (a column of NULLs counts). */
function numericColumn(rows: readonly unknown[][], i: number): boolean {
  return rows.every((r) => r[i] === null || r[i] === undefined || typeof r[i] === "number");
}

function label(v: unknown): ChartLabel {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "string") return v;
  return String(v);
}

function kindOf(rows: readonly unknown[][], i: number): string {
  const v = rows.find((r) => r[i] !== null && r[i] !== undefined)?.[i];
  return v === undefined ? "empty" : typeof v === "number" ? "number" : "text";
}

function describeColumns(columns: readonly string[], rows: readonly unknown[][]): string {
  return columns.length === 0 ? "no columns" : `columns ${columns.map((c, i) => `${c} (${kindOf(rows, i)})`).join(", ")}`;
}

/** "180 of 210, 30 remaining" / "210 of 210, goal reached". */
export function panelGoalProgress(current: number | null, target: number): PanelGoalProgress {
  const c = current ?? 0;
  const remaining = Math.max(0, target - c);
  const reached = c >= target;
  const text = `${formatAmount(c)} of ${formatAmount(target)}, ${reached ? "goal reached" : `${formatAmount(remaining)} remaining`}`;
  return { target, current: c, remaining, reached, text };
}

/** Maps a query result onto the chart structure of `type`. Problems use code `bad-shape`. */
export function mapPanelResult(type: PanelType, columns: string[], rows: unknown[][], opts: MapOptions = {}): Result<PanelChart> {
  const goal = opts.goal ?? null;
  const unit = opts.unit ?? null;
  switch (type) {
    case "table":
      return { ok: true, value: { kind: "table", columns, rows } };
    case "values":
      return mapValues(columns, rows, goal, unit);
    case "heatmap":
      return mapHeatmap(columns, rows, goal, unit);
    default:
      return mapSeries(type, columns, rows, goal, unit);
  }
}

function mapValues(columns: string[], rows: unknown[][], goal: number | null, unit: string | null): Result<PanelChart> {
  let items: ValuesChart["items"];
  if (rows.length === 0) items = columns.map((c) => ({ label: c, value: null }));
  else {
    const first = rows[0]!;
    // NULL counts as a number with no data (e.g. max() over an empty week).
    const isNum = (v: unknown): boolean => typeof v === "number" || v === null || v === undefined;
    items = columns.flatMap((c, i) => (isNum(first[i]) ? [{ label: c, value: num(first[i]) }] : []));
    if (items.length === 0)
      return fail("bad-shape", `a values panel needs a numeric column in the first row; got ${describeColumns(columns, rows.slice(0, 1))}`);
  }
  const progress = goal === null ? null : panelGoalProgress(items[0]?.value ?? null, goal);
  return { ok: true, value: { kind: "values", items, goal: progress, unit } };
}

function mapHeatmap(columns: string[], rows: unknown[][], goal: number | null, unit: string | null): Result<PanelChart> {
  if (columns.length < 2)
    return fail("bad-shape", `a heatmap panel needs a date column and a numeric column; got ${describeColumns(columns, rows)}`);
  const isDateColumn = (i: number): boolean =>
    rows.every((r) => r[i] === null || r[i] === undefined || isDate(r[i])) && (rows.length === 0 || rows.some((r) => isDate(r[i])));
  const d = columns.findIndex((_, i) => isDateColumn(i));
  if (d < 0) return fail("bad-shape", `a heatmap panel needs a column of dates YYYY-MM-DD; got ${describeColumns(columns, rows)}`);
  const v = columns.findIndex((_, i) => i !== d && numericColumn(rows, i));
  if (v < 0) return fail("bad-shape", `a heatmap panel needs a numeric column besides the date; got ${describeColumns(columns, rows)}`);
  const days: HeatmapChart["days"] = [];
  let min: number | null = null;
  let max: number | null = null;
  for (const r of rows) {
    if (!isDate(r[d])) continue;
    const value = num(r[v]);
    days.push({ date: r[d] as string, value });
    if (value !== null) {
      min = min === null ? value : Math.min(min, value);
      max = max === null ? value : Math.max(max, value);
    }
  }
  return { ok: true, value: { kind: "heatmap", dateName: columns[d]!, valueName: columns[v]!, days, min, max, goal, unit } };
}

function mapSeries(
  type: "timeseries" | "bar" | "pie",
  columns: string[],
  rows: unknown[][],
  goal: number | null,
  unit: string | null,
): Result<PanelChart> {
  const s = columns.indexOf("series");
  const x = columns.findIndex((_, i) => i !== s);
  if (x < 0) return fail("bad-shape", `a ${type} panel needs a label column and a numeric column; got ${describeColumns(columns, rows)}`);
  const valueCols = columns.map((_, i) => i).filter((i) => i !== x && i !== s && numericColumn(rows, i));
  if (valueCols.length === 0)
    return fail("bad-shape", `a ${type} panel needs a numeric column after the first; got ${describeColumns(columns, rows)}`);
  const base = { kind: "series" as const, type, xName: columns[x]!, goal, unit };

  if (s < 0) {
    const labels = rows.map((r) => label(r[x]));
    const series = valueCols.map((i) => ({ name: columns[i]!, values: rows.map((r) => num(r[i])) }));
    return { ok: true, value: { ...base, labels, series: type === "pie" ? series.slice(0, 1) : series } };
  }

  // Long format: one series per distinct `series` value (and value column, when there are several).
  const labels: ChartLabel[] = [];
  const labelIndex = new Map<string, number>();
  const keyOf = (v: ChartLabel): string => (v === null ? "\u0000null" : `${typeof v}:${v}`);
  const seriesIndex = new Map<string, { name: string; points: Map<number, number | null> }>();
  for (const r of rows) {
    const lx = label(r[x]);
    let li = labelIndex.get(keyOf(lx));
    if (li === undefined) {
      li = labels.length;
      labels.push(lx);
      labelIndex.set(keyOf(lx), li);
    }
    const sv = r[s] === null || r[s] === undefined ? "(none)" : String(r[s]);
    for (const i of valueCols) {
      const name = valueCols.length === 1 ? sv : `${sv} · ${columns[i]}`;
      let entry = seriesIndex.get(name);
      if (!entry) {
        entry = { name, points: new Map() };
        seriesIndex.set(name, entry);
      }
      entry.points.set(li, num(r[i]));
    }
  }
  const series = [...seriesIndex.values()].map((e) => ({ name: e.name, values: labels.map((_, li) => e.points.get(li) ?? null) }));
  return { ok: true, value: { ...base, labels, series } };
}
