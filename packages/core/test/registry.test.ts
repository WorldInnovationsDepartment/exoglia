import { describe, expect, test } from "bun:test";
import { parseRegistryFile, serializeRecords } from "../src/jsonl.ts";
import { validateRegistryRecord } from "../src/records.ts";
import { buildRegistry, type MetricNoteInput, proposeEntity, proposeMetric, type Registry } from "../src/registry.ts";
import { parseMetricNote, renderMetricNote } from "../src/frontmatter.ts";
import type { Located, MetricDef, RegistryRecord, Result } from "../src/types.ts";
import { realNotes } from "./helpers/metric-notes.ts";

const REC = "2026-11-19T16:50:02.000Z";
const CAP1 = "01KAM8X0000000000000000C01";
const CAP2 = "01KAM8X0000000000000000C02";
const PROP = "01KAM8X0000000000000000P01";

/** A ULID whose order follows n. */
function id(n: number): string {
  return `01KAM8X${String(n).padStart(19, "0")}`;
}

function rec(obj: Record<string, unknown>): RegistryRecord {
  const r = validateRegistryRecord({ recorded_at: REC, src: "relay", ...obj });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.value;
}

function entity(n: number, name: string, extra: Record<string, unknown> = {}): RegistryRecord {
  return rec({ kind: "entity", id: id(n), metric: "gym.set", entity_kind: "exercise", name, tags: [], aliases: [], ...extra });
}

function alias(n: number, a: string, target: Record<string, unknown>, extra: Record<string, unknown> = {}): RegistryRecord {
  return rec({ kind: "alias", id: id(n), alias: a, ...target, ...extra });
}

function aliasRemoved(n: number, a: string, target: Record<string, unknown>): RegistryRecord {
  return rec({ kind: "alias-removed", id: id(n), alias: a, ...target });
}

const BENCH = { metric: "gym.set", entity_kind: "exercise", name: "bench press" };
const DBP = { metric: "gym.set", entity_kind: "exercise", name: "dumbbell bench press" };

function located(records: RegistryRecord[], file?: string): Located<RegistryRecord>[] {
  return records.map((record, i) => ({ record, file: file ?? `Metrics/registry/${record.src}.jsonl`, line: i + 1 }));
}

function build(records: RegistryRecord[] = [], notes: MetricNoteInput[] = realNotes()): Registry {
  return buildRegistry({ notes, records: located(records) });
}

const BASE_ENTITIES = [
  entity(1, "bench press", { tags: ["chest", "push"] }),
  entity(2, "dumbbell bench press", { tags: ["chest"] }),
  entity(3, "pull-ups", { aliases: ["pull-ups"] }),
];

function ok<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.value;
}

describe("merged registry from the real notes", () => {
  const reg = build(BASE_ENTITIES);

  test("metrics sorted by id, no problems", () => {
    expect(reg.metrics.map((m) => m.metric)).toEqual([
      "body.weight",
      "food.meal",
      "gym.set",
      "habit.read",
      "sport.basketball",
      "sport.boxing",
    ]);
    expect(reg.problems).toEqual([]);
    expect(reg.metric("sport.boxing")?.goal_week).toBe(210);
    expect(reg.metric("gym.set")?.entity).toBe("exercise");
  });

  test("entities merged and looked up by (metric, kind, folded name)", () => {
    expect(reg.entities.map((e) => e.name)).toEqual(["bench press", "dumbbell bench press", "pull-ups"]);
    expect(reg.entity("gym.set", "exercise", "  Bench  PRESS ")?.tags).toEqual(["chest", "push"]);
    expect(reg.entity("gym.set", "book", "bench press")).toBeUndefined();
    expect(reg.entitiesOf("gym.set", "exercise")).toHaveLength(3);
    expect(reg.entitiesOf("habit.read")).toHaveLength(0);
  });
});

