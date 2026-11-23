// `exo import wetware`, end to end through the CLI, on the synthetic fixture
// test/fixtures/wetware-export.json (invented data only).
//
// Fixture map (ids):
//   exercises      1 Bench Press (reps), 2 Cable pull vertical (reps, Cyrillic), 3 Calf Raise
//                  (reps, unused), 4 boxing, 5 basketball, 6 Jump Rope (timed, needs a new metric),
//                  7 Plank Hold (timed, no entries)
//   workout        10,11,13 bench on 07-14 (set_index 1,2,3); 12,15,20 pull on 07-14 (12 has no
//                  weight; 15 created 22:30 UTC); 14 boxing 07-14; 16 bench 07-20 backfilled
//                  (summer); 17 basketball 11-02 backfilled (winter); 18 jump rope with
//                  distance; 19 bench 07-21 with height_cm
//   goals          1 boxing 210 (matches), 2 basketball 120 (note says 90), 3 jump rope 100
//                  (new note), 4 kind "achieve" (not imported)
//   body weights   1, 2
//   diary          1 with meal and quantity; 2 without either; 3 backfilled

import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { localDate, parseEventFile, parseMetricNote, parseRegistryFile } from "@exoglia/core";
import { loadVault } from "../src/store.ts";
import { cleanupTemps, tempDir, write } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const FIXTURE = join(import.meta.dir, "fixtures", "wetware-export.json");
const EVENTS = "Metrics/events/2026-11/import-wetware.jsonl";
const REGISTRY = "Metrics/registry/import-wetware.jsonl";
const NEW_NOTE = "Metrics/sport.jump-rope.md";

type Row = Record<string, unknown>;
type Export = Record<string, unknown> & {
  exported_at: string;
  exercises: Row[];
  workout_entries: Row[];
  goals: Row[];
  body_weight_entries: Row[];
  diary_entries: Row[];
};

const fixture = (): Export => JSON.parse(readFileSync(FIXTURE, "utf8")) as Export;

/** Writes an export variant to a temp file and returns its path. */
function exportFile(data: unknown, name = "wetware-export.json"): string {
  const p = join(tempDir("wetware-"), name);
  write(p, typeof data === "string" ? data : JSON.stringify(data));
  return p;
}

/** Every file of the work tree (outside .git) with a content hash, plus HEAD and git status. */
function snapshot(v: TestVault): { files: Record<string, string>; head: string; status: string } {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === ".git") continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else files[relative(v.root, p)] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(v.root);
  return { files, head: v.git(["rev-parse", "HEAD"]).trim(), status: v.git(["status", "--porcelain", "--untracked-files=all"]) };
}

const imp = (v: TestVault, file: string, ...args: string[]) => v.exo(["import", "wetware", file, ...args]);

function events(v: TestVault): Row[] {
  return v.lines(EVENTS).filter((l) => l.kind === "event");
}
function byKey(v: TestVault, table: string, id: number): Row {
  const e = events(v).find((l) => l.dedupe_key === `wetware:${table}:${id}`);
  if (!e) throw new Error(`no event for ${table} ${id}`);
  return e;
}

// One imported vault shared by the read-only checks below.
let shared: Promise<TestVault> | undefined;
function imported(): Promise<TestVault> {
  shared ??= (async () => {
    const v = makeVault();
    const r = await imp(v, FIXTURE);
    if (r.code !== 0) throw new Error(`import failed: ${r.stderr}${r.stdout}`);
    return v;
  })();
  return shared;
}

describe("dry run", () => {
  test("prints the counts per metric and writes nothing", async () => {
    const v = makeVault();
    const before = snapshot(v);
    const r = await imp(v, FIXTURE, "--dry-run");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Dry run: nothing written.");
    expect(r.stdout).toMatch(/gym\.set\s+8\s+0/);
    expect(r.stdout).toMatch(/sport\.boxing\s+1\s+0/);
    expect(r.stdout).toMatch(/sport\.basketball\s+1\s+0/);
    expect(r.stdout).toMatch(/sport\.jump-rope\s+1\s+0/);
    expect(r.stdout).toMatch(/body\.weight\s+2\s+0/);
    expect(r.stdout).toMatch(/food\.meal\s+3\s+0/);
    expect(r.stdout).toMatch(/total\s+16\s+0/);
    expect(r.stdout).toContain("3 to declare");
    expect(r.stdout).toContain(`+ ${NEW_NOTE}`);
    expect(r.stdout).toContain("Plank Hold: timed exercise without entries");
    expect(snapshot(v)).toEqual(before);
  });
});

