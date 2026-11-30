// Name resolution end to end through `exo log` and `exo confirm`: a name without an exact match
// is returned as unresolved and decided by the hint of the batch sent again (ambiguous names, new
// names close to existing ones, typos in metric ids); only a new metric is confirmed; and inputs
// that are rejected (names without letters or digits, `at` outside the accepted window, `tz` case).

import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanupTemps } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";

let seq = 0;
const rid = () => `01KA${String(++seq).padStart(22, "0")}`;

type Ent = { name: string; aliases?: string[]; tags?: string[] };
function entityLine(src: string, e: Ent, metric = "gym.set", kind = "exercise"): string {
  return JSON.stringify({ kind: "entity", id: rid(), recorded_at: "2026-11-01T00:00:00.000Z", src, metric, entity_kind: kind, name: e.name, tags: e.tags ?? [], aliases: e.aliases ?? [] });
}
/** Writes one registry file per writer and commits. */
function seedRegistry(v: TestVault, byWriter: Record<string, Ent[]>): void {
  for (const [writer, ents] of Object.entries(byWriter)) v.write(`Metrics/registry/${writer}.jsonl`, `${ents.map((e) => entityLine(writer, e)).join("\n")}\n`);
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", "seed registry"]);
}

const set = (exercise: string, reps: number, kg?: number, extra: Record<string, unknown> = {}) => ({
  metric: "gym.set",
  attrs: { exercise, reps, ...(kg === undefined ? {} : { kg }) },
  ...extra,
});
const log = (v: TestVault, batch: unknown) => v.exo(["log"], { stdin: JSON.stringify(batch) });
const proposalOf = (stdout: string) => /proposal (\w{26})/.exec(stdout)?.[1] ?? "";
const events = (v: TestVault) => v.lines(EVENTS).filter((l) => l.kind === "event");
const decisionLines = (stdout: string) => stdout.split("\n").filter((l) => /^\d+\. /.test(l));

/** The bytes of every top-level Metrics/*.md note. */
function noteBytes(v: TestVault): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of readdirSync(join(v.root, "Metrics")).sort()) if (f.endsWith(".md")) out[f] = v.read(`Metrics/${f}`);
  return out;
}

const PRESSES = { a: [{ name: "bench press", aliases: ["press"] }], b: [{ name: "overhead press", aliases: ["press"] }] };

const unresolvedLine = (stdout: string) => stdout.split("\n").find((l) => /^\d+\. /.test(l)) ?? "";

describe("1. a name that matches several entities exactly", () => {
  test("it is unresolved and names both; the hint of the batch sent again resolves the name for good, and no metric note changes", async () => {
    const v = makeVault();
    seedRegistry(v, PRESSES);
    const notes = noteBytes(v);

    const r = await log(v, { text: "press 5x60", events: [set("press", 5, 60)] });
    expect(r.code).toBe(0);
    expect(unresolvedLine(r.stdout)).toBe('1. exercise "press" (gym.set, event 1): it names more than one. Candidates:');
    expect(r.stdout).toContain('   - "bench press"; also "press"\n   - "overhead press"; also "press"');
    expect(events(v)).toEqual([]);

    const c = await log(v, { text: "press 5x60", events: [set("press", 5, 60, { same_as: "bench press" })] });
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    expect(c.stdout).toContain('Learned: "press" = "bench press" (gym.set exercise)');
    expect(events(v).map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["bench press"]);
    // Learning an alias appends a registry record and leaves every metric note byte for byte.
    expect(v.lines("Metrics/registry/mac.jsonl")).toEqual([expect.objectContaining({ kind: "alias", alias: "press", name: "bench press" })]);
    expect(noteBytes(v)).toEqual(notes);

    // The same name now resolves at once.
    const again = await log(v, { text: "press 5x62", events: [set("press", 5, 62)] });
    expect(again.stdout).toStartWith("Logged 1 event");
    expect(events(v).map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["bench press", "bench press"]);
  });

  test("same_as naming the other candidate sticks", async () => {
    const v = makeVault();
    seedRegistry(v, PRESSES);
    const c = await log(v, { text: "press 5x40", events: [set("press", 5, 40, { same_as: "overhead press" })] });
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    const again = await log(v, { text: "press 5x42", events: [set("press", 5, 42)] });
    expect(again.stdout).toStartWith("Logged 1 event");
    expect(events(v).map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["overhead press", "overhead press"]);
  });
});

