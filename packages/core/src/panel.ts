// Dashboard panels: the `exo` code block of a note (OpenSpec change add-metrics-dashboards).
//
//   parsePanelBlock(source)        the YAML body of one block → PanelSpec, or a problem
//   parseNotePanels(text)          a note's front matter properties and every `exo` block in it
//   panelRange(range, today)       `12w`, `90d`, `6m`, `1y` → { start, end }
//   bindPanelParams(panel, ...)    :from, :to, :today and every note property as named parameters
//
// Pure: no file access, no clock. The caller supplies "today" (see `panelToday`).

import { parseDocument } from "yaml";
import { parseFrontMatter } from "./frontmatter.ts";
import { isPlainObject } from "./records.ts";
import { queryParameters, type QueryParams } from "./query.ts";
import { addDays, isDate, isoWeekday, localDate } from "./time.ts";
import type { Problem, Result } from "./types.ts";

export const PANEL_TYPES = ["timeseries", "bar", "table", "values", "pie", "heatmap"] as const;
export type PanelType = (typeof PANEL_TYPES)[number];

/** Range of a panel without `range:` (and without note `from`/`to`). */
export const DEFAULT_PANEL_RANGE = "12w";

/** The fields a panel block may have. */
export const PANEL_FIELDS = ["type", "title", "range", "goal", "unit", "renderer", "sql"] as const;

export type PanelSpec = {
  type: PanelType;
  title: string | null;
  /** As written, or DEFAULT_PANEL_RANGE. Validated. */
  range: string;
  /** A number, or the name of a note property that holds the number (e.g. `goal_week`); null when absent. */
  goal: number | string | null;
  unit: string | null;
  /**
   * The chart renderer the plugin should draw this panel with (`echarts`, `svg`), as written; absent
   * when the block does not set it. Passed through unchecked: the set of renderers belongs to the
   * plugin, and the rows do not depend on it (`exo panel` ignores it).
   */
  renderer?: string;
  sql: string;
};

/** A note property name usable as a named parameter `:name`. */
export const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RANGE_RE = /^([1-9]\d{0,3})\s*([dwmy])$/;

function fail(code: string, message: string): Result<never> {
  const p: Problem = { severity: "error", code, message };
  return { ok: false, problems: [p] };
}