describe("real run", () => {
  test("writes the import-wetware files in ONE commit, capture first", async () => {
    const v = makeVault({ writer: null }); // the clone's own exo.writer is not needed
    const head0 = v.git(["rev-parse", "HEAD"]).trim();
    const r = await imp(v, FIXTURE);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^Imported 16 events, 3 entities, 1 note from /);
    expect(r.stdout).toContain("Stored locally; push pending (no-sync).");

    const lines = v.lines(EVENTS);
    expect(lines).toHaveLength(17);
    expect(lines[0]!.kind).toBe("capture");
    const capture = lines[0]!.id as string;
    expect(r.stdout).toContain(`Undo: exo undo ${capture}`);
    expect(lines[0]!.text).toBe(
      "import wetware wetware-export.json (exported 2026-11-20T03:00:00Z): 11 workout entries, 2 body weights, 3 diary entries",
    );
    expect(lines[0]!.dedupe_key).toBe("wetware:import:2026-11-20T03:00:00Z");
    for (const l of lines.slice(1)) {
      expect(l.kind).toBe("event");
      expect(l.capture).toBe(capture);
    }
    const reg = v.lines(REGISTRY);
    for (const l of [...lines, ...reg]) expect(l.src).toBe("import-wetware");
    for (const l of reg) expect(l.capture).toBe(capture);

    // Ids: capture first, then the events in workout / body weight / diary id order.
    const ids = lines.map((l) => l.id as string);
    expect([...ids].sort()).toEqual(ids);
    expect(lines.slice(1).map((l) => l.dedupe_key)).toEqual([
      ...[10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((i) => `wetware:workout_entries:${i}`),
      "wetware:body_weight_entries:1",
      "wetware:body_weight_entries:2",
      ...[1, 2, 3].map((i) => `wetware:diary_entries:${i}`),
    ]);

    expect(v.git(["rev-list", "--count", `${head0}..HEAD`]).trim()).toBe("1");
    const changed = v.git(["show", "--name-only", "--format=%s", "HEAD"]).split("\n").filter(Boolean);
    expect(changed[0]).toBe("metrics: import wetware (16 events, 3 entities, 1 new metric)");
    expect(changed.slice(1).sort()).toEqual([NEW_NOTE, EVENTS, REGISTRY].sort());
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("a second run on the same export appends nothing and commits nothing", async () => {
    const v = makeVault();
    expect((await imp(v, FIXTURE)).code).toBe(0);
    const before = snapshot(v);
    const r = await imp(v, FIXTURE);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^Nothing to import/);
    expect(r.stdout).toMatch(/total\s+0\s+16/);
    expect(r.stdout).toContain("0 to declare, 3 already declared");
    expect(r.stdout).toContain("Notes to create: none");
    expect(r.stdout).toContain("16 rows already imported");
    expect(snapshot(v)).toEqual(before);
  });

  test("counts of one are singular: 1 event, 1 entity, 1 note, 1 row", async () => {
    const v = makeVault();
    const one = fixture();
    // One set of one exercise, and one timed-exercise entry (its metric note is created).
    const timed = fixture().workout_entries.find((e) => e.exercise_name === "Jump Rope")!;
    one.workout_entries = [one.workout_entries[0]!];
    one.exercises = one.exercises.filter((e) => e.id === one.workout_entries[0]!.exercise_id);
    one.goals = [];
    one.body_weight_entries = [];
    one.diary_entries = [];
    const file = exportFile(one);
    const r = await imp(v, file);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^Imported 1 event, 1 entity, 0 notes from /);
    expect(v.git(["log", "-1", "--format=%s"])).toBe("metrics: import wetware (1 event, 1 entity)");
    const again = await imp(v, file);
    expect(again.stdout).toContain("  1 row already imported (workout entries 1, body weights 0, diary entries 0)");

    const w = makeVault();
    const t = fixture();
    t.workout_entries = [timed];
    t.exercises = t.exercises.filter((e) => e.id === timed.exercise_id);
    t.goals = [];
    t.body_weight_entries = [];
    t.diary_entries = [];
    const rt = await imp(w, exportFile(t));
    expect(rt.code).toBe(0);
    expect(rt.stdout).toMatch(/^Imported 1 event, 0 entities, 1 note from /);
    expect(rt.stdout).toMatch(/\(.*, 1 entry\)/);
  });

  test("a longer export appends only the new rows, continuing set_index in the same session", async () => {
    const v = makeVault();
    expect((await imp(v, FIXTURE)).code).toBe(0);
    const firstCapture = v.lines(EVENTS)[0]!.id;
    const session = byKey(v, "workout_entries", 10).session;

    const longer = fixture();
    longer.exported_at = "2026-11-22T03:00:00Z";
    const ex = (id: number) => longer.exercises.find((e) => e.id === id)!.name;
    longer.workout_entries.push(
      { id: 21, entry_date: "2026-07-14", exercise_id: 1, exercise_name: ex(1), duration_min: null, reps: 4, weight_kg: 80, height_cm: null, distance_km: null, created_at: "2026-07-14T16:30:00.000000+00:00" },
      { id: 22, entry_date: "2026-07-14", exercise_id: 2, exercise_name: ex(2), duration_min: null, reps: 6, weight_kg: 50, height_cm: null, distance_km: null, created_at: "2026-07-14T16:35:00.000000+00:00" },
    );
    longer.diary_entries.push({ ...longer.diary_entries[1]!, id: 4, description: "Apple", kcal: 80 });
    const head0 = v.git(["rev-parse", "HEAD"]).trim();
    const r = await imp(v, exportFile(longer), "--json");
    expect(r.code).toBe(0);
    const j = r.json as Row;
    expect(j.status).toBe("imported");
    expect(j.totals).toEqual({ to_import: 3, already_imported: 16 });

    const lines = v.lines(EVENTS);
    expect(lines).toHaveLength(17 + 4);
    const added = lines.slice(17);
    expect(added[0]!.kind).toBe("capture");
    expect(added[0]!.id).not.toBe(firstCapture);
    expect(added[0]!.dedupe_key).toBe("wetware:import:2026-11-22T03:00:00Z");
    expect(added.slice(1).map((l) => l.dedupe_key)).toEqual(["wetware:workout_entries:21", "wetware:workout_entries:22", "wetware:diary_entries:4"]);
    const e21 = byKey(v, "workout_entries", 21);
    const e22 = byKey(v, "workout_entries", 22);
    expect((e21.attrs as Row).set_index).toBe(4);
    expect((e22.attrs as Row).set_index).toBe(4);
    expect(e21.session).toBe(session);
    expect(e22.session).toBe(session);
    expect(v.lines(REGISTRY)).toHaveLength(3); // nothing new to declare
    expect(v.git(["rev-list", "--count", `${head0}..HEAD`]).trim()).toBe("1");
  });

  test("re-importing the same export after its capture key exists omits the capture dedupe key", async () => {
    const v = makeVault();
    expect((await imp(v, FIXTURE)).code).toBe(0);
    const more = fixture(); // same exported_at, one extra body weight
    more.body_weight_entries.push({ id: 3, weight_kg: 81, recorded_at: "2026-11-10T07:00:00Z" });
    const r = await imp(v, exportFile(more));
    expect(r.code).toBe(0);
    const capture = v.lines(EVENTS)[17]!;
    expect(capture.kind).toBe("capture");
    expect(capture.dedupe_key).toBeUndefined();
  });
});

