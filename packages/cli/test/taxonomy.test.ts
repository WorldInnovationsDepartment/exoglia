// Logging without questions about entities, the registry maintenance commands, single-event
// delete, exo fix by the logging rules, the check warnings and a second Wetware import
// (change unify-exercise-taxonomy, tasks 3.1-3.6, 4.1-4.5, 5.1, 5.2).

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { makeVault, type TestVault } from "./helpers/vault.ts";
import { commit, newId, RECORDED } from "./helpers/seed.ts";

setDefaultTimeout(60_000);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";
const REGISTRY = "Metrics/registry/mac.jsonl";
const GYM = { metric: "gym.set", entity_kind: "exercise" };

type Json = Record<string, unknown>;

function entityLine(name: string, extra: Json = {}, kind = "exercise", metric = "gym.set"): string {
  return JSON.stringify({ kind: "entity", id: newId(), recorded_at: RECORDED, src: "seed", metric, entity_kind: kind, name, tags: [], aliases: [], ...extra });
}

/** A vault whose gym.set note lists facets, with a few exercises declared by the writer `seed`. */
function gymVault(extra: string[] = []): TestVault {
  const v = makeVault();
  v.write("Metrics/gym.set.md", v.read("Metrics/gym.set.md").replace("entity: exercise\n", "entity: exercise\nfacets: [equipment, muscle, movement]\n"));
  const lines = [
    entityLine("barbell bench press", { description: "bench press with a straight bar", facets: { equipment: "barbell", muscle: "chest", movement: "push" } }),
    entityLine("dumbbell bench press", { description: "bench press with two dumbbells", facets: { equipment: "dumbbell", muscle: "chest", movement: "push" } }),
    entityLine("seated cable row", { description: "seated pull of a cable handle to the waist", facets: { equipment: "cable", muscle: "back", movement: "pull" } }),
    entityLine("horizontal pull"),
    entityLine("squats", { facets: { equipment: "bodyweight", muscle: "legs", movement: "squat" } }),
    entityLine("pull-up", { aliases: ["pull-ups"] }),
    ...extra,
  ];
  v.write("Metrics/registry/seed.jsonl", lines.map((l) => `${l}\n`).join(""));
  commit(v);
  return v;
}

const set = (exercise: string, reps: number, kg?: number, extra: Json = {}) => ({ metric: "gym.set", attrs: { exercise, reps, ...(kg === undefined ? {} : { kg }) }, ...extra });
const log = (v: TestVault, batch: unknown, args: string[] = [], env?: Record<string, string>) =>
  v.exo(["--json", "log", ...args], { stdin: JSON.stringify(batch), ...(env ? { env } : {}) });
const exercisesOf = (v: TestVault) => v.lines(EVENTS).filter((l) => l.kind === "event").map((e) => (e.attrs as Json).exercise);
const pendingDir = (v: TestVault) => join(v.root, ".git", "exo", "pending");
const query = async (v: TestVault, sql: string) => ((await v.exo(["--json", "query", sql])).json as { rows: Json[] }).rows;
const names = (u: Json) => (u.candidates as Json[]).map((c) => c.name);

// ---------------------------------------------------------------------------------------------
// 3.1 unresolved