describe("spec scenarios", () => {
  test('"Boxing" resolves exactly to sport.boxing', () => {
    const r = build().resolveMetric("Boxing");
    expect(r.kind).toBe("exact");
    if (r.kind === "exact") {
      expect(r.target.metric).toBe("sport.boxing");
      expect(r.matched).toBe("Boxing");
    }
  });

  test("a metric id passed as the name resolves exactly to itself; titles resolve", () => {
    const reg = build();
    const a = reg.resolveMetric("sport.boxing");
    expect(a.kind === "exact" && a.target.metric).toBe("sport.boxing");
    const b = reg.resolveMetric("body weight");
    expect(b.kind === "exact" && b.target.metric).toBe("body.weight");
  });

  test('"bech press" is close to "bench press" under gym.set: a question, not a match', () => {
    const r = build(BASE_ENTITIES).resolveEntity("gym.set", "bech press", "exercise");
    expect(r.kind).toBe("close");
    if (r.kind !== "close") return;
    expect(r.best.target.name).toBe("bench press");
    expect(r.best.score).toBeCloseTo(10 / 11, 10);
    expect(r.ambiguous).toBe(false);
    expect(r.others).toEqual([]);
  });

  test("an undeclared exercise under gym.set resolves to none and never becomes a metric", () => {
    const reg = build(BASE_ENTITIES);
    expect(reg.resolveEntity("gym.set", "face pull", "exercise").kind).toBe("none");
    // The CLI then proposes an entity of gym.set, not a metric.
    const p = ok(proposeEntity(reg, { metric: "gym.set", name: "Face  Pull", suggest: { tags: ["back"] } }));
    expect(p).toEqual({ metric: "gym.set", entity_kind: "exercise", name: "face pull", tags: ["back"], aliases: [] });
    expect(reg.metrics.some((m) => m.metric.includes("face"))).toBe(false);
  });

  test('after an alias record ("bech press" → bench press) the same name resolves exactly', () => {
    const reg = build([...BASE_ENTITIES, alias(10, "bech press", BENCH, { capture: CAP1 })]);
    const r = reg.resolveEntity("gym.set", "Bech Press", "exercise");
    expect(r.kind).toBe("exact");
    if (r.kind === "exact") expect(r.target.name).toBe("bench press");
    expect(reg.entity("gym.set", "exercise", "bench press")?.aliases).toEqual(["bech press"]);
  });

  test('an alias learned for "dumbbell press" resolves to "dumbbell bench press" with no note text involved', () => {
    const notes = realNotes();
    const before = JSON.stringify(notes);
    const reg = build([...BASE_ENTITIES, alias(11, "dumbbell press", DBP, { capture: CAP1 })], notes);
    const r = reg.resolveEntity("gym.set", "Dumbbell  press", "exercise");
    expect(r.kind === "exact" && r.target.name).toBe("dumbbell bench press");
    expect(JSON.stringify(notes)).toBe(before);
    expect(reg.learnedAliases.map((l) => [l.alias, l.name, l.capture])).toEqual([["dumbbell press", "dumbbell bench press", CAP1]]);
  });

  test("an alias-removed with a greater id undoes it; a smaller id does not", () => {
    const learnt = alias(11, "dumbbell press", DBP, { capture: CAP1 });
    const undone = build([...BASE_ENTITIES, learnt, aliasRemoved(12, "dumbbell press", DBP)]);
    expect(undone.resolveEntity("gym.set", "dumbbell press", "exercise").kind).not.toBe("exact");
    expect(undone.learnedAliases).toEqual([]);
    expect(undone.entity("gym.set", "exercise", "dumbbell bench press")?.aliases).toEqual([]);

    const stale = build([...BASE_ENTITIES, aliasRemoved(9, "dumbbell press", DBP), learnt]);
    expect(stale.resolveEntity("gym.set", "dumbbell press", "exercise").kind).toBe("exact");
  });

  test("the greatest alias id and the greatest alias-removed id decide, whatever the record order", () => {
    // Two writers recorded the same alias; the files are read in path order, not id order.
    const newer = alias(13, "dumbbell press", DBP, { capture: CAP1 });
    const older = alias(11, "dumbbell press", DBP, { capture: CAP1 });
    const kept = build([...BASE_ENTITIES, newer, older, aliasRemoved(12, "dumbbell press", DBP)]);
    expect(kept.resolveEntity("gym.set", "dumbbell press", "exercise").kind).toBe("exact");
    const gone = build([...BASE_ENTITIES, aliasRemoved(14, "dumbbell press", DBP), aliasRemoved(10, "dumbbell press", DBP), newer, older]);
    expect(gone.resolveEntity("gym.set", "dumbbell press", "exercise").kind).not.toBe("exact");
  });

  test("learned metric aliases join the metric's aliases and resolve", () => {
    const reg = build([alias(20, "sparring boxing", { metric: "sport.boxing" }, { capture: CAP2 })]);
    expect(reg.metric("sport.boxing")?.aliases).toEqual(["boxing", "boxeo", "sparring boxing"]);
    const r = reg.resolveMetric("Sparring boxing");
    expect(r.kind === "exact" && r.target.metric).toBe("sport.boxing");
  });
});