describe("field mapping", () => {
  test("sets: canonical exercise, reps, kg only when present, set_index by id order", async () => {
    const v = await imported();
    const e10 = byKey(v, "workout_entries", 10);
    expect(e10.metric).toBe("gym.set");
    expect(e10.value).toBeUndefined();
    expect(e10.attrs).toEqual({ exercise: "bench press", set_index: 1, reps: 10, kg: 60 });
    expect((byKey(v, "workout_entries", 11).attrs as Row).set_index).toBe(2);
    expect((byKey(v, "workout_entries", 13).attrs as Row).set_index).toBe(3);
    // Cyrillic exercise, no weight: kg omitted, not null.
    expect(byKey(v, "workout_entries", 12).attrs).toEqual({ exercise: "cable pull vertical", set_index: 1, reps: 12 });
    // set_index follows id order, not ts order (row 20 was created before row 15).
    expect((byKey(v, "workout_entries", 15).attrs as Row).set_index).toBe(2);
    expect((byKey(v, "workout_entries", 20).attrs as Row).set_index).toBe(3);
    expect(byKey(v, "workout_entries", 19).attrs).toEqual({ exercise: "bench press", set_index: 1, reps: 5, kg: 80, height_cm: 30 });
    // One session per date, distinct across dates.
    const s = (id: number) => byKey(v, "workout_entries", id).session;
    expect(new Set([10, 11, 12, 13, 15, 20].map(s)).size).toBe(1);
    expect(s(16)).not.toBe(s(10));
    expect(s(19)).not.toBe(s(16));
  });

  test("timed: value in minutes, distance when present, no session", async () => {
    const v = await imported();
    const box = byKey(v, "workout_entries", 14);
    expect(box.metric).toBe("sport.boxing");
    expect(box.value).toBe(90);
    expect(box.attrs).toEqual({});
    expect(box.session).toBeUndefined();
    const rope = byKey(v, "workout_entries", 18);
    expect(rope.metric).toBe("sport.jump-rope");
    expect(rope.value).toBe(20);
    expect(rope.attrs).toEqual({ distance_km: 2.5 });
    expect(byKey(v, "workout_entries", 17).metric).toBe("sport.basketball");
  });

  test("body weight: value kg, ts and recorded_at = recorded_at", async () => {
    const v = await imported();
    const bw = byKey(v, "body_weight_entries", 1);
    expect(bw.metric).toBe("body.weight");
    expect(bw.value).toBe(82.4);
    expect(bw.ts).toBe("2026-07-14T06:30:00.123Z");
    expect(bw.recorded_at).toBe("2026-07-14T06:30:00.123Z");
    expect(bw.date).toBe("2026-07-14");
    expect(bw.attrs).toEqual({});
  });

  test("diary: value kcal, attrs, absent optionals omitted", async () => {
    const v = await imported();
    const d1 = byKey(v, "diary_entries", 1);
    expect(d1.metric).toBe("food.meal");
    expect(d1.value).toBe(320);
    expect(d1.attrs).toEqual({
      description: "Oatmeal with berries",
      meal: "breakfast",
      quantity_g: 250,
      protein_g: 10.5,
      fat_g: 6,
      carbs_g: 55,
      source_type: "custom",
    });
    const d2 = byKey(v, "diary_entries", 2);
    expect(d2.value).toBe(220);
    expect(d2.attrs).toEqual({ description: "Protein bar", protein_g: 20, fat_g: 8, carbs_g: 18, source_type: "food" });
    expect(Object.keys(d2.attrs as Row)).not.toContain("meal");
    expect(Object.keys(d2.attrs as Row)).not.toContain("quantity_g");
  });
});

