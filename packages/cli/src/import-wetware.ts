// `exo import wetware`: the pure part. Parses and validates a Wetware export (the JSON produced by
// scripts/wetware-export.sql) and plans the import against a loaded vault: the metric notes to
// create, the registry records, the capture and the events, and a report of what it would do.
// No fs, no git, no clock: the command (commands/import.ts) supplies the export text, the vault,
// the time and an id factory, takes the lock and writes the plan with applyWrite().
//
// The mapping and the time rules are docs/commands.md "exo import wetware". In short:
//   exercises (reps)          entity records under gym.set, name = name_key, with tags
//   exercises (timed, used)   a metric resolved by name (exact only), else --map, else sport.<slug>
//   workout entries           gym.set events (sets) or events of the timed exercise's metric
//   body_weight_entries       body.weight events
//   diary_entries             food.meal events
//   goals                     compared with goal_week, never written into an existing note
// Every event: tz UTC, date = entry_date, src import-wetware, dedupe_key wetware:<table>:<id>,
// capture = the run's capture id.

import {
  buildCapture,
  buildEvent,
  canonicalEntityName,
  createUlidFactory,
  entityRecordIds,
  isDate,
  isMetricId,
  localToUtc,
  metricNotePath,
  metricSlug,
  normalizeInstant,
  normalizeMeasurement,
  proposeMetric,
  renderNewMetricNote,
  fold,
  validateEntity,
  type CaptureRecord,
  type EntityRecord,
  type EventRecord,
  type Located,
  type MetricDef,
  type Registry,
  type RegistryRecord,
  type ResolvedLog,
  ulidTime,
} from "@exoglia/core";

export const IMPORT_WRITER = "import-wetware";

/** `1 event`, `2 events`. */
function counted(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
/** Zone of the noon fallback for backfilled rows. */
export const BACKFILL_TZ = "Europe/Kyiv";

// ---------------------------------------------------------------------------------------------
// Export shape

export interface WetwareExercise {
  id: number;
  name: string;
  name_key: string | null;
  modality: "reps" | "timed";
  tags: string[];
}

export interface WetwareWorkoutEntry {
  id: number;
  entry_date: string;
  exercise_id: number;
  duration_min: number | null;
  reps: number | null;
  weight_kg: number | null;
  height_cm: number | null;
  distance_km: number | null;
  created_at: string;
}

export interface WetwareGoal {
  id: number;
  kind: string;
  metric: string | null;
  exercise_id: number | null;
  target_value: number | null;
  status: string | null;
}

export interface WetwareBodyWeight {
  id: number;
  weight_kg: number;
  recorded_at: string;
}

export interface WetwareDiaryEntry {
  id: number;
  entry_date: string;
  meal_label: string | null;
  description: string;
  quantity_g: number | null;
  kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  source_type: string;
  created_at: string;
}

export interface WetwareExport {
  source: "wetware";
  exported_at: string;
  exercises: WetwareExercise[];
  workout_entries: WetwareWorkoutEntry[];
  goals: WetwareGoal[];
  body_weight_entries: WetwareBodyWeight[];
  diary_entries: WetwareDiaryEntry[];
}

export type WetwareTable = "exercises" | "workout_entries" | "goals" | "body_weight_entries" | "diary_entries";
const TABLES: readonly WetwareTable[] = ["exercises", "workout_entries", "goals", "body_weight_entries", "diary_entries"];

/** One problem with the input or with a row: names the table and the row id when there is one. */
export interface ImportProblem {
  table?: WetwareTable | "export" | "map";
  id?: number;
  message: string;
}

export type ImportResult<T> = { ok: true; value: T } | { ok: false; problems: ImportProblem[] };

/** "workout_entries #12: message", or just the message. */
export function formatProblem(p: ImportProblem): string {
  const where = p.table === undefined ? "" : p.id === undefined ? `${p.table}: ` : `${p.table} #${p.id}: `;
  return `${where}${p.message}`;
}

// ---------------------------------------------------------------------------------------------
// Parsing and validation

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const describe = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "an array" : `${typeof v} ${JSON.stringify(v)}`);
/** `<field> must be <want>, got <what>`, or `<field> is missing (expected <want>)` when it is absent. */
const mustBe = (field: string, want: string, v: unknown): string =>
  v === undefined ? `${field} is missing (expected ${want})` : `${field} must be ${want}, got ${describe(v)}`;

