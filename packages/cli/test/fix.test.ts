// `exo fix` end to end: the real CLI as a child process against a throwaway vault.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { cleanupTemps } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";
const OTHER = "Metrics/events/2026-11/relay.jsonl";

type Rec = Record<string, unknown>;

function walk(dir: string, root: string, out: Record<string, string>): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (relative(root, p) === ".git") continue;
    if (statSync(p).isDirectory()) walk(p, root, out);
    else out[relative(root, p)] = readFileSync(p, "latin1");
  }
}
function files(v: TestVault): Record<string, string> {
  const o: Record<string, string> = {};
  walk(v.root, v.root, o);
  return o;
}
const state = (v: TestVault) => ({ files: files(v), head: v.git(["rev-parse", "HEAD"]) });

let seq = 0;
function seedEntities(v: TestVault, names: string[]): void {
  const lines = names.map((name) =>
    JSON.stringify({ kind: "entity", id: `01KA${String(++seq).padStart(22, "0")}`, recorded_at: "2026-11-01T00:00:00.000Z", src: "seed", metric: "gym.set", entity_kind: "exercise", name, tags: [], aliases: [] }),
  );
  v.write("Metrics/registry/seed.jsonl", `${lines.join("\n")}\n`);
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", "seed entities"]);
}

const log = (v: TestVault, batch: unknown, now?: string) => v.exo(["log"], { stdin: JSON.stringify(batch), ...(now ? { env: { EXO_NOW: now } } : {}) });
const bench = (reps: number, kg: number) => ({ metric: "gym.set", attrs: { exercise: "bench press", reps, kg } });
const boxing = (value: number, extra: Rec = {}) => ({ metric: "sport.boxing", value, unit: "min", ...extra });
async function rows<T = Rec>(v: TestVault, sql: string): Promise<T[]> {
  const r = await v.exo(["query", sql, "--json"]);
  expect(r.code).toBe(0);
  return (r.json as { rows: T[] }).rows;
}
async function check(v: TestVault): Promise<void> {
  const r = await v.exo(["check"]);
  expect(r.stderr + r.stdout).toContain("");
  expect(r.code).toBe(0);
}
const eventsOf = (v: TestVault) => v.lines(EVENTS).filter((l) => l.kind === "event");
const idOf = (v: TestVault, i = 0) => eventsOf(v)[i]!.id as string;

/** A vault with one 100 kg bench set (10 reps) and one 90 min boxing event, different captures. */
async function withSet(): Promise<TestVault> {
  const v = makeVault();
  seedEntities(v, ["bench press"]);
  expect((await log(v, { text: "bench 10x100", events: [bench(10, 100)] }, "2026-11-23T08:00:00.000Z")).code).toBe(0);
  return v;
}
async function withBoxing(): Promise<TestVault> {
  const v = makeVault();
  expect((await log(v, { text: "boxing 90", events: [boxing(90)] }, "2026-11-23T08:00:00.000Z")).code).toBe(0);
  return v;
}

