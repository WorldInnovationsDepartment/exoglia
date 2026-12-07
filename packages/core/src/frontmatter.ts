// Metric notes: front matter split and parse, metric property validation, and rendering of a
// new note (docs/format.md "Metric notes"). Never throws on user-edited content.

import { isMap, isScalar, LineCounter, parse as parseYaml, parseDocument } from "yaml";
import { isMetricId, isPlainObject, METRIC_ID_RE } from "./records.ts";
import type { MetricDef, Problem, Result } from "./types.ts";
import { CANONICAL_UNIT, DEFAULT_AGG, isAgg, isDimensioned, isValueType, VALUE_TYPES, AGGS } from "./units.ts";

/** An `entity` property: the attrs key that names an entity (`exercise`, `book`, `item`). */
export const ENTITY_KEY_RE = /^[a-z][a-z0-9_]*$/;

export function metricNotePath(metric: string): string {
  return `Metrics/${metric}.md`;
}

// ---------------------------------------------------------------------------------------------
// Split and parse

export type FrontMatterSplit = {
  /** The YAML between the fences, or null when the note has no (closed) front matter. */
  yaml: string | null;
  /** Everything after the closing fence (or the whole text without front matter). */
  body: string;
  problems: Problem[];
};

/**
 * Splits a note into front matter and body. Front matter starts with a `---` first line (a BOM
 * and CRLF line ends are accepted) and ends at the next `---` or `...` line. An opening fence
 * without a closing one is reported (`unclosed-front-matter`) and yields no front matter.
 */
export function splitFrontMatter(text: string, file?: string): FrontMatterSplit {
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = t.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  if ((lines[0] ?? "").trimEnd() !== "---") return { yaml: null, body: t, problems: [] };
  for (let i = 1; i < lines.length; i++) {
    const l = (lines[i] ?? "").trimEnd();
    if (l === "---" || l === "...")
      return { yaml: lines.slice(1, i).join("\n"), body: lines.slice(i + 1).join("\n"), problems: [] };
  }
  return {
    yaml: null,
    body: t,
    problems: [
      problem("error", "unclosed-front-matter", file, 1, "front matter starts with --- but has no closing --- line"),
    ],
  };
}

export type ParsedFrontMatter = {
  /** The properties, or null when there is no front matter or it could not be parsed. */
  data: Record<string, unknown> | null;
  body: string;
  /** 1-based line in the note of each top-level property key. */
  lines: Record<string, number>;
  problems: Problem[];
};

/** Splits and parses the front matter with `yaml` (core schema: dates stay strings). */
export function parseFrontMatter(text: string, file?: string): ParsedFrontMatter {
  const split = splitFrontMatter(text, file);
  const out: ParsedFrontMatter = { data: null, body: split.body, lines: {}, problems: split.problems };
  if (split.yaml === null) return out;
  try {
    const lc = new LineCounter();
    const doc = parseDocument(split.yaml, { lineCounter: lc, uniqueKeys: true, prettyErrors: false });
    if (doc.errors.length > 0) {
      for (const e of doc.errors) {
        const line = e.linePos?.[0]?.line;
        out.problems.push(
          problem("error", "bad-front-matter", file, line === undefined ? 1 : line + 1, `invalid YAML front matter: ${firstLine(e.message)}`),
        );
      }
      return out;
    }
    const js: unknown = doc.toJS({ maxAliasCount: 50 });
    if (js === null || js === undefined) {
      out.data = {};
      return out;
    }
    if (!isPlainObject(js)) {
      out.problems.push(problem("error", "bad-front-matter", file, 2, "front matter must be a mapping of properties"));
      return out;
    }
    if (isMap(doc.contents))
      for (const item of doc.contents.items) {
        const key = item.key;
        if (isScalar(key) && key.range) out.lines[String(key.value)] = lc.linePos(key.range[0]).line + 1;
      }
    out.data = js;
  } catch (e) {
    out.problems.push(
      problem("error", "bad-front-matter", file, 1, `invalid YAML front matter: ${firstLine(e instanceof Error ? e.message : String(e))}`),
    );
  }
  return out;
}

