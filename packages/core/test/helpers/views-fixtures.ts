// Fixtures shared by the engine/views/query/status tests.
import type { Database } from "sql.js";
import { buildDatabase, loadSqlJs } from "../../src/index.ts";
import type { CaptureRecord, EntityDef, EventRecord, MetricDef, ViewData } from "../../src/index.ts";
import { loadSqlWasm } from "./wasm.ts";

let counter = 0;

export function ev(date: string, metric: string, value?: number, extra: Partial<EventRecord> = {}): EventRecord {
  counter++;
  const id = `01EV${String(counter).padStart(22, "0")}`;
  const e: EventRecord = {
    kind: "event",
    id,
    ts: `${date}T10:00:00.000Z`,
    recorded_at: `${date}T10:05:00.000Z`,
    tz: "UTC",
    date,
    metric,
    attrs: {},
    src: "mac",
    ...extra,
  };
  if (value !== undefined) e.value = value;
  return e;
}

export function metric(id: string, extra: Partial<MetricDef> = {}): MetricDef {
  return {
    metric: id,
    title: id,
    value_type: "duration",
    unit: "min",
    agg: "sum",
    entity: null,
    aliases: [],
    tags: [],
    goal_week: null,
    goal_month: null,
    path: `Metrics/${id}.md`,
    ...extra,
  };
}

export const emptyData: ViewData = { events: [], captures: [], metrics: [], entities: [] };

export async function sqlJs() {
  return loadSqlJs(loadSqlWasm());
}

export async function dbWith(data: Partial<ViewData>): Promise<Database> {
  return buildDatabase(await sqlJs(), { ...emptyData, ...data });
}

export const capture = (id: string, text: string): CaptureRecord => ({
  kind: "capture",
  id,
  recorded_at: "2026-11-23T08:00:00.000Z",
  src: "mac",
  text,
});

export const entity = (m: string, name: string, extra: Partial<EntityDef> = {}): EntityDef => ({
  metric: m,
  kind: "exercise",
  name,
  tags: [],
  aliases: [],
  description: null,
  facets: {},
  src: "mac",
  recorded_at: "2026-11-01T00:00:00.000Z",
  ...extra,
});