describe("an entity name without an exact match is unresolved (3.1)", () => {
  test("unknown name, close spelling, a name that fits two exercises, two unknown names in one batch: nothing written, nothing parked", async () => {
    const v = gymVault([entityLine("overhead press", { aliases: ["press"] }), entityLine("leg press", { aliases: ["press"] })]);
    const head = v.git(["rev-parse", "HEAD"]);

    const unknown = await log(v, { text: "seated row to the waist 12x70", events: [set("seated row to the waist", 12, 70)] });
    expect(unknown.code).toBe(0);
    const u = unknown.json as Json;
    expect(u.status).toBe("unresolved");
    expect(u.unresolved).toEqual([
      expect.objectContaining({ kind: "entity", events: [1], name: "seated row to the waist", metric: "gym.set", entity_kind: "exercise", reason: "unknown" }),
    ]);
    const first = (u.unresolved as Json[])[0]!;
    // Every exercise of gym.set, with description and facets.
    expect((first.candidates as Json[]).length).toBe(8);
    expect((first.candidates as Json[]).find((c) => c.name === "seated cable row")).toEqual({
      name: "seated cable row",
      kind: "exercise",
      description: "seated pull of a cable handle to the waist",
      facets: { equipment: "cable", muscle: "back", movement: "pull" },
      aliases: [],
    });

    const close = await log(v, { text: "bech press 10x60", events: [set("bech press", 10, 60)] });
    const c = (close.json as Json).unresolved as Json[];
    expect(names(c[0]!).slice(0, 2)).toEqual(["barbell bench press", "dumbbell bench press"]);

    const two = await log(v, { text: "press 5x40", events: [set("press", 5, 40)] });
    const t = ((two.json as Json).unresolved as Json[])[0]!;
    expect(t.reason).toBe("ambiguous");
    expect(names(t).slice(0, 2)).toEqual(["leg press", "overhead press"]);

    const both = await log(v, {
      text: "x",
      events: [set("barbell squats", 10, 60), set("seated row to the waist", 12, 70), set("barbell squats", 8, 70), set("pull-up", 10)],
    });
    const b = both.json as Json;
    expect(b.status).toBe("unresolved");
    expect((b.unresolved as Json[]).map((x) => [x.name, x.events])).toEqual([
      ["barbell squats", [1, 3]],
      ["seated row to the waist", [2]],
    ]);
    expect((b.message as string).split("\n")[0]).toBe(
      "Nothing logged: 2 names do not resolve. Decide what each means from the candidates and send the same batch again with a hint on its events; do not ask the user.",
    );

    // Text form names the candidates with description and facets.
    const text = await v.exo(["log"], { stdin: JSON.stringify({ text: "bech press 10x60", events: [set("bech press", 10, 60)] }) });
    expect(text.stdout).toContain('1. exercise "bech press" (gym.set, event 1): no exact or close match. Candidates:');
    expect(text.stdout).toContain('   - "barbell bench press": bench press with a straight bar (equipment=barbell, muscle=chest, movement=push)');

    expect(v.exists(EVENTS)).toBe(false);
    expect(v.exists(REGISTRY)).toBe(false);
    expect(v.git(["rev-parse", "HEAD"])).toBe(head);
    expect(v.exists(".git/exo/pending") ? (await Bun.$`ls ${pendingDir(v)}`.text()).trim() : "").toBe("");
  });
});

// ---------------------------------------------------------------------------------------------
// 3.2 same_as

describe("same_as is applied in the same write (3.2)", () => {
  test("the alias is written with the events and resolves exactly on the next batch", async () => {
    const v = gymVault();
    const batch = { text: "pressed dumbbells 16x56, 8x68", events: [set("pressed dumbbells", 16, 56, { same_as: "dumbbell bench press" }), set("pressed dumbbells", 8, 68)] };
    const r = await log(v, batch);
    expect(r.code).toBe(0);
    const out = r.json as Json;
    expect(out.status).toBe("logged");
    expect(out.learned).toEqual([{ alias: "pressed dumbbells", metric: "gym.set", entity_kind: "exercise", name: "dumbbell bench press", events: [1, 2] }]);
    expect(out.created).toEqual([]);
    const reg = v.lines(REGISTRY);
    expect(reg).toEqual([expect.objectContaining({ kind: "alias", alias: "pressed dumbbells", ...GYM, name: "dumbbell bench press", capture: out.capture })]);
    expect(exercisesOf(v)).toEqual(["dumbbell bench press", "dumbbell bench press"]);
    // One commit holds the capture, the events and the alias.
    expect(v.git(["show", "--name-only", "--format=", "HEAD"]).trim().split("\n").sort()).toEqual([EVENTS, REGISTRY]);
    expect(v.git(["status", "--porcelain"])).toBe("");

    const next = await log(v, { text: "pressed dumbbells 10x60", events: [set("Pressed  dumbbells", 10, 60)] });
    expect((next.json as Json).status).toBe("logged");
    expect((next.json as Json).learned).toEqual([]);
    expect(exercisesOf(v)[2]).toBe("dumbbell bench press");
  });

  test("an unknown same_as writes nothing and lists the closest entities; an existing metric gets its alias at once", async () => {
    const v = gymVault();
    const bad = await log(v, { text: "x", events: [set("seated pull", 12, 70, { same_as: "seated row" })] });
    expect(bad.code).toBe(1);
    const errors = (bad.json as Json).errors as Json[];
    expect(errors[0]).toMatchObject({ event: 1, field: "same_as", code: "unknown-same-as" });
    expect(errors[0]!.message).toContain('closest: "seated cable row"');
    expect(v.exists(REGISTRY)).toBe(false);
    expect(v.exists(EVENTS)).toBe(false);

    const m = await log(v, { text: "sparring 40 min", events: [{ name: "sparring", value: 40, unit: "min", same_as: "sport.boxing" }] });
    expect((m.json as Json).status).toBe("logged");
    expect((m.json as Json).learned).toEqual([{ alias: "sparring", metric: "sport.boxing", events: [1] }]);
    const again = await log(v, { text: "sparring 30 min", events: [{ name: "sparring", value: 30, unit: "min" }] });
    expect(((again.json as Json).events as Json[])[0]!.metric).toBe("sport.boxing");
  });

  test("a failed event append leaves no alias behind", async () => {
    const v = gymVault();
    const dir = join(v.root, "Metrics/events/2026-11");
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o555);
    try {
      const r = await log(v, { text: "x", events: [set("pressed dumbbells", 16, 56, { same_as: "dumbbell bench press" })] });
      expect(r.code).toBe(2);
    } finally {
      chmodSync(dir, 0o755);
    }
    expect(v.exists(REGISTRY)).toBe(false);
    expect(v.git(["status", "--porcelain"])).toBe("");
    const again = await log(v, { text: "x", events: [set("pressed dumbbells", 16, 56)] });
    expect((again.json as Json).status).toBe("unresolved");
  });
});

