// Entity description and facets, merge records, resolution through merges, merge cycles, the
// canonical names in the views and the set-metric panels (change unify-exercise-taxonomy, tasks
// 1.1-1.4, 2.1, 2.2 and 6.1).
import { describe, expect, test } from "bun:test";
import type { Database } from "sql.js";
import {
  buildDatabase,
  buildEntity,
  buildMerge,
  buildMergeRemoved,
  buildRegistry,
  checkEntityFacets,
  entityCandidates,
  loadMetrics,
  mergeRecordIds,
  mergeWouldCycle,
  parseMetricNote,
  parseNotePanels,
  parseRegistryFile,
  proposeEntity,
  renderMetricNote,
  renderNewMetricNote,
  runPanel,
  serializeRecords,
  validateEntity,
  validateMerge,
  validateMergeRemoved,
  validateRegistryRecord,
  viewDataOf,
  type EventRecord,
  type Located,
  type MetricNoteInput,
  type Registry,
  type RegistryRecord,
} from "../src/index.ts";
import { REAL_NOTES } from "./helpers/metric-notes.ts";
import { dbWith, ev, metric, sqlJs } from "./helpers/views-fixtures.ts";

const REC = "2026-11-19T16:50:02.000Z";
const TODAY = "2026-11-23";

function id(n: number): string {
  return `01KAM8X${String(n).padStart(19, "0")}`;
}

function rec(obj: Record<string, unknown>, src = "mac"): RegistryRecord {
  const r = validateRegistryRecord({ recorded_at: REC, src, ...obj });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.value;
}

const GYM = { metric: "gym.set", entity_kind: "exercise" };
const entity = (n: number, name: string, extra: Record<string, unknown> = {}, src = "mac") =>
  rec({ kind: "entity", id: id(n), ...GYM, name, tags: [], aliases: [], ...extra }, src);
const merge = (n: number, from: string, into: string, src = "mac") => rec({ kind: "merge", id: id(n), ...GYM, from, into }, src);
const unmerge = (n: number, from: string, src = "mac") => rec({ kind: "merge-removed", id: id(n), ...GYM, from }, src);
const alias = (n: number, a: string, name: string) => rec({ kind: "alias", id: id(n), alias: a, ...GYM, name });

/** The real notes, with `facets: [equipment, muscle, movement]` added to gym.set. */
function facetNotes(): MetricNoteInput[] {
  return Object.entries(REAL_NOTES).map(([path, text]) => ({
    path,
    text: path === "Metrics/gym.set.md" ? text.replace("entity: exercise\n", "entity: exercise\nfacets: [equipment, muscle, movement]\n") : text,
  }));
}

function located(records: RegistryRecord[]): Located<RegistryRecord>[] {
  return records.map((record, i) => ({ record, file: `Metrics/registry/${record.src}.jsonl`, line: i + 1 }));
}

function build(records: RegistryRecord[], notes = facetNotes()): Registry {
  return buildRegistry({ notes, records: located(records) });
}

const resolvedName = (reg: Registry, name: string): string | undefined => {
  const r = reg.resolveEntity("gym.set", name);
  return r.kind === "exact" ? r.target.name : undefined;
};

// ---------------------------------------------------------------------------------------------
// 1.1 records

