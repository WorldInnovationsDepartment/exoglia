// `exo confirm` end to end: parked batches, creation only through a proposal, learned aliases.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseMetricNote } from "@exoglia/core";
import { cleanupTemps } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";
const REGISTRY = "Metrics/registry/mac.jsonl";

function walk(dir: string, root: string, out: Record<string, string>): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (relative(root, p) === ".git") continue;
    if (statSync(p).isDirectory()) walk(p, root, out);
    else out[relative(root, p)] = readFileSync(p, "latin1");
  }
}

const gitDirOf = (v: TestVault) => v.git(["rev-parse", "--absolute-git-dir"]);
const pendingDir = (v: TestVault) => join(gitDirOf(v), "exo", "pending");

/** The vault (working tree, status, HEAD), without the machine-local pending directory. */
function vaultState(v: TestVault): Record<string, unknown> {
  const files: Record<string, string> = {};
  walk(v.root, v.root, files);
  return { files, status: v.git(["status", "--porcelain", "--untracked-files=all"]), head: v.git(["rev-parse", "HEAD"]) };
}

function pendingFiles(v: TestVault): string[] {
  const d = pendingDir(v);
  return existsSync(d) ? readdirSync(d).filter((f) => !f.endsWith(".done.json")).sort() : []; // live proposals (not the records of completed ones)
}

let seq = 0;
function seedEntities(v: TestVault, entities: { name: string; aliases?: string[] }[]): void {
  const lines = entities.map((e) =>
    JSON.stringify({ kind: "entity", id: `01KA${String(++seq).padStart(22, "0")}`, recorded_at: "2026-11-01T00:00:00.000Z", src: "seed", metric: "gym.set", entity_kind: "exercise", name: e.name, tags: [], aliases: e.aliases ?? [] }),
  );
  v.write("Metrics/registry/seed.jsonl", `${lines.join("\n")}\n`);
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", "seed entities"]);
}

const set = (exercise: string, reps: number, kg?: number) => ({ metric: "gym.set", attrs: { exercise, reps, ...(kg === undefined ? {} : { kg }) } });
const log = (v: TestVault, batch: unknown, args: string[] = [], env?: Record<string, string>) =>
  v.exo(["log", ...args], { stdin: JSON.stringify(batch), ...(env ? { env } : {}) });
const proposalOf = (stdout: string) => /proposal (\w{26})/.exec(stdout)?.[1] ?? "";
const commits = (v: TestVault) => Number(v.git(["rev-list", "--count", "HEAD"]));

