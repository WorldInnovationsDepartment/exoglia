// `exo undo` end to end: the real CLI as a child process against a throwaway vault.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { cleanupTemps } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";
const REGISTRY = "Metrics/registry/mac.jsonl";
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
const set = (exercise: string, reps: number, kg: number) => ({ metric: "gym.set", attrs: { exercise, reps, kg } });
const boxing = (value: number) => ({ metric: "sport.boxing", value, unit: "min" });
const captureOf = (stdout: string) => /capture (\w{26})/.exec(stdout)?.[1] ?? "";
async function rows<T = Rec>(v: TestVault, sql: string): Promise<T[]> {
  const r = await v.exo(["query", sql, "--json"]);
  expect(r.code).toBe(0);
  return (r.json as { rows: T[] }).rows;
}
async function count(v: TestVault): Promise<number> {
  return (await rows<{ n: number }>(v, "select count(*) as n from events"))[0]!.n;
}
async function check(v: TestVault): Promise<void> {
  const r = await v.exo(["check"]);
  expect(r.stderr + r.stdout).toContain("");
  expect(r.code).toBe(0);
}
const kinds = (v: TestVault, rel = EVENTS) => v.lines(rel).map((l) => l.kind);

/** Another writer's capture with one boxing event, appended in a committed file. */
function seedOtherWriter(v: TestVault, cap: string, ev: string, recordedAt: string): void {
  const c = { kind: "capture", id: cap, recorded_at: recordedAt, src: "relay", text: "boxing 30 min" };
  const e = { kind: "event", id: ev, ts: "2026-11-23T09:00:00.000Z", recorded_at: recordedAt, tz: "Europe/Kyiv", date: "2026-11-23", metric: "sport.boxing", value: 30, attrs: {}, src: "relay", capture: cap };
  v.write(OTHER, `${JSON.stringify(c)}\n${JSON.stringify(e)}\n`);
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", "seed relay"]);
}