function describe(v: unknown): string {
  if (v === undefined) return "nothing";
  if (v === null) return "null";
  if (Array.isArray(v)) return "a list";
  if (typeof v === "object") return "a mapping";
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

function isPanelType(v: unknown): v is PanelType {
  return typeof v === "string" && (PANEL_TYPES as readonly string[]).includes(v);
}

/**
 * Parses the YAML body of an `exo` block. Problems (code, message) are meant to be shown as is:
 * `bad-panel-yaml`, `missing-type`, `unknown-type`, `missing-sql`, `bad-range`, `bad-goal`,
 * `bad-field`, `unknown-field`.
 */
export function parsePanelBlock(source: string): Result<PanelSpec> {
  let data: unknown;
  try {
    const doc = parseDocument(source, { uniqueKeys: true, prettyErrors: false });
    if (doc.errors.length > 0) {
      const e = doc.errors[0]!;
      const line = e.linePos?.[0]?.line;
      const first = (e.message.split("\n")[0] ?? e.message).trim();
      return fail("bad-panel-yaml", `the panel is not valid YAML${line === undefined ? "" : ` (line ${line})`}: ${first}`);
    }
    data = doc.toJS({ maxAliasCount: 50 });
  } catch (e) {
    return fail("bad-panel-yaml", `the panel is not valid YAML: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (data === null || data === undefined) return fail("missing-type", `the panel is empty; it needs at least type and sql`);
  if (!isPlainObject(data)) return fail("bad-panel-yaml", "the panel must be a YAML mapping of fields (type, title, range, goal, unit, renderer, sql)");
  return readPanelFields(data);
}

function readPanelFields(data: Record<string, unknown>): Result<PanelSpec> {
  for (const k of Object.keys(data))
    if (!(PANEL_FIELDS as readonly string[]).includes(k))
      return fail("unknown-field", `unknown panel field "${k}"; the fields are ${PANEL_FIELDS.join(", ")}`);

  const type = data.type;
  if (type === undefined || type === null) return fail("missing-type", `type is missing; use one of ${PANEL_TYPES.join(", ")}`);
  if (!isPanelType(type)) return fail("unknown-type", `unknown panel type ${describe(type)}; use one of ${PANEL_TYPES.join(", ")}`);

  const sql = data.sql;
  if (sql === undefined || sql === null || (typeof sql === "string" && sql.trim() === ""))
    return fail("missing-sql", "sql is missing; add `sql: |` followed by the query on indented lines");
  if (typeof sql !== "string") return fail("bad-field", `sql must be text, got ${describe(sql)}`);

  const text = (key: string): Result<string | null> => {
    const v = data[key];
    if (v === undefined || v === null) return { ok: true, value: null };
    if (typeof v === "string") return { ok: true, value: v.trim() === "" ? null : v };
    if (typeof v === "number" && Number.isFinite(v)) return { ok: true, value: String(v) };
    return fail("bad-field", `${key} must be text, got ${describe(v)}`);
  };
  const title = text("title");
  if (!title.ok) return title;
  const unit = text("unit");
  if (!unit.ok) return unit;
  const renderer = text("renderer");
  if (!renderer.ok) return renderer;

  let range = DEFAULT_PANEL_RANGE;
  const rawRange = data.range;
  if (rawRange !== undefined && rawRange !== null) {
    if (typeof rawRange !== "string" || !RANGE_RE.test(rawRange.trim()))
      return fail("bad-range", `range must be a number and a unit d, w, m or y, such as 12w, 90d, 6m or 1y; got ${describe(rawRange)}`);
    range = rawRange.trim();
  }

  let goal: number | string | null = null;
  const rawGoal = data.goal;
  if (rawGoal !== undefined && rawGoal !== null) {
    if (typeof rawGoal === "number" && Number.isFinite(rawGoal)) goal = rawGoal;
    else if (typeof rawGoal === "string" && PARAM_NAME_RE.test(rawGoal.trim())) goal = rawGoal.trim();
    else return fail("bad-goal", `goal must be a number or the name of a note property such as goal_week; got ${describe(rawGoal)}`);
  }

  const spec: PanelSpec = { type, title: title.value, range, goal, unit: unit.value, sql };
  if (renderer.value !== null) spec.renderer = renderer.value.trim();
  return { ok: true, value: spec };
}

// ---------------------------------------------------------------------------------------------
// Ranges and "today"

/**
 * The days a range covers, ending today. `Nd`: today and the N-1 days before. `Nw`: the current
 * ISO week (from Monday) and the N-1 weeks before. `Nm`: the current month (from the 1st) and the
 * N-1 months before. `Ny`: the same as 12×N months.
 */
export function panelRange(range: string, today: string): Result<{ start: string; end: string }> {
  const m = RANGE_RE.exec(range.trim());
  if (!m) return fail("bad-range", `range must be a number and a unit d, w, m or y, such as 12w, 90d, 6m or 1y; got ${describe(range)}`);
  if (!isDate(today)) return fail("bad-today", `today must be a date YYYY-MM-DD, got ${describe(today)}`);
  const n = Number(m[1]);
  const unit = m[2]!;
  let start: string;
  if (unit === "d") start = addDays(today, -(n - 1));
  else if (unit === "w") start = addDays(addDays(today, 1 - isoWeekday(today)), -7 * (n - 1));
  else {
    const months = unit === "m" ? n : 12 * n;
    const index = Number(today.slice(0, 4)) * 12 + (Number(today.slice(5, 7)) - 1) - (months - 1);
    start = `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}-01`;
  }
  return { ok: true, value: { start, end: today } };
}

/**
 * "Today" for panels: the local day of `now` in `tz`, the same rule `exo status` uses (the CLI
 * passes its clock, `EXO_NOW`, and its default zone, `exo.tz` or the system zone).
 */
export function panelToday(now: Date, tz: string): string {
  return localDate(now.toISOString(), tz);
}

// ---------------------------------------------------------------------------------------------
// Binding

export type PanelBinding = {
  /** Every named parameter, keyed with its `:` prefix. */
  params: QueryParams;
  from: string;
  to: string;
  today: string;
  /** The goal as a number (a property reference resolved), or null. */
  goal: number | null;
};

/** A note property as a SQL value: text, number, 1/0 for booleans, NULL; lists and mappings as JSON text. */
function sqlValue(v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "bigint") return Number(v);
  try {
    return JSON.stringify(v) ?? null;
  } catch {
    return null;
  }
}

/**
 * Builds the named parameters of a panel: every note property whose name is a valid parameter name
 * (`:metric`, `:goal_week`, …), then `:from`, `:to` and `:today`, which win over properties of the
 * same name. `:from`/`:to` come from the note's `from`/`to` properties when present, otherwise
 * from the panel's range ending `today`. Values are bound, never spliced into the SQL.
 *
 * Problems: `bad-from`/`bad-to` (a note property that is not a date), `bad-dates` (from after to),
 * `unknown-parameter` (the SQL uses a name that is not bound), `bad-goal` (goal names a property
 * that is not a number), `bad-range`, `bad-today`.
 */
export function bindPanelParams(
  panel: PanelSpec,
  properties: Record<string, unknown> | null | undefined,
  today: string,
): Result<PanelBinding> {
  const props = properties ?? {};
  const range = panelRange(panel.range, today);
  if (!range.ok) return range;

  const dateProp = (key: "from" | "to"): Result<string | null> => {
    const v = props[key];
    if (v === undefined || v === null || v === "") return { ok: true, value: null };
    if (typeof v === "string" && isDate(v.trim())) return { ok: true, value: v.trim() };
    return fail(`bad-${key}`, `the note property ${key} must be a date YYYY-MM-DD, got ${describe(v)}`);
  };
  const from = dateProp("from");
  if (!from.ok) return from;
  const to = dateProp("to");
  if (!to.ok) return to;
  const start = from.value ?? range.value.start;
  const end = to.value ?? range.value.end;
  if (start > end) return fail("bad-dates", `from (${start}) is after to (${end})`);

  const params: QueryParams = {};
  for (const [k, v] of Object.entries(props)) if (PARAM_NAME_RE.test(k)) params[`:${k}`] = sqlValue(v);
  params[":from"] = start;
  params[":to"] = end;
  params[":today"] = today;

  const used = queryParameters(panel.sql);
  const unknown = used.filter((p) => !Object.hasOwn(params, p));
  if (unknown.length > 0) {
    const props = Object.keys(params)
      .filter((k) => k !== ":from" && k !== ":to" && k !== ":today")
      .sort();
    return fail(
      "unknown-parameter",
      `unknown parameter ${unknown.join(", ")}; available: :from, :to, :today` +
        (props.length > 0 ? ` and the note's properties ${props.join(", ")}` : " (the note has no properties)"),
    );
  }

  let goal: number | null = null;
  if (typeof panel.goal === "number") goal = panel.goal;
  else if (typeof panel.goal === "string") {
    const v = props[panel.goal];
    if (typeof v === "number" && Number.isFinite(v)) goal = v;
    else if (v !== undefined && v !== null)
      return fail("bad-goal", `goal refers to the note property ${panel.goal}, which is ${describe(v)}, not a number`);
  }
  return { ok: true, value: { params, from: start, to: end, today, goal } };
}

