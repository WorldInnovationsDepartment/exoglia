// Second-round failure paths of the write pipeline: what an interrupted or rejected write leaves
// on disk is noticed and taken along by later runs, and a batch is logged exactly once however
// `exo log` resends and `exo confirm` retries are mixed.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildCapture, buildEvent, createUlidFactory } from "@exoglia/core";
import { cleanupTemps, write } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);
setDefaultTimeout(90_000);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";
const REGISTRY = "Metrics/registry/mac.jsonl";
const AFTER_CRASH = { EXO_LOCK_STALE_SECONDS: "0" };

const gitDirOf = (v: TestVault) => v.git(["rev-parse", "--absolute-git-dir"]);
const pendingFiles = (v: TestVault): string[] => {
  const d = join(gitDirOf(v), "exo", "pending");
  return existsSync(d) ? readdirSync(d).filter((f) => !f.endsWith(".done.json")).sort() : []; // live proposals (not the records of completed ones)
};
const proposalOf = (stdout: string) => /proposal (\w{26})/.exec(stdout)?.[1] ?? "";
const log = (v: TestVault, batch: unknown, env?: Record<string, string>) => v.exo(["log"], { stdin: JSON.stringify(batch), ...(env ? { env } : {}) });
const headFiles = (v: TestVault) => v.git(["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean).sort();
const metricsStatus = (v: TestVault) => v.git(["status", "--porcelain", "--untracked-files=all", "--", "Metrics"]);
const idAt = (iso: string) => createUlidFactory({ now: () => Date.parse(iso) })();

/** Every record of every event file / of every registry file. */
function allLines(v: TestVault, dir: "events" | "registry"): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (rel: string) => {
    const abs = join(v.root, rel);
    if (!existsSync(abs)) return;
    for (const name of readdirSync(abs).sort()) {
      const p = `${rel}/${name}`;
      if (name.endsWith(".jsonl")) out.push(...v.lines(p));
      else if (!name.includes(".")) walk(p);
    }
  };
  walk(`Metrics/${dir}`);
  return out;
}

// ---------------------------------------------------------------------------------------------
// 1. A batch is logged exactly once, whatever mix of log resends and confirm retries

const BATCH = {
  text: "zercher squat 5x100; sparring 40 min",
  events: [
    // A new exercise (created by the hint in the same write) and a new metric (to be confirmed).
    { metric: "gym.set", attrs: { exercise: "zercher squat", reps: 5, kg: 100 }, create: true },
    { name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring", value_type: "duration", unit: "min", agg: "sum" } },
  ],
};

describe("a resend between a crashed confirm and its retry", () => {
  for (const dedupe of [undefined, "tg:1:1"]) {
    for (const point of ["notes", "registry", "events"] as const) {
      test(`${dedupe === undefined ? "without" : "with"} dedupe, confirm killed after ${point}: logged exactly once, everything committed`, async () => {
        const v = makeVault();
        const batch = dedupe === undefined ? BATCH : { ...BATCH, dedupe };
        const first = await log(v, batch);
        const id = proposalOf(first.stdout);
        expect(id).not.toBe("");

        const crashed = await v.exo(["confirm", id], { env: { EXO_TEST_FAIL_AFTER: point } });
        expect(crashed.code).not.toBe(0);

        const resend = await log(v, batch, AFTER_CRASH);
        expect(resend.stderr).toBe("");
        expect(resend.code).toBe(0);

        // The interrupted confirm marked the proposal in progress: the resend completes it with
        // confirm's own routine (same capture, same time), and a later confirm (a redelivered
        // "yes") says it was already applied.
        expect(resend.stdout).toStartWith("Logged 2 events");
        const retry = await v.exo(["confirm", id], { env: AFTER_CRASH });
        expect(retry.stderr).toBe("");
        expect(retry.code).toBe(0);
        expect(retry.stdout).toMatch(/^Already logged: all 2 entries of this message( \(dedupe tg:1:1\))? are in the log \(capture \w{26}\)\. Nothing written\.\n$/);

        const ev = allLines(v, "events");
        const captures = ev.filter((l) => l.kind === "capture");
        const events = ev.filter((l) => l.kind === "event");
        expect(captures).toHaveLength(1);
        expect(events.map((e) => e.metric).sort()).toEqual(["gym.set", "sport.sparring"]);
        expect(events.every((e) => e.capture === captures[0]!.id)).toBe(true);
        const reg = allLines(v, "registry");
        expect(reg.map((r) => r.kind).sort()).toEqual(["created", "created", "entity"]);
        expect(reg.every((r) => r.capture === captures[0]!.id)).toBe(true);
        expect(v.exists("Metrics/sport.sparring.md")).toBe(true);
        expect(metricsStatus(v)).toBe("");
        expect(pendingFiles(v)).toEqual([]);
        const check = await v.exo(["check"]);
        expect(check.stderr).toBe("");
        expect(check.code).toBe(0);
        // A further resend is harmless.
        const again = await log(v, batch);
        expect(again.code).toBe(0);
        if (dedupe !== undefined) {
          expect(again.stdout).toStartWith("Already logged");
          expect(allLines(v, "events").filter((l) => l.kind === "event")).toHaveLength(2);
        }
      });
    }
  }

  test("confirm finds every event already in the log under another capture: commits the leftovers, exit 0, already logged", async () => {
    const v = makeVault();
    const batch = { text: "sparring 40 min", dedupe: "tg:7:7", events: [BATCH.events[1]] };
    const id = proposalOf((await log(v, batch)).stdout);
    const crashed = await v.exo(["confirm", id], { env: { EXO_TEST_FAIL_AFTER: "registry" } });
    expect(crashed.code).not.toBe(0);
    // The other clone logged the same message (it learned the metric by hand) and pushed it.
    const capId = idAt("2026-11-23T09:59:00.000Z");
    const cap = buildCapture({ id: capId, recorded_at: "2026-11-23T09:59:00.000Z", src: "hermes", text: batch.text, dedupe_key: "tg:7:7" });
    const ev = buildEvent({
      id: idAt("2026-11-23T09:59:00.001Z"),
      ts: "2026-11-23T09:59:00.000Z",
      tz: "Europe/Kyiv",
      recorded_at: "2026-11-23T09:59:00.000Z",
      metric: "sport.sparring",
      value: 40,
      attrs: {},
      src: "hermes",
      capture: capId,
      dedupe_key: "tg:7:7:1",
    });
    if (!cap.ok || !ev.ok) throw new Error("records");
    v.write("Metrics/events/2026-11/hermes.jsonl", `${JSON.stringify(cap.value)}\n${JSON.stringify(ev.value)}\n`);
    v.git(["add", "Metrics/events/2026-11/hermes.jsonl"]);
    v.git(["commit", "-qm", "hermes"]);

    const r = await v.exo(["confirm", id], { env: AFTER_CRASH });
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(`Already logged: the entry of this message (dedupe tg:7:7) is in the log (capture ${capId}). Nothing written.\n`);
    expect(pendingFiles(v)).toEqual([]);
    expect(metricsStatus(v)).toBe("");
    expect(headFiles(v)).toEqual(["Metrics/registry/mac.jsonl", "Metrics/sport.sparring.md"]);
    expect(allLines(v, "events").filter((l) => l.kind === "event")).toHaveLength(1);
    expect((await v.exo(["check"])).code).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. Lines left uncommitted are committed by the next write, whatever file it writes

const BOXING = { text: "boxing 30 min", events: [{ name: "boxing", value: 30, unit: "min" }] };

describe("leftovers from a rejected commit go into the next commit", () => {
  test("audit reproduction: November lines left by a held index.lock are committed with the December log", async () => {
    const v = makeVault();
    const lock = join(gitDirOf(v), "index.lock");
    writeFileSync(lock, "");
    const r = await log(v, BOXING, { EXO_INDEX_LOCK_TIMEOUT: "1", EXO_NOW: "2026-11-30T21:00:00Z" });
    rmSync(lock, { force: true });
    expect(r.code).toBe(0);
    expect(r.stdout).toEndWith("Stored locally; push pending (commit-rejected).\n");
    expect(r.stderr).toContain("they will go into a later commit");
    expect(metricsStatus(v)).toBe("?? Metrics/events/2026-11/mac.jsonl");

    const dec1 = await log(v, BOXING, { EXO_NOW: "2026-12-01T10:00:00Z" });
    expect(dec1.stderr).toBe("");
    expect(dec1.code).toBe(0);
    expect(headFiles(v)).toEqual([EVENTS, "Metrics/events/2026-12/mac.jsonl"]);
    expect(metricsStatus(v)).toBe("");
    const dec2 = await log(v, BOXING, { EXO_NOW: "2026-12-02T10:00:00Z" });
    expect(dec2.code).toBe(0);
    expect(headFiles(v)).toEqual(["Metrics/events/2026-12/mac.jsonl"]);
    expect(metricsStatus(v)).toBe("");
    expect((await v.exo(["check"])).code).toBe(0);
  });

  test("the registry file and note left by a confirm whose commit was rejected are committed by the next exo log", async () => {
    const v = makeVault();
    const id = proposalOf((await log(v, { text: "sparring 40 min", events: [BATCH.events[1]] })).stdout);
    const hook = join(gitDirOf(v), "hooks", "pre-commit");
    write(hook, "#!/bin/sh\necho 'hook says no' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    const c = await v.exo(["confirm", id]);
    expect(c.stdout).toEndWith("(commit-rejected).\n");
    rmSync(hook);

    const r = await log(v, BOXING);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(headFiles(v)).toEqual([EVENTS, REGISTRY, "Metrics/sport.sparring.md"]);
    expect(metricsStatus(v)).toBe("");
    // The proposal is finished by its next confirm: nothing left to append or commit.
    const again = await v.exo(["confirm", id]);
    expect(again.code).toBe(0);
    expect(again.stdout).toEndWith("Nothing to commit.\n");
    expect(pendingFiles(v)).toEqual([]);
    expect(allLines(v, "events").filter((l) => l.kind === "event")).toHaveLength(2);
  });

  test("a conflict copy lying around is never committed", async () => {
    const v = makeVault();
    v.write("Metrics/events/2026-11/mac 2.jsonl", '{"kind":"junk"}\n');
    v.write("Metrics/registry/mac 2.jsonl", '{"kind":"junk"}\n');
    const r = await log(v, BOXING);
    expect(r.code).toBe(0);
    expect(headFiles(v)).toEqual([EVENTS]);
    expect(metricsStatus(v)).toBe('?? "Metrics/events/2026-11/mac 2.jsonl"\n?? "Metrics/registry/mac 2.jsonl"');
  });

  test("a write with nothing new (duplicate log, nothing to import) still commits leftovers", async () => {
    const v = makeVault();
    const batch = { ...BOXING, dedupe: "tg:2:2" };
    expect((await log(v, batch)).code).toBe(0);
    const lock = join(gitDirOf(v), "index.lock");
    writeFileSync(lock, "");
    const r = await log(v, { ...BOXING, dedupe: "tg:3:3" }, { EXO_INDEX_LOCK_TIMEOUT: "1" });
    rmSync(lock, { force: true });
    expect(r.stdout).toEndWith("(commit-rejected).\n");
    expect(metricsStatus(v)).toBe("M Metrics/events/2026-11/mac.jsonl"); // (trimmed " M")
    const dup = await log(v, batch);
    expect(dup.stdout).toStartWith("Already logged");
    expect(metricsStatus(v)).toBe("");
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Which untracked notes go into exo's commit

describe("untracked notes taken along", () => {
  test("audit reproduction: a copy and a draft of a tracked metric are not committed", async () => {
    const v = makeVault();
    v.write("Metrics/sport.boxing 1.md", v.read("Metrics/sport.boxing.md"));
    v.write("Metrics/my-draft.md", "---\ntype: metric\nmetric: sport.boxing\nvalue_type: duration\nunit: min\nagg: max\n---\n");
    const r = await log(v, BOXING);
    expect(r.code).toBe(0);
    expect(headFiles(v)).toEqual([EVENTS]);
    expect(v.git(["status", "--porcelain", "--untracked-files=all"])).toBe('?? Metrics/my-draft.md\n?? "Metrics/sport.boxing 1.md"');
  });

  test("a hand-made note named <metric>.md logged to for the first time is committed with the events", async () => {
    const v = makeVault();
    const note = "Metrics/habit.meditate.md";
    v.write(note, '---\ntitle: "Meditation"\ntype: metric\nmetric: habit.meditate\nvalue_type: duration\nunit: min\nagg: sum\naliases: [meditation]\n---\n');
    const r = await log(v, { text: "meditation 10 min", events: [{ name: "meditation", value: 10, unit: "min" }] });
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(headFiles(v)).toEqual([EVENTS, note]);
  });

  test("a note under another name that defines the metric is not taken along", async () => {
    const v = makeVault();
    v.write("Metrics/Meditation.md", '---\ntitle: "Meditation"\ntype: metric\nmetric: habit.meditate\nvalue_type: duration\nunit: min\nagg: sum\naliases: [meditation]\n---\n');
    const r = await log(v, { text: "meditation 10 min", events: [{ name: "meditation", value: 10, unit: "min" }] });
    expect(r.code).toBe(0);
    expect(headFiles(v)).toEqual([EVENTS]);
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Clock skew between clones

function seedRegistry(v: TestVault, file: string, records: unknown[]): void {
  v.write(file, `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);
  v.git(["add", "-A"]);
  v.git(["commit", "-qm", "seed registry"]);
}

describe("clock skew: a learned answer takes effect at once", () => {
  test("audit reproduction: an alias removed on a clone ten minutes ahead is learned again at 10:03", async () => {
    const v = makeVault({ now: "2026-11-23T10:03:00.000Z" });
    const ent = (name: string, i: number) => ({
      kind: "entity",
      id: `01KA${String(i).padStart(22, "0")}`,
      recorded_at: "2026-11-01T00:00:00.000Z",
      src: "hermes",
      metric: "gym.set",
      entity_kind: "exercise",
      name,
      tags: [],
      aliases: [],
    });
    seedRegistry(v, "Metrics/registry/hermes.jsonl", [
      ent("overhead press", 1),
      ent("bench press", 2),
      { kind: "alias", id: idAt("2026-11-23T10:10:00.000Z"), recorded_at: "2026-11-23T10:10:00.000Z", src: "hermes", alias: "press", metric: "gym.set", entity_kind: "exercise", name: "overhead press" },
      { kind: "alias-removed", id: idAt("2026-11-23T10:10:00.001Z"), recorded_at: "2026-11-23T10:10:00.001Z", src: "hermes", alias: "press", metric: "gym.set", entity_kind: "exercise", name: "overhead press" },
    ]);
    const batch = { text: "press 5x40", events: [{ metric: "gym.set", attrs: { exercise: "press", reps: 5, kg: 40 }, same_as: "overhead press" }] };
    // The hint is applied by exo log itself, in the same write as the event.
    const c = await log(v, batch);
    expect(c.stderr).toBe("");
    expect(c.code).toBe(0);
    expect(c.stdout).toContain('Learned: "press" = "overhead press" (gym.set exercise)');
    const alias = v.lines(REGISTRY).find((r) => r.kind === "alias")!;
    expect(alias.id as string > idAt("2026-11-23T10:10:00.001Z")).toBe(true);
    // The answer holds from now on.
    const next = await log(v, { text: "press 5x45", events: [{ metric: "gym.set", attrs: { exercise: "press", reps: 5, kg: 45 } }] });
    expect(next.stdout).toStartWith("Logged 1 event");
    expect(v.lines(EVENTS).filter((l) => l.kind === "event").map((e) => (e.attrs as Record<string, unknown>).exercise)).toEqual(["overhead press", "overhead press"]);
  });

  test("an import does not re-declare an entity that is already declared (also on a clone whose clock is behind)", async () => {
    const v = makeVault({ now: "2026-11-23T10:03:00.000Z" });
    seedRegistry(v, "Metrics/registry/hermes.jsonl", [
      { kind: "entity", id: idAt("2026-11-23T10:10:00.000Z"), recorded_at: "2026-11-23T10:10:00.000Z", src: "hermes", metric: "gym.set", entity_kind: "exercise", name: "bench press", tags: ["legs"], aliases: [] },
    ]);
    const r = await v.exo(["--json", "import", "wetware", join(import.meta.dir, "fixtures", "wetware-export.json")]);
    expect(r.code).toBe(0);
    expect((r.json as { entities: { already_declared: string[] } }).entities.already_declared).toContain("bench press");
    expect(v.lines("Metrics/registry/import-wetware.jsonl").filter((l) => l.name === "bench press")).toEqual([]);
    const ents = await v.exo(["--json", "entities", "--metric", "gym.set"]);
    const bench = (ents.json as { entities: { name: string; tags: string[] }[] }).entities.find((e) => e.name === "bench press");
    expect(bench?.tags).toEqual(["legs"]);
  });

  test("same_as contradicting an earlier answer says how to withdraw it (alias rm, or undo the capture)", async () => {
    const v = makeVault();
    seedRegistry(v, "Metrics/registry/seed.jsonl", [
      { kind: "entity", id: "01KA0000000000000000000001", recorded_at: "2026-11-01T00:00:00.000Z", src: "seed", metric: "gym.set", entity_kind: "exercise", name: "overhead press", tags: [], aliases: [] },
      { kind: "entity", id: "01KA0000000000000000000002", recorded_at: "2026-11-01T00:00:00.000Z", src: "seed", metric: "gym.set", entity_kind: "exercise", name: "bench press", tags: [], aliases: [] },
    ]);
    const c = await v.exo(["--json", "log"], { stdin: JSON.stringify({ text: "press 5x40", events: [{ metric: "gym.set", attrs: { exercise: "press", reps: 5, kg: 40 }, same_as: "overhead press" }] }) });
    const capture = (c.json as { capture: string }).capture;
    const r = await log(v, { text: "press 5x40", events: [{ metric: "gym.set", attrs: { exercise: "press", reps: 5, kg: 40 }, same_as: "bench press" }] });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('same_as "bench press" contradicts the event, which already resolves to "overhead press"');
    expect(r.stderr).toContain(`capture ${capture}`);
    expect(r.stderr).toContain(`exo undo ${capture}`);
    expect(r.stderr).toContain('exo alias rm gym.set "press"');
  });
});

// ---------------------------------------------------------------------------------------------
// 5. Smaller items

describe("refusals and errors", () => {
  test("a new metric note whose path .gitignore ignores: refused before writing, naming the rule", async () => {
    const v = makeVault();
    v.write(".gitignore", "Metrics/sport.s*.md\n");
    v.git(["add", ".gitignore"]);
    v.git(["commit", "-qm", "ignore"]);
    const id = proposalOf((await log(v, { text: "sparring 40 min", events: [BATCH.events[1]] })).stdout);
    const r = await v.exo(["confirm", id]);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(
      'exo: the metric note Metrics/sport.sparring.md is ignored by git (pattern "Metrics/sport.s*.md" in .gitignore:1), so exo could never commit it. Nothing written. Change that rule, or add the line "!Metrics/sport.sparring.md" after it, then run the command again\n',
    );
    expect(v.exists("Metrics/sport.sparring.md")).toBe(false);
    expect(v.exists(REGISTRY)).toBe(false);
    expect(v.exists(EVENTS)).toBe(false);
    expect(pendingFiles(v)).toEqual([`${id}.json`]);
    v.write(".gitignore", "Metrics/sport.s*.md\n!Metrics/sport.sparring.md\n");
    const again = await v.exo(["confirm", id]);
    expect(again.code).toBe(0);
    expect(headFiles(v)).toEqual([EVENTS, REGISTRY, "Metrics/sport.sparring.md"]);
  });

  test("a file-system error while writing: one line, exit 2, environment error, nothing committed", async () => {
    const v = makeVault();
    const dir = join(v.root, "Metrics/events/2026-11");
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o555);
    const head = v.git(["rev-parse", "HEAD"]);
    let r;
    try {
      r = await log(v, BOXING);
      const j = await v.exo(["--json", "log"], { stdin: JSON.stringify(BOXING) });
      expect(j.json).toMatchObject({ status: "error", error: "environment", code: "write-failed" });
    } finally {
      chmodSync(dir, 0o755);
    }
    expect(r.code).toBe(2);
    expect(r.stderr).not.toContain("internal error");
    expect(r.stderr.trim().split("\n")).toHaveLength(1);
    expect(r.stderr).toStartWith("exo: could not write Metrics/events/2026-11/mac.jsonl (EACCES");
    expect(r.stderr).toContain("Nothing was committed");
    expect(v.git(["rev-parse", "HEAD"])).toBe(head);
  });
});

describe("a new name that only looks like an existing one", () => {
  const seed = (v: TestVault) =>
    seedRegistry(v, "Metrics/registry/seed.jsonl", [
      { kind: "entity", id: "01KA0000000000000000000001", recorded_at: "2026-11-01T00:00:00.000Z", src: "seed", metric: "gym.set", entity_kind: "exercise", name: "biceps curl", tags: [], aliases: [] },
    ]);

  for (const name of ["bicеps curl", "biceps-curl", "biceps curl.", "BICEPS  CURL!"]) {
    test(`create: ${JSON.stringify(name)} is refused, naming "biceps curl"`, async () => {
      const v = makeVault();
      seed(v);
      const r = await log(v, { text: name, events: [{ metric: "gym.set", attrs: { exercise: name, reps: 10 }, create: true }] });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain('looks like the existing exercise "biceps curl" but is not the same name');
      expect(r.stderr).toContain('"same_as": "biceps curl"');
      expect(r.stderr).toContain("visibly different name");
      expect(pendingFiles(v)).toEqual([]);
    });
  }

  test("a name that differs by real letters is created as usual", async () => {
    const v = makeVault();
    seed(v);
    const r = await log(v, { text: "triceps curl", events: [{ metric: "gym.set", attrs: { exercise: "triceps curl", reps: 10 }, create: true }] });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('Created exercise "triceps curl" under gym.set');
  });

  test("a metric name that only looks like an existing metric is refused", async () => {
    const v = makeVault();
    const r = await log(v, { text: "b0xing", events: [{ name: "bоxing", value: 30, unit: "min", create: true }] });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('"b\u043exing" looks like "Boxing" (metric sport.boxing) but is not the same name');
  });
});