describe("time rules", () => {
  test("same-day row: ts = created_at normalised, date = entry_date, tz UTC", async () => {
    const v = await imported();
    const e = byKey(v, "workout_entries", 10);
    expect(e.ts).toBe("2026-07-14T16:01:00.123Z");
    expect(e.recorded_at).toBe("2026-07-14T16:01:00.123Z");
    expect(e.tz).toBe("UTC");
    expect(e.date).toBe("2026-07-14");
  });

  test("backfilled rows: ts = 12:00 Kyiv on entry_date (09:00Z summer, 10:00Z winter), recorded_at = created_at", async () => {
    const v = await imported();
    const summer = byKey(v, "workout_entries", 16);
    expect(summer.ts).toBe("2026-07-20T09:00:00.000Z");
    expect(summer.recorded_at).toBe("2026-07-23T08:00:00.000Z");
    expect(summer.date).toBe("2026-07-20");
    const winter = byKey(v, "workout_entries", 17);
    expect(winter.ts).toBe("2026-11-02T10:00:00.000Z");
    expect(winter.recorded_at).toBe("2026-11-05T18:00:00.000Z");
    expect(winter.date).toBe("2026-11-02");
    const diary = byKey(v, "diary_entries", 3);
    expect(diary.ts).toBe("2026-07-20T09:00:00.000Z");
    expect(diary.recorded_at).toBe("2026-07-22T09:00:00.000Z");
  });

  test("a row created at 22:30 UTC keeps date = entry_date with tz UTC", async () => {
    const v = await imported();
    const e = byKey(v, "workout_entries", 15);
    expect(e.ts).toBe("2026-07-14T22:30:00.000Z");
    expect(localDate(e.ts as string, "Europe/Kyiv")).toBe("2026-07-15");
    expect(e.tz).toBe("UTC");
    expect(e.date).toBe("2026-07-14");
  });

  test("every imported event satisfies date == localDate(ts, tz)", async () => {
    const v = await imported();
    const all = events(v);
    expect(all).toHaveLength(16);
    for (const e of all) expect(e.date).toBe(localDate(e.ts as string, e.tz as string));
  });
});