describe("entity description and facets, merge records (1.1)", () => {
  test("an old tags-only entity line still validates, with no facets", () => {
    const line = { kind: "entity", id: id(1), recorded_at: REC, src: "mac", ...GYM, name: "bench press", tags: ["chest"], aliases: [] };
    const r = validateEntity(line);
    expect(r.ok).toBe(true);
    expect(r.ok && r.value.facets).toBeUndefined();
    expect(build([r.ok ? r.value : (null as never)]).entitiesOf("gym.set")[0]).toMatchObject({ name: "bench press", tags: ["chest"], facets: {}, description: null });
  });

  test("an entity with description and facets round-trips in field order", () => {
    const e = buildEntity({ id: id(2), recorded_at: REC, src: "mac", ...GYM, name: "dumbbell bench press", description: "flat bench, two dumbbells", facets: { equipment: "dumbbell", muscle: "chest", movement: "push" }, aliases: ["dumbbell press"] });
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    expect(e.value.tags).toEqual(["dumbbell", "chest", "push"]); // older readers see the facet values
    const text = serializeRecords([e.value]);
    expect(text).toBe(
      `{"kind":"entity","id":"${id(2)}","recorded_at":"${REC}","src":"mac","metric":"gym.set","entity_kind":"exercise","name":"dumbbell bench press","description":"flat bench, two dumbbells","facets":{"equipment":"dumbbell","muscle":"chest","movement":"push"},"tags":["dumbbell","chest","push"],"aliases":["dumbbell press"]}\n`,
    );
    expect(parseRegistryFile(text, "x.jsonl").records[0]!.record).toEqual(e.value);
  });

  test("a merge line and a merge-removed line round-trip", () => {
    const m = buildMerge({ id: id(3), recorded_at: REC, src: "mac", ...GYM, from: "vertical pull", into: "lat pulldown", capture: id(9) });
    const u = buildMergeRemoved({ id: id(4), recorded_at: REC, src: "mac", ...GYM, from: "vertical pull" });
    expect(m.ok && u.ok).toBe(true);
    if (!m.ok || !u.ok) return;
    const text = serializeRecords([m.value, u.value]);
    expect(text.split("\n")[0]).toBe(
      `{"kind":"merge","id":"${id(3)}","recorded_at":"${REC}","src":"mac","metric":"gym.set","entity_kind":"exercise","from":"vertical pull","into":"lat pulldown","capture":"${id(9)}"}`,
    );
    const back = parseRegistryFile(text, "x.jsonl");
    expect(back.problems).toEqual([]);
    expect(back.records.map((l) => l.record)).toEqual([m.value, u.value]);
  });

  test("a merge needs from and into; merge-removed needs from only", () => {
    const base = { id: id(5), recorded_at: REC, src: "mac", ...GYM };
    const bad = validateMerge({ kind: "merge", ...base, from: "a" });
    expect(bad.ok === false && bad.problems.map((p) => [p.code, p.field])).toEqual([["missing-field", "into"]]);
    expect(validateMergeRemoved({ kind: "merge-removed", ...base, from: "a" }).ok).toBe(true);
    expect(validateMergeRemoved({ kind: "merge-removed", ...base, from: "a", into: "b" }).ok).toBe(true);
  });

  test("a facet with a value that is not one text is rejected", () => {
    const base = { kind: "entity", id: id(6), recorded_at: REC, src: "mac", ...GYM, name: "x", tags: [], aliases: [] };
    for (const facets of [{ equipment: 3 }, { equipment: ["dumbbell", "barbell"] }, { equipment: null }, { equipment: "" }]) {
      const r = validateEntity({ ...base, facets });
      expect(r.ok === false && r.problems.map((p) => p.field)).toEqual(["facets.equipment"]);
    }
    expect(validateEntity({ ...base, facets: ["equipment"] }).ok).toBe(false);
    expect(validateEntity({ ...base, facets: { Equipment: "x" } }).ok).toBe(false);
    expect(validateEntity({ ...base, description: 7 }).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// 1.2 facets listed by the note

describe("facets listed by the metric note (1.2)", () => {
  test("the note's facets are read; a note without them has none", () => {
    const withF = parseMetricNote("Metrics/gym.set.md", facetNotes().find((n) => n.path === "Metrics/gym.set.md")!.text);
    expect(withF.kind === "metric" && withF.def.facets).toEqual(["equipment", "muscle", "movement"]);
    const without = parseMetricNote("Metrics/gym.set.md", REAL_NOTES["Metrics/gym.set.md"]!);
    expect(without.kind === "metric" && without.def.facets).toBeUndefined();
    const bad = parseMetricNote("Metrics/gym.set.md", REAL_NOTES["Metrics/gym.set.md"]!.replace("entity: exercise\n", "entity: exercise\nfacets: [Equipment]\n"));
    expect(bad.kind === "invalid" && bad.problems.map((p) => p.code)).toEqual(["bad-facets"]);
  });

  test("a new note renders its facets and parses back to the same definition", () => {
    const d = metric("gym.row", { value_type: "set", unit: "sets", agg: "count", entity: "exercise", facets: ["equipment"], tags: ["metric", "gym"] });
    expect(parseMetricNote(d.path, renderMetricNote(d, TODAY))).toEqual({ kind: "metric", def: d, warnings: [] });
  });

  test("allowed facets are exposed with the description", () => {
    const reg = build([entity(1, "dumbbell bench press", { description: "two dumbbells", facets: { equipment: "dumbbell", muscle: "chest", movement: "push" } })]);
    expect(reg.problems).toEqual([]);
    expect(reg.entitiesOf("gym.set")[0]).toMatchObject({ description: "two dumbbells", facets: { equipment: "dumbbell", muscle: "chest", movement: "push" }, tags: ["dumbbell", "chest", "push"] });
  });

  test("a declaration with a facet the note does not list: reported, facet left out, entity still resolves", () => {
    const reg = build([entity(1, "dumbbell bench press", { facets: { equipment: "dumbbell", colour: "red" } })]);
    expect(reg.problems.map((p) => p.code)).toEqual(["unknown-facet"]);
    expect(reg.problems[0]!.message).toContain("allowed: equipment, muscle, movement");
    expect(reg.entitiesOf("gym.set")[0]!.facets).toEqual({ equipment: "dumbbell" });
    expect(resolvedName(reg, "dumbbell bench press")).toBe("dumbbell bench press");
  });

  test("a note without facets accepts none", () => {
    const reg = build([entity(1, "dumbbell bench press", { facets: { equipment: "dumbbell" } })], Object.entries(REAL_NOTES).map(([path, text]) => ({ path, text })));
    expect(reg.problems.map((p) => [p.code, p.message.includes("lists no facets")])).toEqual([["unknown-facet", true]]);
    expect(reg.entitiesOf("gym.set")[0]!.facets).toEqual({});
  });

  test("a proposed entity with a facet the note does not list is rejected and the error names the allowed facets", () => {
    const reg = build([]);
    const bad = proposeEntity(reg, { metric: "gym.set", name: "barbell squat", suggest: { facets: { equipment: "barbell", colour: "red" } } });
    expect(bad.ok === false && bad.problems.map((p) => [p.code, p.message])).toEqual([
      ["unknown-facet", 'facet "colour" is not listed by metric gym.set (allowed facets: equipment, muscle, movement)'],
    ]);
    const good = proposeEntity(reg, { metric: "gym.set", name: "Barbell Squat", suggest: { description: " back squat ", facets: { equipment: "barbell", movement: "squat" } } });
    expect(good.ok && good.value).toEqual({ metric: "gym.set", entity_kind: "exercise", name: "barbell squat", tags: [], aliases: [], description: "back squat", facets: { equipment: "barbell", movement: "squat" } });
    expect(checkEntityFacets({ metric: "habit.read", path: "Metrics/habit.read.md" }, { genre: "x" }).map((p) => p.message)).toEqual([
      'facet "genre" is not listed by metric habit.read (its note lists no facets)',
    ]);
  });

  test("two writers declare one exercise with different facets: entity-conflict", () => {
    const reg = build([entity(1, "overhead press", { facets: { equipment: "dumbbell" } }, "mac"), entity(2, "overhead press", { facets: { equipment: "barbell" } }, "relay")]);
    expect(reg.problems.map((p) => p.code)).toEqual(["entity-conflict"]);
    expect(reg.entitiesOf("gym.set")[0]!.facets).toEqual({ equipment: "barbell" });
  });

  test("a declaration that replaces another writer's is no conflict, also through a chain", () => {
    const a = entity(1, "calf raise", { facets: { equipment: "bodyweight" } }, "import");
    const b = entity(2, "calf raise", { facets: { equipment: "machine" }, replaces: id(1) }, "mac");
    const c = entity(3, "calf raise", { facets: { equipment: "cable" }, replaces: id(2) }, "relay");
    expect(build([a, b]).problems).toEqual([]);
    expect(build([a, b, c]).problems).toEqual([]);
    expect(build([a, b, c]).entitiesOf("gym.set")[0]!.facets).toEqual({ equipment: "cable" });
  });

  test("replacing only the latest of three writers' declarations still warns about the one left out", () => {
    const a = entity(1, "calf raise", { facets: { equipment: "bodyweight" } }, "import");
    const b = entity(2, "calf raise", { facets: { equipment: "machine" } }, "mac");
    const c = entity(3, "calf raise", { facets: { equipment: "cable" }, replaces: id(2) }, "relay");
    expect(build([a, b, c]).problems.map((p) => p.code)).toEqual(["entity-conflict"]);
  });

  test("a line without replaces stays valid, and replaces must be an id", () => {
    expect(validateRegistryRecord({ kind: "entity", id: id(1), recorded_at: REC, src: "mac", ...GYM, name: "x", tags: [], aliases: [] }).ok).toBe(true);
    expect(validateRegistryRecord({ kind: "entity", id: id(1), recorded_at: REC, src: "mac", ...GYM, name: "x", tags: [], aliases: [], replaces: "nope" }).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// 1.3 resolution through merges

describe("resolution follows merges (1.3)", () => {
  const base = [
    entity(1, "vertical pull", { aliases: ["vp"] }),
    entity(2, "cable pull vertical"),
    entity(3, "lat pulldown", { facets: { equipment: "cable", muscle: "back", movement: "pull" }, description: "cable, bar to chest" }),
    alias(4, "pull vertical", "cable pull vertical"),
  ];

  test("exact name and aliases of merged entities resolve to the target; the merged ones leave the list", () => {
    const reg = build([...base, merge(10, "vertical pull", "lat pulldown"), merge(11, "Cable pull  vertical", "lat pulldown")]);
    expect(reg.problems).toEqual([]);
    for (const n of ["vertical pull", "Vertical Pull", "vp", "cable pull vertical", "pull vertical", "lat pulldown"]) expect(resolvedName(reg, n)).toBe("lat pulldown");
    expect(reg.entitiesOf("gym.set").map((e) => e.name)).toEqual(["lat pulldown"]);
    expect(reg.entitiesOf("gym.set")[0]!.aliases).toEqual(["vertical pull", "vp", "cable pull vertical", "pull vertical"]);
    expect(reg.entity("gym.set", "exercise", "vertical pull")).toMatchObject({ name: "vertical pull", merged_into: "lat pulldown" });
    expect(reg.canonicalEntity("gym.set", "VP")?.name).toBe("lat pulldown");
    expect(reg.canonicalEntity("gym.set", "lat pull")).toBeUndefined();
    expect(reg.merges.map((m) => [m.from, m.into, m.end])).toEqual([
      ["vertical pull", "lat pulldown", "lat pulldown"],
      ["cable pull vertical", "lat pulldown", "lat pulldown"],
    ]);
  });

  test("a withdrawn merge: the entity is separate again; a newer merge beats every withdrawal", () => {
    const withdrawn = build([...base, merge(10, "vertical pull", "lat pulldown"), unmerge(12, "vertical pull")]);
    expect(resolvedName(withdrawn, "vp")).toBe("vertical pull");
    expect(withdrawn.entitiesOf("gym.set").map((e) => e.name)).toEqual(["lat pulldown", "vertical pull", "cable pull vertical"]);
    const again = build([...base, merge(10, "vertical pull", "lat pulldown"), unmerge(12, "vertical pull"), merge(13, "vertical pull", "lat pulldown")]);
    expect(resolvedName(again, "vp")).toBe("lat pulldown");
    const oldWithdrawal = build([...base, unmerge(9, "vertical pull"), merge(10, "vertical pull", "lat pulldown")]);
    expect(resolvedName(oldWithdrawal, "vp")).toBe("lat pulldown");
  });

  test("a chain A into B into C ends at C", () => {
    const reg = build([...base, merge(10, "vertical pull", "cable pull vertical"), merge(11, "cable pull vertical", "lat pulldown")]);
    expect(resolvedName(reg, "vp")).toBe("lat pulldown");
    expect(resolvedName(reg, "pull vertical")).toBe("lat pulldown");
    expect(reg.mergeChain("gym.set", "exercise", "vertical pull")).toEqual(["vertical pull", "cable pull vertical", "lat pulldown"]);
    expect(reg.merges.find((m) => m.from === "vertical pull")).toMatchObject({ into: "cable pull vertical", end: "lat pulldown" });
    expect(reg.entitiesOf("gym.set").map((e) => e.name)).toEqual(["lat pulldown"]);
  });

  test("a rename: new declaration plus a merge; both names resolve to the new one", () => {
    const reg = build([entity(1, "dips", { facets: { equipment: "bodyweight" } }), entity(2, "dip", { facets: { equipment: "bodyweight" } }), merge(3, "dips", "dip")]);
    expect(resolvedName(reg, "dips")).toBe("dip");
    expect(resolvedName(reg, "dip")).toBe("dip");
  });

  test("the same result when the files are read in the opposite order", () => {
    const records = [...base, merge(10, "vertical pull", "lat pulldown"), unmerge(12, "vertical pull"), merge(13, "cable pull vertical", "lat pulldown")];
    const a = build(records);
    const b = build([...records].reverse());
    expect(JSON.stringify(b.entities)).toBe(JSON.stringify(a.entities));
    expect(JSON.stringify(b.merges.map((m) => [m.from, m.into]))).toBe(JSON.stringify(a.merges.map((m) => [m.from, m.into])));
    for (const n of ["vp", "pull vertical"]) expect(resolvedName(b, n)).toBe(resolvedName(a, n)!);
  });

  test("candidates: close matches first, then the other entities with description and facets", () => {
    const reg = build([...base, entity(5, "dumbbell bench press", { facets: { equipment: "dumbbell" } }), entity(6, "barbell bench press"), merge(10, "vertical pull", "lat pulldown")]);
    const c = entityCandidates(reg, "gym.set", "dumbell bench pres");
    expect(c.map((x) => x.name)).toEqual(["dumbbell bench press", "barbell bench press", "lat pulldown", "cable pull vertical"]);
    expect(c[0]!.score).toBeGreaterThan(0.8);
    expect(c[2]).toEqual({ name: "lat pulldown", kind: "exercise", description: "cable, bar to chest", facets: { equipment: "cable", muscle: "back", movement: "pull" }, aliases: ["vertical pull", "vp"] });
    expect(entityCandidates(reg, "gym.set", "zzz").map((x) => x.name)).toEqual(["barbell bench press", "dumbbell bench press", "lat pulldown", "cable pull vertical"]);
  });

  test("mergeRecordIds lists every merge and merge-removed of the same source", () => {
    const records = located([...base, merge(10, "vertical pull", "lat pulldown"), unmerge(12, "Vertical  Pull"), merge(13, "cable pull vertical", "lat pulldown")]);
    expect(mergeRecordIds(records, { ...GYM, from: "vertical pull" })).toEqual([id(10), id(12)]);
  });
});

// ---------------------------------------------------------------------------------------------
// 1.4 cycles and undeclared ends

describe("merge cycles and undeclared ends (1.4)", () => {
  const ab = [entity(1, "a"), entity(2, "b"), entity(3, "c")];

  test("two clones merge in opposite directions: both read orders ignore the later merge", () => {
    const mac = merge(10, "a", "b", "mac");
    const relay = merge(11, "b", "a", "relay");
    const files = [
      { path: "Metrics/registry/relay.jsonl", text: serializeRecords([relay]) },
      { path: "Metrics/registry/mac.jsonl", text: serializeRecords([...ab, mac]) },
    ];
    const notes = facetNotes();
    const one = loadMetrics({ events: [], registry: files, notes }).registry;
    const two = loadMetrics({ events: [], registry: [...files].reverse().map((f, i) => ({ ...f, path: `Metrics/registry/${["a", "z"][i]}.jsonl` })), notes }).registry;
    for (const reg of [one, two]) {
      expect(reg.merges.map((m) => m.id)).toEqual([id(10)]);
      expect(resolvedName(reg, "b")).toBe("b");
      expect(resolvedName(reg, "a")).toBe("b");
      const cyc = reg.problems.filter((p) => p.code === "merge-cycle");
      expect(cyc).toHaveLength(1);
      expect(cyc[0]!.message).toContain(`merge ${id(11)} of "b" into "a", is ignored`);
    }
  });

  test("a longer cycle drops only its greatest id; a merge into itself is a cycle of one", () => {
    const reg = build([...ab, merge(10, "a", "b"), merge(12, "b", "c"), merge(11, "c", "a"), entity(4, "d"), merge(13, "d", "D")]);
    // a→b (10), b→c (12), c→a (11): 12 is dropped; c→a→b.
    expect(reg.merges.map((m) => [m.from, m.into, m.end])).toEqual([
      ["a", "b", "b"],
      ["c", "a", "b"],
    ]);
    expect(reg.problems.filter((p) => p.code === "merge-cycle").map((p) => p.message.match(/merge (\w+) of/)?.[1])).toEqual([id(12), id(13)].sort());
  });

  test("a merge whose source or target is not declared is reported and ignored", () => {
    const reg = build([...ab, merge(10, "a", "nobody"), merge(11, "ghost", "b")]);
    expect(reg.merges).toEqual([]);
    expect(reg.problems.map((p) => p.code)).toEqual(["merge-undeclared", "merge-undeclared"]);
    expect(reg.problems.map((p) => p.message).join("\n")).toContain('undeclared target "nobody"');
    expect(reg.problems.map((p) => p.message).join("\n")).toContain('undeclared source "ghost"');
  });

  test("mergeWouldCycle tells before a merge is written", () => {
    const reg = build([...ab, merge(10, "a", "b"), merge(11, "b", "c")]);
    expect(mergeWouldCycle(reg, { ...GYM, from: "c", into: "a" })).toEqual(["c", "a", "b", "c"]);
    expect(mergeWouldCycle(reg, { ...GYM, from: "C", into: "b" })).toEqual(["c", "b", "c"]);
    expect(mergeWouldCycle(reg, { ...GYM, from: "a", into: "A" })).toEqual(["a", "a"]);
    expect(mergeWouldCycle(reg, { ...GYM, from: "a", into: "c" })).toBeNull();
    expect(mergeWouldCycle(reg, { ...GYM, from: "c", into: "nobody" })).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// 2.1 and 2.2 views

function gymEvent(date: string, exercise: string | undefined, reps: number, kg?: number): EventRecord {
  const attrs: Record<string, unknown> = { reps };
  if (exercise !== undefined) attrs.exercise = exercise;
  if (kg !== undefined) attrs.kg = kg;
  return ev(date, "gym.set", undefined, { attrs });
}

async function mergedDb(extra: EventRecord[] = []): Promise<Database> {
  const registry = [
    entity(1, "vertical pull"),
    entity(2, "cable pull vertical"),
    entity(3, "lat pulldown", { facets: { equipment: "cable", muscle: "back", movement: "pull" } }),
    entity(4, "dumbbell bench press", { facets: { equipment: "dumbbell", muscle: "chest", movement: "push" }, description: "two dumbbells" }),
    entity(5, "dumbbell curl", { facets: { equipment: "dumbbell", muscle: "arms", movement: "curl" } }),
    entity(6, "dumbbell curls", { facets: { equipment: "dumbbell", muscle: "arms", movement: "curl" } }),
    merge(10, "vertical pull", "lat pulldown"),
    merge(11, "cable pull vertical", "lat pulldown"),
    merge(12, "dumbbell curls", "dumbbell curl"),
  ];
  const events = [
    gymEvent("2026-11-16", "vertical pull", 10, 60),
    gymEvent("2026-11-17", "cable pull vertical", 8, 70),
    gymEvent("2026-11-18", "Lat Pulldown", 6, 75),
    gymEvent("2026-11-18", "dumbbell curls", 10, 24),
    gymEvent("2026-11-18", "never declared", 5, 10),
    gymEvent("2026-11-18", undefined, 5, 10),
    ev("2026-11-18", "sport.boxing", 60, { attrs: { exercise: "vertical pull" } }),
    ...extra,
  ];
  const loaded = loadMetrics({ events: [{ path: "Metrics/events/2026-11/mac.jsonl", text: serializeRecords(events) }], registry: [{ path: "Metrics/registry/mac.jsonl", text: serializeRecords(registry) }], notes: facetNotes() });
  expect(loaded.registry.problems).toEqual([]);
  return buildDatabase(await sqlJs(), viewDataOf(loaded));
}

const rows = (db: Database, sql: string): unknown[][] => db.exec(sql)[0]?.values ?? [];

describe("canonical names in the views (2.1, 2.2)", () => {
  test("sets per exercise after a merge: one row under the canonical name, attrs agree", async () => {
    const db = await mergedDb();
    expect(rows(db, "select entity, count(*) from events where metric = 'gym.set' group by entity order by entity")).toEqual([
      [null, 1],
      ["dumbbell curl", 1],
      ["lat pulldown", 3],
      ["never declared", 1],
    ]);
    expect(rows(db, "select count(*) from events where metric = 'gym.set' and entity is not json_extract(attrs, '$.exercise')")).toEqual([[0]]);
    expect(rows(db, "select json_extract(attrs, '$.exercise') as e, count(*) from events where metric = 'gym.set' group by e order by e")).toEqual([
      [null, 1],
      ["dumbbell curl", 1],
      ["lat pulldown", 3],
      ["never declared", 1],
    ]);
    // Other attributes stay as written.
    expect(rows(db, "select attrs from events where metric = 'gym.set' and date = '2026-11-16'")).toEqual([['{"reps":10,"exercise":"lat pulldown","kg":60}']]);
    db.close();
  });

  test("a metric without an entity: null column, attrs untouched", async () => {
    const db = await mergedDb();
    expect(rows(db, "select entity, attrs from events where metric = 'sport.boxing'")).toEqual([[null, '{"exercise":"vertical pull"}']]);
    db.close();
  });

  test("the entities view: description, facets, every name; merged-away entities are not rows; tags from facets", async () => {
    const db = await mergedDb();
    expect(rows(db, "select name, aliases from entities where json_extract(facets, '$.equipment') = 'dumbbell' order by name")).toEqual([
      ["dumbbell bench press", "[]"],
      ["dumbbell curl", '["dumbbell curls"]'],
    ]);
    expect(rows(db, "select name, description, facets, tags, aliases from entities where name = 'dumbbell bench press'")).toEqual([
      ["dumbbell bench press", "two dumbbells", '{"equipment":"dumbbell","muscle":"chest","movement":"push"}', '["dumbbell","chest","push"]', "[]"],
    ]);
    expect(rows(db, "select name, aliases from entities where name = 'lat pulldown'")).toEqual([["lat pulldown", '["vertical pull","cable pull vertical"]']]);
    expect(rows(db, "select count(*) from entities")).toEqual([[3]]);
    db.close();
  });

  test("without a registry the views show names as written", async () => {
    const db = await dbWith({ events: [gymEvent("2026-11-16", "vertical pull", 10, 60)], metrics: [metric("gym.set", { value_type: "set", unit: "sets", agg: "count", entity: "exercise" })] });
    expect(rows(db, "select entity, attrs from events")).toEqual([["vertical pull", '{"reps":10,"exercise":"vertical pull","kg":60}']]);
    db.close();
  });
});

// ---------------------------------------------------------------------------------------------
// 6.1 panels

describe("set-metric panels: estimated 1RM and top reps (6.1)", () => {
  const gym = metric("gym.set", { title: "Gym set", value_type: "set", unit: "sets", agg: "count", entity: "exercise" });
  const { properties, panels } = parseNotePanels(renderNewMetricNote(gym, TODAY));
  const run = (db: Database, i: number) => runPanel({ source: { db, dataAsOf: null, notices: [] }, block: panels[i]!.source, properties, today: TODAY });

  test("three panels: sets per week, estimated 1RM, top reps without weight", () => {
    expect(panels.map((p) => p.title)).toEqual(["Sets per week", "Estimated 1RM per exercise per week", "Top reps per exercise per week, no weight"]);
  });

  test("a week with 5x90 and 20x50 gives 105; a bodyweight exercise only in the reps panel", async () => {
    const db = await dbWith({
      metrics: [gym],
      events: [
        gymEvent("2026-11-17", "squat", 5, 90),
        gymEvent("2026-11-18", "squat", 20, 50),
        gymEvent("2026-11-17", "dip", 15),
        gymEvent("2026-11-18", "dip", 10),
        gymEvent("2026-11-18", "dip", 10, 0),
      ],
    });
    expect(run(db, 1)).toMatchObject({ ok: true, rows: [["2026-W47", "squat", 105]] });
    expect(run(db, 2)).toMatchObject({ ok: true, rows: [["2026-W47", "dip", 15]] });
    db.close();
  });

  test("only the five exercises with the most weighted sets of 1 to 12 reps", async () => {
    const events: EventRecord[] = [];
    ["a", "b", "c", "d", "e", "f"].forEach((name, i) => {
      for (let k = 0; k <= i; k++) events.push(gymEvent("2026-11-17", name, 10, 30));
    });
    for (let k = 0; k < 9; k++) events.push(gymEvent("2026-11-17", "a", 15, 30)); // long sets do not count
    const db = await dbWith({ metrics: [gym], events });
    const r = run(db, 1);
    expect(r.ok && r.rows.map((x) => x[1])).toEqual(["b", "c", "d", "e", "f"]);
    expect(r.ok && r.rows[0]![2]).toBe(40);
    db.close();
  });

  test("an exercise logged under two names is one series", async () => {
    const db = await mergedDb([gymEvent("2026-11-19", "vertical pull", 5, 80), gymEvent("2026-11-19", "vertical pull", 12)]);
    const r = run(db, 1);
    expect(r.ok && r.rows.filter((x) => x[1] === "lat pulldown")).toEqual([["2026-W47", "lat pulldown", 93.3]]);
    expect(r.ok && r.rows.some((x) => x[1] === "vertical pull")).toBe(false);
    expect(run(db, 2)).toMatchObject({ ok: true, rows: [["2026-W47", "lat pulldown", 12]] });
    db.close();
  });

  test("both panels run on an empty log", async () => {
    const db = await dbWith({ metrics: [gym] });
    for (const i of [0, 1, 2]) expect(run(db, i)).toMatchObject({ ok: true, rows: [] });
    db.close();
  });
});
