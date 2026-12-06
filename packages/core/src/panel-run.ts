// One panel, end to end: parse → bind → validate → run → limit → map. `exo panel` and the Obsidian
// plugin both call runPanel, so they show the same rows and the same errors.

import type { Database, SqlJsStatic } from "sql.js";
import { bindPanelParams, parsePanelBlock, type PanelSpec } from "./panel.ts";
import { mapPanelResult, type PanelChart } from "./panel-map.ts";
import { runQuery } from "./query.ts";
import { viewDataOf, type LoadedMetrics } from "./sources.ts";
import { buildDatabase } from "./views.ts";
import type { PlanRows } from "./plan/views.ts";
import type { Problem } from "./types.ts";

/** Most rows a panel shows; a longer result is cut and flagged `truncated`. */
export const PANEL_ROW_LIMIT = 5000;

/** Validator codes that mean "this query would write or is not a single read". */
const NOT_READ_ONLY = new Set(["not-select", "forbidden-keyword", "multiple-statements"]);

/** A built database together with what the panels show next to their rows. */
export type PanelSource = {
  db: Database;
  /** The newest `recorded_at` of any record the database was built from (null for an empty log). */
  dataAsOf: string | null;
  /** Reader problems (malformed lines skipped while loading), shown as notices on every panel. */
  notices: readonly Problem[];
};

/**
 * Builds the database of loaded metrics and wraps it as a panel source. The caller closes `db`.
 * With `plan`, the `plan_` views hold the plan's rows; without, they exist and are empty.
 */
export function buildPanelSource(SQL: SqlJsStatic, loaded: LoadedMetrics, plan?: PlanRows): PanelSource {
  return { db: buildDatabase(SQL, { ...viewDataOf(loaded), ...(plan ? { plan } : {}) }), dataAsOf: loaded.dataAsOf, notices: loaded.problems };
}

export type PanelRunInput = {
  source: PanelSource;
  /** The YAML body of the `exo` block, or an already parsed panel. */
  block: string | PanelSpec;
  /** The note's front matter properties. */
  properties?: Record<string, unknown> | null;
  /** Today's local date `YYYY-MM-DD` (see `panelToday`). */
  today: string;
  /** Row limit; default PANEL_ROW_LIMIT. */
  limit?: number;
};

type Common = {
  /** The parsed panel (null when the block did not parse). */
  panel: PanelSpec | null;
  dataAsOf: string | null;
  notices: readonly Problem[];
};

export type PanelRunOk = Common & {
  ok: true;
  panel: PanelSpec;
  /** The values bound to :from, :to and :today, and the goal in effect. */
  params: { from: string; to: string; today: string; goal: number | null };
  columns: string[];
  rows: unknown[][];
  truncated: boolean;
  chart: PanelChart;
};

export type PanelRunError = Common & {
  ok: false;
  /** Stable code: a parser, binding, validator or mapping code, or `sql-error`, `read-only`, `internal`. */
  code: string;
  /** The text the panel shows. */
  message: string;
};

export type PanelRun = PanelRunOk | PanelRunError;

/** Runs one panel against an already built database. Never throws: every failure is a PanelRunError. */
export function runPanel(input: PanelRunInput): PanelRun {
  const { source } = input;
  const common = { dataAsOf: source.dataAsOf, notices: source.notices };
  let panel: PanelSpec | null = null;
  const error = (code: string, message: string): PanelRunError => ({ ok: false, panel, code, message, ...common });
  try {
    if (typeof input.block === "string") {
      const parsed = parsePanelBlock(input.block);
      if (!parsed.ok) return error(parsed.problems[0]!.code, parsed.problems[0]!.message);
      panel = parsed.value;
    } else panel = input.block;

    const bound = bindPanelParams(panel, input.properties, input.today);
    if (!bound.ok) return error(bound.problems[0]!.code, bound.problems[0]!.message);
    const { params, from, to, today, goal } = bound.value;

    const result = runQuery(source.db, panel.sql, { limit: input.limit ?? PANEL_ROW_LIMIT, params });
    if (!result.ok) {
      const p = result.problems[0]!;
      if (NOT_READ_ONLY.has(p.code)) return error("read-only", `only read queries are allowed: ${p.message}`);
      return error(p.code, p.message);
    }
    const { columns, rows, truncated } = result.value;
    const chart = mapPanelResult(panel.type, columns, rows, { goal, unit: panel.unit });
    if (!chart.ok) return error(chart.problems[0]!.code, chart.problems[0]!.message);
    return { ok: true, panel, params: { from, to, today, goal }, columns, rows, truncated, chart: chart.value, ...common };
  } catch (e) {
    return error("internal", `the panel failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