describe("learned aliases and declarations", () => {
  const reg = build([
    ...BASE_ENTITIES,
    alias(10, "bech press", BENCH, { capture: CAP1 }),
    alias(11, "dumbbell press", DBP, { capture: CAP1 }),
    alias(12, "boks", { metric: "sport.boxing" }, { capture: CAP2 }),
  ]);

  test("aliases learned by a capture (for undo)", () => {
    expect(reg.aliasesLearnedBy(CAP1).map((l) => l.alias)).toEqual(["bech press", "dumbbell press"]);
    expect(reg.aliasesLearnedBy(CAP2).map((l) => [l.alias, l.metric, l.entity_kind])).toEqual([["boks", "sport.boxing", undefined]]);
    expect(reg.aliasesLearnedBy(CAP2)[0]).toMatchObject({ id: id(12), file: "Metrics/registry/relay.jsonl", line: 6 });
  });

  test("identical entity declaration is detected (importer idempotence)", () => {
    expect(reg.hasEntityDeclaration({ metric: "gym.set", entity_kind: "exercise", name: "Bench Press", tags: ["push", "chest"] })).toBe(true);
    expect(reg.hasEntityDeclaration({ metric: "gym.set", entity_kind: "exercise", name: "bench press", tags: ["chest"] })).toBe(false);
    expect(reg.hasEntityDeclaration({ metric: "gym.set", entity_kind: "exercise", name: "squat", tags: [] })).toBe(false);
    expect(
      reg.hasEntityDeclaration({ metric: "gym.set", entity_kind: "exercise", name: "pull-ups", tags: [], aliases: ["pull-ups"] }),
    ).toBe(true);
    expect(reg.hasEntityDeclaration({ metric: "gym.set", entity_kind: "exercise", name: "pull-ups", tags: [], aliases: [] })).toBe(false);
  });

  test("records read through parseRegistryFile work the same", () => {
    const text = serializeRecords([...BASE_ENTITIES, alias(10, "bech press", BENCH)]);
    const parsed = parseRegistryFile(text, "Metrics/registry/relay.jsonl");
    expect(parsed.problems).toEqual([]);
    const r = buildRegistry({ notes: realNotes(), records: parsed.records }).resolveEntity("gym.set", "bech press");
    expect(r.kind).toBe("exact");
  });
});