class RowChecker {
  readonly problems: ImportProblem[] = [];
  constructor(
    private readonly table: WetwareTable,
    private readonly row: Obj,
    private readonly id: number | undefined,
  ) {}
  private fail(field: string, want: string): void {
    const has = Object.hasOwn(this.row, field);
    this.problems.push({
      table: this.table,
      ...(this.id === undefined ? {} : { id: this.id }),
      message: has ? `${field} must be ${want}, got ${describe(this.row[field])}` : `${field} is missing (expected ${want})`,
    });
  }
  string(field: string, nullable = false): string | null {
    const v = this.row[field];
    if (typeof v === "string") return v;
    if (nullable && (v === null || v === undefined)) return null;
    this.fail(field, nullable ? "a string or null" : "a string");
    return null;
  }
  nonEmptyString(field: string): string | null {
    const v = this.row[field];
    if (typeof v === "string" && v.trim() !== "") return v;
    this.fail(field, "a non-empty string");
    return null;
  }
  number(field: string, nullable = false): number | null {
    const v = this.row[field];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (nullable && (v === null || v === undefined)) return null;
    this.fail(field, nullable ? "a number or null" : "a number");
    return null;
  }
  integer(field: string, nullable = false): number | null {
    const v = this.row[field];
    if (typeof v === "number" && Number.isSafeInteger(v)) return v;
    if (nullable && (v === null || v === undefined)) return null;
    this.fail(field, nullable ? "an integer or null" : "an integer");
    return null;
  }
  date(field: string): string | null {
    const v = this.row[field];
    if (isDate(v)) return v;
    this.fail(field, "a date YYYY-MM-DD");
    return null;
  }
  instant(field: string): string | null {
    const v = this.row[field];
    if (typeof v === "string" && normalizeInstant(v) !== null) return v;
    this.fail(field, "an ISO-8601 instant with Z or an offset");
    return null;
  }
  stringArray(field: string): string[] | null {
    const v = this.row[field];
    if (v === null || v === undefined) return [];
    if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v as string[];
    this.fail(field, "an array of strings");
    return null;
  }
}

/**
 * Parses the text of a Wetware export and checks every field the mapping needs. Unknown fields
 * are ignored. Every problem is collected (not just the first), each naming its table and row id.
 */
export function parseWetwareExport(text: string): ImportResult<WetwareExport> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, problems: [{ table: "export", message: `not valid JSON: ${(e as Error).message}` }] };
  }
  if (!isObj(data)) return { ok: false, problems: [{ table: "export", message: "expected a JSON object at the top level" }] };
  const problems: ImportProblem[] = [];
  if (data.source !== "wetware")
    problems.push({ table: "export", message: mustBe("source", '"wetware"', data.source) });
  if (typeof data.exported_at !== "string" || normalizeInstant(data.exported_at) === null)
    problems.push({ table: "export", message: mustBe("exported_at", "an ISO-8601 instant", data.exported_at) });
  for (const t of TABLES) {
    if (!Array.isArray(data[t])) problems.push({ table: t, message: `the export has no "${t}" array` });
  }
  if (problems.length > 0) return { ok: false, problems };

  const out: WetwareExport = {
    source: "wetware",
    exported_at: data.exported_at as string,
    exercises: [],
    workout_entries: [],
    goals: [],
    body_weight_entries: [],
    diary_entries: [],
  };

  const rows = <T>(table: WetwareTable, build: (c: RowChecker, row: Obj, id: number) => T | null): T[] => {
    const list: T[] = [];
    const seen = new Set<number>();
    ((data as Obj)[table] as unknown[]).forEach((raw, i) => {
      if (!isObj(raw)) {
        problems.push({ table, message: `row ${i + 1} is not an object` });
        return;
      }
      const rawId = raw.id;
      const id = typeof rawId === "number" && Number.isSafeInteger(rawId) ? rawId : undefined;
      const c = new RowChecker(table, raw, id);
      if (id === undefined) {
        problems.push({ table, message: `row ${i + 1}: ${mustBe("id", "an integer", rawId)}` });
        return;
      }
      if (seen.has(id)) {
        problems.push({ table, id, message: "duplicate id" });
        return;
      }
      seen.add(id);
      const value = build(c, raw, id);
      problems.push(...c.problems);
      if (value !== null && c.problems.length === 0) list.push(value);
    });
    return list.sort((a, b) => (a as { id: number }).id - (b as { id: number }).id);
  };

  out.exercises = rows("exercises", (c, row, id) => {
    const name = c.nonEmptyString("name");
    const name_key = c.string("name_key", true);
    const tags = c.stringArray("tags");
    const modality = row.modality;
    if (modality !== "reps" && modality !== "timed") {
      c.problems.push({ table: "exercises", id, message: mustBe("modality", '"reps" or "timed"', modality) });
      return null;
    }
    if (name === null || tags === null) return null;
    return { id, name, name_key: name_key !== null && name_key.trim() !== "" ? name_key : null, modality, tags };
  });
  const exercises = new Map(out.exercises.map((e) => [e.id, e]));

  const rawExerciseIds = new Set((data.exercises as unknown[]).map((e) => (isObj(e) ? e.id : undefined)));
  out.workout_entries = rows("workout_entries", (c, _row, id) => {
    const entry_date = c.date("entry_date");
    const exercise_id = c.integer("exercise_id");
    const created_at = c.instant("created_at");
    const duration_min = c.number("duration_min", true);
    const reps = c.integer("reps", true);
    const weight_kg = c.number("weight_kg", true);
    const height_cm = c.number("height_cm", true);
    const distance_km = c.number("distance_km", true);
    if (c.problems.length > 0 || entry_date === null || exercise_id === null || created_at === null) return null;
    const ex = exercises.get(exercise_id);
    const bad = (message: string): null => {
      c.problems.push({ table: "workout_entries", id, message });
      return null;
    };
    if (!ex) {
      return rawExerciseIds.has(exercise_id)
        ? bad(`exercise_id ${exercise_id} refers to an exercise that failed validation`)
        : bad(`exercise_id ${exercise_id} is not in exercises`);
    }
    if (ex.modality === "reps") {
      if (reps === null) return bad(`reps is missing for a set of reps exercise "${ex.name}"`);
      if (duration_min !== null) return bad(`duration_min is set on a set of reps exercise "${ex.name}"`);
    } else {
      if (duration_min === null) return bad(`duration_min is missing for timed exercise "${ex.name}"`);
      for (const [k, v] of [
        ["reps", reps],
        ["weight_kg", weight_kg],
        ["height_cm", height_cm],
      ] as const)
        if (v !== null) return bad(`${k} is set on an entry of timed exercise "${ex.name}"; the mapping has no place for it`);
    }
    return { id, entry_date, exercise_id, duration_min, reps, weight_kg, height_cm, distance_km, created_at };
  });

  out.goals = rows("goals", (c, _row, id) => {
    const kind = c.string("kind");
    const metric = c.string("metric", true);
    const exercise_id = c.integer("exercise_id", true);
    const target_value = c.number("target_value", true);
    const status = c.string("status", true);
    if (kind === null) return null;
    return { id, kind, metric, exercise_id, target_value, status };
  });

  out.body_weight_entries = rows("body_weight_entries", (c, _row, id) => {
    const weight_kg = c.number("weight_kg");
    const recorded_at = c.instant("recorded_at");
    if (weight_kg === null || recorded_at === null) return null;
    return { id, weight_kg, recorded_at };
  });

  out.diary_entries = rows("diary_entries", (c, _row, id) => {
    const entry_date = c.date("entry_date");
    const meal_label = c.string("meal_label", true);
    const description = c.string("description");
    const quantity_g = c.number("quantity_g", true);
    const kcal = c.number("kcal");
    const protein_g = c.number("protein_g");
    const fat_g = c.number("fat_g");
    const carbs_g = c.number("carbs_g");
    const source_type = c.string("source_type");
    const created_at = c.instant("created_at");
    if (c.problems.length > 0) return null;
    return {
      id,
      entry_date: entry_date!,
      meal_label,
      description: description!,
      quantity_g,
      kcal: kcal!,
      protein_g: protein_g!,
      fat_g: fat_g!,
      carbs_g: carbs_g!,
      source_type: source_type!,
      created_at: created_at!,
    };
  });

  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: out };
}