/** A learned alias record, as another clone would have written it. */
function aliasLine(src: string, alias: string, metric: string, entity?: { kind: string; name: string }): string {
  return JSON.stringify({
    kind: "alias",
    id: rid(),
    recorded_at: "2026-11-02T00:00:00.000Z",
    src,
    alias,
    metric,
    ...(entity === undefined ? {} : { entity_kind: entity.kind, name: entity.name }),
  });
}

describe("1b. a name two clones each taught a different answer", () => {
  test("the hint for an entity name removes the other learned alias; the name then resolves at once", async () => {
    const v = makeVault();
    // Two writers declared the exercises and, before they synced, each learned "press" differently.
    v.write("Metrics/registry/mac.jsonl", `${entityLine("mac", { name: "bench press" })}\n${aliasLine("mac", "press", "gym.set", { kind: "exercise", name: "bench press" })}\n`);
    v.write(
      "Metrics/registry/phone.jsonl",
      `${entityLine("phone", { name: "overhead press" })}\n${aliasLine("phone", "Press", "gym.set", { kind: "exercise", name: "overhead press" })}\n`,
    );
    v.git(["add", "-A"]);
    v.git(["commit", "-q", "-m", "seed registry"]);
    const before = await v.exo(["check"]);
    expect(before.stdout).toContain("alias-conflict");

    const r = await log(v, { text: "press 5x40", events: [set("press", 5, 40)] });
    expect(unresolvedLine(r.stdout)).toBe('1. exercise "press" (gym.set, event 1): it names more than one. Candidates:');
    const macBefore = v.lines("Metrics/registry/mac.jsonl").length;
    const c = await log(v, { text: "press 5x40", events: [set("press", 5, 40, { same_as: "overhead press" })] });
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    expect(events(v).map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["overhead press"]);
    // The alias for "overhead press" is already in effect (the phone taught it), so this writer's
    // file gains only one alias-removed for the other target, with an id after the alias it removes.
    const added = v.lines("Metrics/registry/mac.jsonl").slice(macBefore);
    expect(added).toEqual([expect.objectContaining({ kind: "alias-removed", alias: "press", metric: "gym.set", entity_kind: "exercise", name: "bench press" })]);
    const removedAlias = v.lines("Metrics/registry/mac.jsonl").find((l) => l.kind === "alias")!;
    expect(String(added[0]!.id) > String(removedAlias.id)).toBe(true);
    // The phone's file is untouched.
    expect(v.lines("Metrics/registry/phone.jsonl")).toHaveLength(2);

    const again = await log(v, { text: "press 5x42", events: [set("press", 5, 42)] });
    expect(again.stdout).toStartWith("Logged 1 event");
    expect(events(v).map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["overhead press", "overhead press"]);
    const after = await v.exo(["check"]);
    expect(after.stdout).not.toContain("alias-conflict");
    expect(after.code).toBe(0);
  });

  test("when no learned alias points at the answer, the hint learns it and removes the others", async () => {
    const v = makeVault();
    // Two exercises declare "press"; two others were taught "press" on two other clones.
    v.write(
      "Metrics/registry/mac.jsonl",
      `${[
        entityLine("mac", { name: "bench press", aliases: ["press"] }),
        entityLine("mac", { name: "overhead press", aliases: ["press"] }),
        entityLine("mac", { name: "leg press" }),
        entityLine("mac", { name: "hack squat" }),
      ].join("\n")}\n`,
    );
    v.write("Metrics/registry/phone.jsonl", `${aliasLine("phone", "press", "gym.set", { kind: "exercise", name: "leg press" })}\n`);
    v.write("Metrics/registry/pad.jsonl", `${aliasLine("pad", "press", "gym.set", { kind: "exercise", name: "hack squat" })}\n`);
    v.git(["add", "-A"]);
    v.git(["commit", "-q", "-m", "seed registry"]);

    const r = await log(v, { text: "press 5x100", events: [set("press", 5, 100)] });
    expect(unresolvedLine(r.stdout)).toContain("it names more than one");
    const macBefore = v.lines("Metrics/registry/mac.jsonl").length;
    const c = await log(v, { text: "press 5x100", events: [set("press", 5, 100, { same_as: "bench press" })] });
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    expect(c.stdout).toContain('Learned: "press" = "bench press" (gym.set exercise)');
    const added = v.lines("Metrics/registry/mac.jsonl").slice(macBefore);
    expect(added.map((l) => [l.kind, l.alias, l.name])).toEqual([
      ["alias", "press", "bench press"],
      ["alias-removed", "press", "leg press"],
      ["alias-removed", "press", "hack squat"],
    ]);
    expect(events(v).map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["bench press"]);
    const again = await log(v, { text: "press 5x110", events: [set("press", 5, 110)] });
    expect(again.stdout).toStartWith("Logged 1 event");
    expect(events(v).map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["bench press", "bench press"]);
  });

  test("a metric name two clones taught differently: the hint removes the other learned alias", async () => {
    const v = makeVault();
    v.write("Metrics/registry/mac.jsonl", `${aliasLine("mac", "fight", "sport.boxing")}\n`);
    v.write("Metrics/registry/phone.jsonl", `${aliasLine("phone", "fight", "sport.basketball")}\n`);
    v.git(["add", "-A"]);
    v.git(["commit", "-q", "-m", "seed registry"]);
    expect((await v.exo(["check"])).stdout).toContain("alias-conflict");

    const r = await log(v, { text: "fight 30", events: [{ name: "fight", value: 30, unit: "min" }] });
    expect(unresolvedLine(r.stdout)).toBe('1. metric name "fight" (event 1): it names more than one. Candidates:');
    expect(r.stdout).toContain('   - sport.basketball "Basketball" (duration in min)');
    const c = await log(v, { text: "fight 30", events: [{ name: "fight", value: 30, unit: "min", same_as: "basketball" }] });
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    expect(events(v).map((e) => e.metric)).toEqual(["sport.basketball"]);
    const mac = v.lines("Metrics/registry/mac.jsonl");
    expect(mac.slice(1)).toEqual([expect.objectContaining({ kind: "alias-removed", alias: "fight", metric: "sport.boxing" })]);
    expect(mac[1]).not.toHaveProperty("entity_kind");

    const again = await log(v, { text: "fight 20", events: [{ name: "fight", value: 20, unit: "min" }] });
    expect(again.stdout).toStartWith("Logged 1 event");
    expect(events(v).map((e) => e.metric)).toEqual(["sport.basketball", "sport.basketball"]);
    const after = await v.exo(["check"]);
    expect(after.stdout).not.toContain("alias-conflict");
  });

  test("declared aliases that still conflict are still reported, but the name resolves", async () => {
    const v = makeVault();
    // Both exercises declare "press", and each clone learned it for a different one.
    v.write("Metrics/registry/mac.jsonl", `${[entityLine("mac", { name: "bench press", aliases: ["press"] }), entityLine("mac", { name: "overhead press", aliases: ["press"] })].join("\n")}\n`);
    v.write(
      "Metrics/registry/phone.jsonl",
      `${aliasLine("phone", "press", "gym.set", { kind: "exercise", name: "bench press" })}\n${aliasLine("phone", "press", "gym.set", { kind: "exercise", name: "overhead press" })}\n`,
    );
    v.git(["add", "-A"]);
    v.git(["commit", "-q", "-m", "seed registry"]);
    const r = await log(v, { text: "press 5x40", events: [set("press", 5, 40)] });
    expect(unresolvedLine(r.stdout)).toContain("it names more than one");
    const c = await log(v, { text: "press 5x40", events: [set("press", 5, 40, { same_as: "bench press" })] });
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    expect(v.lines("Metrics/registry/mac.jsonl").slice(2)).toEqual([expect.objectContaining({ kind: "alias-removed", name: "overhead press" })]);
    const again = await log(v, { text: "press 5x42", events: [set("press", 5, 42)] });
    expect(again.stdout).toStartWith("Logged 1 event");
    expect(events(v).map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["bench press", "bench press"]);
    // The declared aliases cannot be removed and still conflict.
    expect((await v.exo(["check"])).stdout).toContain("alias-conflict");
  });
});