// ---------------------------------------------------------------------------------------------
// Notes

export type NotePanel = {
  /** 1-based position among the note's `exo` blocks. */
  index: number;
  /** 1-based line of the opening fence in the note. */
  line: number;
  /** The block body, as Obsidian hands it to a code block processor (lines joined with "\n"). */
  source: string;
  /** The panel's title when the block parses and has one. */
  title: string | null;
};

export type NotePanels = {
  /** The note's front matter properties ({} without front matter). */
  properties: Record<string, unknown>;
  /** Front matter problems (the properties are then {}). */
  problems: Problem[];
  panels: NotePanel[];
};

/** The `title` of a block that does not parse as a panel (e.g. an unknown type), when it can be read. */
function looseTitle(source: string): string | null {
  try {
    const data: unknown = parseDocument(source, { prettyErrors: false }).toJS();
    if (isPlainObject(data) && typeof data.title === "string" && data.title.trim() !== "") return data.title;
  } catch {
    /* no title */
  }
  return null;
}

const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})\s*$/;

/**
 * Reads a note: its front matter properties and every top-level fenced code block whose info
 * string starts with `exo` (backtick or tilde fences; blocks nested in another fence are not
 * panels; an unclosed fence runs to the end of the note). Never throws.
 */
export function parseNotePanels(text: string, file?: string): NotePanels {
  const fm = parseFrontMatter(text, file);
  const properties = fm.data ?? {};
  const all = text.split("\n").length;
  const bodyLines = fm.body.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  const offset = all - bodyLines.length; // lines before the body

  const panels: NotePanel[] = [];
  let open: { char: string; len: number; indent: number; exo: boolean; line: number; content: string[] } | null = null;
  const finish = (): void => {
    if (open?.exo) {
      const source = open.content.join("\n");
      const parsed = parsePanelBlock(source);
      panels.push({ index: panels.length + 1, line: open.line, source, title: parsed.ok ? parsed.value.title : looseTitle(source) });
    }
    open = null;
  };
  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i]!;
    if (open === null) {
      const m = FENCE_OPEN_RE.exec(line);
      if (!m) continue;
      const fence = m[2]!;
      const info = m[3]!.trim();
      if (fence[0] === "`" && info.includes("`")) continue; // not a fence (inline code)
      open = { char: fence[0]!, len: fence.length, indent: m[1]!.length, exo: info.split(/\s+/)[0] === "exo", line: offset + i + 1, content: [] };
    } else {
      const c = FENCE_CLOSE_RE.exec(line);
      if (c && c[1]![0] === open.char && c[1]!.length >= open.len) {
        finish();
        continue;
      }
      let l = line;
      for (let k = 0; k < open.indent && l.startsWith(" "); k++) l = l.slice(1);
      open.content.push(l);
    }
  }
  if (open !== null) finish();
  return { properties, problems: fm.problems, panels };
}