describe("exo fix", () => {
  test("fix a set from 100 kg to 90 kg: supersede appended, old lines untouched, query shows only 90, identity kept", async () => {
    const v = await withSet();
    // A second, unrelated set so "every other line" has company; and another writer's file.
    await log(v, { text: "bench 8x80", events: [bench(8, 80)] }, "2026-11-23T08:30:00.000Z");
    const id = idOf(v);
    const orig = eventsOf(v)[0]!;
    const before = files(v);

    const r = await v.exo(["fix", id, "kg=90"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe([`Fixed event ${id} · gym.set`, "  kg: 100 → 90", "Stored locally; push pending (no-sync).", ""].join("\n"));

    // Every pre-existing line of every file is a byte-for-byte prefix of the new content.
    const after = files(v);
    for (const [path, text] of Object.entries(before)) expect(after[path]!.startsWith(text)).toBe(true);
    expect(after[EVENTS]!.length).toBeGreaterThan(before[EVENTS]!.length);

    const sup = v.lines(EVENTS).filter((l) => l.kind === "supersede");
    expect(sup).toHaveLength(1);
    expect(sup[0]).toMatchObject({ kind: "supersede", src: "mac", recorded_at: "2026-11-23T10:00:00.000Z", target: id });
    expect(sup[0]!.id).not.toBe(id);
    expect("capture" in sup[0]!).toBe(false);
    const ev = sup[0]!.event as Rec;
    expect(ev).toEqual({ ...orig, attrs: { ...(orig.attrs as Rec), kg: 90 } });
    expect(ev).toMatchObject({ id, session: orig.session, capture: orig.capture, recorded_at: orig.recorded_at });
    expect((ev.attrs as Rec).set_index).toBe(1);

    expect(await rows(v, "select attrs->>'$.kg' as kg, id from events where attrs->>'$.reps' = 10")).toEqual([{ kg: 90, id }]);
    expect(await rows(v, "select count(*) as n from events where attrs->>'$.kg' = 100")).toEqual([{ n: 0 }]);
    expect(v.git(["log", "-1", "--format=%s"])).toBe(`metrics: fix ${id}`);
    await check(v);
  });

  test("fix twice: both target the same original id and the latest value wins", async () => {
    const v = await withSet();
    const id = idOf(v);
    expect((await v.exo(["fix", id, "kg=90"])).code).toBe(0);
    const r = await v.exo(["fix", id, "kg=85", "reps=9"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("  kg: 90 → 85");
    expect(r.stdout).toContain("  reps: 10 → 9");
    const sup = v.lines(EVENTS).filter((l) => l.kind === "supersede");
    expect(sup.map((s) => s.target)).toEqual([id, id]);
    expect(String(sup[1]!.id) > String(sup[0]!.id)).toBe(true);
    expect(await rows(v, "select id, attrs->>'$.kg' as kg, attrs->>'$.reps' as reps from events")).toEqual([{ id, kg: 85, reps: 9 }]);
    await check(v);
  });

  test("value=1.5 unit=h on a boxing event becomes 90 minutes", async () => {
    const v = await withBoxing();
    await v.exo(["fix", idOf(v), "value=45"]);
    const id = idOf(v);
    const r = await v.exo(["fix", id, "value=1.5", "unit=h"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("  value: 45 → 90");
    expect(await rows(v, "select value from events")).toEqual([{ value: 90 }]);
    await check(v);
  });

  test("at=2026-11-21 moves date and ts (12:00 local); tz stays", async () => {
    const v = await withBoxing();
    const id = idOf(v);
    const r = await v.exo(["fix", id, "at=2026-11-21", "--json"]);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({
      status: "fixed",
      changes: [
        { field: "at", from: "2026-11-23T08:00:00.000Z", to: "2026-11-21T10:00:00.000Z" },
        { field: "date", from: "2026-11-23", to: "2026-11-21" },
      ],
    });
    expect(await rows(v, "select date, ts, tz, week from events")).toEqual([{ date: "2026-11-21", ts: "2026-11-21T10:00:00.000Z", tz: "Europe/Kyiv", week: "2026-W47" }]);
    // A local date-time and an instant with an offset work as in exo log.
    expect((await v.exo(["fix", id, "at=2026-11-22T23:30"])).code).toBe(0);
    expect(await rows(v, "select date, ts from events")).toEqual([{ date: "2026-11-22", ts: "2026-11-22T21:30:00.000Z" }]);
    expect((await v.exo(["fix", id, "at=2026-11-22T23:30:00+00:00"])).code).toBe(0);
    expect(await rows(v, "select date, ts from events")).toEqual([{ date: "2026-11-23", ts: "2026-11-22T23:30:00.000Z" }]);
    await check(v);
  });

  test("metric= moves the event to another declared metric; an undeclared one is rejected", async () => {
    const v = await withBoxing();
    const id = idOf(v);
    const r = await v.exo(["fix", id, "metric=sport.basketball"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("  metric: sport.boxing → sport.basketball");
    expect(await rows(v, "select metric, value from events")).toEqual([{ metric: "sport.basketball", value: 90 }]);
    const s = state(v);
    const bad = await v.exo(["fix", id, "metric=sport.chess"]);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("sport.chess");
    expect(state(v)).toEqual(s);
    await check(v);
  });

  test("attributes: remove with key=, set a string, set a number, null", async () => {
    const v = await withSet();
    const id = idOf(v);
    const r = await v.exo(["fix", id, "kg=", "rpe=8.5", "set_type=warmup"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("  kg: 100 → (unset)");
    expect(r.stdout).toContain("  rpe: (unset) → 8.5");
    expect(r.stdout).toContain("  set_type: (unset) → warmup");
    let attrs = (await rows<{ attrs: string }>(v, "select attrs from events"))[0]!.attrs;
    expect(JSON.parse(attrs)).toEqual({ exercise: "bench press", reps: 10, set_index: 1, rpe: 8.5, set_type: "warmup" });
    expect((await v.exo(["fix", id, "kg=null"])).code).toBe(0);
    attrs = (await rows<{ attrs: string }>(v, "select attrs from events"))[0]!.attrs;
    expect(JSON.parse(attrs).kg).toBeNull();
    // Numbers, true and false parse as JSON; anything else is a string. The validator still holds
    // known attributes to their types (set_type is a string).
    const typed = await v.exo(["fix", id, "set_type=3"]);
    expect(typed.code).toBe(1);
    expect(typed.stderr).toContain("set_type");
    expect((await v.exo(["fix", id, "note=true", "tempo=3", "grip=wide 2"])).code).toBe(0);
    const last = v.lines(EVENTS).filter((l) => l.kind === "supersede").at(-1)!.event as Rec;
    expect(last.attrs).toMatchObject({ note: true, tempo: 3, grip: "wide 2" });
    await check(v);
  });

  test("a string attribute that resolves: exercise=dips needs a known exercise; a known one is canonicalised", async () => {
    const v = await withSet();
    seedEntities(v, ["dips"]);
    const id = idOf(v);
    const bad = await v.exo(["fix", id, "exercise=squats"]);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("squats");
    const ok = await v.exo(["fix", id, "exercise=Dips"]);
    expect(ok.code).toBe(0);
    expect(ok.stdout).toContain("  exercise: bench press → dips");
    await check(v);
  });

  test("an out-of-range value is rejected with the allowed range; nothing appended", async () => {
    const v = await withSet();
    const id = idOf(v);
    const s = state(v);
    const r = await v.exo(["fix", id, "kg=1000"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/kg/);
    expect(r.stderr).toMatch(/500/);
    expect(state(v)).toEqual(s);
    const j = await v.exo(["fix", id, "kg=1000", "--json"]);
    expect(j.code).toBe(1);
    expect(j.json).toMatchObject({ status: "error", errors: [{ message: expect.stringContaining("500") }] });
    expect(state(v)).toEqual(s);
  });

  test("usage errors write nothing: unknown id, deleted event, a capture id, no pair, malformed pair, repeated key, unit without value, no change", async () => {
    const v = await withBoxing();
    const id = idOf(v);
    const cap = v.lines(EVENTS)[0]!.id as string;
    await log(v, { text: "to be deleted", events: [boxing(20)] }, "2026-11-23T09:00:00.000Z");
    const doomed = idOf(v, 1);
    expect((await v.exo(["undo", "last"])).code).toBe(0);
    const s = state(v);
    const cases: [string[], RegExp][] = [
      [["01KB9999999999999999999999", "value=1"], /no live event/],
      [[doomed, "value=1"], /deleted/],
      [[cap, "value=1"], /is a capture/],
      [["not-an-id", "value=1"], /not an event id/],
      [[id], /at least one key=value/],
      [[id, "value"], /not key=value/],
      [[id, "=5"], /not key=value/],
      [[id, "value=abc"], /must be a number/],
      [[id, "value=1", "value=2"], /more than once/],
      [[id, "unit=h"], /unit needs a value/],
      [[id, "value="], /must be a number/],
      [[id, "at="], /needs a value/],
      [[id, "value=90"], /nothing to change/],
      [[id, "value=1.5", "unit=h"], /nothing to change/],
      [[id, "extra_attr=", "--bogus"], /unknown option/],
      [[], /needs an event id/],
    ];
    for (const [args, re] of cases) {
      const r = await v.exo(["fix", ...args]);
      expect([args, r.code]).toEqual([args, 1]);
      expect([args, r.stderr]).toEqual([args, expect.stringMatching(re)]);
    }
    expect(state(v)).toEqual(s);
  });

  test("removing an attribute that is not there changes nothing: usage error", async () => {
    const v = await withBoxing();
    const s = state(v);
    const r = await v.exo(["fix", idOf(v), "nothing="]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("nothing to change");
    expect(state(v)).toEqual(s);
  });

  test("--text writes a capture with the verbatim text first and the supersede references it", async () => {
    const v = await withSet();
    const id = idOf(v);
    const text = "  not 100 but 90  kg\n";
    const r = await v.exo(["fix", id, "kg=90", "--text", text]);
    expect(r.code).toBe(0);
    const lines = v.lines(EVENTS);
    const caps = lines.filter((l) => l.kind === "capture");
    expect(caps).toHaveLength(2);
    expect(caps[1]).toMatchObject({ text, src: "mac" });
    expect(lines.at(-2)).toBe(caps[1]!);
    const sup = lines.at(-1)!;
    expect(sup).toMatchObject({ kind: "supersede", capture: caps[1]!.id });
    // The corrected event still belongs to its ORIGINAL capture.
    expect((sup.event as Rec).capture).toBe(caps[0]!.id);
    await check(v);
  });

  test("an event of another writer can be fixed from this clone; the record lands in THIS writer's file", async () => {
    const v = makeVault();
    const ev = "01KB1000000000000000000002";
    const c = { kind: "capture", id: "01KB1000000000000000000001", recorded_at: "2026-11-23T09:30:00.000Z", src: "relay", text: "boxing 30 min" };
    const e = { kind: "event", id: ev, ts: "2026-11-23T09:00:00.000Z", recorded_at: "2026-11-23T09:30:00.000Z", tz: "Europe/Kyiv", date: "2026-11-23", metric: "sport.boxing", value: 30, attrs: {}, src: "relay", capture: c.id, dedupe_key: "tg:1:1" };
    v.write(OTHER, `${JSON.stringify(c)}\n${JSON.stringify(e)}\n`);
    v.git(["add", "-A"]);
    v.git(["commit", "-q", "-m", "relay"]);
    const other = v.read(OTHER);

    const r = await v.exo(["fix", ev, "value=45"]);
    expect(r.code).toBe(0);
    expect(v.read(OTHER)).toBe(other);
    const lines = v.lines(EVENTS);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: "supersede", src: "mac", target: ev });
    // The corrected event keeps the ORIGINAL src, capture and dedupe key.
    expect(lines[0]!.event).toEqual({ ...e, value: 45 });
    expect(await rows(v, "select value, src from events")).toEqual([{ value: 45, src: "relay" }]);
    await check(v);
  });

  test("a clone without a writer id: exit 2, nothing written", async () => {
    const v = await withBoxing();
    v.git(["config", "--local", "--unset", "exo.writer"]);
    const s = state(v);
    const r = await v.exo(["fix", idOf(v), "value=1"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("git config --local exo.writer");
    expect(state(v)).toEqual(s);
  });

  test("--json shape of a fix", async () => {
    const v = await withSet();
    const id = idOf(v);
    const r = await v.exo(["fix", id, "kg=90", "--json"]);
    expect(r.code).toBe(0);
    expect(r.json).toEqual({
      status: "fixed",
      event: { id, metric: "gym.set", date: "2026-11-23", ts: "2026-11-23T08:00:00.000Z", attrs: { exercise: "bench press", reps: 10, kg: 90, set_index: 1 } },
      changes: [{ field: "kg", from: 100, to: 90 }],
      sync: { pushed: false, reason: "no-sync", detail: expect.any(String) },
    });
  });
});

describe("exo fix re-derives session and set_index of a set that moves (docs/format.md \"Sessions and set index\")", () => {
  const set = (exercise: string, reps: number, at: string) => ({ metric: "gym.set", attrs: { exercise, reps, kg: 50 }, at });
  /** 2026-11-21: bench ×2 and dips ×1 (one session); 2026-11-23: bench ×1 (another session). */
  async function twoDays(): Promise<{ v: TestVault; sat: Rec[]; mon: Rec }> {
    const v = makeVault();
    seedEntities(v, ["bench press", "dips"]);
    expect((await log(v, { text: "saturday", events: [set("bench press", 10, "2026-11-21T10:00"), set("bench press", 8, "2026-11-21T10:10"), set("dips", 12, "2026-11-21T10:20")] })).code).toBe(0);
    expect((await log(v, { text: "monday", events: [set("bench press", 6, "2026-11-23T09:00")] })).code).toBe(0);
    const evs = eventsOf(v);
    expect(new Set(evs.slice(0, 3).map((e) => e.session)).size).toBe(1);
    expect(evs[3]!.session).not.toBe(evs[0]!.session);
    return { v, sat: evs.slice(0, 3), mon: evs[3]! };
  }
  const lastFixed = (v: TestVault) => v.lines(EVENTS).filter((l) => l.kind === "supersede").at(-1)!.event as Rec;

  test("moved to a day that already has sets: joins that session, the index continues", async () => {
    const { v, sat, mon } = await twoDays();
    const r = await v.exo(["fix", mon.id as string, "at=2026-11-21T11:00"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(
      [
        `Fixed event ${mon.id} · gym.set`,
        "  at: 2026-11-23T07:00:00.000Z → 2026-11-21T09:00:00.000Z",
        "  date: 2026-11-23 → 2026-11-21",
        `  session: ${mon.session} → ${sat[0]!.session}`,
        "  set_index: 1 → 3",
        "Stored locally; push pending (no-sync).",
        "",
      ].join("\n"),
    );
    expect(lastFixed(v)).toMatchObject({ session: sat[0]!.session, attrs: { exercise: "bench press", set_index: 3, reps: 6, kg: 50 } });
    await check(v);
  });

  test("moved to a day without sets: a new session, index 1; --json lists the derived changes", async () => {
    const { v, sat } = await twoDays();
    const r = await v.exo(["fix", sat[1]!.id as string, "at=2026-11-20", "--json"]);
    expect(r.code).toBe(0);
    const fixed = lastFixed(v);
    expect(typeof fixed.session).toBe("string");
    expect([sat[0]!.session, undefined]).not.toContain(fixed.session);
    expect((fixed.attrs as Rec).set_index).toBe(1);
    expect((r.json as { changes: unknown[] }).changes).toEqual([
      { field: "at", from: "2026-11-21T08:10:00.000Z", to: "2026-11-20T10:00:00.000Z" },
      { field: "date", from: "2026-11-21", to: "2026-11-20" },
      { field: "session", from: sat[1]!.session, to: fixed.session },
      { field: "set_index", from: 2, to: 1 },
    ]);
    await check(v);
  });

  test("changing only kg leaves session and set_index alone", async () => {
    const { v, sat } = await twoDays();
    const r = await v.exo(["fix", sat[1]!.id as string, "kg=55"]);
    expect(r.stdout).toBe([`Fixed event ${sat[1]!.id} · gym.set`, "  kg: 50 → 55", "Stored locally; push pending (no-sync).", ""].join("\n"));
    expect(lastFixed(v)).toMatchObject({ session: sat[1]!.session, attrs: { set_index: 2, kg: 55 } });
  });

  test("changing the exercise on the same day re-derives the index for the new exercise; the session stays", async () => {
    const { v, sat } = await twoDays();
    const r = await v.exo(["fix", sat[0]!.id as string, "exercise=dips"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe([`Fixed event ${sat[0]!.id} · gym.set`, "  exercise: bench press → dips", "  set_index: 1 → 2", "Stored locally; push pending (no-sync).", ""].join("\n"));
    expect(lastFixed(v)).toMatchObject({ session: sat[0]!.session, attrs: { exercise: "dips", set_index: 2 } });
    // The other bench set becomes dips too: dips now has two other sets that day.
    expect((await v.exo(["fix", sat[1]!.id as string, "exercise=dips"])).code).toBe(0);
    expect(lastFixed(v)).toMatchObject({ session: sat[1]!.session, attrs: { exercise: "dips", set_index: 3 } });
  });

  test("an explicit set_index= in the same command wins", async () => {
    const { v, sat, mon } = await twoDays();
    const r = await v.exo(["fix", mon.id as string, "at=2026-11-21T11:00", "set_index=7"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("  set_index: 1 → 7");
    expect(lastFixed(v)).toMatchObject({ session: sat[0]!.session, attrs: { set_index: 7 } });
  });
});

describe("exo fix --dedupe (a redelivered request is harmless)", () => {
  async function one(): Promise<{ v: TestVault; id: string }> {
    const v = makeVault();
    await log(v, { text: "boxing 30", events: [boxing(30)] });
    return { v, id: v.lines(EVENTS).find((l) => l.kind === "event")!.id as string };
  }

  test("the second delivery says already done, exits 0 and appends nothing", async () => {
    const { v, id } = await one();
    const args = ["fix", id, "value=45", "--text", "not 30 but 45", "--dedupe", "tg:1:9"];
    const first = await v.exo(args);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("value: 30 → 45");
    const cap = v.lines(EVENTS).find((l) => l.kind === "capture" && l.dedupe_key === "tg:1:9")!;
    const s = state(v);
    const second = await v.exo(args);
    expect(second.code).toBe(0);
    expect(second.stderr).toBe("");
    expect(second.stdout).toBe(`Already done: this request was applied earlier (capture ${cap.id}).\n`);
    expect(state(v)).toEqual(s);
    expect(await rows(v, "select value from events")).toEqual([{ value: 45 }]);
    const json = await v.exo(["--json", ...args]);
    expect(json.json).toEqual({ status: "duplicate", capture: cap.id, message: `Already done: this request was applied earlier (capture ${cap.id}).` });
    expect(state(v)).toEqual(s);
    await check(v);
  });

  test("a new key is a new request", async () => {
    const { v, id } = await one();
    await v.exo(["fix", id, "value=45", "--text", "a", "--dedupe", "tg:1:9"]);
    const r = await v.exo(["fix", id, "value=50", "--text", "b", "--dedupe", "tg:1:10"]);
    expect(r.code).toBe(0);
    expect(await rows(v, "select value from events")).toEqual([{ value: 50 }]);
  });

  test("--dedupe without --text is a usage error; a batch's key is a usage error", async () => {
    const { v, id } = await one();
    await log(v, { text: "b", dedupe: "tg:1:5", events: [boxing(10)] });
    const s = state(v);
    const r = await v.exo(["fix", id, "value=45", "--dedupe", "tg:1:9"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("--dedupe needs --text");
    const b = await v.exo(["fix", id, "value=45", "--text", "x", "--dedupe", "tg:1:5"]);
    expect(b.code).toBe(1);
    expect(b.stderr).toContain("already the dedupe key of a logged batch");
    expect(state(v)).toEqual(s);
  });

  test("without --dedupe a repeated fix still fails with nothing to change", async () => {
    const { v, id } = await one();
    expect((await v.exo(["fix", id, "value=45", "--text", "x"])).code).toBe(0);
    const again = await v.exo(["fix", id, "value=45", "--text", "x"]);
    expect(again.code).toBe(1);
    expect(again.stderr).toContain("nothing to change");
  });
});