describe("2. a new name close to an existing one", () => {
  test('"triceps curl": unresolved with "biceps curl" first, then create: true creates it at once; "biceps curl" is untouched', async () => {
    const v = makeVault();
    seedRegistry(v, { seed: [{ name: "biceps curl", tags: ["arms"] }] });
    const ev = { metric: "gym.set", attrs: { exercise: "triceps curl", reps: 10, kg: 20 } };

    const q = await log(v, { text: "triceps curl 10x20", events: [ev] });
    expect(unresolvedLine(q.stdout)).toBe('1. exercise "triceps curl" (gym.set, event 1): no exact match, similar names exist. Candidates:');
    expect(q.stdout.split("\n")[2]).toBe('   - "biceps curl"');
    expect(events(v)).toEqual([]);

    const c = await log(v, { text: "triceps curl 10x20", events: [{ ...ev, create: true }] });
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    expect(c.stdout).toContain('Created exercise "triceps curl" under gym.set');
    expect(events(v).map((e) => e.attrs)).toEqual([{ exercise: "triceps curl", set_index: 1, reps: 10, kg: 20 }]);
    // biceps curl is untouched: no record names it, and it still resolves to itself.
    expect(v.lines("Metrics/registry/mac.jsonl").filter((l) => JSON.stringify(l).includes("biceps"))).toEqual([]);
    const b = await log(v, { text: "biceps curl 10x15", events: [set("biceps curl", 10, 15)] });
    expect(b.stdout).toStartWith("Logged 1 event");
    expect(events(v).map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["triceps curl", "biceps curl"]);
  });

  test("a metric id close to an existing one: unresolved, then create: true proposes it and confirm creates it", async () => {
    const v = makeVault();
    const ev = { metric: "sport.rowing", value: 30, unit: "min" };
    const q = await log(v, { text: "rowing 30 min", events: [ev] });
    expect(unresolvedLine(q.stdout)).toBe('1. metric name "sport.rowing" (event 1): no exact match, similar names exist. Candidates:');
    expect(q.stdout.split("\n")[2]).toBe('   - sport.boxing "Boxing" (duration in min); also "boxing", "boxing"');

    const r = await log(v, { text: "rowing 30 min", events: [{ ...ev, create: true }] });
    expect(decisionLines(r.stdout)).toEqual(['1. Create metric sport.rowing: duration in min, sum, alias "rowing"']);
    const c = await v.exo(["confirm", proposalOf(r.stdout)]);
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    expect(v.exists("Metrics/sport.rowing.md")).toBe(true);
    expect(events(v)).toEqual([expect.objectContaining({ metric: "sport.rowing", value: 30 })]);
  });

  test("create: true with same_as, or a non-boolean create, is an error", async () => {
    const v = makeVault();
    const a = await log(v, { text: "x", events: [{ ...set("triceps curl", 10, 20), create: true, same_as: "biceps curl" }] });
    expect(a.code).toBe(1);
    expect(a.stderr).toContain('event 1: give either "create" (the name is new) or "same_as" (the name means an existing one), not both');
    const b = await log(v, { text: "x", events: [{ ...set("triceps curl", 10, 20), create: "yes" }] });
    expect(b.code).toBe(1);
    expect(b.stderr).toContain('event 1: "create" must be true or false, got a string ("yes")');
  });
});

