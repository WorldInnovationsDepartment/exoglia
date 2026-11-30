// Default panels of a metric note by value type (design decision 7), and their insertion into a
// note. The panels refer to the note's own properties (`:metric`, `:entity`, `goal: goal_week`),
// so editing the note's properties keeps them right.

import { parseNotePanels } from "./panel.ts";
import { renderMetricNote, splitFrontMatter, type MetricDeclaration } from "./frontmatter.ts";
import type { Agg, MetricDef } from "./types.ts";

export type PanelTemplateInput = Pick<MetricDef, "title" | "value_type" | "unit" | "agg" | "entity">;

/** The heading the default panels go under. */
export const DEFAULT_PANELS_HEADING = "## Panels";

function q(s: string): string {
  return JSON.stringify(s);
}

function block(fields: { type: string; title: string; range?: string; goal?: string; unit?: string | null }, sql: string[]): string {
  const y = [`type: ${fields.type}`, `title: ${q(fields.title)}`];
  if (fields.range) y.push(`range: ${fields.range}`);
  if (fields.goal) y.push(`goal: ${fields.goal}`);
  if (fields.unit) y.push(`unit: ${q(fields.unit)}`);
  y.push("sql: |", ...sql.map((l) => `  ${l}`));
  return y.join("\n");
}

/** `sum(value)`, `count(*)`, … for an aggregation; `last` is handled by the callers. */
function aggExpr(agg: Exclude<Agg, "last">): string {
  return agg === "count" ? "count(*)" : `${agg}(value)`;
}

const WHERE_RANGE = "where metric = :metric and date between :from and :to";

/** Per-bucket aggregate (`bucket` is week or date) honouring the metric's agg. */
function perBucket(bucket: "week" | "date", agg: Agg, col: string): string[] {
  if (agg === "last")
    return [
      `select ${bucket}, value as ${col} from (`,
      `  select ${bucket}, value, row_number() over (partition by ${bucket} order by ts desc, id desc) as rn`,
      `  from events`,
      `  ${WHERE_RANGE}`,
      `)`,
      `where rn = 1`,
      `order by ${bucket}`,
    ];
  return [`select ${bucket}, ${aggExpr(agg)} as ${col}`, `from events`, WHERE_RANGE, `group by ${bucket}`, `order by ${bucket}`];
}

function columnName(d: PanelTemplateInput): string {
  if (d.agg === "count") return "events";
  switch (d.value_type) {
    case "duration":
      return "minutes";
    case "energy":
      return "kcal";
    case "mass":
      return "kg";
    case "count":
      return "count";
    case "boolean":
      return "times";
    default:
      return "value";
  }
}

/**
 * The bodies of the default `exo` blocks of a metric (YAML, without fences):
 * - duration, energy, number: a 12-week bar of the metric's agg per week with the goal line, and a
 *   values panel for the current week;
 * - mass: a 90-day line of the last value per day;
 * - set: sets per week (bar), and when the metric has an `entity`: the estimated one-repetition
 *   maximum per entity per week (Epley, `kg × (1 + reps / 30)`, greatest per week, over sets of 1 to
 *   12 reps that carry a weight, for the five entities with the most such sets in the range) and the
 *   top reps per entity per week over sets without a weight (both pivoted by the `entity` column,
 *   which holds canonical names);
 * - boolean, count: a calendar heatmap and a current-streak values panel.
 */