describe("conflicts", () => {
  test("two writers declare the same exercise with different tags → entity-conflict, later wins, other names still resolve", () => {
    const mac = rec({ kind: "entity", id: id(30), src: "mac", metric: "gym.set", entity_kind: "exercise", name: "lat pulldown", tags: ["back"], aliases: [] });
    const herm = rec({ kind: "entity", id: id(31), src: "relay", metric: "gym.set", entity_kind: "exercise", name: "Lat Pulldown", tags: ["back", "pull"], aliases: [] });
    const reg = buildRegistry({
      notes: realNotes(),
      records: [...located(BASE_ENTITIES), { record: mac, file: "Metrics/registry/mac.jsonl", line: 1 }, { record: herm, file: "Metrics/registry/relay.jsonl", line: 9 }],
    });
    const conflicts = reg.problems.filter((p) => p.code === "entity-conflict");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ severity: "warning", file: "Metrics/registry/relay.jsonl", line: 9 });
    expect(conflicts[0]?.message).toContain("Metrics/registry/mac.jsonl:1");
    expect(reg.entity("gym.set", "exercise", "lat pulldown")).toMatchObject({ name: "Lat Pulldown", tags: ["back", "pull"], src: "relay" });
    expect(reg.entitiesOf("gym.set").filter((e) => e.name.toLowerCase() === "lat pulldown")).toHaveLength(1);
    const other = reg.resolveEntity("gym.set", "bench press");
    expect(other.kind === "exact" && other.target.name).toBe("bench press");
    expect(reg.resolveMetric("boxing").kind).toBe("exact");
  });

  test("the same writer re-declaring with different tags is an update, not a conflict", () => {
    const reg = build([entity(40, "squat", { tags: ["legs"] }), entity(41, "squat", { tags: ["legs", "push"] })]);
    expect(reg.problems).toEqual([]);
    expect(reg.entity("gym.set", "exercise", "squat")?.tags).toEqual(["legs", "push"]);
  });

  test("the same entity under different kinds from different writers → entity-conflict", () => {
    const reg = build([
      entity(42, "plank"),
      rec({ kind: "entity", id: id(43), src: "mac", metric: "gym.set", entity_kind: "move", name: "plank", tags: [], aliases: [] }),
    ]);
    expect(reg.problems.map((p) => p.code).sort()).toEqual(["entity-conflict", "entity-kind-mismatch"]);
  });

  test("one alias pointing at two different targets → alias-conflict; the name asks instead of resolving", () => {
    const reg = build([...BASE_ENTITIES, alias(50, "press", BENCH), alias(51, "press", DBP)]);
    const c = reg.problems.filter((p) => p.code === "alias-conflict");
    expect(c).toHaveLength(1);
    expect(c[0]?.message).toContain("bench press");
    expect(c[0]?.message).toContain("dumbbell bench press");
    expect(c[0]?.line).toBe(5);
    const r = reg.resolveEntity("gym.set", "press");
    expect(r.kind).toBe("close");
    if (r.kind === "close") {
      expect(r.ambiguous).toBe(true);
      expect(r.best.target.name).toBe("bench press");
      expect(r.others.map((o) => o.target.name)).toEqual(["dumbbell bench press"]);
    }
    // unrelated names still resolve
    expect(reg.resolveEntity("gym.set", "pull-ups").kind).toBe("exact");
  });

  test("a note alias equal to another metric's alias → alias-conflict; a metric id still wins exactly", () => {
    const notes = [
      ...realNotes(),
      { path: "Metrics/sport.kickboxing.md", text: "---\ntype: metric\nmetric: sport.kickboxing\nvalue_type: duration\nunit: min\naliases: [boxeo, sport.boxing]\n---\n" },
    ];
    const reg = build([], notes);
    const codes = reg.problems.map((p) => p.code);
    expect(codes.filter((c) => c === "alias-conflict")).toHaveLength(2);
    expect(reg.resolveMetric("boxeo").kind).toBe("close");
    const byId = reg.resolveMetric("sport.boxing");
    expect(byId.kind === "exact" && byId.target.metric).toBe("sport.boxing");
  });

  test("two notes with the same metric id → duplicate-metric (first path kept)", () => {
    const notes = [...realNotes(), { path: "Metrics/sport.boxing copy.md", text: realNotes().find((n) => n.path.endsWith("sport.boxing.md"))!.text }];
    const reg = build([], notes);
    const dup = reg.problems.filter((p) => p.code === "duplicate-metric");
    expect(dup).toHaveLength(1);
    expect(dup[0]).toMatchObject({ severity: "warning", file: "Metrics/sport.boxing copy.md" });
    expect(reg.metric("sport.boxing")?.path).toBe("Metrics/sport.boxing.md");
    expect(reg.problems.map((p) => p.code)).toContain("file-name-mismatch");
  });

  test("a registry record naming an undeclared metric → undeclared-metric with file and line", () => {
    const reg = build([rec({ kind: "entity", id: id(60), metric: "habit.journal", entity_kind: "topic", name: "work", tags: [], aliases: [] })]);
    expect(reg.problems).toEqual([
      expect.objectContaining({ code: "undeclared-metric", severity: "warning", file: "Metrics/registry/relay.jsonl", line: 1 }),
    ]);
    expect(reg.entities).toEqual([]);
  });

  test("an alias for an undeclared entity → unknown-entity", () => {
    const reg = build([alias(61, "x", { metric: "gym.set", entity_kind: "exercise", name: "nope" })]);
    expect(reg.problems.map((p) => p.code)).toEqual(["unknown-entity"]);
  });

  test("invalid notes become warnings; other metrics keep working", () => {
    const notes = [...realNotes(), { path: "Metrics/sport.x.md", text: "---\ntype: metric\nmetric: sport.x\nvalue_type: duration\nunit: kg\n---\n" }];
    const reg = build([], notes);
    expect(reg.problems).toEqual([expect.objectContaining({ code: "bad-unit", severity: "warning", file: "Metrics/sport.x.md" })]);
    expect(reg.metric("sport.x")).toBeUndefined();
    expect(reg.resolveMetric("boxing").kind).toBe("exact");
  });

  test("input order does not change the result", () => {
    const recs = [...BASE_ENTITIES, alias(10, "bech press", BENCH), entity(70, "pulldowns"), entity(71, "pull-down")];
    const a = buildRegistry({ notes: realNotes(), records: located(recs) });
    const b = buildRegistry({ notes: [...realNotes()].reverse(), records: [...located(recs)].reverse() });
    expect(JSON.stringify(b.metrics)).toBe(JSON.stringify(a.metrics));
    expect(JSON.stringify(b.entities)).toBe(JSON.stringify(a.entities));
    expect(JSON.stringify(b.resolveEntity("gym.set", "pulldown"))).toBe(JSON.stringify(a.resolveEntity("gym.set", "pulldown")));
  });
});