function firstLine(s: string): string {
  return (s.split("\n")[0] ?? s).trim();
}

function problem(severity: Problem["severity"], code: string, file: string | undefined, line: number | undefined, msg: string, field?: string): Problem {
  const loc = file === undefined ? "" : line === undefined ? `${file}: ` : `${file}:${line}: `;
  const p: Problem = { severity, code, message: `${loc}${msg}` };
  if (file !== undefined) p.file = file;
  if (line !== undefined) p.line = line;
  if (field !== undefined) p.field = field;
  return p;
}

// ---------------------------------------------------------------------------------------------
// Metric properties

function describe(v: unknown): string {
  if (v === undefined) return "nothing";
  if (v === null) return "null";
  if (Array.isArray(v)) return "a list";
  if (typeof v === "object") return "a mapping";
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

/**
 * Validates metric properties (already parsed from YAML, or built by a proposal) into a
 * `MetricDef`. `path` is stored in the result and named in problems; `lines` gives the line of
 * each property for problem locations. Does not check `type: metric` or the file name.
 *
 * Rules: `metric` matches the metric id pattern; `title` is a non-empty string (a number is
 * accepted as text; absent → the metric id); `value_type` and `agg` are known values (`agg`
 * absent → the value type's default); `unit` is `min`/`kg`/`kcal` for duration/mass/energy and a
 * free string or absent otherwise; `aliases`/`tags` are a list or a single string (numbers are
 * taken as text, null/absent → empty); `goal_week`/`goal_month` are positive numbers or
 * null/absent; `entity` is a simple key (`^[a-z][a-z0-9_]*$`) or null/absent; `facets` is a list
 * of such keys (kept in the result only when the note has the property).
 * Unknown properties are ignored.
 */
export function validateMetricProperties(
  props: Record<string, unknown>,
  path: string,
  lines: Record<string, number> = {},
): Result<MetricDef> {
  const problems: Problem[] = [];
  const bad = (code: string, key: string, msg: string): void => {
    problems.push(problem("error", code, path, lines[key], `property ${key}: ${msg}`, key));
  };
  const get = (k: string): unknown => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : undefined);

  const metric = get("metric");
  if (!isMetricId(metric)) bad("bad-metric", "metric", `expected a metric id matching ${METRIC_ID_RE.source}, got ${describe(metric)}`);

  let title = typeof metric === "string" ? metric : "";
  const rawTitle = get("title");
  if (typeof rawTitle === "string" && rawTitle.trim() !== "") title = rawTitle;
  else if (typeof rawTitle === "number" && Number.isFinite(rawTitle)) title = String(rawTitle);
  else if (rawTitle !== undefined && rawTitle !== null) bad("bad-type", "title", `expected text, got ${describe(rawTitle)}`);

  const vt = get("value_type");
  if (!isValueType(vt)) bad("bad-value-type", "value_type", `expected one of ${VALUE_TYPES.join(", ")}, got ${describe(vt)}`);

  let agg = get("agg");
  if (agg === undefined || agg === null) agg = isValueType(vt) ? DEFAULT_AGG[vt] : "sum";
  else if (!isAgg(agg)) bad("bad-agg", "agg", `expected one of ${AGGS.join(", ")}, got ${describe(agg)}`);

  let unit: string | null = null;
  const rawUnit = get("unit");
  if (typeof rawUnit === "string" && rawUnit.trim() !== "") unit = rawUnit.trim();
  else if (typeof rawUnit === "number" && Number.isFinite(rawUnit)) unit = String(rawUnit);
  else if (rawUnit !== undefined && rawUnit !== null && rawUnit !== "") bad("bad-type", "unit", `expected text, got ${describe(rawUnit)}`);
  if (isValueType(vt) && isDimensioned(vt)) {
    const want = CANONICAL_UNIT[vt];
    if (unit !== want) bad("bad-unit", "unit", `a ${vt} metric must have unit ${want}, got ${describe(unit ?? undefined)}`);
  }

  const aliases = stringList(get("aliases"), "aliases", bad);
  const tags = stringList(get("tags"), "tags", bad);
  const goal_week = positive(get("goal_week"), "goal_week", bad);
  const goal_month = positive(get("goal_month"), "goal_month", bad);

  let entity: string | null = null;
  const rawEntity = get("entity");
  if (typeof rawEntity === "string" && ENTITY_KEY_RE.test(rawEntity)) entity = rawEntity;
  else if (rawEntity !== undefined && rawEntity !== null)
    bad("bad-entity", "entity", `expected an attribute key matching ${ENTITY_KEY_RE.source}, got ${describe(rawEntity)}`);

  // `facets`: the facet names this metric's entities may carry. Kept only when the note has it.
  const hasFacets = get("facets") !== undefined && get("facets") !== null;
  const facets = stringList(get("facets"), "facets", bad);
  for (const f of facets)
    if (!ENTITY_KEY_RE.test(f)) bad("bad-facets", "facets", `a facet name must match ${ENTITY_KEY_RE.source}, got ${describe(f)}`);

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    value: {
      metric: metric as string,
      title,
      value_type: vt as MetricDef["value_type"],
      unit,
      agg: agg as MetricDef["agg"],
      entity,
      aliases,
      tags,
      goal_week,
      goal_month,
      ...(hasFacets ? { facets: [...new Set(facets)] } : {}),
      path,
    },
  };
}