// ---------------------------------------------------------------------------------------------
// 3.3 create + suggest

describe("create with suggest is applied in the same write (3.3)", () => {
  test("a new exercise: entity with the dictated name as alias, a created record naming the capture, the events", async () => {
    const v = gymVault();
    const r = await log(v, {
      text: "barbell squats 10x60",
      events: [
        set("barbell squats", 10, 60, {
          create: true,
          suggest: { name: "Barbell Squat", description: "squat with a barbell on the back", facets: { equipment: "barbell", muscle: "legs", movement: "squat" } },
        }),
        set("barbell squats", 8, 70),
      ],
    });
    expect(r.code).toBe(0);
    const out = r.json as Json;
    expect(out.status).toBe("logged");
    expect(out.created).toEqual([
      {
        metric: "gym.set",
        entity_kind: "exercise",
        name: "barbell squat",
        description: "squat with a barbell on the back",
        facets: { equipment: "barbell", muscle: "legs", movement: "squat" },
        aliases: ["barbell squats"],
        events: [1, 2],
      },
    ]);
    const reg = v.lines(REGISTRY);
    expect(reg.map((x) => x.kind)).toEqual(["entity", "created"]);
    expect(reg[0]).toMatchObject({ ...GYM, name: "barbell squat", description: "squat with a barbell on the back", aliases: ["barbell squats"], tags: ["barbell", "legs", "squat"], capture: out.capture });
    expect(reg[1]).toMatchObject({ what: "entity", ...GYM, name: "barbell squat", capture: out.capture });
    expect(reg[1]).not.toHaveProperty("proposal");
    expect(exercisesOf(v)).toEqual(["barbell squat", "barbell squat"]);
    expect((await v.exo(["check"])).code).toBe(0);
    const again = await log(v, { text: "x", events: [set("barbell squats", 5, 80)] });
    expect((again.json as Json).status).toBe("logged");
  });

  test("rejected: a look-alike name, a canonical name that already resolves, a facet the note does not list; nothing written", async () => {
    const v = gymVault();
    const look = await log(v, { text: "x", events: [set("pull up", 10, undefined, { create: true })] });
    expect(look.code).toBe(1);
    expect(((look.json as Json).errors as Json[])[0]).toMatchObject({ code: "look-alike-name" });

    const taken = await log(v, { text: "x", events: [set("seated pull", 12, 70, { create: true, suggest: { name: "Seated Cable Row" } })] });
    expect(taken.code).toBe(1);
    const e = ((taken.json as Json).errors as Json[])[0]!;
    expect(e).toMatchObject({ field: "suggest.name", code: "name-taken" });
    expect(e.message).toContain('the exercise "seated cable row"');

    const facet = await log(v, { text: "x", events: [set("cable fly", 12, 20, { create: true, suggest: { facets: { colour: "red" } } })] });
    expect(facet.code).toBe(1);
    expect(((facet.json as Json).errors as Json[])[0]!.message).toContain("allowed facets: equipment, muscle, movement");

    const noCreate = await log(v, { text: "x", events: [set("cable fly", 12, 20, { suggest: { name: "cable fly" } })] });
    expect(((noCreate.json as Json).errors as Json[])[0]).toMatchObject({ code: "suggest-without-create" });
    expect(v.exists(REGISTRY)).toBe(false);
    expect(v.exists(EVENTS)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// 3.4 parking only for a new metric

describe("only a new metric is parked (3.4)", () => {
  test("an exercise named under a new metric is created on confirm; the created records name the proposal and the capture", async () => {
    const v = gymVault();
    const p = await log(v, { text: "climbing route x 20 min", events: [{ name: "climbing", value: 20, unit: "min", suggest: { metric: "sport.climbing", entity: "route" }, attrs: { route: "Red Arete" } }] });
    const pend = p.json as Json;
    expect(pend.status).toBe("pending");
    expect((pend.decisions as Json[]).map((d) => d.kind)).toEqual(["create_metric"]);
    const c = await v.exo(["--json", "confirm", pend.proposal as string]);
    expect(c.code).toBe(0);
    const out = c.json as Json;
    expect(out.created).toEqual([expect.objectContaining({ metric: "sport.climbing", entity_kind: "route", name: "red arete" })]);
    const created = v.lines(REGISTRY).filter((r) => r.kind === "created");
    expect(created.map((r) => [r.what, r.proposal, r.capture])).toEqual([
      ["metric", pend.proposal, out.capture],
      ["entity", pend.proposal, out.capture],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// 3.5 summary

describe("the summary states what was learned (3.5)", () => {
  test("a learned alias, a created entity, a batch that taught nothing", async () => {
    const v = gymVault();
    const a = await v.exo(["log"], { stdin: JSON.stringify({ text: "pressed dumbbells 16x56, 8x68", events: [set("pressed dumbbells", 16, 56, { same_as: "dumbbell bench press" }), set("pressed dumbbells", 8, 68)] }) });
    const lines = a.stdout.split("\n");
    expect(lines[1]).toBe("gym.set · 2026-11-23");
    expect(lines[2]).toBe("  dumbbell bench press: 16×56 kg, 8×68 kg");
    expect(lines[3]).toBe('Learned: "pressed dumbbells" = "dumbbell bench press" (gym.set exercise)');
    expect(lines[4]).toStartWith("Undo: exo undo ");

    const c = await v.exo(["log"], {
      stdin: JSON.stringify({ text: "x", events: [set("barbell squats", 10, 60, { create: true, suggest: { name: "barbell squat", facets: { equipment: "barbell" } } })] }),
    });
    expect(c.stdout).toContain("  barbell squat: 10×60 kg\n");
    expect(c.stdout).toContain('Created exercise "barbell squat" under gym.set (equipment=barbell); "barbell squats" now means it\n');

    const n = await v.exo(["log"], { stdin: JSON.stringify({ text: "x", events: [set("pull-up", 10)] }) });
    expect(n.stdout).not.toContain("Learned");
    expect(n.stdout).not.toContain("Created");
    const j = await log(v, { text: "y", events: [set("pull-up", 8)] });
    expect(j.json).toMatchObject({ status: "logged", learned: [], created: [], forgotten: [] });
  });
});

// ---------------------------------------------------------------------------------------------
// 3.6 undo

describe("undo of a capture that taught something (3.6)", () => {
  test("withdraws the alias it taught; the name is unresolved again", async () => {
    const v = gymVault();
    const r = await log(v, { text: "x", events: [set("pressed dumbbells", 16, 56, { same_as: "dumbbell bench press" })] });
    const u = await v.exo(["--json", "undo", (r.json as Json).capture as string]);
    expect(u.json).toMatchObject({ status: "undone", aliases_removed: [{ alias: "pressed dumbbells", ...GYM, name: "dumbbell bench press" }] });
    const again = await log(v, { text: "x", events: [set("pressed dumbbells", 16, 56)] });
    expect((again.json as Json).status).toBe("unresolved");
  });
  test("leaves an entity it created in place", async () => {
    const v = gymVault();
    const r = await log(v, { text: "x", events: [set("barbell squats", 10, 60, { create: true, suggest: { name: "barbell squat" } })] });
    const u = await v.exo(["--json", "undo", (r.json as Json).capture as string]);
    expect(u.json).toMatchObject({ status: "undone", aliases_removed: [] });
    const ents = (await v.exo(["--json", "entities", "--metric", "gym.set"])).json as { entities: Json[] };
    expect(ents.entities.find((e) => e.name === "barbell squat")).toMatchObject({ aliases: ["barbell squats"] });
    const again = await log(v, { text: "x", events: [set("barbell squats", 5, 80)] });
    expect((again.json as Json).status).toBe("logged");
  });
});

// ---------------------------------------------------------------------------------------------
// 4.1 alias

describe("exo alias add | rm (4.1)", () => {
  test("add: the alias resolves; rm: unresolved again; an unknown target writes nothing and lists the closest", async () => {
    const v = gymVault();
    const a = await v.exo(["alias", "add", "gym.set", "bench press", "barbell bench press", "--text", "bench press is barbell press"]);
    expect(a.stderr).toBe("");
    expect(a.code).toBe(0);
    expect(a.stdout.split("\n")[0]).toBe('Learned: "bench press" = "barbell bench press" (gym.set exercise)');
    const reg = v.lines(REGISTRY);
    expect(reg).toEqual([expect.objectContaining({ kind: "alias", alias: "bench press", ...GYM, name: "barbell bench press" })]);
    const capture = v.lines(EVENTS)[0]!;
    expect(capture).toMatchObject({ kind: "capture", text: "bench press is barbell press" });
    expect(reg[0]!.capture).toBe(capture.id);
    expect(((await log(v, { text: "x", events: [set("bench press", 8, 80)] })).json as Json).status).toBe("logged");

    const same = await v.exo(["alias", "add", "gym.set", "Bench press", "barbell bench press"]);
    expect(same.stdout).toBe('Nothing written: "Bench press" = "barbell bench press" (gym.set exercise) already.\n');

    const rm = await v.exo(["--json", "alias", "rm", "gym.set", "bench press"]);
    expect(rm.json).toMatchObject({ status: "ok", removed: [{ alias: "bench press", ...GYM, name: "barbell bench press" }] });
    expect(((await log(v, { text: "y", events: [set("bench press", 8, 80)] })).json as Json).status).toBe("unresolved");

    const before = v.read(REGISTRY);
    const bad = await v.exo(["alias", "add", "gym.set", "pull", "seated row"]);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('closest: "seated cable row"');
    const taken = await v.exo(["alias", "add", "gym.set", "pull-ups", "horizontal pull"]);
    expect(taken.code).toBe(1);
    expect(taken.stderr).toContain('"pull-ups" already means "pull-up"');
    const none = await v.exo(["alias", "rm", "gym.set", "pull-ups"]);
    expect(none.code).toBe(1);
    expect(none.stderr).toContain("not a learned alias");
    expect(v.read(REGISTRY)).toBe(before);

    const metric = await v.exo(["alias", "add", "sport.boxing", "sparring", "sport.boxing", "--no-sync"]);
    expect(metric.stdout.split("\n")[0]).toBe('Learned: "sparring" = sport.boxing');
  });
});

// ---------------------------------------------------------------------------------------------
// 4.2 merge, unmerge

describe("exo entity merge | unmerge (4.2)", () => {
  test("a merge moves the events without touching an event file; unmerge separates them again", async () => {
    const v = gymVault();
    await log(v, { text: "x", events: [set("horizontal pull", 12, 60), set("horizontal pull", 10, 70), set("seated cable row", 12, 60)] });
    const events = v.read(EVENTS);
    const m = await v.exo(["entity", "merge", "gym.set", "horizontal pull", "seated cable row", "--text", "it is the same pull"]);
    expect(m.stderr).toBe("");
    expect(m.stdout.split("\n")[0]).toBe('Merged "horizontal pull" into "seated cable row" (gym.set exercise): 2 events moved; 3 events now show under "seated cable row".');
    const reg = v.lines(REGISTRY);
    expect(reg).toEqual([expect.objectContaining({ kind: "merge", ...GYM, from: "horizontal pull", into: "seated cable row" })]);
    expect(v.lines(EVENTS).filter((l) => l.kind === "capture").at(-1)).toMatchObject({ text: "it is the same pull", id: reg[0]!.capture });
    // The event lines are unchanged (the merge capture is appended after them).
    expect(v.read(EVENTS).startsWith(events)).toBe(true);
    expect(await query(v, "select entity, count(*) as n from events where metric = 'gym.set' group by entity")).toEqual([{ entity: "seated cable row", n: 3 }]);
    // The old name keeps working.
    const again = await log(v, { text: "y", events: [set("horizontal pull", 8, 80)] });
    expect(((again.json as Json).events as Json[])[0]!.attrs).toMatchObject({ exercise: "seated cable row" });

    const already = await v.exo(["entity", "merge", "gym.set", "horizontal pull", "seated cable row"]);
    expect(already.stdout).toBe('Nothing written: "horizontal pull" is already merged into "seated cable row".\n');

    const u = await v.exo(["--json", "entity", "unmerge", "gym.set", "horizontal pull"]);
    expect(u.json).toMatchObject({ status: "unmerged", from: "horizontal pull", into: "seated cable row", events: 2 });
    expect(v.lines(REGISTRY).at(-1)).toMatchObject({ kind: "merge-removed", from: "horizontal pull", into: "seated cable row" });
    expect(await query(v, "select entity, count(*) as n from events where metric = 'gym.set' group by entity order by entity")).toEqual([
      { entity: "horizontal pull", n: 2 },
      { entity: "seated cable row", n: 2 },
    ]);
  });

  test("rejected: across kinds, a cycle, an unknown name (listing the closest); nothing written", async () => {
    const v = gymVault([entityLine("dune", {}, "book")]);
    const across = await v.exo(["entity", "merge", "gym.set", "horizontal pull", "dune"]);
    expect(across.code).toBe(1);
    expect(across.stderr).toContain('"dune" is a book, not a exercise');
    expect((await v.exo(["entity", "merge", "gym.set", "horizontal pull", "seated cable row"])).code).toBe(0);
    const before = v.read(REGISTRY);
    const cycle = await v.exo(["entity", "merge", "gym.set", "seated cable row", "horizontal pull"]);
    expect(cycle.code).toBe(1);
    expect(cycle.stderr).toContain('would close a cycle ("seated cable row" -> "horizontal pull" -> "seated cable row")');
    const unknown = await v.exo(["--json", "entity", "merge", "gym.set", "horizontal pul", "seated cable row"]);
    expect(unknown.code).toBe(1);
    // "horizontal pull" is merged away now: the closest live entity is the one it is merged into.
    expect((unknown.json as Json).message).toContain('closest: "seated cable row"');
    expect(v.read(REGISTRY)).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------
// 4.3 rename, set

describe("exo entity rename | set (4.3)", () => {
  test("rename: both names resolve to the new one, with the old facets; set: description and facets, an unlisted facet is rejected", async () => {
    const v = gymVault();
    await log(v, { text: "x", events: [set("squats", 15)] });
    const r = await v.exo(["entity", "rename", "gym.set", "squats", "Squat"]);
    expect(r.stderr).toBe("");
    expect(r.stdout.split("\n")[0]).toBe('Renamed "squats" to "squat" (gym.set exercise): both names resolve to "squat"; 1 event shows under it.');
    const reg = v.lines(REGISTRY);
    expect(reg.map((x) => x.kind)).toEqual(["entity", "merge"]);
    expect(reg[0]).toMatchObject({ ...GYM, name: "squat", facets: { equipment: "bodyweight", muscle: "legs", movement: "squat" } });
    expect(reg[1]).toMatchObject({ from: "squats", into: "squat" });
    for (const name of ["squats", "squat"]) {
      const l = await log(v, { text: name, events: [set(name, 10)] });
      expect(((l.json as Json).events as Json[])[0]!.attrs).toMatchObject({ exercise: "squat" });
    }
    const taken = await v.exo(["entity", "rename", "gym.set", "horizontal pull", "seated cable row"]);
    expect(taken.code).toBe(1);
    expect(taken.stderr).toContain('already names "seated cable row"');

    const s = await v.exo(["entity", "set", "gym.set", "horizontal pull", "description=cable row, any grip", "equipment=cable", "muscle=back"]);
    expect(s.stderr).toBe("");
    expect(s.stdout.split("\n")[0]).toBe('Redeclared "horizontal pull" (gym.set exercise): description "cable row, any grip"; facets equipment=cable, muscle=back.');
    const ents = (await v.exo(["--json", "entities", "--metric", "gym.set"])).json as { entities: Json[] };
    expect(ents.entities.find((e) => e.name === "horizontal pull")).toMatchObject({ description: "cable row, any grip", facets: { equipment: "cable", muscle: "back" } });
    const cleared = await v.exo(["--json", "entity", "set", "gym.set", "horizontal pull", "muscle="]);
    expect(cleared.json).toMatchObject({ status: "set", facets: { equipment: "cable" } });
    const before = v.read(REGISTRY);
    const bad = await v.exo(["entity", "set", "gym.set", "horizontal pull", "colour=red"]);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("allowed facets: equipment, muscle, movement");
    expect(v.read(REGISTRY)).toBe(before);
    expect((await v.exo(["check"])).code).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// 4.4 undo --event

describe("exo undo --event (4.4)", () => {
  test("the named events disappear, the rest of the capture stays; an unknown id writes nothing; a repeated key changes nothing", async () => {
    const v = gymVault();
    const r = await log(v, { text: "x", events: [set("pull-up", 10), set("pull-up", 9), set("pull-up", 8), set("pull-up", 7)] });
    const ids = ((r.json as Json).events as Json[]).map((e) => e.id as string);
    const before = v.read(EVENTS);
    const unknown = await v.exo(["undo", "--event", ids[0]!, "01KA0000000000000000000009"]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain("01KA0000000000000000000009 is not a live event");
    expect(v.read(EVENTS)).toBe(before);

    const d = await v.exo(["--json", "undo", "--event", ids[1]!, ids[2]!, "--text", "delete the two duplicates", "--dedupe", "tg:1:2"]);
    expect(d.stderr).toBe("");
    expect(d.json).toMatchObject({ status: "undone", capture: null, deleted: [ids[1], ids[2]] });
    const added = v.lines(EVENTS).slice(-3);
    expect(added.map((x) => x.kind)).toEqual(["capture", "delete", "delete"]);
    expect(await query(v, "select json_extract(attrs, '$.reps') as reps from events order by reps desc")).toEqual([{ reps: 10 }, { reps: 7 }]);
    const lines = v.read(EVENTS);
    const again = await v.exo(["--json", "undo", "--event", ids[1]!, ids[2]!, "--text", "delete the two duplicates", "--dedupe", "tg:1:2"]);
    expect(again.json).toMatchObject({ status: "duplicate" });
    expect(v.read(EVENTS)).toBe(lines);
    const gone = await v.exo(["undo", "--event", ids[1]!]);
    expect(gone.code).toBe(1);
    expect(gone.stderr).toContain("was already deleted");
  });
});

// ---------------------------------------------------------------------------------------------
// 4.5 fix

describe("exo fix resolves the exercise by the logging rules (4.5)", () => {
  test("a set moved to another exercise with twice the weight in one command; an alias resolves; an unknown name is rejected; key= removes an attribute", async () => {
    const v = gymVault([JSON.stringify({ kind: "alias", id: newId(), recorded_at: RECORDED, src: "seed", alias: "dumbbell press", ...GYM, name: "dumbbell bench press" })]);
    const r = await log(v, { text: "x", events: [set("barbell bench press", 13, 32), set("pull-up", 4, 20)] });
    const [bench, hyper] = ((r.json as Json).events as Json[]).map((e) => e.id as string);
    const f = await v.exo(["--json", "fix", bench!, "exercise=dumbbell press", "kg=64"]);
    expect(f.stderr).toBe("");
    expect(f.json).toMatchObject({ status: "fixed", event: { attrs: { exercise: "dumbbell bench press", reps: 13, kg: 64 } } });
    expect(await query(v, `select entity, json_extract(attrs, '$.kg') as kg from events where id = '${bench}'`)).toEqual([{ entity: "dumbbell bench press", kg: 64 }]);

    const bad = await v.exo(["fix", bench!, "exercise=seated row"]);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('closest: "seated cable row"');

    // "4 sets of 20" read as 4 reps at 20 kg: reps 20 and no weight.
    const h = await v.exo(["--json", "fix", hyper!, "reps=20", "kg="]);
    expect(h.json).toMatchObject({ status: "fixed", event: { attrs: { exercise: "pull-up", reps: 20 } } });
    expect(((h.json as Json).event as { attrs: Json }).attrs).not.toHaveProperty("kg");
  });
});

// ---------------------------------------------------------------------------------------------
// 5.1 check

describe("exo check warns about entity names and merges (5.1)", () => {
  test("an event naming no entity, a merge with an undeclared end, a merge cycle", async () => {
    const v = gymVault([
      JSON.stringify({ kind: "merge", id: "01KB0000000000000000000001", recorded_at: RECORDED, src: "seed", ...GYM, from: "squats", into: "front squat" }),
      JSON.stringify({ kind: "merge", id: "01KB0000000000000000000002", recorded_at: RECORDED, src: "seed", ...GYM, from: "horizontal pull", into: "seated cable row" }),
      JSON.stringify({ kind: "merge", id: "01KB0000000000000000000003", recorded_at: RECORDED, src: "seed", ...GYM, from: "seated cable row", into: "horizontal pull" }),
    ]);
    const e = JSON.stringify({ kind: "event", id: "01KB0000000000000000000010", ts: "2026-11-22T10:00:00.000Z", recorded_at: RECORDED, tz: "Europe/Kyiv", date: "2026-11-22", metric: "gym.set", attrs: { exercise: "cable fly", reps: 12 }, src: "mac" });
    v.write(EVENTS, `${e}\n`);
    commit(v);
    const c = await v.exo(["--json", "check"]);
    expect(c.code).toBe(0);
    const warnings = (c.json as { warnings: Json[] }).warnings;
    expect(warnings.map((w) => w.code).sort()).toEqual(["merge-cycle", "merge-undeclared", "unresolved-entity"]);
    expect(warnings.find((w) => w.code === "unresolved-entity")).toMatchObject({ file: EVENTS, line: 1 });
    expect(warnings.find((w) => w.code === "unresolved-entity")!.message).toContain('names exercise "cable fly", which matches no exercise or alias');
    expect((await v.exo(["check", "--strict"])).code).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
// 5.2 re-import

describe("a second Wetware import on a migrated vault (5.2)", () => {
  test("appends no event, merged names still resolve to their targets, facets set later are kept, totals per exercise unchanged", async () => {
    const v = makeVault();
    v.write("Metrics/gym.set.md", v.read("Metrics/gym.set.md").replace("entity: exercise\n", "entity: exercise\nfacets: [equipment, muscle, movement]\n"));
    commit(v);
    const fixture = join(import.meta.dir, "fixtures", "wetware-export.json");
    expect((await v.exo(["import", "wetware", fixture])).code).toBe(0);
    // The migration: a rename, a merge, facets, an alias.
    expect((await v.exo(["entity", "rename", "gym.set", "bench press", "barbell bench press"])).code).toBe(0);
    expect((await v.exo(["entity", "rename", "gym.set", "cable pull vertical", "lat pulldown"])).code).toBe(0);
    expect((await v.exo(["entity", "set", "gym.set", "barbell bench press", "equipment=barbell", "muscle=chest", "movement=push"])).code).toBe(0);
    expect((await v.exo(["entity", "set", "gym.set", "calf raise", "equipment=machine", "muscle=legs"])).code).toBe(0);
    expect((await v.exo(["alias", "add", "gym.set", "upper cable pull", "lat pulldown"])).code).toBe(0);
    const totals = "select entity, count(*) as n from events where metric = 'gym.set' group by entity order by entity";
    const before = await query(v, totals);
    const entitiesBefore = (await v.exo(["--json", "entities", "--metric", "gym.set"])).json;
    const eventFiles = v.git(["ls-files", "Metrics/events"]);
    const lines = v.read("Metrics/registry/import-wetware.jsonl");

    const again = await v.exo(["--json", "import", "wetware", fixture]);
    expect(again.code).toBe(0);
    expect((again.json as { entities: Json }).entities).toMatchObject({ to_declare: [] });
    expect(v.read("Metrics/registry/import-wetware.jsonl")).toBe(lines);
    expect(v.git(["ls-files", "Metrics/events"])).toBe(eventFiles);
    expect(await query(v, totals)).toEqual(before);
    expect((await v.exo(["--json", "entities", "--metric", "gym.set"])).json).toEqual(entitiesBefore);
    expect(before.map((r) => r.entity)).toContain("barbell bench press");
    expect(before.map((r) => r.entity)).toContain("lat pulldown");
    expect(before.map((r) => r.entity)).not.toContain("bench press");
    // "calf raise" is declared by import-wetware and redeclared by mac (exo entity set); the
    // redeclaration replaces the import's, so the check has no warning at all.
    const c = await v.exo(["--json", "check"]);
    expect(c.json).toMatchObject({ status: "ok", errors: [], warnings: [] });
    expect(v.read("Metrics/registry/mac.jsonl")).toContain('"replaces"');
  });
});

describe("exo entity set on an exercise another writer declared", () => {
  test("fills replaces with the declaration in effect and leaves exo check at 0 warnings", async () => {
    const v = makeVault();
    v.write("Metrics/gym.set.md", v.read("Metrics/gym.set.md").replace("entity: exercise\n", "entity: exercise\nfacets: [equipment, muscle, movement]\n"));
    commit(v);
    expect((await v.exo(["import", "wetware", join(import.meta.dir, "fixtures", "wetware-export.json")])).code).toBe(0);
    const declared = JSON.parse(v.read("Metrics/registry/import-wetware.jsonl").split("\n").filter((l) => l.includes('"calf raise"'))[0]!) as { id: string };
    expect((await v.exo(["entity", "set", "gym.set", "calf raise", "equipment=machine", "muscle=legs"])).code).toBe(0);
    const mine = v.read("Metrics/registry/mac.jsonl").split("\n").filter((l) => l.includes('"calf raise"')).map((l) => JSON.parse(l) as { replaces?: string });
    expect(mine.at(-1)?.replaces).toBe(declared.id);
    expect((await v.exo(["entity", "set", "gym.set", "calf raise", "movement=raise"])).code).toBe(0);
    const c = await v.exo(["--json", "check"]);
    expect(c.json).toMatchObject({ status: "ok", errors: [], warnings: [] });
  });
});