describe("3. a typo in a metric id", () => {
  test("sport.boxin is unresolved with sport.boxing first; with same_as the event is stored under sport.boxing; nothing is created", async () => {
    const v = makeVault();
    const r = await log(v, { text: "boxing 90 min", events: [{ metric: "sport.boxin", value: 90, unit: "min" }] });
    expect(r.code).toBe(0);
    expect(unresolvedLine(r.stdout)).toBe('1. metric name "sport.boxin" (event 1): no exact match, similar names exist. Candidates:');
    expect(r.stdout.split("\n")[2]).toStartWith("   - sport.boxing ");
    const c = await log(v, { text: "boxing 90 min", events: [{ metric: "sport.boxin", value: 90, unit: "min", same_as: "sport.boxing" }] });
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    expect(events(v)).toEqual([expect.objectContaining({ metric: "sport.boxing", value: 90 })]);
    expect(v.exists("Metrics/sport.boxin.md")).toBe(false);
    expect(v.lines("Metrics/registry/mac.jsonl").map((l) => l.kind)).toEqual(["alias"]);
  });

  test("food.meals is unresolved with food.meal first", async () => {
    const v = makeVault();
    const r = await log(v, { text: "soup 350", events: [{ metric: "food.meals", value: 350, unit: "kcal" }] });
    expect(r.stdout.split("\n")[2]).toStartWith("   - food.meal ");
  });

  test("sport.sparring (nothing close) is still a creation proposal; sport.boxin with create: true too", async () => {
    const v = makeVault();
    const a = await log(v, { text: "sparring 40", events: [{ metric: "sport.sparring", value: 40, unit: "min" }] });
    expect(decisionLines(a.stdout)).toEqual(['1. Create metric sport.sparring: duration in min, sum, alias "sparring"']);
    const b = await log(v, { text: "boxin 40", events: [{ metric: "sport.boxin", value: 40, unit: "min", create: true }] });
    expect(decisionLines(b.stdout)).toEqual(['1. Create metric sport.boxin: duration in min, sum, alias "boxin"']);
  });
});

