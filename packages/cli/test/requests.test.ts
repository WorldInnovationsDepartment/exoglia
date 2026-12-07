// Round 3 of the write path: a parked proposal is completed by `exo log` only while an
// `exo confirm` of it is in progress (the same sentence dictated again is a new entry), a
// completed proposal answers a repeated confirm, the leftover sweep takes only what an exo write
// left behind, and a new name may not mix alphabets inside one word.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildCapture, buildEvent, createUlidFactory } from "@exoglia/core";
import { cleanupTemps, MAIN_TS } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);
setDefaultTimeout(90_000);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";
const gitDirOf = (v: TestVault) => v.git(["rev-parse", "--absolute-git-dir"]);
const pendingDir = (v: TestVault) => join(gitDirOf(v), "exo", "pending");
const live = (v: TestVault): string[] => (existsSync(pendingDir(v)) ? readdirSync(pendingDir(v)).filter((f) => !f.endsWith(".done.json")).sort() : []);
const proposalOf = (stdout: string) => /proposal (\w{26})/.exec(stdout)?.[1] ?? "";
const at = (iso: string) => ({ EXO_NOW: iso });
const log = (v: TestVault, batch: unknown, env: Record<string, string> = {}) => v.exo(["log"], { stdin: JSON.stringify(batch), env });
const events = (v: TestVault) => v.lines(EVENTS).filter((l) => l.kind === "event");
const headFiles = (v: TestVault) => v.git(["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean).sort();

const SPARRING = { text: "sparring 40 min", events: [{ name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring" } }] };
const ZERCHER = { text: "zercher 5x60", events: [{ metric: "gym.set", attrs: { exercise: "zercher", reps: 5, kg: 60 } }] };

// ---------------------------------------------------------------------------------------------
// T1

describe("the same sentence dictated again is a new entry", () => {
  test("audit reproduction 1: a declined proposal and the same batch next morning: stored at the time of the second dictation", async () => {
    const v = makeVault();
    const p1 = proposalOf((await log(v, SPARRING, at("2026-11-22T19:00:00Z"))).stdout);
    expect(p1).not.toBe("");
    const second = await log(v, SPARRING, at("2026-11-23T06:30:00Z"));
    const p2 = proposalOf(second.stdout);
    expect(p2).not.toBe("");
    expect(p2).not.toBe(p1);
    expect(live(v)).toEqual([`${p2}.json`]);
    const pending = JSON.parse(readFileSync(join(pendingDir(v), `${p2}.json`), "utf8")) as { event_now: string; capture: string };
    expect(pending.event_now).toBe("2026-11-23T06:30:00.000Z");
    const c = await v.exo(["confirm", p2], { env: at("2026-11-23T06:31:00Z") });
    expect(c.code).toBe(0);
    expect(events(v)).toHaveLength(1);
    expect(events(v)[0]).toMatchObject({ ts: "2026-11-23T06:30:00.000Z", date: "2026-11-23", capture: pending.capture });
    // The declined proposal is gone.
    expect((await v.exo(["confirm", p1])).code).toBe(1);
  });

  test("audit reproduction 2: the exercise created through another message, then the unresolved sentence again: logged now", async () => {
    const v = makeVault();
    // An unknown exercise is returned as unresolved; nothing is parked.
    const first = await log(v, ZERCHER, at("2026-11-22T19:00:00Z"));
    expect(first.stdout).toStartWith("Nothing logged: 1 name does not resolve.");
    expect(live(v)).toEqual([]);
    const q = await log(v, { text: "zercher 3x50", events: [{ metric: "gym.set", attrs: { exercise: "zercher", reps: 3, kg: 50 }, create: true }] }, at("2026-11-23T07:00:00Z"));
    expect(q.code).toBe(0);
    const r = await log(v, ZERCHER, at("2026-11-23T08:30:00Z"));
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Logged 1 event");
    const second = events(v).find((e) => (e.attrs as { reps: number }).reps === 5)!;
    expect(second).toMatchObject({ ts: "2026-11-23T08:30:00.000Z", date: "2026-11-23" });
    expect(new Set(events(v).map((e) => e.capture)).size).toBe(2);
    expect(live(v)).toEqual([]);
  });

  test("audit reproduction 3: two identical dictations within 24 h are two entries", async () => {
    const v = makeVault();
    const p1 = proposalOf((await log(v, SPARRING, at("2026-11-23T08:00:00Z"))).stdout);
    expect((await v.exo(["confirm", p1], { env: at("2026-11-23T08:01:00Z") })).code).toBe(0);
    const second = await log(v, SPARRING, at("2026-11-23T09:00:00Z"));
    expect(second.stdout).toStartWith("Logged 1 event");
    expect(events(v).map((e) => e.ts)).toEqual(["2026-11-23T08:00:00.000Z", "2026-11-23T09:00:00.000Z"]);
    expect(new Set(events(v).map((e) => e.capture)).size).toBe(2);
  });

  test("with the same dedupe, an unanswered proposal is returned again (a redelivered message)", async () => {
    const v = makeVault();
    const batch = { ...SPARRING, dedupe: "tg:5:5" };
    const p1 = proposalOf((await log(v, batch, at("2026-11-22T19:00:00Z"))).stdout);
    const p2 = proposalOf((await log(v, batch, at("2026-11-22T19:05:00Z"))).stdout);
    expect(p2).toBe(p1);
  });
});

// ---------------------------------------------------------------------------------------------
// T3

describe("a completed proposal answers a repeated confirm", () => {
  test("until its original expiry; afterwards (and for an id never issued) it is an error", async () => {
    const v = makeVault();
    const p = proposalOf((await log(v, SPARRING)).stdout);
    const c = await v.exo(["--json", "confirm", p]);
    const capture = (c.json as { capture: string }).capture;
    const again = await v.exo(["confirm", p], { env: at("2026-11-24T09:59:00Z") });
    expect(again.code).toBe(0);
    expect(again.stdout).toBe(`Already logged: the entry of this message is in the log (capture ${capture}). Nothing written.\n`);
    expect(events(v)).toHaveLength(1);
    const late = await v.exo(["confirm", p], { env: at("2026-11-24T10:00:01Z") });
    expect(late.code).toBe(1);
    expect(late.stderr).toContain("expired");
    expect(existsSync(join(pendingDir(v), `${p}.done.json`))).toBe(false);
    const never = await v.exo(["confirm", "01KA0000000000000000000009"]);
    expect(never.code).toBe(1);
    expect(never.stderr).toContain("no pending proposal 01KA0000000000000000000009");
  });
});

// ---------------------------------------------------------------------------------------------
// T2

const BOXING = { text: "boxing 30 min", events: [{ name: "boxing", value: 30, unit: "min" }] };
const HERMESA = "Metrics/events/2026-11/relay.jsonl";

function seedRelay(v: TestVault): void {
  const ids = createUlidFactory({ now: () => Date.parse("2026-11-20T10:00:00.000Z") });
  const cap = buildCapture({ id: ids(), recorded_at: "2026-11-20T10:00:00.000Z", src: "relay", text: "boxing 60" });
  if (!cap.ok) throw new Error("capture");
  const ev = buildEvent({ id: ids(), ts: "2026-11-20T10:00:00.000Z", tz: "UTC", recorded_at: "2026-11-20T10:00:00.000Z", metric: "sport.boxing", value: 60, attrs: {}, src: "relay", capture: cap.value.id });
  if (!ev.ok) throw new Error("event");
  v.write(HERMESA, `${JSON.stringify(cap.value)}\n${JSON.stringify(ev.value)}\n`);
  v.git(["add", HERMESA]);
  v.git(["commit", "-qm", "relay"]);
}

describe("the leftover sweep takes only what an exo write left behind", () => {
  for (const hooked of [false, true]) {
    test(`audit reproduction: a hand-edited committed line in another writer's file is never committed by exo (${hooked ? "with" : "without"} the hook)`, async () => {
      const v = makeVault();
      seedRelay(v);
      if (hooked) expect((await v.exo(["hooks", "install"])).code).toBe(0);
      const edited = v.read(HERMESA).replace('"value":60', '"value":600');
      v.write(HERMESA, edited);
      for (const n of [1, 2]) {
        const r = await log(v, BOXING, { EXO_BIN: MAIN_TS });
        expect(r.code).toBe(0);
        expect(r.stdout).toEndWith("Stored locally; push pending (no-sync).\n");
        expect(headFiles(v)).toEqual([EVENTS]);
        expect(r.stderr).toBe(
          `exo: warning: ${HERMESA} was not committed and is left as it is (not staged): a committed line was changed or removed (line 2). ` +
            `Look at it with git diff -- ${HERMESA}; a changed committed line is restored with git checkout -- ${HERMESA}; ` +
            `an invalid uncommitted line is removed by hand (docs/operations.md "When something goes wrong").\n`,
        );
        expect(events(v)).toHaveLength(n);
      }
      expect(v.read(HERMESA)).toBe(edited);
      expect(v.git(["status", "--porcelain", "--", "Metrics"])).toBe(`M ${HERMESA}`);
      expect(v.git(["diff", "--cached", "--name-only"])).toBe("");
    });
  }

  test("a leftover with a torn line in another file does not block a write to this writer's file", async () => {
    const v = makeVault();
    seedRelay(v);
    expect((await v.exo(["hooks", "install"])).code).toBe(0);
    v.write(HERMESA, `${v.read(HERMESA)}{"kind":"event","id":"01KA`);
    const r = await log(v, BOXING, { EXO_BIN: MAIN_TS });
    expect(r.code).toBe(0);
    expect(r.stdout).toEndWith("(no-sync).\n");
    expect(headFiles(v)).toEqual([EVENTS]);
    expect(r.stderr).toContain(`exo: warning: ${HERMESA} was not committed and is left as it is (not staged): an uncommitted line is not valid`);
  });

  test("an invalid uncommitted line in the file this call appends to: the commit is rejected as before", async () => {
    const v = makeVault();
    expect((await v.exo(["hooks", "install"])).code).toBe(0);
    v.write(EVENTS, "not json\n");
    const r = await log(v, BOXING, { EXO_BIN: MAIN_TS });
    expect(r.code).toBe(0);
    expect(r.stdout).toEndWith("Stored locally; push pending (commit-rejected).\n");
    expect(r.stderr).toContain("NOT committed");
  });
});

// ---------------------------------------------------------------------------------------------
// T4

describe("a new name that mixes alphabets inside one word", () => {
  test("audit reproduction: tricеps curl (Cyrillic е) is refused; triceps curl can then be created", async () => {
    const v = makeVault();
    const bad = await log(v, { text: "x", events: [{ metric: "gym.set", attrs: { exercise: "tricеps curl", reps: 10 }, create: true }] });
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain(
      'cannot create exercise "tricеps curl" under gym.set: the word "tricеps" in "tricеps curl" mixes Latin with Cyrillic or Greek letters (the letter "е" is Cyrillic); retype the word in one alphabet',
    );
    const j = await v.exo(["--json", "log"], { stdin: JSON.stringify({ text: "x", events: [{ metric: "gym.set", attrs: { exercise: "tricеps curl", reps: 10 }, create: true }] }) });
    expect((j.json as { errors: { code: string }[] }).errors[0]?.code).toBe("mixed-script-name");
    const good = await log(v, { text: "x", events: [{ metric: "gym.set", attrs: { exercise: "triceps curl", reps: 10 }, create: true }] });
    expect(good.stdout).toContain('Created exercise "triceps curl" under gym.set');
  });

  for (const name of ["cable pull vertical", "dumbbell press", "press dumbbell", "21s curl", "pull-up 2"]) {
    test(`words wholly in one script are fine: ${name}`, async () => {
      const v = makeVault();
      const r = await log(v, { text: "x", events: [{ metric: "gym.set", attrs: { exercise: name, reps: 10 }, create: true }] });
      expect(r.code).toBe(0);
      expect(r.stdout).toContain("Created exercise");
    });
  }

  test("a metric name is checked too", async () => {
    const v = makeVault();
    const r = await log(v, { text: "x", events: [{ name: "sp\u0430rring", value: 3, unit: "min", suggest: { metric: "sport.sparring" } }] });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("mixes Latin with Cyrillic or Greek letters");
  });
});