describe("timed exercise mapping", () => {
  test("boxing resolves to sport.boxing; a new timed exercise gets a note with its goal", async () => {
    const v = await imported();
    const text = v.read(NEW_NOTE);
    const parsed = parseMetricNote(NEW_NOTE, text);
    expect(parsed.kind).toBe("metric");
    if (parsed.kind !== "metric") return;
    expect(parsed.def).toMatchObject({
      metric: "sport.jump-rope",
      title: "Jump Rope",
      value_type: "duration",
      unit: "min",
      agg: "sum",
      aliases: ["Jump Rope"],
      goal_week: 100,
    });
    const vault = loadVault(v.root);
    expect(vault.registry.metric("sport.jump-rope")?.goal_week).toBe(100);
  });

  test("a non-ASCII timed name without --map fails with the hint and writes nothing; with --map it works", async () => {
    const data = fixture();
    data.exercises.find((e) => e.id === 6)!.name = "Jump rope";
    data.exercises.find((e) => e.id === 6)!.name_key = "jump rope";
    const file = exportFile(data);
    const v = makeVault();
    const before = snapshot(v);
    const r = await imp(v, file);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("exercises #6");
    expect(r.stderr).toContain('--map "Jump rope=<metric id>"');
    expect(snapshot(v)).toEqual(before);

    const ok = await imp(v, file, "--map", "Jump rope=sport.rope", "--json");
    expect(ok.code).toBe(0);
    const j = ok.json as Row;
    expect(j.timed).toContainEqual({ exercise: "Jump rope", exercise_id: 6, entries: 1, metric: "sport.rope", how: "mapped-created" });
    expect(byKey(v, "workout_entries", 18).metric).toBe("sport.rope");
    const parsed = parseMetricNote("Metrics/sport.rope.md", v.read("Metrics/sport.rope.md"));
    expect(parsed.kind === "metric" && parsed.def.aliases).toEqual(["Jump rope"]);
    expect(parsed.kind === "metric" && parsed.def.goal_week).toBe(100);
  });

  test("--map onto an existing metric creates no note", async () => {
    const v = makeVault();
    const r = await imp(v, FIXTURE, "--map=Jump Rope=sport.boxing", "--json");
    expect(r.code).toBe(0);
    expect((r.json as Row).notes).toEqual([]);
    expect(v.exists(NEW_NOTE)).toBe(false);
    expect(byKey(v, "workout_entries", 18).metric).toBe("sport.boxing");
  });

  test("--map naming no timed exercise with entries is rejected", async () => {
    const v = makeVault();
    const r = await imp(v, FIXTURE, "--map", "Plank Hold=sport.plank", "--dry-run");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("--map");
  });
});