describe("scoring boundaries", () => {
  test("just at 0.8 is close; just below is none", () => {
    const reg = build([entity(80, "squat"), entity(81, "dips")]);
    const at = reg.resolveEntity("gym.set", "squad");
    expect(at.kind).toBe("close");
    if (at.kind === "close") expect(at.best.score).toBe(0.8);
    expect(reg.resolveEntity("gym.set", "dip").kind).toBe("none"); // 0.75
  });

  test("ties are broken by canonical name order", () => {
    const reg = build([entity(70, "pulldowns"), entity(71, "pull-down")]);
    const r = reg.resolveEntity("gym.set", "pulldown");
    expect(r.kind).toBe("close");
    if (r.kind !== "close") return;
    expect(r.best.score).toBe(r.others[0]?.score ?? -1);
    expect(r.best.target.name).toBe("pull-down");
    expect(r.others.map((o) => o.target.name)).toEqual(["pulldowns"]);
  });

  test('"bench" alone is not close to "bench press" (0.5) and yields none', () => {
    expect(build([entity(1, "bench press")]).resolveEntity("gym.set", "bench").kind).toBe("none");
  });

  test("close candidates are ordered by score", () => {
    const reg = build([entity(1, "bench press"), entity(2, "bench presses")]);
    const r = reg.resolveEntity("gym.set", "bench presss"); // 12/13 vs 11/12
    expect(r.kind === "close" && [r.best.target.name, ...r.others.map((o) => o.target.name)]).toEqual(["bench presses", "bench press"]);
  });

  test("close metric names", () => {
    const r = build().resolveMetric("baskteball");
    expect(r.kind === "close" && r.best.target.metric).toBe("sport.basketball");
  });

  test("entity resolution under an undeclared metric or with an empty name → none", () => {
    const reg = build(BASE_ENTITIES);
    expect(reg.resolveEntity("nope.metric", "bench press").kind).toBe("none");
    expect(reg.resolveMetric("   ").kind).toBe("none");
  });
});