/**
 * Parses `--map` values (`<exercise name>=<metric id>`, split at the last `=`). Names are matched
 * folded against the timed exercises.
 */
export function parseMaps(values: readonly string[]): ImportResult<Map<string, string>> {
  const out = new Map<string, string>();
  const problems: ImportProblem[] = [];
  for (const v of values) {
    const i = v.lastIndexOf("=");
    const name = i > 0 ? v.slice(0, i).trim() : "";
    const metric = i > 0 ? v.slice(i + 1).trim() : "";
    if (name === "" || metric === "") {
      problems.push({ table: "map", message: `--map ${JSON.stringify(v)}: expected "<exercise name>=<metric id>"` });
      continue;
    }
    if (!isMetricId(metric)) {
      problems.push({ table: "map", message: `--map ${JSON.stringify(v)}: ${JSON.stringify(metric)} is not a valid metric id (e.g. sport.sparring)` });
      continue;
    }
    const key = fold(name);
    if (out.has(key) && out.get(key) !== metric) {
      problems.push({ table: "map", message: `--map gives two metrics for ${JSON.stringify(name)}` });
      continue;
    }
    out.set(key, metric);
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: out };
}

// ---------------------------------------------------------------------------------------------
// Planning

export interface PlanInput {
  data: WetwareExport;
  /** Base name of the export file (for the capture text and the report). */
  fileName: string;
  /** The vault as loaded under the lock. */
  /** `registryRecords`: when given, a re-declared entity gets an id after every earlier declaration of it. */
  vault: { log: ResolvedLog; registry: Registry; registryRecords?: readonly Located<RegistryRecord>[] };
  /** The run's instant (capture and entity `recorded_at`). */
  now: Date;
  /** The local day used as `created`/`updated` of new notes, `YYYY-MM-DD`. */
  today: string;
  /** Id factory (monotonic ULIDs). Called in the documented order. */
  newId: () => string;
  /** Folded exercise name → metric id, from `--map`. */
  maps?: ReadonlyMap<string, string>;
}