describe("goals", () => {
  test("matching and differing targets are reported; existing notes are not modified", async () => {
    const v = makeVault();
    const notes = ["Metrics/sport.boxing.md", "Metrics/sport.basketball.md", "Metrics/gym.set.md", "Metrics/body.weight.md", "Metrics/food.meal.md"];
    const before = notes.map((n) => v.read(n));
    const r = await imp(v, FIXTURE, "--json");
    expect(r.code).toBe(0);
    const goals = (r.json as Row).goals as Row[];
    expect(goals.find((g) => g.id === 1)).toMatchObject({ outcome: "matches", metric_id: "sport.boxing", target: 210, goal_week: 210 });
    expect(goals.find((g) => g.id === 2)).toMatchObject({ outcome: "mismatch", metric_id: "sport.basketball", target: 120, goal_week: 90 });
    expect(goals.find((g) => g.id === 3)).toMatchObject({ outcome: "set-on-new-note", metric_id: "sport.jump-rope", goal_week: 100 });
    expect(goals.find((g) => g.id === 4)).toMatchObject({ outcome: "not-imported", kind: "achieve" });
    expect(notes.map((n) => v.read(n))).toEqual(before);

    const text = await imp(v, FIXTURE, "--dry-run");
    expect(text.stdout).toContain("on boxing = 210: matches sport.boxing goal_week 210");
    expect(text.stdout).toContain("on basketball = 120: MISMATCH, sport.basketball has goal_week 90, Wetware 120");
    expect(text.stdout).toContain("#4 achieve max_weight_kg on Bench Press = 100: not imported");
  });
});

describe("entities", () => {
  test("declared once with canonical names and tags; a second run declares none", async () => {
    const v = makeVault();
    expect((await imp(v, FIXTURE)).code).toBe(0);
    expect(v.lines(REGISTRY).map((l) => [l.kind, l.metric, l.entity_kind, l.name, l.tags, l.aliases])).toEqual([
      ["entity", "gym.set", "exercise", "bench press", ["chest", "push"], []],
      ["entity", "gym.set", "exercise", "cable pull vertical", ["back", "pull"], []],
      ["entity", "gym.set", "exercise", "calf raise", ["legs"], []],
    ]);
    const vault = loadVault(v.root);
    expect(vault.registry.entitiesOf("gym.set").map((e) => [e.name, e.tags, e.src])).toEqual([
      ["bench press", ["chest", "push"], "import-wetware"],
      ["calf raise", ["legs"], "import-wetware"],
      ["cable pull vertical", ["back", "pull"], "import-wetware"],
    ]);
    const again = await imp(v, FIXTURE, "--json");
    expect((again.json as Row).entities).toEqual({
      to_declare: [],
      already_declared: ["bench press", "cable pull vertical", "calf raise"],
    });
    expect(v.lines(REGISTRY)).toHaveLength(3);
  });
});

describe("validation", () => {
  test("a row that fails validation aborts the whole import naming table and row id", async () => {
    const data = fixture();
    data.workout_entries.find((w) => w.id === 11)!.weight_kg = 5000;
    data.diary_entries.find((d) => d.id === 2)!.kcal = -5;
    const v = makeVault();
    const before = snapshot(v);
    const r = await imp(v, exportFile(data));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("workout_entries #11");
    expect(r.stderr).toContain("kg");
    expect(r.stderr).toContain("diary_entries #2");
    expect(r.stderr).toContain("nothing was written");
    expect(snapshot(v)).toEqual(before);

    const j = await imp(v, exportFile(data), "--json");
    expect(j.code).toBe(1);
    expect((j.json as Row).status).toBe("error");
    expect(snapshot(v)).toEqual(before);
  });

  const cases: [string, () => string, RegExp][] = [
    ["missing file", () => join(tempDir("wetware-"), "nope.json"), /export file not found/],
    ["invalid JSON", () => exportFile("{ not json"), /not valid JSON/],
    ["wrong source", () => exportFile({ ...fixture(), source: "fitbit" }), /source must be "wetware"/],
    [
      "missing array",
      () => {
        const d: Row = fixture();
        delete d.diary_entries;
        return exportFile(d);
      },
      /diary_entries: the export has no "diary_entries" array/,
    ],
    [
      "a row with a missing field",
      () => {
        const d = fixture();
        delete d.workout_entries.find((w) => w.id === 13)!.created_at;
        return exportFile(d);
      },
      /workout_entries #13: created_at is missing/,
    ],
    [
      "a row with a wrong type",
      () => {
        const d = fixture();
        d.body_weight_entries[0]!.weight_kg = "82";
        return exportFile(d);
      },
      /body_weight_entries #1: weight_kg must be a number/,
    ],
    [
      "no source and no exported_at: said to be missing, never \"undefined\"",
      () => {
        const d: Row = fixture();
        delete d.source;
        delete d.exported_at;
        return exportFile(d);
      },
      /^exo: \S*wetware-export\.json is not a valid Wetware export; nothing was written:\n {2}export: source is missing \(expected "wetware"\)\n {2}export: exported_at is missing \(expected an ISO-8601 instant\)\n$/,
    ],
    [
      "a row without id, an exercise without modality",
      () => {
        const d = fixture();
        delete d.goals[0]!.id;
        delete d.exercises[0]!.modality;
        return exportFile(d);
      },
      /exercises #1: modality is missing \(expected "reps" or "timed"\)[\s\S]*goals: row 1: id is missing \(expected an integer\)/,
    ],
    [
      "an entry for an unknown exercise",
      () => {
        const d = fixture();
        d.workout_entries[0]!.exercise_id = 999;
        return exportFile(d);
      },
      /workout_entries #10: exercise_id 999 is not in exercises/,
    ],
  ];
  for (const [name, file, message] of cases) {
    test(`malformed input: ${name}`, async () => {
      const v = makeVault();
      const before = snapshot(v);
      const r = await imp(v, file());
      expect(r.code).toBe(1);
      expect(r.stderr).toMatch(message);
      expect(r.stderr).not.toContain("undefined");
      expect(snapshot(v)).toEqual(before);
    });
  }

  test("usage errors: no source, unknown source, no file", async () => {
    const v = makeVault();
    expect((await v.exo(["import"])).code).toBe(1);
    expect((await v.exo(["import", "fitbit", FIXTURE])).code).toBe(1);
    expect((await v.exo(["import", "wetware"])).code).toBe(1);
  });
});