function stringList(v: unknown, key: string, bad: (code: string, key: string, msg: string) => void): string[] {
  if (v === undefined || v === null) return [];
  const items = Array.isArray(v) ? v : [v];
  const out: string[] = [];
  for (const item of items) {
    if (typeof item === "string") {
      if (item.trim() !== "") out.push(item);
    } else if (typeof item === "number" && Number.isFinite(item)) out.push(String(item));
    else if (item !== null) {
      bad("bad-type", key, `expected a list of strings, found ${describe(item)}`);
      return [];
    }
  }
  return out;
}

function positive(v: unknown, key: string, bad: (code: string, key: string, msg: string) => void): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
    bad("bad-goal", key, `expected a positive number, got ${describe(v)}`);
    return null;
  }
  return v;
}

// ---------------------------------------------------------------------------------------------
// Metric notes

export type MetricNoteParse =
  /** Not a metric note (`type: metric` or `metric:` absent, or no front matter). */
  | { kind: "not-metric" }
  /** A valid metric note; `warnings` holds e.g. `file-name-mismatch`. */
  | { kind: "metric"; def: MetricDef; warnings: Problem[] }
  /** A metric note (or unreadable front matter) with errors. */
  | { kind: "invalid"; problems: Problem[] };

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}

/** Parses one note. `path` is how problems name the file and becomes `MetricDef.path`. */
export function parseMetricNote(path: string, text: string): MetricNoteParse {
  const fm = parseFrontMatter(text, path);
  if (fm.problems.length > 0) return { kind: "invalid", problems: fm.problems };
  const data = fm.data;
  if (data === null) return { kind: "not-metric" };
  const metric = data.metric;
  if (data.type !== "metric" || metric === undefined || metric === null) return { kind: "not-metric" };
  const r = validateMetricProperties(data, path, fm.lines);
  if (!r.ok) return { kind: "invalid", problems: r.problems };
  const warnings: Problem[] = [];
  const want = `${r.value.metric}.md`;
  if (baseName(path) !== want)
    warnings.push(
      problem("warning", "file-name-mismatch", path, undefined, `metric ${r.value.metric} should be in a file named ${want}`),
    );
  return { kind: "metric", def: r.value, warnings };
}

// ---------------------------------------------------------------------------------------------
// Rendering a new note