export type TimedHow = "resolved" | "mapped" | "created" | "mapped-created";

export interface ImportReport {
  file: string;
  exported_at: string;
  /** Rows in the export, per table. */
  rows: Record<WetwareTable, number>;
  /** Per metric id (sorted): events this run would append, and rows skipped as already imported. */
  metrics: { metric: string; to_import: number; already_imported: number }[];
  totals: { to_import: number; already_imported: number };
  entities: {
    to_declare: { name: string; tags: string[] }[];
    already_declared: string[];
  };
  notes: { path: string; metric: string; goal_week: number | null }[];
  timed: { exercise: string; exercise_id: number; entries: number; metric: string; how: TimedHow }[];
  goals: {
    id: number;
    kind: string;
    metric: string | null;
    exercise: string | null;
    target: number | null;
    status: string | null;
    outcome: "matches" | "mismatch" | "set-on-new-note" | "not-imported";
    metric_id?: string;
    goal_week?: number | null;
    reason?: string;
  }[];
  skipped: {
    already_imported: Record<"workout_entries" | "body_weight_entries" | "diary_entries", number>;
    exercises: { exercise: string; exercise_id: number; reason: string }[];
    capture_dedupe_key_exists: boolean;
  };
}

export interface ImportPlan {
  /** True when the run would write nothing at all (no capture, no commit). */
  empty: boolean;
  notes: { path: string; text: string }[];
  registryRecords: EntityRecord[];
  /** The capture (first) then the events; empty when `empty`. */
  logRecords: (CaptureRecord | EventRecord)[];
  capture: CaptureRecord | null;
  events: EventRecord[];
  message: string;
  report: ImportReport;
}

const SET_METRIC = "gym.set";
const WEIGHT_METRIC = "body.weight";
const FOOD_METRIC = "food.meal";

function utcDateOf(instant: string): string {
  return normalizeInstant(instant)!.slice(0, 10);
}

/** `ts` per the docs: created_at when its UTC date is entry_date, else 12:00 Kyiv on entry_date. */
export function wetwareTs(entryDate: string, createdAt: string): string {
  const created = normalizeInstant(createdAt);
  if (created === null) throw new Error(`not an instant: ${createdAt}`);
  if (created.slice(0, 10) === entryDate) return created;
  const noon = localToUtc(`${entryDate}T12:00`, BACKFILL_TZ);
  if (noon === null) throw new Error(`cannot place 12:00 ${BACKFILL_TZ} on ${entryDate}`);
  return noon;
}

const upperFirst = (s: string): string => {
  const [h, ...rest] = Array.from(s);
  return h === undefined ? s : h.toUpperCase() + rest.join("");
};

