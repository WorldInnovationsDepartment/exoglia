// Loads resolved records into an in-memory SQLite database and exposes five read-only views.

import type { Database, SqlJsStatic } from "sql.js";
import { loadSqlJs, openDatabase } from "./engine.ts";
import type { WasmBytes } from "./engine.ts";
import type { CaptureRecord, EntityDef, EventRecord, MetricDef } from "./types.ts";
import { PLAN_VIEW_COLUMNS, PLAN_VIEW_NAMES, type PlanRows } from "./plan/views.ts";

export type ViewData = {
  /**
   * Rows of the plan views (`planRows`). Absent: the plan views exist and are empty, which is how a
   * host that loads plan data only for queries that name a `plan_` view keeps other queries fast.
   */
  plan?: PlanRows;
  /** Resolved events (see `resolve.ts`). */
  events: EventRecord[];
  captures: CaptureRecord[];
  metrics: MetricDef[];
  /** Entities that are not merged into another (`Registry.entities`). */
  entities: EntityDef[];
  /**
   * The canonical name of an entity name written in an event of `metric` (merges followed), or
   * undefined to keep the name as written (`Registry.canonicalEntity`). Absent: names stay as written.
   */
  canonicalEntity?: (metric: string, name: string) => string | undefined;
};

/** The documented columns of each view, in order. */
export const VIEW_COLUMNS = {
  events: [
    "id", "ts", "recorded_at", "tz", "date", "day", "week", "month", "metric", "entity", "value", "attrs", "src",
    "session", "capture", "dedupe_key",
  ],
  captures: ["id", "recorded_at", "src", "text", "dedupe_key"],
  metrics: [
    "metric", "title", "value_type", "unit", "agg", "entity", "aliases", "tags", "goal_week", "goal_month", "path",
  ],
  entities: ["metric", "kind", "name", "description", "facets", "tags", "aliases", "src", "recorded_at"],
  goals: ["metric", "period", "target", "agg", "unit"],
} as const;

const SCHEMA = `
create table _events (
  id text primary key, ts text not null, recorded_at text not null, tz text not null, date text not null,
  metric text not null, entity text, value real, attrs text not null, src text not null,
  session text, capture text, dedupe_key text
);
create index _events_metric on _events(metric);
create index _events_date on _events(date);
create table _captures (id text primary key, recorded_at text not null, src text not null, text text not null, dedupe_key text);
create table _metrics (
  metric text primary key, title text, value_type text, unit text, agg text, entity text,
  aliases text not null, tags text not null, goal_week real, goal_month real, path text
);
create table _entities (
  metric text, kind text, name text, description text, facets text not null, tags text not null,
  aliases text not null, src text, recorded_at text
);
create view events as select
  id, ts, recorded_at, tz, date, date as day,
  strftime('%G-W%V', date) as week,
  substr(date, 1, 7) as month,
  metric, entity, value, attrs, src, session, capture, dedupe_key
  from _events;
create view captures as select id, recorded_at, src, text, dedupe_key from _captures;
create view metrics as select
  metric, title, value_type, unit, agg, entity, aliases, tags, goal_week, goal_month, path from _metrics;
create view entities as select metric, kind, name, description, facets, tags, aliases, src, recorded_at from _entities;
create view goals as
  select metric, 'week' as period, goal_week as target, agg, unit from _metrics where goal_week is not null
  union all
  select metric, 'month' as period, goal_month as target, agg, unit from _metrics where goal_month is not null;
${PLAN_VIEW_NAMES.map((v) => {
  const cols = PLAN_VIEW_COLUMNS[v].join(", ");
  return `create table _${v} (${cols});\ncreate view ${v} as select ${cols} from _${v};`;
}).join("\n")}
`;

/**
 * Builds the database: base tables `_events`, `_captures`, `_metrics`, `_entities`, the five views,
 * then `PRAGMA query_only = ON` so the engine itself refuses writes.
 */
export function buildDatabase(SQL: SqlJsStatic, data: ViewData, opts: { minVersion?: string } = {}): Database {
  const db = openDatabase(SQL, opts);
  const entityKeys = new Map<string, string>();
  for (const m of data.metrics) if (m.entity !== null) entityKeys.set(m.metric, m.entity);
  try {
    db.exec(SCHEMA);
    db.exec("begin");
    try {
      insertAll(
        db,
        "insert into _events values (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        data.events.map((e) => {
          const { entity, attrs } = canonicalAttrs(e, entityKeys, data.canonicalEntity);
          return [
            e.id, e.ts, e.recorded_at, e.tz, e.date, e.metric, entity, e.value ?? null, JSON.stringify(attrs),
            e.src, e.session ?? null, e.capture ?? null, e.dedupe_key ?? null,
          ];
        }),
      );
      insertAll(
        db,
        "insert into _captures values (?,?,?,?,?)",
        data.captures.map((c) => [c.id, c.recorded_at, c.src, c.text, c.dedupe_key ?? null]),
      );
      insertAll(
        db,
        "insert into _metrics values (?,?,?,?,?,?,?,?,?,?,?)",
        data.metrics.map((m) => [
          m.metric, m.title, m.value_type, m.unit, m.agg, m.entity, JSON.stringify(m.aliases),
          JSON.stringify(m.tags), m.goal_week, m.goal_month, m.path,
        ]),
      );
      insertAll(
        db,
        "insert into _entities values (?,?,?,?,?,?,?,?,?)",
        data.entities.map((n) => [
          n.metric, n.kind, n.name, n.description ?? null, JSON.stringify(n.facets ?? {}), JSON.stringify(n.tags),
          JSON.stringify(n.aliases), n.src, n.recorded_at,
        ]),
      );
      if (data.plan !== undefined)
        for (const v of PLAN_VIEW_NAMES) {
          const n = PLAN_VIEW_COLUMNS[v].length;
          insertAll(db, `insert into _${v} values (${Array.from({ length: n }, () => "?").join(",")})`, data.plan[v]);
        }
      db.exec("commit");
    } catch (e) {
      db.exec("rollback");
      throw e;
    }
    db.exec("pragma query_only = on");
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

/**
 * The `entity` column and the `attrs` of an event in the views: for a metric that declares an
 * entity and an event whose entity attribute is text, the canonical name (merges followed) in both;
 * the name as written when it does not resolve exactly. Otherwise null and `attrs` untouched.
 */
function canonicalAttrs(
  e: EventRecord,
  entityKeys: ReadonlyMap<string, string>,
  canonical: ViewData["canonicalEntity"],
): { entity: string | null; attrs: Record<string, unknown> } {
  const attrs = e.attrs ?? {};
  const key = entityKeys.get(e.metric);
  if (key === undefined) return { entity: null, attrs };
  const written = attrs[key];
  if (typeof written !== "string") return { entity: null, attrs };
  const name = canonical?.(e.metric, written) ?? written;
  return { entity: name, attrs: name === written ? attrs : { ...attrs, [key]: name } };
}

function insertAll(db: Database, sql: string, rows: (string | number | null)[][]): void {
  const stmt = db.prepare(sql);
  try {
    for (const row of rows) {
      stmt.run(row);
    }
  } finally {
    stmt.free();
  }
}

/** Convenience: initialise sql.js from wasm bytes and build the database in one call. */
export async function openViews(wasm: WasmBytes, data: ViewData): Promise<Database> {
  return buildDatabase(await loadSqlJs(wasm), data);
}