const SPARRING = { text: "sparring 40 min", dedupe: "tg:42:2001", events: [{ name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring" } }] };

describe("new sport", () => {
  test("pending -> confirm writes note, created record and event in ONE commit; then the name resolves exactly", async () => {
    const v = makeVault();
    const before = vaultState(v);
    const r = await log(v, SPARRING);
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Nothing logged yet.");
    const id = proposalOf(r.stdout);
    expect(vaultState(v)).toEqual(before);
    expect(pendingFiles(v)).toEqual([`${id}.json`]);

    const c0 = commits(v);
    const c = await v.exo(["confirm", id]);
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    const lines = v.lines(EVENTS);
    const cap = lines[0]?.id as string;
    expect(c.stdout).toBe(
      [
        `Logged 1 event · capture ${cap}`,
        "sport.sparring · 2026-11-23",
        "  40 min",
        "Created metric sport.sparring (Metrics/sport.sparring.md)",
        `Undo: exo undo ${cap}`,
        "Stored locally; push pending (no-sync).",
        "",
      ].join("\n"),
    );
    // The note exists and parses.
    expect(v.exists("Metrics/sport.sparring.md")).toBe(true);
    const parsed = parseMetricNote("Metrics/sport.sparring.md", v.read("Metrics/sport.sparring.md"));
    expect(parsed.kind).toBe("metric");
    if (parsed.kind === "metric") expect(parsed.def).toMatchObject({ metric: "sport.sparring", value_type: "duration", unit: "min", agg: "sum", aliases: ["sparring"], title: "Sparring" });
    // The creation record names the capture and the proposal.
    expect(v.lines(REGISTRY)).toEqual([
      { kind: "created", id: expect.any(String), recorded_at: "2026-11-23T10:00:00.000Z", src: "mac", what: "metric", metric: "sport.sparring", proposal: id, capture: cap },
    ]);
    // The event and its capture.
    expect(lines.map((l) => l.kind)).toEqual(["capture", "event"]);
    expect(lines[0]).toMatchObject({ text: "sparring 40 min", dedupe_key: "tg:42:2001" });
    expect(lines[1]).toMatchObject({ metric: "sport.sparring", value: 40, capture: cap, dedupe_key: "tg:42:2001:1", date: "2026-11-23" });
    // All in ONE commit.
    expect(commits(v)).toBe(c0 + 1);
    expect(v.git(["show", "--name-only", "--format=%s", "HEAD"]).split("\n").filter(Boolean)).toEqual([
      `metrics: confirm ${id}, log 1 sport.sparring (capture ${cap})`,
      EVENTS,
      REGISTRY,
      "Metrics/sport.sparring.md",
    ]);
    expect(v.git(["status", "--porcelain"])).toBe("");
    expect(pendingFiles(v)).toEqual([]);

    // Now "sparring" resolves exactly.
    const again = await log(v, { text: "sparring 30", events: [{ name: "Sparring", value: 30 }] });
    expect(again.code).toBe(0);
    expect(again.stdout).toStartWith("Logged 1 event");
    expect(v.lines(EVENTS).filter((l) => l.kind === "event").map((l) => l.metric)).toEqual(["sport.sparring", "sport.sparring"]);
  });

  test("confirming twice does not double-log: the second confirm says it was already applied (a redelivered yes)", async () => {
    const v = makeVault();
    const id = proposalOf((await log(v, SPARRING)).stdout);
    const first = await v.exo(["--json", "confirm", id]);
    expect(first.code).toBe(0);
    const capture = (first.json as { capture: string }).capture;
    const state = vaultState(v);
    const r = await v.exo(["confirm", id]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(`Already logged: the entry of this message (dedupe tg:42:2001) is in the log (capture ${capture}). Nothing written.\n`);
    const j = await v.exo(["--json", "confirm", id]);
    expect(j.json).toEqual({ status: "duplicate", message: `Already logged: the entry of this message (dedupe tg:42:2001) is in the log (capture ${capture}). Nothing written.`, capture });
    expect(vaultState(v)).toEqual(state);
    // And the redelivered message is a duplicate now.
    const d = await log(v, SPARRING);
    expect(d.stdout).toStartWith("Already logged");
  });

  test("--json shape of a confirm", async () => {
    const v = makeVault();
    const id = proposalOf((await log(v, SPARRING)).stdout);
    const r = await v.exo(["confirm", id, "--json"]);
    expect(r.code).toBe(0);
    const o = r.json as Record<string, unknown>;
    expect(o).toMatchObject({
      status: "logged",
      proposal: id,
      capture: expect.any(String),
      events: [{ id: expect.any(String), metric: "sport.sparring", date: "2026-11-23", ts: "2026-11-23T10:00:00.000Z", value: 40, attrs: {} }],
      skipped_duplicates: 0,
      applied: ["Created metric sport.sparring (Metrics/sport.sparring.md)"],
      summary: expect.stringContaining("Created metric sport.sparring"),
      sync: { pushed: false, reason: "no-sync" },
    });
  });

  test("events without at keep the log time, not the confirm time", async () => {
    const v = makeVault();
    const id = proposalOf((await log(v, SPARRING)).stdout);
    const r = await v.exo(["confirm", id], { env: { EXO_NOW: "2026-11-23T20:00:00.000Z" } });
    expect(r.code).toBe(0);
    const [cap, ev] = v.lines(EVENTS);
    expect(ev).toMatchObject({ ts: "2026-11-23T10:00:00.000Z", recorded_at: "2026-11-23T20:00:00.000Z" });
    expect(cap?.recorded_at).toBe("2026-11-23T20:00:00.000Z");
  });
});

describe("creation without a proposal", () => {
  test("unknown id, malformed id and expired pending file -> exit 1, nothing written", async () => {
    const v = makeVault();
    const id = proposalOf((await log(v, SPARRING)).stdout);
    const before = vaultState(v);

    const unknown = await v.exo(["confirm", "01KA0000000000000000000000"]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain("no pending proposal 01KA0000000000000000000000");

    for (const bad of ["../../config", "sport.sparring", "01ka"]) {
      const r = await v.exo(["confirm", bad]);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("is not a proposal id");
    }
    const none = await v.exo(["confirm"]);
    expect(none.code).toBe(1);
    expect(vaultState(v)).toEqual(before);
    expect(pendingFiles(v)).toEqual([`${id}.json`]);

    // 25 h later the proposal has expired: rejected, and the file is deleted.
    const late = await v.exo(["confirm", id], { env: { EXO_NOW: "2026-11-24T11:00:00.000Z" } });
    expect(late.code).toBe(1);
    expect(late.stderr).toContain(`proposal ${id} expired at 2026-11-24T10:00:00.000Z`);
    expect(vaultState(v)).toEqual(before);
    expect(pendingFiles(v)).toEqual([]);
    expect(v.exists("Metrics/sport.sparring.md")).toBe(false);
    expect(v.exists(REGISTRY)).toBe(false);
  });

  test("a confirm in a clone without a writer id: exit 2, pending file kept", async () => {
    const v = makeVault();
    const id = proposalOf((await log(v, SPARRING)).stdout);
    v.git(["config", "--local", "--unset", "exo.writer"]);
    const before = vaultState(v);
    const r = await v.exo(["confirm", id]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("git config --local exo.writer");
    expect(vaultState(v)).toEqual(before);
    expect(pendingFiles(v)).toEqual([`${id}.json`]);
  });

  test("expired pending files are deleted whenever the directory is touched", async () => {
    const v = makeVault();
    const old = proposalOf((await log(v, SPARRING)).stdout);
    const later = { EXO_NOW: "2026-11-25T10:00:00.000Z" };
    const r = await log(v, { text: "kickboxing 30", dedupe: "tg:42:2002", events: [{ name: "kickboxing", value: 30, unit: "min", suggest: { metric: "sport.kickboxing" } }] }, [], later);
    const fresh = proposalOf(r.stdout);
    expect(fresh).not.toBe(old);
    expect(pendingFiles(v)).toEqual([`${fresh}.json`]);
  });

  test("a stale proposal (registry changed meanwhile) is rejected and nothing is written", async () => {
    const v = makeVault();
    const id = proposalOf((await log(v, SPARRING)).stdout);
    // Someone else creates the metric by hand before the user confirms.
    v.write("Metrics/sport.sparring.md", "---\ntitle: \"Sparring\"\ntype: metric\nmetric: sport.sparring\nvalue_type: duration\nunit: min\nagg: sum\naliases: [spar]\n---\n");
    v.git(["add", "-A"]);
    v.git(["commit", "-q", "-m", "by hand"]);
    const before = vaultState(v);
    const r = await v.exo(["confirm", id]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(`proposal ${id} can no longer be applied`);
    expect(r.stderr).toContain("Nothing written");
    expect(vaultState(v)).toEqual(before);
  });
});

describe("pending redelivery", () => {
  test("the same message twice returns the same proposal; a corrected resend replaces it", async () => {
    const v = makeVault();
    const a = proposalOf((await log(v, SPARRING)).stdout);
    const b = proposalOf((await log(v, SPARRING)).stdout);
    expect(b).toBe(a);
    expect(pendingFiles(v)).toEqual([`${a}.json`]);
    const corrected = { ...SPARRING, events: [{ name: "sparring", value: 45, unit: "min", suggest: { metric: "sport.sparring" } }] };
    const c = proposalOf((await log(v, corrected)).stdout);
    expect(c).not.toBe(a);
    expect(pendingFiles(v)).toEqual([`${c}.json`]);
    expect((await v.exo(["confirm", a])).code).toBe(1);
    expect((await v.exo(["confirm", c])).code).toBe(0);
    expect(v.lines(EVENTS).find((l) => l.kind === "event")?.value).toBe(45);
  });
});

describe("entities and aliases need no confirmation", () => {
  test("an unknown exercise under gym.set is unresolved (never a metric); with create it is created in the same write as its sets", async () => {
    const v = makeVault();
    const batch = { text: "Cable Fly 3x12 20kg", events: [set("Cable Fly", 12, 20), set("Cable Fly", 12, 20), set("Cable Fly", 10, 20)] };
    const r = await log(v, batch);
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Nothing logged: 1 name does not resolve.");
    expect(r.stdout).toContain('1. exercise "Cable Fly" (gym.set, events 1, 2, 3): no exact or close match. Candidates:');
    expect(r.stdout).not.toContain("Create metric");
    expect(pendingFiles(v)).toEqual([]);
    batch.events[2] = { ...set("Cable Fly", 10, 20), create: true, suggest: { tags: ["chest"] } } as (typeof batch.events)[number];
    const c = await log(v, batch);
    expect(c.code).toBe(0);
    // "Cable Fly" folds like the canonical name, so it is not stored as an alias.
    expect(c.stdout).toContain('Created exercise "cable fly" under gym.set\n');
    const cap = v.lines(EVENTS)[0]?.id;
    const reg = v.lines(REGISTRY);
    expect(reg.map((x) => x.kind)).toEqual(["entity", "created"]);
    expect(reg[0]).toMatchObject({ metric: "gym.set", entity_kind: "exercise", name: "cable fly", tags: ["chest"], aliases: [], capture: cap });
    expect(reg[1]).toMatchObject({ what: "entity", metric: "gym.set", entity_kind: "exercise", name: "cable fly", capture: cap });
    expect(reg[1]).not.toHaveProperty("proposal");
    expect(v.exists("Metrics/gym.cable-fly.md")).toBe(false);
    const evs = v.lines(EVENTS).filter((l) => l.kind === "event");
    expect(evs.map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["cable fly", "cable fly", "cable fly"]);
    expect(evs.map((e) => (e.attrs as Record<string, unknown>).set_index)).toEqual([1, 2, 3]);
    expect(pendingFiles(v)).toEqual([]);
  });

  test('close match: "bech press" is unresolved; the batch sent again with same_as learns the alias; the name then resolves at once', async () => {
    const v = makeVault();
    seedEntities(v, [{ name: "bench press" }]);
    const r = await log(v, { text: "bech press 10x60, 8x70", events: [set("bech press", 10, 60), set("bech press", 8, 70)] });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('1. exercise "bech press" (gym.set, events 1, 2): no exact match, similar names exist. Candidates:\n   - "bench press"');
    expect(r.stdout).not.toContain("2. ");
    expect(pendingFiles(v)).toEqual([]);
    const c = await log(v, { text: "bech press 10x60, 8x70", events: [{ ...set("bech press", 10, 60), same_as: "bench press" }, set("bech press", 8, 70)] });
    expect(c.code).toBe(0);
    expect(c.stdout).toContain('Learned: "bech press" = "bench press" (gym.set exercise)');
    const cap = v.lines(EVENTS)[0]?.id;
    expect(v.lines(REGISTRY)).toEqual([
      { kind: "alias", id: expect.any(String), recorded_at: "2026-11-23T10:00:00.000Z", src: "mac", alias: "bech press", metric: "gym.set", entity_kind: "exercise", name: "bench press", capture: cap },
    ]);
    expect(v.lines(EVENTS).filter((l) => l.kind === "event").map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["bench press", "bench press"]);
    const again = await log(v, { text: "bech press 6x80", events: [set("bech press", 6, 80)] });
    expect(again.code).toBe(0);
    expect(again.stdout).toContain("bench press: 6×80 kg");
    expect(v.lines(EVENTS).filter((l) => l.kind === "event").map((e) => (e.attrs as Record<string, unknown>).set_index)).toEqual([1, 2, 3]);
  });

  test("same_as: the alias is written with the events; same_as naming nothing is an error and writes nothing", async () => {
    const v = makeVault();
    seedEntities(v, [{ name: "dumbbell bench press" }]);
    const r = await log(v, { text: "dumbbell press 16x56", events: [{ ...set("dumbbell press", 16, 56), same_as: "dumbbell bench press" }] });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('Learned: "dumbbell press" = "dumbbell bench press" (gym.set exercise)');
    expect(v.lines(REGISTRY)).toEqual([expect.objectContaining({ kind: "alias", alias: "dumbbell press", name: "dumbbell bench press", capture: v.lines(EVENTS)[0]?.id })]);
    expect((await log(v, { text: "dumbbell press 8x68", events: [set("dumbbell press", 8, 68)] })).stdout).toStartWith("Logged 1 event");

    const before = vaultState(v);
    const bad = await log(v, { text: "bench press", events: [{ ...set("bench press", 5, 80), same_as: "barbell bench press" }] });
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('event 1: same_as "barbell bench press" does not name an existing exercise of gym.set; closest: "dumbbell bench press"');
    expect(vaultState(v)).toEqual(before);
  });
});