/** Plans the import. Never writes; never throws on bad data (returns problems instead). */
export function planImport(input: PlanInput): ImportResult<ImportPlan> {
  const { data, vault, newId } = input;
  const { registry, log } = vault;
  const maps = input.maps ?? new Map<string, string>();
  const problems: ImportProblem[] = [];
  const nowIso = input.now.toISOString();

  const exercises = new Map(data.exercises.map((e) => [e.id, e]));
  const entriesOf = new Map<number, number>();
  for (const w of data.workout_entries) entriesOf.set(w.exercise_id, (entriesOf.get(w.exercise_id) ?? 0) + 1);
  const canonical = (e: WetwareExercise): string => canonicalEntityName(e.name_key ?? e.name);

  const report: ImportReport = {
    file: input.fileName,
    exported_at: data.exported_at,
    rows: {
      exercises: data.exercises.length,
      workout_entries: data.workout_entries.length,
      goals: data.goals.length,
      body_weight_entries: data.body_weight_entries.length,
      diary_entries: data.diary_entries.length,
    },
    metrics: [],
    totals: { to_import: 0, already_imported: 0 },
    entities: { to_declare: [], already_declared: [] },
    notes: [],
    timed: [],
    goals: [],
    skipped: {
      already_imported: { workout_entries: 0, body_weight_entries: 0, diary_entries: 0 },
      exercises: [],
      capture_dedupe_key_exists: false,
    },
  };

  // Metric definitions: the registry's plus the notes this run creates.
  const created = new Map<string, MetricDef>();
  const metricDef = (id: string): MetricDef | undefined => created.get(id) ?? registry.metric(id);

  // Goal targets per exercise (first maintain/total_duration_min goal by id), for new notes.
  const durationGoal = (g: WetwareGoal): boolean => g.kind === "maintain" && g.metric === "total_duration_min" && g.exercise_id !== null;
  const goalFor = new Map<number, number>();
  for (const g of data.goals)
    if (durationGoal(g) && g.target_value !== null && !goalFor.has(g.exercise_id!)) goalFor.set(g.exercise_id!, g.target_value);

  // 1. Timed exercises → metrics.
  const usedMaps = new Set<string>();
  const timedMetric = new Map<number, string>();
  for (const ex of data.exercises) {
    if (ex.modality !== "timed") continue;
    const n = entriesOf.get(ex.id) ?? 0;
    if (n === 0) {
      report.skipped.exercises.push({ exercise: ex.name, exercise_id: ex.id, reason: "timed exercise without entries" });
      continue;
    }
    const mapped = maps.get(fold(ex.name));
    let metric: string;
    let how: TimedHow;
    if (mapped !== undefined) {
      usedMaps.add(fold(ex.name));
      metric = mapped;
      how = metricDef(mapped) ? "mapped" : "mapped-created";
    } else {
      const r = registry.resolveMetric(ex.name);
      if (r.kind === "exact") {
        metric = r.target.metric;
        how = "resolved";
      } else if (r.kind === "close" && r.ambiguous) {
        problems.push({
          table: "exercises",
          id: ex.id,
          message: `timed exercise "${ex.name}" names more than one metric (${[r.best, ...r.others].map((c) => c.target.metric).join(", ")}); pass --map "${ex.name}=<metric id>"`,
        });
        continue;
      } else {
        const slug = metricSlug(ex.name);
        if (slug === "" || !/^[\x20-\x7e]*$/.test(ex.name)) {
          problems.push({
            table: "exercises",
            id: ex.id,
            message: `timed exercise "${ex.name}" has no ASCII name to derive a metric id from; pass --map "${ex.name}=<metric id>" (e.g. sport.<name>)`,
          });
          continue;
        }
        metric = `sport.${slug}`;
        how = metricDef(metric) ? "resolved" : "created";
      }
    }
    if ((how === "created" || how === "mapped-created") && !created.has(metric)) {
      const p = proposeMetric(registry, {
        name: ex.name,
        value: 1,
        unit: "min",
        suggest: { metric, title: upperFirst(ex.name.trim()), value_type: "duration", unit: "min", agg: "sum", aliases: [ex.name] },
      });
      if (!p.ok) {
        for (const q of p.problems) problems.push({ table: "exercises", id: ex.id, message: `cannot create ${metric} for "${ex.name}": ${q.message}` });
        continue;
      }
      const def: MetricDef = { ...p.value, goal_week: goalFor.get(ex.id) ?? null, path: metricNotePath(metric) };
      created.set(metric, def);
      report.notes.push({ path: def.path, metric, goal_week: def.goal_week });
    }
    timedMetric.set(ex.id, metric);
    report.timed.push({ exercise: ex.name, exercise_id: ex.id, entries: n, metric, how });
  }
  for (const key of maps.keys())
    if (!usedMaps.has(key))
      problems.push({ table: "map", message: `--map names ${JSON.stringify(key)}, which is not a timed exercise with entries in this export` });

  // Metrics the rows need must exist.
  const needs: [string, number][] = [
    [SET_METRIC, data.workout_entries.filter((w) => exercises.get(w.exercise_id)?.modality === "reps").length + data.exercises.filter((e) => e.modality === "reps").length],
    [WEIGHT_METRIC, data.body_weight_entries.length],
    [FOOD_METRIC, data.diary_entries.length],
  ];
  for (const [m, n] of needs)
    if (n > 0 && !metricDef(m)) problems.push({ table: "export", message: `metric ${m} is not declared in this vault (no Metrics/${m}.md)` });

  if (problems.length > 0) return { ok: false, problems };

  // 2. The capture id comes first.
  const captureId = newId();

  // 3. Entity declarations for reps exercises (id order). Identical ones are skipped.
  const entityKind = metricDef(SET_METRIC)?.entity ?? "exercise";
  const registryRecords: EntityRecord[] = [];
  const declared = new Set<string>();
  for (const ex of data.exercises) {
    if (ex.modality !== "reps") continue;
    const name = canonical(ex);
    const decl = { metric: SET_METRIC, entity_kind: entityKind, name, tags: [...ex.tags] };
    if (declared.has(fold(name))) continue; // two exercises with one canonical name: declared once
    declared.add(fold(name));
    // An entity that is already declared is never declared again: a later declaration (facets,
    // a description, set with exo entity set) would lose to a newer import record, and a merge or
    // alias keyed by the name keeps working either way.
    if (registry.hasEntityDeclaration(decl) || registry.entity(SET_METRIC, entityKind, name) !== undefined || registry.canonicalEntity(SET_METRIC, name, entityKind) !== undefined) {
      report.entities.already_declared.push(name);
      continue;
    }
    // A re-declaration wins only when its id is the greatest of the entity's declarations, also
    // against a declaration made on a clone whose clock is ahead.
    const earlier = vault.registryRecords === undefined ? [] : entityRecordIds(vault.registryRecords, decl);
    const id = newId();
    const r = validateEntity({ kind: "entity", id: earlier.every((x) => x < id) ? id : createUlidFactory({ now: () => Math.max(input.now.getTime(), ...earlier.map((x) => ulidTime(x) + 1)) })(), recorded_at: nowIso, src: IMPORT_WRITER, ...decl, aliases: [], capture: captureId });
    if (!r.ok) {
      for (const q of r.problems) problems.push({ table: "exercises", id: ex.id, message: q.message });
      continue;
    }
    registryRecords.push(r.value);
    report.entities.to_declare.push({ name, tags: decl.tags });
  }

  // 4. Set indexes over the WHOLE export: position by id within (entry_date, exercise name).
  const setIndex = new Map<number, number>();
  {
    const counters = new Map<string, number>();
    for (const w of data.workout_entries) {
      const ex = exercises.get(w.exercise_id)!;
      if (ex.modality !== "reps") continue;
      const key = `${w.entry_date}\u0000${fold(canonical(ex))}`;
      const n = (counters.get(key) ?? 0) + 1;
      counters.set(key, n);
      setIndex.set(w.id, n);
    }
  }
  // Existing gym.set sessions per date (the most recent resolved event of that date wins).
  const sessions = new Map<string, string>();
  for (const e of log.events) if (e.metric === SET_METRIC && e.session) sessions.set(e.date, e.session);

  const counts = new Map<string, { to_import: number; already_imported: number }>();
  const count = (metric: string, field: "to_import" | "already_imported"): void => {
    const c = counts.get(metric) ?? { to_import: 0, already_imported: 0 };
    c[field]++;
    counts.set(metric, c);
  };

  const events: EventRecord[] = [];
  const addEvent = (
    table: "workout_entries" | "body_weight_entries" | "diary_entries",
    rowId: number,
    metric: string,
    m: { value?: number; unit?: string; attrs: Record<string, unknown> },
    ts: string,
    recordedAt: string,
    expectDate: string | null,
    session?: () => string,
  ): void => {
    const def = metricDef(metric)!;
    const dedupe_key = `wetware:${table}:${rowId}`;
    if (log.dedupeKeys.has(dedupe_key)) {
      report.skipped.already_imported[table]++;
      count(metric, "already_imported");
      return;
    }
    const nm = normalizeMeasurement(def, { value: m.value, unit: m.unit, attrs: m.attrs });
    if (!nm.ok) {
      for (const q of nm.problems) problems.push({ table, id: rowId, message: `${metric}: ${q.message}` });
      return;
    }
    const sessionId = session?.();
    const r = buildEvent({
      id: newId(),
      ts,
      tz: "UTC",
      recorded_at: recordedAt,
      metric,
      ...(nm.value.value === null ? {} : { value: nm.value.value }),
      attrs: nm.value.attrs,
      src: IMPORT_WRITER,
      ...(sessionId === undefined ? {} : { session: sessionId }),
      capture: captureId,
      dedupe_key,
    });
    if (!r.ok) {
      for (const q of r.problems) problems.push({ table, id: rowId, message: `${metric}: ${q.message}` });
      return;
    }
    if (expectDate !== null && r.value.date !== expectDate) {
      problems.push({ table, id: rowId, message: `date came out ${r.value.date}, expected entry_date ${expectDate}` });
      return;
    }
    events.push(r.value);
    count(metric, "to_import");
  };

  // 5. Events: workout entries, body weights, diary entries, each by id.
  for (const w of data.workout_entries) {
    const ex = exercises.get(w.exercise_id)!;
    const ts = wetwareTs(w.entry_date, w.created_at);
    const recordedAt = normalizeInstant(w.created_at)!;
    if (ex.modality === "reps") {
      const attrs: Record<string, unknown> = { exercise: canonical(ex), set_index: setIndex.get(w.id)!, reps: w.reps };
      if (w.weight_kg !== null) attrs.kg = w.weight_kg;
      if (w.height_cm !== null) attrs.height_cm = w.height_cm;
      if (w.distance_km !== null) attrs.distance_km = w.distance_km;
      const session = (): string => {
        let s = sessions.get(w.entry_date);
        if (s === undefined) {
          s = newId();
          sessions.set(w.entry_date, s);
        }
        return s;
      };
      addEvent("workout_entries", w.id, SET_METRIC, { attrs }, ts, recordedAt, w.entry_date, session);
    } else {
      const attrs: Record<string, unknown> = {};
      if (w.distance_km !== null) attrs.distance_km = w.distance_km;
      addEvent("workout_entries", w.id, timedMetric.get(ex.id)!, { value: w.duration_min!, unit: "min", attrs }, ts, recordedAt, w.entry_date);
    }
  }
  for (const b of data.body_weight_entries) {
    const at = normalizeInstant(b.recorded_at)!;
    addEvent("body_weight_entries", b.id, WEIGHT_METRIC, { value: b.weight_kg, unit: "kg", attrs: {} }, at, at, null);
  }
  for (const d of data.diary_entries) {
    const attrs: Record<string, unknown> = { description: d.description };
    if (d.meal_label !== null) attrs.meal = d.meal_label;
    if (d.quantity_g !== null) attrs.quantity_g = d.quantity_g;
    attrs.protein_g = d.protein_g;
    attrs.fat_g = d.fat_g;
    attrs.carbs_g = d.carbs_g;
    attrs.source_type = d.source_type;
    addEvent("diary_entries", d.id, FOOD_METRIC, { value: d.kcal, unit: "kcal", attrs }, wetwareTs(d.entry_date, d.created_at), normalizeInstant(d.created_at)!, d.entry_date);
  }
  if (problems.length > 0) return { ok: false, problems };

  // 6. Goals.
  for (const g of data.goals) {
    const ex = g.exercise_id === null ? undefined : exercises.get(g.exercise_id);
    const base = { id: g.id, kind: g.kind, metric: g.metric, exercise: ex?.name ?? null, target: g.target_value, status: g.status };
    const notImported = (reason: string): void => void report.goals.push({ ...base, outcome: "not-imported", reason });
    if (!durationGoal(g)) {
      notImported(`kind ${g.kind}${g.metric === null ? "" : ` / ${g.metric}`} is not a weekly minutes goal`);
      continue;
    }
    if (!ex) {
      notImported(`exercise ${g.exercise_id} is not in the export`);
      continue;
    }
    if (ex.modality !== "timed") {
      notImported(`exercise "${ex.name}" is not timed`);
      continue;
    }
    const metric = timedMetric.get(ex.id);
    if (metric === undefined) {
      notImported(`timed exercise "${ex.name}" has no entries`);
      continue;
    }
    if (g.target_value === null) {
      notImported("no target_value");
      continue;
    }
    const def = metricDef(metric)!;
    const isNew = created.has(metric);
    if (isNew && def.goal_week === g.target_value && goalFor.get(ex.id) === g.target_value) {
      report.goals.push({ ...base, outcome: "set-on-new-note", metric_id: metric, goal_week: def.goal_week });
    } else {
      report.goals.push({
        ...base,
        outcome: def.goal_week === g.target_value ? "matches" : "mismatch",
        metric_id: metric,
        goal_week: def.goal_week,
      });
    }
  }

  // 7. Counts.
  const allMetrics = new Set<string>([...counts.keys()]);
  report.metrics = [...allMetrics]
    .sort()
    .map((metric) => ({ metric, ...counts.get(metric)! }));
  for (const m of report.metrics) {
    report.totals.to_import += m.to_import;
    report.totals.already_imported += m.already_imported;
  }

  // 8. Notes to create.
  const notes = [...created.values()].map((def) => ({ path: def.path, text: renderNewMetricNote(def, input.today) }));

  const empty = events.length === 0 && registryRecords.length === 0 && notes.length === 0;
  const captureKey = `wetware:import:${data.exported_at}`;
  report.skipped.capture_dedupe_key_exists = log.dedupeKeys.has(captureKey);
  let capture: CaptureRecord | null = null;
  if (!empty) {
    const n = (t: "workout_entries" | "body_weight_entries" | "diary_entries"): number =>
      events.filter((e) => e.dedupe_key!.startsWith(`wetware:${t}:`)).length;
    const text =
      `import wetware ${input.fileName} (exported ${data.exported_at}): ` +
      `${n("workout_entries")} workout entries, ${n("body_weight_entries")} body weights, ${n("diary_entries")} diary entries`;
    const r = buildCapture({
      id: captureId,
      recorded_at: nowIso,
      src: IMPORT_WRITER,
      text,
      ...(report.skipped.capture_dedupe_key_exists ? {} : { dedupe_key: captureKey }),
    });
    if (!r.ok) return { ok: false, problems: r.problems.map((q) => ({ table: "export" as const, message: `capture: ${q.message}` })) };
    capture = r.value;
  }

  const parts = [counted(events.length, "event"), counted(registryRecords.length, "entity", "entities")];
  if (notes.length > 0) parts.push(counted(notes.length, "new metric"));
  return {
    ok: true,
    value: {
      empty,
      notes,
      registryRecords,
      logRecords: capture ? [capture, ...events] : [],
      capture,
      events,
      message: `metrics: import wetware (${parts.join(", ")})`,
      report,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Output

export type ImportStatus = "dry_run" | "imported" | "nothing_to_import";

export interface ImportOutcome {
  status: ImportStatus;
  report: ImportReport;
  capture?: string;
  paths?: string[];
  commit?: string | null;
  /** The sync line (`Synced.`, `Stored locally; push pending (…).`). */
  sync?: string;
  sync_reason?: string | null;
}

/** The `--json` object. */
export function importJson(o: ImportOutcome): Record<string, unknown> {
  const r = o.report;
  return {
    status: o.status,
    file: r.file,
    exported_at: r.exported_at,
    rows: r.rows,
    metrics: r.metrics,
    totals: r.totals,
    entities: r.entities,
    notes: r.notes,
    timed: r.timed,
    goals: r.goals,
    skipped: r.skipped,
    ...(o.capture === undefined ? {} : { capture: o.capture, undo: `exo undo ${o.capture}` }),
    ...(o.paths === undefined ? {} : { paths: o.paths }),
    ...(o.commit === undefined ? {} : { commit: o.commit }),
    ...(o.sync === undefined ? {} : { sync: o.sync, sync_reason: o.sync_reason ?? null }),
  };
}

const HOW: Record<TimedHow, string> = {
  resolved: "existing metric",
  mapped: "--map, existing metric",
  created: "new note",
  "mapped-created": "--map, new note",
};

/** The text report. */
export function renderImportText(o: ImportOutcome): string[] {
  const r = o.report;
  const out: string[] = [];
  const src = `${r.file} (exported ${r.exported_at})`;
  if (o.status === "dry_run") out.push(`Dry run: nothing written. Wetware export ${src}`);
  else if (o.status === "imported")
    out.push(
      `Imported ${counted(r.totals.to_import, "event")}, ${counted(r.entities.to_declare.length, "entity", "entities")}, ${counted(r.notes.length, "note")} from ${src} · capture ${o.capture}`,
    );
  else out.push(`Nothing to import from ${src}: everything is already imported.`);

  const verb = o.status === "imported" ? "imported" : "to import";
  const rows = [["metric", verb, "already imported"], ...r.metrics.map((m) => [m.metric, String(m.to_import), String(m.already_imported)])];
  rows.push(["total", String(r.totals.to_import), String(r.totals.already_imported)]);
  const w0 = Math.max(...rows.map((x) => x[0]!.length));
  const w1 = Math.max(...rows.map((x) => x[1]!.length));
  out.push("Events per metric:");
  for (const x of rows) out.push(`  ${x[0]!.padEnd(w0)}  ${x[1]!.padStart(w1)}  ${x[2]!.padStart(x === rows[0] ? 0 : 16)}`);

  const ed = r.entities;
  out.push(
    `Entities (gym.set exercise): ${ed.to_declare.length} ${o.status === "imported" ? "declared" : "to declare"}, ${ed.already_declared.length} already declared`,
  );
  for (const e of ed.to_declare) out.push(`  + ${e.name}${e.tags.length ? ` [${e.tags.join(", ")}]` : ""}`);

  if (r.notes.length === 0) out.push("Notes to create: none");
  else {
    out.push(`Notes ${o.status === "imported" ? "created" : "to create"}:`);
    for (const n of r.notes) out.push(`  + ${n.path} (duration, min, sum${n.goal_week === null ? "" : `, goal_week ${n.goal_week}`})`);
  }

  out.push("Timed exercises:");
  if (r.timed.length === 0) out.push("  none with entries");
  for (const t of r.timed) out.push(`  ${t.exercise} → ${t.metric} (${HOW[t.how]}, ${counted(t.entries, "entry", "entries")})`);

  out.push("Goals:");
  if (r.goals.length === 0) out.push("  none");
  for (const g of r.goals) {
    const what = `#${g.id} ${g.kind}${g.metric ? ` ${g.metric}` : ""}${g.exercise ? ` on ${g.exercise}` : ""}${g.target === null ? "" : ` = ${g.target}`}`;
    if (g.outcome === "matches") out.push(`  ${what}: matches ${g.metric_id} goal_week ${g.goal_week}`);
    else if (g.outcome === "mismatch")
      out.push(
        `  ${what}: MISMATCH, ${g.metric_id} has goal_week ${g.goal_week ?? "none"}, Wetware ${g.target} (note not changed)`,
      );
    else if (g.outcome === "set-on-new-note") out.push(`  ${what}: goal_week ${g.goal_week} on the new note ${g.metric_id}`);
    else out.push(`  ${what}: not imported (${g.reason})`);
  }

  const s = r.skipped;
  const skippedRows = s.already_imported.workout_entries + s.already_imported.body_weight_entries + s.already_imported.diary_entries;
  out.push("Skipped:");
  if (skippedRows === 0 && s.exercises.length === 0) out.push("  nothing");
  if (skippedRows > 0)
    out.push(
      `  ${counted(skippedRows, "row")} already imported (workout entries ${s.already_imported.workout_entries}, body weights ${s.already_imported.body_weight_entries}, diary entries ${s.already_imported.diary_entries})`,
    );
  for (const e of s.exercises) out.push(`  exercise ${e.exercise}: ${e.reason}`);

  if (o.status === "imported" && o.capture) {
    out.push(`Undo: exo undo ${o.capture}`);
    if (o.sync) out.push(o.sync);
  }
  return out;
}
