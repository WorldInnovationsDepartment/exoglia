import { afterAll, expect, test } from "bun:test";
import { cleanupTemps } from "./helpers/repo.ts";
import { aliasLine, entityLine, seedRegistry, snapshot } from "./helpers/seed.ts";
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
      "| body.weight | Body weight | mass | kg | last |  | weight, body weight, weight |  |  |",
      "| food.meal | Meal | energy | kcal | sum | item | meal, food, meal |  |  |",
      "| gym.set | Gym set | set | sets | count | exercise | set, sets, set, sets |  |  |",
      "| habit.read | Reading | duration | min | sum | book | reading, reading |  |  |",
      "| sport.basketball | Basketball | duration | min | sum |  | basketball, basketball | 90 |  |",
      "| sport.boxing | Boxing | duration | min | sum |  | boxing, boxing | 210 |  |",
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
  expect(boxing.aliases).toEqual(["boxing", "boxing"]);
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
  v.write("Metrics/sport.boxing2.md", v.read("Metrics/sport.boxing.md").replace("metric: sport.boxing", "metric: sport.boxing2").replace("aliases: [boxing, boxing]", "aliases: [boxing]"));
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
      "| metric | kind | name | tags | aliases |",
      "| --- | --- | --- | --- | --- |",
      "| gym.set | exercise | dumbbell bench press | chest, push | dumbbell press |",
      "| gym.set | exercise | cable pull vertical | back |  |",
      "| habit.read | book | thinking in systems | systems |  |",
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
  expect(o.entities.map((e) => e.name)).toEqual(["dumbbell bench press", "cable pull vertical"]);
  expect(o.entities[0]).toMatchObject({ tags: ["chest", "push"], aliases: ["dumbbell press"], metric: "gym.set", kind: "exercise" });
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
  expect(r.stdout).toBe("| metric | kind | name | tags | aliases |\n| --- | --- | --- | --- | --- |\n\n(no rows)\n");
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