describe("exo undo", () => {
  test("undo last: one delete per event, output lists them, query shows them gone, capture stays", async () => {
    const v = makeVault();
    seedEntities(v, ["bench press"]);
    const l = await log(v, { text: "bench 10x100, 8x90; boxing 90", events: [set("bench press", 10, 100), set("bench press", 8, 90), boxing(90)] });
    expect(l.code).toBe(0);
    const cap = captureOf(l.stdout);
    const before = v.read(EVENTS);
    expect(await count(v)).toBe(3);

    const r = await v.exo(["undo", "last"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(
      [`Removed 3 events of capture ${cap}`, "gym.set · 2026-11-23", "  bench press: 10×100 kg, 8×90 kg", "sport.boxing · 2026-11-23", "  90 min", "Stored locally; push pending (no-sync).", ""].join("\n"),
    );
    const evIds = v.lines(EVENTS).filter((x) => x.kind === "event").map((x) => x.id);
    const dels = v.lines(EVENTS).filter((x) => x.kind === "delete");
    expect(dels.map((d) => d.target)).toEqual(evIds);
    for (const d of dels) expect(d).toMatchObject({ src: "mac", recorded_at: "2026-11-23T10:00:00.000Z" });
    expect(dels.every((d) => !("capture" in d))).toBe(true);
    expect(await count(v)).toBe(0);
    expect(v.read(EVENTS).startsWith(before)).toBe(true);
    expect(v.lines(EVENTS)[0]).toMatchObject({ kind: "capture", id: cap });
    expect(v.git(["log", "-1", "--format=%s"])).toBe(`metrics: undo ${cap} (3 events)`);
    await check(v);
  });

  test("undo by capture id; the same capture twice is a usage error and appends nothing", async () => {
    const v = makeVault();
    const a = captureOf((await log(v, { text: "a", events: [boxing(30)] }, "2026-11-23T08:00:00.000Z")).stdout);
    const b = captureOf((await log(v, { text: "b", events: [boxing(40)] }, "2026-11-23T09:00:00.000Z")).stdout);
    const r = await v.exo(["undo", a]);
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith(`Removed 1 event of capture ${a}`);
    const s = state(v);
    const again = await v.exo(["undo", a]);
    expect(again.code).toBe(1);
    expect(again.stderr).toContain("already undone");
    expect(state(v)).toEqual(s);
    expect(await rows(v, "select value from events")).toEqual([{ value: 40 }]);
    void b;
    await check(v);
  });

  test("a capture with some events already deleted: only live ones are deleted", async () => {
    const v = makeVault();
    const cap = captureOf((await log(v, { text: "x", events: [boxing(30), boxing(40)] })).stdout);
    const [e1] = v.lines(EVENTS).filter((x) => x.kind === "event");
    // Delete the first event out of band (as another writer's delete would).
    v.write("Metrics/events/2026-11/zed.jsonl", `${JSON.stringify({ kind: "delete", id: "01KB0000000000000000000000", recorded_at: "2026-11-23T09:00:00.000Z", src: "zed", target: e1!.id })}\n`);
    v.git(["add", "-A"]);
    v.git(["commit", "-q", "-m", "zed"]);
    const r = await v.exo(["undo", cap, "--json"]);
    expect(r.code).toBe(0);
    expect((r.json as { deleted: string[] }).deleted).toHaveLength(1);
    expect(v.lines(EVENTS).filter((x) => x.kind === "delete")).toHaveLength(1);
    await check(v);
  });

  test("last skips captures without live events and picks the previous one", async () => {
    const v = makeVault();
    const a = captureOf((await log(v, { text: "a", events: [boxing(30)] }, "2026-11-23T08:00:00.000Z")).stdout);
    const b = captureOf((await log(v, { text: "b", events: [boxing(40)] }, "2026-11-23T09:00:00.000Z")).stdout);
    expect((await v.exo(["undo", b])).code).toBe(0);
    const r = await v.exo(["undo", "last"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith(`Removed 1 event of capture ${a}`);
    expect(await count(v)).toBe(0);
  });

  test("last only considers this writer's captures", async () => {
    const v = makeVault();
    const mine = captureOf((await log(v, { text: "mine", events: [boxing(30)] }, "2026-11-23T08:00:00.000Z")).stdout);
    seedOtherWriter(v, "01KB1000000000000000000001", "01KB1000000000000000000002", "2026-11-23T09:30:00.000Z");
    const hermes = v.read(OTHER);
    const r = await v.exo(["undo", "last"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith(`Removed 1 event of capture ${mine}`);
    expect(v.read(OTHER)).toBe(hermes);
    expect(await count(v)).toBe(1);
    await check(v);
  });

  test("nothing to undo: exit 1 and nothing written (empty log, then only others' captures, then all undone)", async () => {
    const v = makeVault();
    let s = state(v);
    let r = await v.exo(["undo", "last"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("nothing to undo");
    expect(state(v)).toEqual(s);

    seedOtherWriter(v, "01KB1000000000000000000001", "01KB1000000000000000000002", "2026-11-23T09:30:00.000Z");
    s = state(v);
    r = await v.exo(["undo", "last"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("nothing to undo");
    expect(state(v)).toEqual(s);
  });

  test("unknown capture id, an event id, and a malformed argument: exit 1, nothing written", async () => {
    const v = makeVault();
    const cap = captureOf((await log(v, { text: "a", events: [boxing(30)] })).stdout);
    const ev = v.lines(EVENTS).find((x) => x.kind === "event")!.id as string;
    const s = state(v);
    for (const bad of ["01KB9999999999999999999999", ev, "yesterday", ""]) {
      const r = await v.exo(["undo", bad]);
      expect(r.code).toBe(1);
    }
    expect((await v.exo(["undo"])).code).toBe(1);
    expect((await v.exo(["undo", cap, "extra"])).code).toBe(1);
    expect(state(v)).toEqual(s);
  });

  test("undo of a capture that taught an alias: alias-removed appended and the name asks again", async () => {
    const v = makeVault();
    seedEntities(v, ["bench press"]);
    const pending = await log(v, { text: "bech press 10x60", events: [set("bech press", 10, 60)] });
    const proposal = /proposal (\w{26})/.exec(pending.stdout)![1]!;
    expect((await v.exo(["confirm", proposal])).code).toBe(0);
    const cap = v.lines(EVENTS)[0]!.id as string;
    const alias = v.lines(REGISTRY)[0]!;
    expect(alias.kind).toBe("alias");
    expect((await log(v, { text: "again", events: [set("bech press", 8, 60)] })).stdout).toContain("bench press: 8×60 kg");
    // Undo the confirmed capture (the second log is a different capture).
    const r = await v.exo(["undo", cap]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('Forgot alias "bech press" = "bench press" (gym.set exercise)');
    expect(v.lines(REGISTRY)[1]).toEqual({
      kind: "alias-removed",
      id: expect.any(String),
      recorded_at: "2026-11-23T10:00:00.000Z",
      src: "mac",
      alias: "bech press",
      metric: "gym.set",
      entity_kind: "exercise",
      name: "bench press",
    });
    expect(String(v.lines(REGISTRY)[1]!.id) > String(alias.id)).toBe(true);
    const again = await log(v, { text: "bech press 6x80", events: [set("bech press", 6, 80)] });
    expect(again.stdout).toContain('"bech press" → did you mean "bench press"?');
    await check(v);
  });

  test("--text writes a capture with the verbatim text and every delete references it", async () => {
    const v = makeVault();
    seedEntities(v, ["bench press"]);
    const pending = await log(v, { text: "bech press 10x60; boxing 30", events: [set("bech press", 10, 60), boxing(30)] });
    await v.exo(["confirm", /proposal (\w{26})/.exec(pending.stdout)![1]!]);
    const cap = v.lines(EVENTS)[0]!.id as string;
    const text = "  undo that,  please\n«ok»  ";
    const r = await v.exo(["undo", cap, "--text", text]);
    expect(r.code).toBe(0);
    const lines = v.lines(EVENTS);
    const undoCap = lines.find((l) => l.kind === "capture" && l.id !== cap)!;
    expect(undoCap).toMatchObject({ text, src: "mac" });
    const dels = lines.filter((l) => l.kind === "delete");
    expect(dels).toHaveLength(2);
    for (const d of dels) expect(d.capture).toBe(undoCap.id);
    const removed = v.lines(REGISTRY).find((l) => l.kind === "alias-removed")!;
    expect(removed.capture).toBe(undoCap.id);
    await check(v);
    // The undo's own capture has no events: `last` does not pick it.
    expect((await v.exo(["undo", "last"])).code).toBe(1);
  });

  test("an event of another writer can be undone from this clone; records land in THIS writer's file", async () => {
    const v = makeVault();
    const cap = "01KB1000000000000000000001";
    seedOtherWriter(v, cap, "01KB1000000000000000000002", "2026-11-23T09:30:00.000Z");
    const other = v.read(OTHER);
    const r = await v.exo(["undo", cap]);
    expect(r.code).toBe(0);
    expect(v.read(OTHER)).toBe(other);
    expect(v.lines(EVENTS)).toEqual([expect.objectContaining({ kind: "delete", src: "mac", target: "01KB1000000000000000000002" })]);
    expect(await count(v)).toBe(0);
    await check(v);
  });

  test("a clone without a writer id: exit 2, nothing written", async () => {
    const v = makeVault();
    await log(v, { text: "a", events: [boxing(30)] });
    v.git(["config", "--local", "--unset", "exo.writer"]);
    const s = state(v);
    const r = await v.exo(["undo", "last"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("git config --local exo.writer");
    expect(state(v)).toEqual(s);
  });

  test("--json shape", async () => {
    const v = makeVault();
    seedEntities(v, ["bench press"]);
    const pending = await log(v, { text: "bech press 10x60", events: [set("bech press", 10, 60)] });
    await v.exo(["confirm", /proposal (\w{26})/.exec(pending.stdout)![1]!]);
    const cap = v.lines(EVENTS)[0]!.id as string;
    const evId = v.lines(EVENTS)[1]!.id as string;
    const r = await v.exo(["undo", "last", "--json"]);
    expect(r.code).toBe(0);
    expect(r.json).toEqual({
      status: "undone",
      capture: cap,
      deleted: [evId],
      aliases_removed: [{ alias: "bech press", metric: "gym.set", entity_kind: "exercise", name: "bench press" }],
      events: [{ id: evId, metric: "gym.set", date: "2026-11-23", ts: "2026-11-23T10:00:00.000Z", attrs: { exercise: "bench press", reps: 10, kg: 60, set_index: 1 } }],
      sync: { pushed: false, reason: "no-sync", detail: expect.any(String) },
    });
    expect(kinds(v)).toEqual(["capture", "event", "delete"]);
  });

  test("undoing the last capture keeps the events of earlier captures", async () => {
    const v = makeVault();
    await log(v, { text: "a", events: [boxing(30)] }, "2026-11-23T08:00:00.000Z");
    await log(v, { text: "b", events: [boxing(40), boxing(50)] }, "2026-11-23T09:00:00.000Z");
    expect((await v.exo(["undo", "last"])).code).toBe(0);
    expect(await rows(v, "select value from events")).toEqual([{ value: 30 }]);
  });
});

describe("exo undo --dedupe (a redelivered request is harmless)", () => {
  const values = async (v: TestVault) => (await rows<{ value: number }>(v, "select value from events order by value")).map((r) => r.value);
  async function three(): Promise<TestVault> {
    const v = makeVault();
    for (const [i, n] of [10, 20, 30].entries()) await log(v, { text: `b${n}`, events: [boxing(n)] }, `2026-11-23T0${i + 6}:00:00.000Z`);
    return v;
  }

  test("the second delivery says already done, exits 0 and leaves the files byte for byte", async () => {
    const v = await three();
    const args = ["undo", "last", "--text", "undo the last one", "--dedupe", "tg:1:9"];
    const first = await v.exo(args);
    expect(first.code).toBe(0);
    expect(first.stdout).toStartWith("Removed 1 event of capture");
    expect(await values(v)).toEqual([10, 20]);
    const cap = v.lines(EVENTS).find((l) => l.kind === "capture" && l.dedupe_key === "tg:1:9")!;
    expect(cap).toMatchObject({ text: "undo the last one" });
    const s = state(v);
    const second = await v.exo(args);
    expect(second.code).toBe(0);
    expect(second.stderr).toBe("");
    expect(second.stdout).toBe(`Already done: this request was applied earlier (capture ${cap.id}).\n`);
    expect(await values(v)).toEqual([10, 20]);
    expect(state(v)).toEqual(s);
    const json = await v.exo(["--json", ...args]);
    expect(json.code).toBe(0);
    expect(json.json).toEqual({ status: "duplicate", capture: cap.id, message: `Already done: this request was applied earlier (capture ${cap.id}).` });
    expect(state(v)).toEqual(s);
    await check(v);
  });

  test("a new key after an earlier undo works normally", async () => {
    const v = await three();
    await v.exo(["undo", "last", "--text", "a", "--dedupe", "tg:1:9"]);
    const r = await v.exo(["undo", "last", "--text", "b", "--dedupe", "tg:1:10"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Removed 1 event");
    expect(await values(v)).toEqual([10]);
  });

  test("--dedupe without --text is a usage error and writes nothing", async () => {
    const v = await three();
    const s = state(v);
    const r = await v.exo(["undo", "last", "--dedupe", "tg:1:9"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("--dedupe needs --text");
    expect(state(v)).toEqual(s);
    const e = await v.exo(["undo", "last", "--text", "x", "--dedupe", " "]);
    expect(e.code).toBe(1);
    expect(e.stderr).toContain("--dedupe must not be empty");
  });

  test("a key that belongs to a logged batch (or an exo fix request) is a usage error naming the conflict", async () => {
    const v = makeVault();
    await log(v, { text: "b", dedupe: "tg:1:5", events: [boxing(10)] });
    await log(v, { text: "c", events: [boxing(20)] }, "2026-11-23T11:00:00.000Z");
    const s = state(v);
    const r = await v.exo(["undo", "last", "--text", "x", "--dedupe", "tg:1:5"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("already the dedupe key of a logged batch");
    const ev = await v.exo(["undo", "last", "--text", "x", "--dedupe", "tg:1:5:1"]);
    expect(ev.code).toBe(1);
    expect(ev.stderr).toContain("already used by a logged entry");
    expect(state(v)).toEqual(s);
    // The same key already used by an `exo fix` request is not "already undone" either.
    const id = v.lines(EVENTS).filter((l) => l.kind === "event").pop()!.id as string;
    expect((await v.exo(["fix", id, "value=21", "--text", "fix", "--dedupe", "tg:1:6"])).code).toBe(0);
    const f = await v.exo(["undo", "last", "--text", "x", "--dedupe", "tg:1:6"]);
    expect(f.code).toBe(1);
    expect(f.stderr).toContain("an exo fix request");
  });

  test("without --dedupe nothing changes: two undos remove two captures", async () => {
    const v = await three();
    await v.exo(["undo", "last", "--text", "undo the last one"]);
    await v.exo(["undo", "last", "--text", "undo the last one"]);
    expect(await values(v)).toEqual([10]);
    expect(v.lines(EVENTS).filter((l) => l.kind === "capture" && "dedupe_key" in l && l.text === "undo the last one")).toEqual([]);
  });
});