/**
 * Picks a panel of a note by selector: a 1-based index (`2`) or a title (exact, else ignoring
 * case). An empty selector picks the only panel of a note that has one.
 */
export function selectNotePanel(panels: readonly NotePanel[], selector: string): Result<NotePanel> {
  const list = (): string =>
    panels.length === 0 ? "the note has no exo blocks" : `the note's panels: ${panels.map((p) => `${p.index}${p.title === null ? "" : ` "${p.title}"`}`).join(", ")}`;
  const sel = selector.trim();
  if (sel === "") {
    if (panels.length === 1) return { ok: true, value: panels[0]! };
    return fail("no-panel-selected", `name a panel after # by number or title; ${list()}`);
  }
  if (/^\d+$/.test(sel)) {
    const p = panels[Number(sel) - 1];
    return p ? { ok: true, value: p } : fail("no-such-panel", `there is no panel ${sel}; ${list()}`);
  }
  let hits = panels.filter((p) => p.title === sel);
  if (hits.length === 0) hits = panels.filter((p) => p.title !== null && p.title.toLowerCase() === sel.toLowerCase());
  if (hits.length === 1) return { ok: true, value: hits[0]! };
  if (hits.length > 1) return fail("ambiguous-panel", `${hits.length} panels are titled "${sel}"; use the number instead; ${list()}`);
  return fail("no-such-panel", `no panel is titled "${sel}"; ${list()}`);
}