/** What a new metric note is rendered from (a `MetricDef`; `path` is not used). */
export type MetricDeclaration = Omit<MetricDef, "path"> & { path?: string };

const PLAIN_RE = /^[\p{L}\p{N}][\p{L}\p{N} _.'/-]*$/u;

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A YAML scalar: plain when that parses back to the same string, otherwise double-quoted. */
export function yamlString(s: string, inFlowList = false): string {
  if (PLAIN_RE.test(s) && s === s.trim()) {
    try {
      const parsed: unknown = inFlowList ? parseYaml(`[${s}]`) : parseYaml(`k: ${s}`);
      if (inFlowList ? sameJson(parsed, [s]) : sameJson(parsed, { k: s })) return s;
    } catch {
      // fall through to quoting
    }
  }
  return JSON.stringify(s);
}

function yamlList(items: readonly string[]): string {
  return `[${items.map((s) => yamlString(s, true)).join(", ")}]`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function describeMeasure(d: MetricDeclaration): string {
  const unitPart = d.unit ? ` in ${d.unit}` : "";
  switch (d.value_type) {
    case "duration":
      return "a duration per event, stored as `value` in minutes (min)";
    case "mass":
      return "a mass per event, stored as `value` in kilograms (kg)";
    case "energy":
      return "energy per event, stored as `value` in kilocalories (kcal)";
    case "count":
      return `a whole-number count per event, stored as \`value\`${unitPart}`;
    case "number":
      return `a number per event, stored as \`value\`${unitPart}`;
    case "boolean":
      return "whether it happened, one event per occurrence with `value` 1 (or 0)";
    case "set":
      return `one event per set${d.entity ? ` of an \`${d.entity}\`` : ""}, with reps and weight in the event's attributes and no \`value\`${d.unit ? ` (counted in ${d.unit})` : ""}`;
  }
}

/**
 * Renders a NEW metric note for `def`, created/updated on `date` (`YYYY-MM-DD`). Keys follow the
 * docs order; `unit` is omitted when null; `goal_week`, `goal_month` and `entity` only when set.
 * Tags default to `[metric, <area>]` when `def.tags` is empty. The result parses back to the same
 * `MetricDef` (given the same path). Throws a RangeError for a malformed date (a caller bug).
 */
export function renderMetricNote(def: MetricDeclaration, date: string): string {
  if (!DATE_RE.test(date)) throw new RangeError(`renderMetricNote: expected a date YYYY-MM-DD, got ${JSON.stringify(date)}`);
  const area = def.metric.split(".")[0] ?? def.metric;
  const tags = def.tags.length > 0 ? def.tags : ["metric", area];
  const y: string[] = [
    "---",
    `title: ${JSON.stringify(def.title)}`,
    `created: ${date}`,
    `updated: ${date}`,
    "type: metric",
    `tags: ${yamlList(tags)}`,
    "ai_page: true",
    `metric: ${yamlString(def.metric)}`,
    `value_type: ${def.value_type}`,
  ];
  if (def.unit !== null) y.push(`unit: ${yamlString(def.unit)}`);
  y.push(`agg: ${def.agg}`);
  y.push(`aliases: ${yamlList(def.aliases)}`);
  if (def.goal_week !== null) y.push(`goal_week: ${def.goal_week}`);
  if (def.goal_month !== null) y.push(`goal_month: ${def.goal_month}`);
  if (def.entity !== null) y.push(`entity: ${yamlString(def.entity)}`);
  if (def.facets !== undefined && def.facets.length > 0) y.push(`facets: ${yamlList(def.facets)}`);
  y.push("---");
  const heading = def.title.replace(/\s+/gu, " ").trim();
  return [
    ...y,
    "",
    `# ${heading}`,
    "",
    `${heading} (\`${def.metric}\`) records ${describeMeasure(def)}.`,
    "",
    "---",
    "**See also:** [[Metrics/AGENTS|Metrics]] · [[Projects/Exoglia/Concept|Exoglia]]",
    "",
  ].join("\n");
}