describe("4. rejected inputs", () => {
  test("a name with no letter and no digit is an error, not a proposal", async () => {
    const v = makeVault();
    const r = await log(v, {
      text: "!!!",
      events: [{ name: "!!!", value: 1 }, { metric: "!!!", value: 1 }, set("!!!", 5, 50)],
    });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('event 1: name "!!!" has no letter or digit');
    expect(r.stderr).toContain('event 2: metric "!!!" has no letter or digit');
    expect(r.stderr).toContain('event 3: attrs.exercise "!!!" has no letter or digit');
    expect(r.stdout).not.toContain("Create");
  });

  test("at before 2000 or more than two days ahead is an error naming the window; a backfill of years is fine", async () => {
    const v = makeVault();
    const old = await log(v, { text: "x", events: [{ metric: "sport.boxing", value: 60, at: "1999-12-31" }] });
    expect(old.code).toBe(1);
    expect(old.stderr).toContain(
      'event 1: at "1999-12-31" (1999-12-31T10:00:00.000Z) is outside the accepted window: from 2000-01-01T00:00:00.000Z to two days after now (2026-11-25T10:00:00.000Z)',
    );
    const ahead = await log(v, { text: "x", events: [{ metric: "sport.boxing", value: 60, at: "2026-11-26T12:00" }] });
    expect(ahead.code).toBe(1);
    expect(ahead.stderr).toContain("is outside the accepted window");
    const ok = await log(v, { text: "x", events: [{ metric: "sport.boxing", value: 60, at: "2003-05-01" }, { metric: "sport.boxing", value: 30, at: "2026-11-25T11:00" }] });
    expect(ok.stderr).toBe("");
    expect(ok.stdout).toStartWith("Logged 2 events");
  });

  test("tz is stored with the zone database's capitalisation; Europe/Kiev and Europe/Kyiv are kept as written", async () => {
    const v = makeVault();
    for (const [given, stored] of [
      ["europe/kyiv", "Europe/Kyiv"],
      ["Europe/Kyiv", "Europe/Kyiv"],
      ["Europe/Kiev", "Europe/Kiev"],
      ["utc", "UTC"],
    ]) {
      const r = await log(v, { text: `boxing ${given}`, tz: given, events: [{ metric: "sport.boxing", value: 10 }] });
      expect(r.stdout).toStartWith("Logged 1 event");
      expect(events(v).at(-1)?.tz).toBe(stored);
    }
  });
});

describe("registry conflicts do not block unrelated names", () => {
  test("two writers declare the same exercise with different tags; another exercise and a sport still log", async () => {
    const v = makeVault();
    seedRegistry(v, { mac: [{ name: "bench press", tags: ["chest"] }, { name: "squat", tags: ["legs"] }], phone: [{ name: "bench press", tags: ["push"] }] });
    const check = await v.exo(["check"]);
    expect(`${check.stdout}${check.stderr}`).toContain("entity-conflict");
    const r = await log(v, { text: "squat 5x100, boxing 60", events: [set("squat", 5, 100), { name: "boxing", value: 60, unit: "min" }] });
    expect(r.stderr).toBe("");
    expect(r.stdout).toStartWith("Logged 2 events");
    expect(events(v).map((e) => e.metric)).toEqual(["gym.set", "sport.boxing"]);
  });
});