describe("--json", () => {
  test("dry_run, imported and nothing_to_import", async () => {
    const v = makeVault();
    const dry = await imp(v, FIXTURE, "--dry-run", "--json");
    expect(dry.code).toBe(0);
    const d = dry.json as Row;
    expect(d.status).toBe("dry_run");
    expect(d.totals).toEqual({ to_import: 16, already_imported: 0 });
    expect(d.metrics).toContainEqual({ metric: "gym.set", to_import: 8, already_imported: 0 });
    expect(d.rows).toEqual({ exercises: 7, workout_entries: 11, goals: 4, body_weight_entries: 2, diary_entries: 3 });
    expect(d.notes).toEqual([{ path: NEW_NOTE, metric: "sport.jump-rope", goal_week: 100 }]);
    expect(d.capture).toBeUndefined();
    expect((d.skipped as Row).exercises).toEqual([{ exercise: "Plank Hold", exercise_id: 7, reason: "timed exercise without entries" }]);

    const real = await imp(v, FIXTURE, "--json");
    expect(real.code).toBe(0);
    const i = real.json as Row;
    expect(i.status).toBe("imported");
    expect(i.capture).toBe(v.lines(EVENTS)[0]!.id);
    expect(i.undo).toBe(`exo undo ${i.capture}`);
    expect(i.sync).toBe("Stored locally; push pending (no-sync).");
    expect(i.sync_reason).toBe("no-sync");
    expect(i.commit).toBe(v.git(["rev-parse", "HEAD"]).trim());
    expect((i.paths as string[]).sort()).toEqual([NEW_NOTE, EVENTS, REGISTRY].sort());

    const none = await imp(v, FIXTURE, "--json");
    expect(none.code).toBe(0);
    const n = none.json as Row;
    expect(n.status).toBe("nothing_to_import");
    expect(n.totals).toEqual({ to_import: 0, already_imported: 16 });
    expect(n.capture).toBeUndefined();
  });
});

describe("validity after a real run", () => {
  test("every line parses with the core readers with zero problems", async () => {
    const v = await imported();
    const ev = parseEventFile(v.read(EVENTS), EVENTS);
    expect(ev.problems).toEqual([]);
    expect(ev.records).toHaveLength(17);
    const reg = parseRegistryFile(v.read(REGISTRY), REGISTRY);
    expect(reg.problems).toEqual([]);
    expect(reg.records).toHaveLength(3);
    const vault = loadVault(v.root);
    expect(vault.problems).toEqual([]);
    expect(vault.registry.problems).toEqual([]);
    expect(vault.log.warnings).toEqual([]);
    expect(vault.log.events).toHaveLength(16);
    for (const e of vault.log.events) expect(vault.registry.metric(e.metric)).toBeDefined();
  });
});