export function defaultPanels(d: PanelTemplateInput): string[] {
  const title = d.title.replace(/\s+/gu, " ").trim();
  const col = columnName(d);
  switch (d.value_type) {
    case "duration":
    case "energy":
    case "number": {
      const week =
        d.agg === "last"
          ? [`select value as ${col}`, `from events`, `where metric = :metric and week = strftime('%G-W%V', :today)`, `order by ts desc, id desc`, `limit 1`]
          : [
              `select ${d.agg === "count" || d.agg === "sum" ? `coalesce(${aggExpr(d.agg)}, 0)` : aggExpr(d.agg)} as ${col}`,
              `from events`,
              `where metric = :metric and week = strftime('%G-W%V', :today)`,
            ];
      return [
        block({ type: "bar", title: `${title} per week`, range: "12w", goal: "goal_week", unit: d.unit }, perBucket("week", d.agg, col)),
        block({ type: "values", title: `${title} this week`, goal: "goal_week", unit: d.unit }, week),
      ];
    }
    case "mass":
      return [block({ type: "timeseries", title: `${title}, last 90 days`, range: "90d", unit: d.unit }, perBucket("date", "last", col))];
    case "set": {
      const panels = [
        block({ type: "bar", title: "Sets per week", range: "12w", goal: "goal_week" }, [
          "select week, count(*) as sets",
          "from events",
          WHERE_RANGE,
          "group by week",
          "order by week",
        ]),
      ];
      if (d.entity !== null)
        panels.push(
          block({ type: "timeseries", title: `Estimated 1RM per ${d.entity} per week`, range: "12w", unit: "kg" }, [
            "-- Epley: kg × (1 + reps / 30), sets of 1 to 12 reps with a weight; the 5 entities with most such sets",
            "with sets as (",
            "  select week, entity, json_extract(attrs, '$.kg') as kg, json_extract(attrs, '$.reps') as reps",
            "  from events",
            `  ${WHERE_RANGE}`,
            "    and json_extract(attrs, '$.kg') > 0 and json_extract(attrs, '$.reps') between 1 and 12",
            "),",
            "top as (",
            "  select entity from sets group by entity order by count(*) desc, entity limit 5",
            ")",
            "select week, entity as series, round(max(kg * (1 + reps / 30.0)), 1) as e1rm",
            "from sets",
            "where entity in (select entity from top)",
            "group by week, series",
            "order by week, series",
          ]),
          block({ type: "timeseries", title: `Top reps per ${d.entity} per week, no weight`, range: "12w", unit: "reps" }, [
            "select week, entity as series, max(json_extract(attrs, '$.reps')) as top_reps",
            "from events",
            `${WHERE_RANGE} and coalesce(json_extract(attrs, '$.kg'), 0) = 0`,
            "  and json_extract(attrs, '$.reps') is not null",
            "group by week, series",
            "order by week, series",
          ]),
        );
      return panels;
    }
    case "boolean":
    case "count": {
      const done = "coalesce(value, 1) > 0";
      return [
        block({ type: "heatmap", title: `${title} by day`, range: "26w" }, perBucket("date", d.agg, col)),
        block({ type: "values", title: "Current streak", unit: "days" }, [
          "with recursive streak(day) as (",
          `  select case when exists (select 1 from events where metric = :metric and date = :today and ${done})`,
          "    then :today else date(:today, '-1 day') end",
          "  union all",
          "  select date(day, '-1 day') from streak",
          `  where exists (select 1 from events where metric = :metric and date = streak.day and ${done})`,
          ")",
          "select count(*) as streak_days from streak",
          `where exists (select 1 from events where metric = :metric and date = streak.day and ${done})`,
        ]),
      ];
    }
  }
}

/** The default panels as a note section: heading, then one fenced `exo` block per panel. */
export function renderDefaultPanels(d: PanelTemplateInput, eol = "\n"): string {
  const parts = [DEFAULT_PANELS_HEADING, ...defaultPanels(d).map((b) => ["```exo", b, "```"].join("\n"))];
  return parts.join("\n\n").split("\n").join(eol) + eol;
}

export type AddPanelsResult =
  | { changed: true; text: string; panels: number }
  /** `has-panels`: the note already has an `exo` block; nothing is added. */
  | { changed: false; reason: "has-panels"; text: string };

/**
 * Adds the default panels to a metric note's text unless it already has an `exo` block
 * (idempotent). The section goes before the closing `---` / `**See also:**` footer when the note
 * has one, otherwise at the end. Nothing else in the note changes; CRLF notes stay CRLF.
 */
export function addDefaultPanels(text: string, d: PanelTemplateInput): AddPanelsResult {
  if (parseNotePanels(text).panels.length > 0) return { changed: false, reason: "has-panels", text };
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const section = renderDefaultPanels(d, eol);
  const count = defaultPanels(d).length;

  const lines = text.split("\n");
  const bodyLines = splitFrontMatter(text).body.split("\n").length;
  const bodyStart = lines.length - bodyLines;
  const bare = (i: number): string => (lines[i] ?? "").replace(/\r$/, "").trim();
  // The footer: a `---` line followed (after blank lines) by a "**See also:**" line.
  let footer = -1;
  for (let i = lines.length - 1; i >= bodyStart; i--) {
    if (bare(i) !== "---") continue;
    let j = i + 1;
    while (j < lines.length && bare(j) === "") j++;
    if (bare(j).startsWith("**See also:**")) {
      footer = i;
      break;
    }
  }
  if (footer >= 0) {
    const before = lines.slice(0, footer).join("\n");
    const after = lines.slice(footer).join("\n");
    const gap = /(\r?\n){2}$/.test(before) || before === "" ? "" : /\r?\n$/.test(before) ? eol : eol + eol;
    return { changed: true, panels: count, text: `${before}${gap}${section}${eol}${after}` };
  }
  const gap = text === "" ? "" : /(\r?\n){2}$/.test(text) ? "" : /\r?\n$/.test(text) ? eol : eol + eol;
  return { changed: true, panels: count, text: `${text}${gap}${section}` };
}

/** A new metric note with its default panels: what `exo` writes when it creates a metric. */
export function renderNewMetricNote(def: MetricDeclaration, date: string): string {
  const r = addDefaultPanels(renderMetricNote(def, date), def);
  return r.text;
}
