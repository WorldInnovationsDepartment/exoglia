import { afterAll, expect, test } from "bun:test";
import { cleanupTemps } from "./helpers/repo.ts";
import { aliasLine, entityLine, ev, newId, seedEvents, seedRegistry, snapshot } from "./helpers/seed.ts";
import { makeVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const SIX = ["body.weight", "food.meal", "gym.set", "habit.read", "sport.basketball", "sport.boxing"];

test("exo metrics lists all six seeded metrics with units and the two goals", async () => {
  const v = makeVault();
  const r = await v.exo(["metrics"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toBe(
    [
      "| metric | title | type | unit | agg | entity | aliases | goal_week | goal_month |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      "| body.weight | Body weight | mass | kg | last |  | weight, body weight, peso |  |  |",
      "| food.meal | Meal | energy | kcal | sum | item | meal, food, comida |  |  |",
      "| gym.set | Gym set | set | sets | count | exercise | set, sets, serie, series |  |  |",
      "| habit.read | Reading | duration | min | sum | book | reading, lectura |  |  |",
      "| sport.basketball | Basketball | duration | min | sum |  | basketball, baloncesto | 90 |  |",
      "| sport.boxing | Boxing | duration | min | sum |  | boxing, boxeo | 210 |  |",
      "",
    ].join("\n"),
  );
});

test("exo metrics --json returns six MetricDef objects", async () => {
  const v = makeVault();
  const r = await v.exo(["--json", "metrics"]);
  expect(r.code).toBe(0);
  const o = r.json as { status: string; metrics: Record<string, unknown>[] };
  expect(o.status).toBe("ok");
  expect(o.metrics.map((m) => m.metric)).toEqual(SIX);
  const boxing = o.metrics.find((m) => m.metric === "sport.boxing")!;
  expect(boxing).toMatchObject({ title: "Boxing", value_type: "duration", unit: "min", agg: "sum", entity: null, goal_week: 210, goal_month: null, path: "Metrics/sport.boxing.md" });
  expect(boxing.aliases).toEqual(["boxing", "boxeo"]);
});

test("exo metrics with no notes prints the header and (no rows)", async () => {
  const v = makeVault({ notes: false });
  const r = await v.exo(["metrics"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("| metric | title |");
  expect(r.stdout).toContain("(no rows)");
  expect(((await v.exo(["--json", "metrics"])).json as { metrics: unknown[] }).metrics).toEqual([]);
});

test("exo metrics reports registry warnings on stderr, one line each", async () => {
  const v = makeVault();
  v.write("Metrics/sport.boxing2.md", v.read("Metrics/sport.boxing.md").replace("metric: sport.boxing", "metric: sport.boxing2").replace("aliases: [boxing, boxeo]", "aliases: [boxing]"));
  const r = await v.exo(["metrics"]);
  expect(r.code).toBe(0);
  expect(r.stderr.trim()).not.toBe("");
  expect(r.stderr.trim().split("\n").every((l) => l.startsWith("warning: "))).toBe(true);
  expect(r.stdout).toContain("sport.boxing2");
});

function gymVault() {
  const v = makeVault();
  seedRegistry(v, [
    entityLine({ metric: "gym.set", kind: "exercise", name: "dumbbell bench press", tags: ["chest", "push"] }),
    entityLine({ metric: "gym.set", kind: "exercise", name: "cable pull vertical", tags: ["back"] }),
    aliasLine({ alias: "dumbbell press", metric: "gym.set", kind: "exercise", name: "dumbbell bench press" }),
    entityLine({ metric: "habit.read", kind: "book", name: "thinking in systems", tags: ["systems"] }),
  ]);
  return v;
}

test("exo entities lists both exercises with tags and the learned alias", async () => {
  const v = gymVault();
  const r = await v.exo(["entities"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toBe(
    [
      "| metric | kind | name | description | facets | tags | aliases |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| gym.set | exercise | cable pull vertical |  |  | back |  |",
      "| gym.set | exercise | dumbbell bench press |  |  | chest, push | dumbbell press |",
      "| habit.read | book | thinking in systems |  |  | systems |  |",
      "",
    ].join("\n"),
  );
});

test("exo entities --metric gym.set filters", async () => {
  const v = gymVault();
  const r = await v.exo(["entities", "--metric", "gym.set"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("dumbbell bench press");
  expect(r.stdout).not.toContain("thinking in systems");
  const j = await v.exo(["--json", "entities", "--metric=gym.set"]);
  const o = j.json as { status: string; entities: { name: string; tags: string[]; aliases: string[] }[] };
  expect(o.status).toBe("ok");
  expect(o.entities.map((e) => e.name)).toEqual(["cable pull vertical", "dumbbell bench press"]);
  expect(o.entities[1]).toMatchObject({ tags: ["chest", "push"], aliases: ["dumbbell press"], metric: "gym.set", kind: "exercise" });
});

test("exo entities --metric with an undeclared id is a usage error naming it", async () => {
  const v = gymVault();
  const r = await v.exo(["entities", "--metric", "nope.nope"]);
  expect(r.code).toBe(1);
  expect(r.stdout).toBe("");
  expect(r.stderr).toContain("nope.nope");
  const j = await v.exo(["--json", "entities", "--metric", "nope.nope"]);
  expect(j.code).toBe(1);
  expect((j.json as { status: string; message: string }).message).toContain("nope.nope");
  expect((await v.exo(["entities", "--metric"])).code).toBe(1);
});

test("exo entities with an empty registry prints the header and (no rows)", async () => {
  const v = makeVault();
  const r = await v.exo(["entities"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toBe("| metric | kind | name | description | facets | tags | aliases |\n| --- | --- | --- | --- | --- | --- | --- |\n\n(no rows)\n");
  const filtered = await v.exo(["entities", "--metric", "gym.set"]);
  expect(filtered.code).toBe(0);
  expect(filtered.stdout).toContain("(no rows)");
  expect((await v.exo(["--json", "entities"])).json).toEqual({ status: "ok", entities: [] });
});

test("unknown flags, stray arguments and --help", async () => {
  const v = makeVault();
  for (const args of [["metrics", "--nope"], ["metrics", "x"], ["entities", "--nope"], ["entities", "x"]]) {
    const r = await v.exo(args);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^exo: /);
  }
  expect((await v.exo(["metrics", "--help"])).stdout).toContain("Usage: exo metrics");
  expect((await v.exo(["entities", "--help"])).stdout).toContain("Usage: exo entities");
});

test("a malformed registry line is skipped and reported; the rest still lists", async () => {
  const v = makeVault();
  v.write("Metrics/registry/mac.jsonl", `${entityLine({ metric: "gym.set", kind: "exercise", name: "squat", tags: ["legs"] })}\n{"kind":"enti\n`);
  for (const cmd of [["metrics"], ["entities"]]) {
    const r = await v.exo(cmd);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("Metrics/registry/mac.jsonl:2");
    expect(r.stderr).toContain("exo check");
  }
  expect((await v.exo(["entities"])).stdout).toContain("squat");
});

test("metrics and entities work with no writer id and write nothing", async () => {
  const v = makeVault({ writer: null });
  seedRegistry(v, [entityLine({ metric: "gym.set", kind: "exercise", name: "squat" })], "someone");
  const before = snapshot(v);
  expect((await v.exo(["metrics"])).code).toBe(0);
  expect((await v.exo(["entities"])).stdout).toContain("squat");
  expect(snapshot(v)).toBe(before);
});

// --- unify-exercise-taxonomy: facets, merges (tasks 1.4 and 2.3) -------------------------------

const GYM_FACETS = (v: ReturnType<typeof makeVault>) =>
  v.write("Metrics/gym.set.md", v.read("Metrics/gym.set.md").replace("entity: exercise\n", "entity: exercise\nfacets: [equipment, muscle, movement]\n"));

const mergeLine = (o: { from: string; into: string; id?: string; src?: string }) =>
  JSON.stringify({ kind: "merge", id: o.id ?? newId(), recorded_at: "2026-11-23T09:00:00.000Z", src: o.src ?? "mac", metric: "gym.set", entity_kind: "exercise", from: o.from, into: o.into });

function mergedVault() {
  const v = makeVault();
  GYM_FACETS(v);
  seedRegistry(v, [
    entityLine({ metric: "gym.set", kind: "exercise", name: "vertical pull" }),
    entityLine({ metric: "gym.set", kind: "exercise", name: "cable pull vertical", aliases: ["pull vertical"] }),
    JSON.stringify({
      kind: "entity", id: newId(), recorded_at: "2026-11-23T09:00:00.000Z", src: "mac", metric: "gym.set", entity_kind: "exercise",
      name: "lat pulldown", description: "cable, bar pulled to the chest", facets: { equipment: "cable", muscle: "back", movement: "pull" },
      tags: ["cable", "back", "pull"], aliases: [],
    }),
    mergeLine({ from: "vertical pull", into: "lat pulldown" }),
    mergeLine({ from: "cable pull vertical", into: "lat pulldown" }),
  ]);
  return v;
}

test("exo entities on a merged registry: one row with description, facets and every name", async () => {
  const v = mergedVault();
  const r = await v.exo(["entities", "--metric", "gym.set"]);
  expect(r.code).toBe(0);
  expect(r.stderr).toBe("");
  expect(r.stdout).toBe(
    [
      "| metric | kind | name | description | facets | tags | aliases |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| gym.set | exercise | lat pulldown | cable, bar pulled to the chest | equipment=cable, muscle=back, movement=pull | cable, back, pull | cable pull vertical, pull vertical, vertical pull |",
      "",
    ].join("\n"),
  );
  const j = await v.exo(["--json", "entities", "--metric", "gym.set"]);
  expect(j.json).toEqual({
    status: "ok",
    entities: [
      {
        metric: "gym.set",
        kind: "exercise",
        name: "lat pulldown",
        description: "cable, bar pulled to the chest",
        facets: { equipment: "cable", muscle: "back", movement: "pull" },
        tags: ["cable", "back", "pull"],
        aliases: ["cable pull vertical", "pull vertical", "vertical pull"],
        src: "mac",
        recorded_at: "2026-11-23T09:00:00.000Z",
      },
    ],
  });
});

test("a merge cycle from two writers: exo check and exo entities print the warning", async () => {
  const v = makeVault();
  seedRegistry(v, [entityLine({ metric: "gym.set", kind: "exercise", name: "a" }), entityLine({ metric: "gym.set", kind: "exercise", name: "b" }), mergeLine({ from: "a", into: "b" })], "mac");
  seedRegistry(v, [mergeLine({ from: "b", into: "a", src: "relay" }), mergeLine({ from: "ghost", into: "a", src: "relay" })], "relay");
  const r = await v.exo(["check"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("merge-cycle");
  expect(r.stdout).toContain('merges form a cycle ("a" -> "b" -> "a")');
  expect(r.stdout).toContain("merge-undeclared");
  const j = await v.exo(["check", "--json"]);
  expect((j.json as { warnings: { code: string; file: string }[] }).warnings.filter((w) => w.code.startsWith("merge-")).map((w) => [w.code, w.file])).toEqual([
    ["merge-cycle", "Metrics/registry/relay.jsonl"],
    ["merge-undeclared", "Metrics/registry/relay.jsonl"],
  ]);
  const e = await v.exo(["entities", "--metric", "gym.set"]);
  expect(e.stderr).toContain('merges form a cycle ("a" -> "b" -> "a")');
  expect(e.stdout).toContain("| gym.set | exercise | b |  |  |  | a |");
});

test("exo query shows events of merged names under the canonical name", async () => {
  const v = mergedVault();
  seedEvents(v, [
    ev({ metric: "gym.set", date: "2026-11-17", attrs: { exercise: "vertical pull", reps: 10, kg: 60 } }),
    ev({ metric: "gym.set", date: "2026-11-18", attrs: { exercise: "pull vertical", reps: 8, kg: 70 } }),
    ev({ metric: "gym.set", date: "2026-11-19", attrs: { exercise: "lat pulldown", reps: 6, kg: 75 } }),
  ]);
  const before = snapshot(v);
  const r = await v.exo(["query", "select entity, json_extract(attrs, '$.exercise') as written, count(*) as sets from events group by 1, 2"]);
  expect(r.stdout).toBe("| entity | written | sets |\n| --- | --- | --- |\n| lat pulldown | lat pulldown | 3 |\n");
  expect(snapshot(v)).toBe(before);
});