describe("proposeMetric", () => {
  const reg = build(BASE_ENTITIES);

  test('"sparring" 40 min with suggest.metric → duration/min/sum with alias "sparring"', () => {
    const d = ok(proposeMetric(reg, { name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring" } }));
    expect(d).toEqual({
      metric: "sport.sparring",
      title: "Sparring",
      value_type: "duration",
      unit: "min",
      agg: "sum",
      entity: null,
      aliases: ["sparring"],
      tags: ["metric", "sport"],
      goal_week: null,
      goal_month: null,
      path: "Metrics/sport.sparring.md",
    } satisfies MetricDef);
    // The note rendered for it parses back to the same definition.
    expect(parseMetricNote(d.path, renderMetricNote(d, "2026-11-23"))).toEqual({ kind: "metric", def: d, warnings: [] });
  });

  test("full suggestion is used field by field; the original name is always an alias", () => {
    const d = ok(
      proposeMetric(reg, {
        name: "Sparring session",
        value: 40,
        unit: "min",
        suggest: { metric: "sport.sparring", title: "Sparring", value_type: "duration", unit: "min", agg: "max", aliases: ["sparring"] },
      }),
    );
    expect(d).toMatchObject({ title: "Sparring", agg: "max", aliases: ["sparring", "Sparring session"] });
  });

  test("no suggestion and an ASCII name → misc.<slug>", () => {
    const d = ok(proposeMetric(reg, { name: "Cold Plunge!", value: 3, unit: "min" }));
    expect(d).toMatchObject({ metric: "misc.cold-plunge", title: "Cold Plunge!", value_type: "duration", unit: "min", aliases: ["Cold Plunge!"], tags: ["metric", "misc"] });
    expect(ok(proposeMetric(reg, { name: "Café visits", value: 2 }))).toMatchObject({ metric: "misc.cafe-visits", value_type: "number", unit: null, agg: "sum" });
  });

  test("value type inference from the unit", () => {
    expect(ok(proposeMetric(reg, { name: "sauna", value: 1, unit: "h" }))).toMatchObject({ value_type: "duration", unit: "min", agg: "sum" });
    expect(ok(proposeMetric(reg, { name: "backpack", value: 12, unit: "lb" }))).toMatchObject({ value_type: "mass", unit: "kg", agg: "last" });
    expect(ok(proposeMetric(reg, { name: "snack", value: 500, unit: "kJ" }))).toMatchObject({ value_type: "energy", unit: "kcal", agg: "sum" });
    expect(ok(proposeMetric(reg, { name: "run", value: 5, unit: "km" }))).toMatchObject({ value_type: "number", unit: "km", agg: "sum" });
    expect(ok(proposeMetric(reg, { name: "meditated" }))).toMatchObject({ value_type: "boolean", unit: null, agg: "count" });
    expect(ok(proposeMetric(reg, { name: "push ups", value: 50, suggest: { value_type: "count" } }))).toMatchObject({ value_type: "count", agg: "sum" });
  });

  test("a non-Latin name without a suggested id → problem asking for suggest.metric", () => {
    const r = proposeMetric(reg, { name: "πυγμαχία", value: 40, unit: "min" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems[0]?.code).toBe("metric-id-required");
    expect(r.problems[0]?.message).toContain("suggest.metric");
  });

  test("collision with an existing id or alias is rejected", () => {
    const byId = proposeMetric(reg, { name: "boxing2", value: 1, unit: "h", suggest: { metric: "sport.boxing" } });
    expect(!byId.ok && byId.problems.map((p) => p.code)).toContain("metric-exists");
    const byAlias = proposeMetric(reg, { name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring", aliases: ["Boxing"] } });
    expect(!byAlias.ok && byAlias.problems.map((p) => p.code)).toEqual(["alias-conflict"]);
  });

  test("invalid suggestion is reported", () => {
    const r = proposeMetric(reg, { name: "x", value: 1, suggest: { metric: "sport.x", value_type: "duration", unit: "h" } });
    expect(!r.ok && r.problems[0]?.code).toBe("bad-unit");
    const bad = proposeMetric(reg, { name: "x", suggest: { metric: "Sport X" } });
    expect(!bad.ok && bad.problems[0]?.code).toBe("bad-metric");
  });
});

describe("proposeEntity", () => {
  const reg = build([...BASE_ENTITIES, alias(10, "bech press", BENCH)]);

  test("canonical name, tags and aliases", () => {
    expect(
      ok(proposeEntity(reg, { metric: "gym.set", name: "  Incline  DB Press", suggest: { tags: ["chest", "chest", " push "], aliases: ["incline db press", "incline press"] } })),
    ).toEqual({ metric: "gym.set", entity_kind: "exercise", name: "incline db press", tags: ["chest", "push"], aliases: ["incline press"] });
  });

  test("existing entity, name taken by an alias, or alias collision → rejected", () => {
    expect(!proposeEntity(reg, { metric: "gym.set", name: "Bench Press" }).ok).toBe(true);
    const viaAlias = proposeEntity(reg, { metric: "gym.set", name: "bech press" });
    expect(!viaAlias.ok && viaAlias.problems[0]?.code).toBe("alias-conflict");
    const aliasTaken = proposeEntity(reg, { metric: "gym.set", name: "floor press", suggest: { aliases: ["pull-ups"] } });
    expect(!aliasTaken.ok && aliasTaken.problems[0]?.code).toBe("alias-conflict");
  });

  test("metric must be declared and name entities of that kind", () => {
    expect(!proposeEntity(reg, { metric: "sport.x", name: "a" }).ok).toBe(true);
    const noKind = proposeEntity(reg, { metric: "sport.boxing", name: "a" });
    expect(!noKind.ok && noKind.problems[0]?.code).toBe("no-entity-kind");
    const wrongKind = proposeEntity(reg, { metric: "gym.set", entity_kind: "book", name: "a" });
    expect(!wrongKind.ok && wrongKind.problems[0]?.code).toBe("entity-kind-mismatch");
    expect(ok(proposeEntity(reg, { metric: "habit.read", name: "Thinking in Systems" }))).toMatchObject({ entity_kind: "book", name: "thinking in systems" });
  });
});

describe("created records", () => {
  test("a created record naming a declared metric raises no problem", () => {
    const reg = build([rec({ kind: "created", id: id(90), what: "metric", metric: "sport.boxing", proposal: PROP, capture: CAP1 })]);
    expect(reg.problems).toEqual([]);
  });
});

describe("an ambiguous name and the user's answer", () => {
  const PRESSES = [entity(100, "bench press", { aliases: ["press"] }), entity(101, "overhead press", { aliases: ["press"] })];
  const OHP = { metric: "gym.set", entity_kind: "exercise", name: "overhead press" };

  test("two declared aliases: the name is ambiguous", () => {
    const r = build(PRESSES).resolveEntity("gym.set", "press", "exercise");
    expect(r.kind === "close" && r.ambiguous && [r.best, ...r.others].map((c) => c.target.name)).toEqual(["bench press", "overhead press"]);
  });

  test("a learned alias for exactly that name on one of the candidates resolves it exactly (what exo confirm records)", () => {
    for (const [target, name] of [
      [BENCH, "bench press"],
      [OHP, "overhead press"],
    ] as const) {
      const reg = build([...PRESSES, alias(110, "Press", target)]);
      const r = reg.resolveEntity("gym.set", "press", "exercise");
      expect(r.kind === "exact" && r.target.name).toBe(name);
      // The conflict between the declarations is still reported.
      expect(reg.problems.map((p) => p.code)).toContain("alias-conflict");
    }
  });

  test("learned aliases on two of the candidates, or a removed one, leave it ambiguous", () => {
    expect(build([...PRESSES, alias(110, "press", BENCH), alias(111, "press", OHP)]).resolveEntity("gym.set", "press").kind).toBe("close");
    expect(build([...PRESSES, alias(110, "press", BENCH), aliasRemoved(111, "press", BENCH)]).resolveEntity("gym.set", "press").kind).toBe("close");
  });

  test("the same for metrics", () => {
    const notes = [
      ...realNotes(),
      { path: "Metrics/sport.kickboxing.md", text: "---\ntype: metric\nmetric: sport.kickboxing\nvalue_type: duration\nunit: min\naliases: [boxeo]\n---\n" },
    ];
    expect(build([], notes).resolveMetric("boxeo").kind).toBe("close");
    const r = build([alias(120, "boxeo", { metric: "sport.kickboxing" })], notes).resolveMetric("Boxeo");
    expect(r.kind === "exact" && r.target.metric).toBe("sport.kickboxing");
  });
});

describe("names without a letter or digit", () => {
  test("are never proposed", () => {
    const reg = build(BASE_ENTITIES);
    const m = proposeMetric(reg, { name: "!!!", value: 1, suggest: { metric: "misc.x" } });
    expect(!m.ok && m.problems[0]).toMatchObject({ code: "bad-name", message: 'the name "!!!" has no letter or digit' });
    const e = proposeEntity(reg, { metric: "gym.set", name: "!!!" });
    expect(!e.ok && e.problems[0]).toMatchObject({ code: "bad-name", message: 'the entity name "!!!" has no letter or digit' });
  });
});
