// `exo log` end to end: the real CLI as a child process against a throwaway vault.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { realNotes } from "../../core/test/helpers/metric-notes.ts";
import { cleanupTemps, configure, git, gitOut, makeFixture, MAIN_TS, remoteHead, spawnHelper, waitFor, write } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";

// ---------------------------------------------------------------------------------------------
// Helpers

function walk(dir: string, root: string, out: Record<string, string>): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (relative(root, p) === ".git") continue;
    if (statSync(p).isDirectory()) walk(p, root, out);
    else out[relative(root, p)] = readFileSync(p, "latin1");
  }
}

/** Every file of the working tree, git status, HEAD and the pending directory. */
function snapshot(v: TestVault): Record<string, unknown> {
  const files: Record<string, string> = {};
  walk(v.root, v.root, files);
  const gitDir = v.git(["rev-parse", "--absolute-git-dir"]);
  const pending: Record<string, string> = {};
  walk(join(gitDir, "exo"), join(gitDir, "exo"), pending);
  return {
    files,
    pending,
    status: v.git(["status", "--porcelain", "--untracked-files=all"]),
    head: v.git(["rev-parse", "HEAD"]),
    lock: existsSync(join(gitDir, "exo.lock.d")),
  };
}

let seq = 0;
/** Seeds `Metrics/registry/seed.jsonl` with entities of gym.set and commits it. */
function seedEntities(v: TestVault, entities: { name: string; aliases?: string[] }[]): void {
  const lines = entities.map((e) =>
    JSON.stringify({
      kind: "entity",
      id: `01KA${String(++seq).padStart(22, "0")}`,
      recorded_at: "2026-11-01T00:00:00.000Z",
      src: "seed",
      metric: "gym.set",
      entity_kind: "exercise",
      name: e.name,
      tags: [],
      aliases: e.aliases ?? [],
    }),
  );
  v.write("Metrics/registry/seed.jsonl", `${lines.join("\n")}\n`);
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", "seed entities"]);
}

const set = (exercise: string, reps: number, kg?: number | null) => ({
  metric: "gym.set",
  attrs: { exercise, reps, ...(kg === undefined ? {} : { kg }) },
});

const log = (v: TestVault, batch: unknown, args: string[] = [], env?: Record<string, string | undefined>) =>
  v.exo(["log", ...args], { stdin: typeof batch === "string" ? batch : JSON.stringify(batch), ...(env ? { env } : {}) });

const commits = (v: TestVault) => Number(v.git(["rev-list", "--count", "HEAD"]));
const events = (v: TestVault) => v.lines(EVENTS).filter((l) => l.kind === "event");

const README_BATCH = {
  text: "dumbbell press 16x56, 8x68; boxing yesterday 90 min",
  dedupe: "tg:42:1001",
  tz: "Europe/Kyiv",
  events: [
    { metric: "gym.set", attrs: { exercise: "dumbbell press", reps: 16, kg: 56 } },
    { metric: "gym.set", attrs: { exercise: "dumbbell press", reps: 8, kg: 68 } },
    { name: "boxing", value: 90, unit: "min", at: "2026-11-18" },
  ],
};

// ---------------------------------------------------------------------------------------------

describe("exo log: validation (nothing written)", () => {
  test("invalid batch: 15 sets with one negative rep count -> exit 1, names set 7 and 1..1000, no file changed", async () => {
    const v = makeVault();
    seedEntities(v, [{ name: "bench press" }]);
    const before = snapshot(v);
    const sets = Array.from({ length: 15 }, (_, i) => set("bench press", i === 6 ? -2 : 10, 60));
    const r = await log(v, { text: "15 sets", events: sets });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("event 7: attrs.reps -2 is outside the allowed range 1..1000");
    expect(r.stdout).toBe("");
    expect(snapshot(v)).toEqual(before);
  });

  test("a set with 1,000 kg is rejected with the allowed range; nothing appended", async () => {
    const v = makeVault();
    seedEntities(v, [{ name: "squat" }]);
    const before = snapshot(v);
    const r = await log(v, { text: "squat 1000", events: [set("squat", 3, 100), set("squat", 1, 1000)] });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("event 2: attrs.kg 1000 is outside the allowed range 0 < kg ≤ 500");
    expect(snapshot(v)).toEqual(before);
  });

  test("every problem is listed, shape errors and value errors together", async () => {
    const v = makeVault();
    const r = await log(v, { text: "x", events: [{ name: "boxing", value: 5000 }, { metric: "sport.boxing", value: 1, colour: "red" }] }, ["--json"]);
    expect(r.code).toBe(1);
    const j = r.json as { status: string; errors: { event: number; field: string; code: string; message: string }[] };
    expect(j.status).toBe("error");
    expect(j.errors.map((e) => [e.event, e.field, e.code])).toEqual([
      [1, "value", "out-of-range"],
      [2, "colour", "unknown-field"],
    ]);
  });

  const cases: [string, string, RegExp][] = [
    ["unknown batch field", JSON.stringify({ text: "x", events: [{ metric: "sport.boxing", value: 1 }], metric: "sport.sparring" }), /unknown batch field "metric"/],
    ["missing text", JSON.stringify({ events: [{ metric: "sport.boxing", value: 1 }] }), /"text" is required/],
    ["empty events", JSON.stringify({ text: "x", events: [] }), /"events" must not be empty/],
    ["both metric and name", JSON.stringify({ text: "x", events: [{ metric: "sport.boxing", name: "boxing", value: 1 }] }), /event 1: give either "metric" or "name", not both/],
    ["neither metric nor name", JSON.stringify({ text: "x", events: [{ value: 1 }] }), /event 1: "metric" \(a metric id\) or "name" \(free-form\) is required/],
    ["invalid tz", JSON.stringify({ text: "x", tz: "Europe/Atlantis", events: [{ metric: "sport.boxing", value: 1 }] }), /"tz" must be an IANA time zone/],
    ["invalid JSON on stdin", '{"text": "x", events: }', /not valid JSON/],
    ["empty stdin", "", /not valid JSON: stdin is empty/],
  ];
  for (const [name, stdin, re] of cases)
    test(`${name} -> error with a specific message`, async () => {
      const v = makeVault();
      const before = snapshot(v);
      const r = await log(v, stdin);
      expect(r.code).toBe(1);
      expect(r.stderr).toMatch(re);
      expect(snapshot(v)).toEqual(before);
      const j = await log(v, stdin, ["--json"]);
      expect(j.code).toBe(1);
      expect((j.json as { status: string }).status).toBe("error");
    });

  test("a clone without a writer id: exit 2 with the instruction, nothing written (also for --dry-run)", async () => {
    const v = makeVault({ writer: null });
    const before = snapshot(v);
    for (const args of [[], ["--dry-run"]]) {
      const r = await log(v, { text: "boxing", events: [{ name: "boxing", value: 60 }] }, args);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("git config --local exo.writer");
    }
    expect(snapshot(v)).toEqual(before);
  });

  test("no flag or batch field can create a metric directly (a new metric is always confirmed)", async () => {
    const v = makeVault();
    const before = snapshot(v);
    expect((await log(v, { text: "x", events: [{ metric: "sport.sparring", value: 40 }] }, ["--create"])).code).toBe(1);
    expect((await log(v, { text: "x", events: [{ metric: "sport.sparring", value: 40 }] }, ["--confirm"])).code).toBe(1);
    for (const extra of [{ create: true }, { confirm: true }, { proposal: "01KA0000000000000000000000" }]) {
      const r = await log(v, { text: "x", events: [{ metric: "sport.sparring", value: 40, unit: "min" }], ...extra });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("unknown batch field");
    }
    for (const extra of [{ declare: { metric: "sport.sparring" } }]) {
      const r = await log(v, { text: "x", events: [{ metric: "sport.sparring", value: 40, unit: "min", ...extra }] });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("event 1: unknown field");
    }
    // For a metric, the event field `create` only makes a creation PROPOSAL, still to be confirmed.
    const c = await log(v, { text: "x", events: [{ metric: "sport.sparring", value: 40, unit: "min", create: true }] }, ["--dry-run"]);
    expect(c.code).toBe(0);
    expect(c.stdout).toStartWith("Dry run: nothing was stored and nothing was parked.\nConfirmation would be needed:\n1. Create metric sport.sparring");
    expect(snapshot(v)).toEqual(before);
  });
});

describe("exo log: values, names and time", () => {
  test("1.5 h of boxing is stored as 90; 90 min is stored as 90", async () => {
    const v = makeVault();
    const r = await log(v, { text: "boxing 1.5 h and another 90 min", events: [{ metric: "sport.boxing", value: 1.5, unit: "h" }, { name: "boxing", value: 90, unit: "min" }] });
    expect(r.code).toBe(0);
    expect(events(v).map((e) => [e.metric, e.value])).toEqual([
      ["sport.boxing", 90],
      ["sport.boxing", 90],
    ]);
  });

  test('"Boxing" as name resolves to sport.boxing without asking', async () => {
    const v = makeVault();
    const r = await log(v, { text: "Boxing 60", events: [{ name: "Boxing", value: 60 }] });
    expect(r.code).toBe(0);
    expect(r.stdout).toStartWith("Logged 1 event · capture ");
    expect(events(v)[0]?.metric).toBe("sport.boxing");
  });

  test("backfill: at 2026-10-31 logged on 2026-11-23 is in events/2026-11 with date 2026-10-31", async () => {
    const v = makeVault();
    const r = await log(v, { text: "boxing on October 31", events: [{ metric: "sport.boxing", value: 60, at: "2026-10-31" }] });
    expect(r.code).toBe(0);
    expect(v.exists("Metrics/events/2026-10/mac.jsonl")).toBe(false);
    expect(events(v)[0]).toMatchObject({ date: "2026-10-31", ts: "2026-10-31T10:00:00.000Z", tz: "Europe/Kyiv" });
  });

  test("date-only at is 12:00 local; local date-time is read in the batch tz; 00:30 Kyiv lands on that day", async () => {
    const v = makeVault();
    expect((await log(v, { text: "a", events: [{ metric: "sport.boxing", value: 1, at: "2026-11-20" }] })).code).toBe(0);
    expect((await log(v, { text: "b", tz: "America/New_York", events: [{ metric: "sport.boxing", value: 2, at: "2026-11-20T18:00" }] })).code).toBe(0);
    expect((await log(v, { text: "c", events: [{ metric: "sport.boxing", value: 3, at: "2026-11-20T00:30" }] })).code).toBe(0);
    const byValue = Object.fromEntries(events(v).map((e) => [e.value as number, e]));
    expect(byValue[1]).toMatchObject({ ts: "2026-11-20T10:00:00.000Z", date: "2026-11-20", tz: "Europe/Kyiv" });
    expect(byValue[2]).toMatchObject({ ts: "2026-11-20T23:00:00.000Z", date: "2026-11-20", tz: "America/New_York" });
    expect(byValue[3]).toMatchObject({ ts: "2026-11-19T22:30:00.000Z", date: "2026-11-20", tz: "Europe/Kyiv" });
  });
});

describe("exo log: writes", () => {
  test("dictated gym session: one capture with the verbatim text, 15 events carrying its id, one append, one commit of one file", async () => {
    const v = makeVault();
    seedEntities(v, [{ name: "dumbbell bench press", aliases: ["dumbbell press"] }, { name: "squat", aliases: ["squat"] }, { name: "pull-up", aliases: ["pull-ups"] }, { name: "deadlift" }]);
    const text = "Dumbbell press 4 sets, squat 4 of 5, pull-ups 4 times 10, deadlift 3 of 3";
    const evs = [
      ...[16, 12, 10, 8].map((reps, i) => set("dumbbell press", reps, 50 + i * 4)),
      ...[5, 5, 5, 5].map((reps) => set("squat", reps, 100)),
      ...[10, 10, 10, 10].map((reps) => set("pull-ups", reps, null)),
      ...[3, 3, 3].map((reps) => set("deadlift", reps, 140)),
    ];
    expect(evs).toHaveLength(15);
    const c0 = commits(v);
    const r = await log(v, { text, events: evs });
    expect(r.code).toBe(0);
    const lines = v.lines(EVENTS);
    expect(lines).toHaveLength(16);
    const caps = lines.filter((l) => l.kind === "capture");
    expect(caps).toHaveLength(1);
    expect(caps[0]?.text).toBe(text);
    expect(lines[0]?.kind).toBe("capture");
    expect(lines.slice(1).every((l) => l.kind === "event" && l.capture === caps[0]?.id)).toBe(true);
    expect(commits(v)).toBe(c0 + 1);
    expect(v.git(["show", "--name-only", "--format=%s", "HEAD"]).split("\n").filter(Boolean)).toEqual([
      `metrics: log 15 gym.set (capture ${caps[0]?.id})`,
      EVENTS,
    ]);
    expect(v.git(["status", "--porcelain"])).toBe("");
    expect(r.stdout).toBe(
      [
        `Logged 15 events · capture ${caps[0]?.id}`,
        "gym.set · 2026-11-23",
        "  dumbbell bench press: 16×50 kg, 12×54 kg, 10×58 kg, 8×62 kg",
        "  squat: 5×100 kg, 5×100 kg, 5×100 kg, 5×100 kg",
        "  pull-up: 10×BW, 10×BW, 10×BW, 10×BW",
        "  deadlift: 3×140 kg, 3×140 kg, 3×140 kg",
        `Undo: exo undo ${caps[0]?.id}`,
        "Stored locally; push pending (no-sync).",
        "",
      ].join("\n"),
    );
  });

  test("identical sets get different ids; set_index 1,2,3 continues across batches; one session per day", async () => {
    const v = makeVault();
    seedEntities(v, [{ name: "bench press" }, { name: "squat" }]);
    expect((await log(v, { text: "a", events: [set("bench press", 10, 60), set("bench press", 10, 60), set("squat", 5, 100)] })).code).toBe(0);
    expect((await log(v, { text: "b", events: [set("bench press", 8, 70), set("squat", 5, 100)] })).code).toBe(0);
    expect((await log(v, { text: "c", events: [{ ...set("bench press", 5, 80), at: "2026-11-22T19:00" }] })).code).toBe(0);
    const ev = events(v);
    expect(new Set(ev.map((e) => e.id)).size).toBe(6);
    expect(ev.map((e) => [(e.attrs as Record<string, unknown>).exercise, (e.attrs as Record<string, unknown>).set_index, e.date])).toEqual([
      ["bench press", 1, "2026-11-23"],
      ["bench press", 2, "2026-11-23"],
      ["squat", 1, "2026-11-23"],
      ["bench press", 3, "2026-11-23"],
      ["squat", 2, "2026-11-23"],
      ["bench press", 1, "2026-11-22"],
    ]);
    const today = new Set(ev.slice(0, 5).map((e) => e.session));
    expect(today.size).toBe(1);
    expect(ev[5]?.session).toBeString();
    expect(today.has(ev[5]?.session)).toBe(false);
  });

  test("Telegram redelivery: the same batch twice -> second says already logged, appends nothing, exit 0", async () => {
    const v = makeVault();
    const b = { text: "boxing 90 min", dedupe: "tg:42:7", events: [{ name: "boxing", value: 90, unit: "min" }] };
    expect((await log(v, b)).code).toBe(0);
    const bytes = v.read(EVENTS);
    const before = snapshot(v);
    const r = await log(v, b);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("Already logged: the entry of this message (dedupe tg:42:7) is in the log. Nothing written.\n");
    expect(v.read(EVENTS)).toBe(bytes);
    expect(snapshot(v)).toEqual(before);
    const j = await log(v, b, ["--json"]);
    expect(j.json).toEqual({ status: "duplicate", message: "Already logged: the entry of this message (dedupe tg:42:7) is in the log. Nothing written." });
  });

  test("partial redelivery: first two events already logged -> only the third is appended", async () => {
    const v = makeVault();
    const first = { text: "boxing 30, 40", dedupe: "tg:42:8", events: [{ metric: "sport.boxing", value: 30 }, { metric: "sport.boxing", value: 40 }] };
    expect((await log(v, first)).code).toBe(0);
    const n0 = v.lines(EVENTS).length;
    const again = { ...first, text: "boxing 30, 40, 50", events: [...first.events, { metric: "sport.boxing", value: 50 }] };
    const r = await log(v, again);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Logged 1 event · capture ");
    expect(r.stdout).toContain("Skipped 2 events already logged.");
    const lines = v.lines(EVENTS);
    expect(lines).toHaveLength(n0 + 2); // a capture and one event
    expect(lines.slice(n0).map((l) => [l.kind, l.value, l.dedupe_key])).toEqual([
      ["capture", undefined, "tg:42:8"],
      ["event", 50, "tg:42:8:3"],
    ]);
  });

  test("the same message while another process holds the lock waits, then succeeds", async () => {
    const v = makeVault();
    const gitDir = v.git(["rev-parse", "--absolute-git-dir"]);
    const holder = spawnHelper("worker.ts", ["hold", JSON.stringify({ gitDir, holdMs: 1200 })]);
    await waitFor(() => existsSync(join(gitDir, "exo.lock.d", "owner")));
    const t0 = Date.now();
    const r = await log(v, { text: "boxing 60", events: [{ name: "boxing", value: 60 }] });
    const waited = Date.now() - t0;
    expect(await holder.exited).toBe(0);
    expect(r.code).toBe(0);
    expect(waited).toBeGreaterThan(500);
    expect(events(v)).toHaveLength(1);
  });

  test("exact text of the README example batch, and its --json", async () => {
    const v = makeVault({ now: "2026-11-19T16:50:02.000Z" });
    seedEntities(v, [{ name: "dumbbell bench press", aliases: ["dumbbell press"] }]);
    const r = await log(v, README_BATCH);
    expect(r.code).toBe(0);
    const cap = v.lines(EVENTS)[0]?.id as string;
    expect(r.stdout).toBe(
      [
        `Logged 3 events · capture ${cap}`,
        "gym.set · 2026-11-19",
        "  dumbbell bench press: 16×56 kg, 8×68 kg",
        "sport.boxing · 2026-11-18",
        "  90 min",
        `Undo: exo undo ${cap}`,
        "Stored locally; push pending (no-sync).",
        "",
      ].join("\n"),
    );
    const ev = events(v);
    expect(ev[0]).toMatchObject({ metric: "gym.set", attrs: { exercise: "dumbbell bench press", set_index: 1, reps: 16, kg: 56 }, dedupe_key: "tg:42:1001:1", capture: cap });
    expect(ev[2]).toMatchObject({ metric: "sport.boxing", value: 90, attrs: {}, date: "2026-11-18", dedupe_key: "tg:42:1001:3" });
    expect(ev[2]?.session).toBeUndefined();

    const v2 = makeVault({ now: "2026-11-19T16:50:02.000Z" });
    seedEntities(v2, [{ name: "dumbbell bench press", aliases: ["dumbbell press"] }]);
    const j = await log(v2, README_BATCH, ["--json"]);
    expect(j.code).toBe(0);
    const o = j.json as Record<string, unknown>;
    const lines = v2.lines(EVENTS);
    expect(o).toEqual({
      status: "logged",
      capture: lines[0]?.id,
      events: lines.slice(1).map((l) => ({ id: l.id, metric: l.metric, date: l.date, ts: l.ts, ...(l.value === undefined ? {} : { value: l.value }), attrs: l.attrs })),
      skipped_duplicates: 0,
      learned: [],
      created: [],
      forgotten: [],
      summary: expect.stringContaining("Undo: exo undo "),
      sync: { pushed: false, reason: "no-sync", detail: expect.any(String) },
    });
    expect(Object.keys(o)).toEqual(["status", "capture", "events", "skipped_duplicates", "learned", "created", "forgotten", "summary", "sync"]);
  });
});

describe("exo log --dry-run", () => {
  test("working tree, git status and pending directory are identical; output shows what would be stored", async () => {
    const v = makeVault({ now: "2026-11-19T16:50:02.000Z" });
    seedEntities(v, [{ name: "dumbbell bench press", aliases: ["dumbbell press"] }]);
    const before = snapshot(v);
    const r = await log(v, README_BATCH, ["--dry-run"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(
      [
        "Dry run: nothing was stored.",
        "Would log 3 events",
        "gym.set · 2026-11-19",
        "  dumbbell bench press: 16×56 kg, 8×68 kg",
        "sport.boxing · 2026-11-18",
        "  90 min",
        "",
      ].join("\n"),
    );
    expect(snapshot(v)).toEqual(before);
    const j = await log(v, README_BATCH, ["--dry-run", "--json"]);
    const o = j.json as { status: string; capture: null; events: { id: null; metric: string }[]; skipped_duplicates: number; summary: string };
    expect(o.status).toBe("dry_run");
    expect(o.capture).toBeNull();
    expect(o.events.map((e) => [e.id, e.metric])).toEqual([
      [null, "gym.set"],
      [null, "gym.set"],
      [null, "sport.boxing"],
    ]);
    expect(Object.keys(o)).toEqual(["status", "capture", "events", "skipped_duplicates", "learned", "created", "forgotten", "summary"]);
    expect(snapshot(v)).toEqual(before);
  });

  test("a batch that needs confirmation prints the questions and parks nothing", async () => {
    const v = makeVault();
    const before = snapshot(v);
    const b = { text: "sparring 40 min", events: [{ name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring", title: "Sparring" } }] };
    const r = await log(v, b, ["--dry-run"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(
      [
        "Dry run: nothing was stored and nothing was parked.",
        "Confirmation would be needed:",
        '1. Create metric sport.sparring: duration in min, sum, alias "sparring"',
        "Run without --dry-run to park the batch and get a proposal id.",
        "",
      ].join("\n"),
    );
    const j = await log(v, b, ["--dry-run", "--json"]);
    expect(j.json).toMatchObject({ status: "pending", proposal: null, expires_at: null, dry_run: true, decisions: [{ kind: "create_metric", metric: "sport.sparring" }] });
    expect(snapshot(v)).toEqual(before);
  });

  test("dry run of an invalid batch is an error, exit 1", async () => {
    const v = makeVault();
    const r = await log(v, { text: "x", events: [{ metric: "sport.boxing", value: -1 }] }, ["--dry-run"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("event 1: value -1 min is outside the allowed range 0 < min ≤ 1440");
  });
});

describe("exo log: pending", () => {
  test("pending text and --json (only a new metric asks); a parked batch writes no registry record or note", async () => {
    const v = makeVault();
    seedEntities(v, [{ name: "bench press" }]);
    const before = snapshot(v);
    const b = {
      text: "bech press 10x60, sparring 40 min",
      events: [{ ...set("bech press", 10, 60), same_as: "bench press" }, { name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring" } }],
    };
    const r = await log(v, b);
    expect(r.code).toBe(0);
    const id = /proposal (\w{26})/.exec(r.stdout)?.[1] ?? "";
    expect(r.stdout).toBe(
      [
        `Nothing logged yet. Confirmation needed (proposal ${id}, valid 24 h):`,
        '1. Create metric sport.sparring: duration in min, sum, alias "sparring"',
        `Ask the user once. If they agree: exo confirm ${id}`,
        'If they say it is an existing metric, resend the batch with "same_as": "<metric id>" on its events.',
        "",
      ].join("\n"),
    );
    const after = snapshot(v) as { files: unknown; status: unknown; head: unknown; pending: Record<string, string> };
    const b4 = before as typeof after;
    expect(after.files).toEqual(b4.files);
    expect(after.status).toEqual(b4.status);
    expect(after.head).toEqual(b4.head);
    expect(Object.keys(after.pending)).toEqual([`pending/${id}.json`]);
    const file = JSON.parse(after.pending[`pending/${id}.json`] ?? "{}");
    expect(file).toMatchObject({ proposal: id, created_at: "2026-11-23T10:00:00.000Z", expires_at: "2026-11-24T10:00:00.000Z", writer: "mac", tz: "Europe/Kyiv" });
    expect(v.exists("Metrics/registry/mac.jsonl")).toBe(false);
    expect(v.exists("Metrics/sport.sparring.md")).toBe(false);

    const v2 = makeVault();
    seedEntities(v2, [{ name: "bench press" }]);
    const j = await log(v2, b, ["--json"]);
    const o = j.json as Record<string, unknown>;
    expect(Object.keys(o)).toEqual(["status", "proposal", "expires_at", "decisions", "message"]);
    expect(o).toMatchObject({
      status: "pending",
      proposal: expect.stringMatching(/^[0-9A-Z]{26}$/),
      expires_at: "2026-11-24T10:00:00.000Z",
      decisions: [{ kind: "create_metric", events: [2], metric: "sport.sparring", name: "sparring", question: 'Create metric sport.sparring: duration in min, sum, alias "sparring"' }],
      message: expect.stringContaining("Nothing logged yet."),
    });
  });
});

describe("exo log with a real remote", () => {
  test("after exo log the commit is on the remote and the last line is Synced.", async () => {
    const fx = makeFixture();
    for (const n of realNotes()) write(join(fx.a, n.path), n.text);
    write(
      join(fx.a, "Metrics/registry/seed.jsonl"),
      `${JSON.stringify({ kind: "entity", id: "01KA0000000000000000000099", recorded_at: "2026-11-01T00:00:00.000Z", src: "seed", metric: "gym.set", entity_kind: "exercise", name: "dumbbell bench press", tags: [], aliases: ["dumbbell press"] })}\n`,
    );
    git(fx.a, ["add", "-A"]);
    git(fx.a, ["commit", "-q", "-m", "notes"]);
    git(fx.a, ["push", "-q"]);
    configure(fx.a, "alice");
    git(fx.a, ["config", "--local", "exo.writer", "mac"]);
    git(fx.a, ["config", "--local", "exo.tz", "Europe/Kyiv"]);
    const p = Bun.spawn(["bun", MAIN_TS, "--vault", fx.a, "log"], {
      env: { ...process.env, EXO_NOW: "2026-11-19T16:50:02.000Z" },
      stdin: new TextEncoder().encode(JSON.stringify(README_BATCH)),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    const cap = JSON.parse(readFileSync(join(fx.a, EVENTS), "utf8").split("\n")[0] ?? "{}").id as string;
    expect(stdout).toBe(
      [
        `Logged 3 events · capture ${cap}`,
        "gym.set · 2026-11-19",
        "  dumbbell bench press: 16×56 kg, 8×68 kg",
        "sport.boxing · 2026-11-18",
        "  90 min",
        `Undo: exo undo ${cap}`,
        "Synced.",
        "",
      ].join("\n"),
    );
    expect(remoteHead(fx)).toBe(gitOut(fx.a, ["rev-parse", "HEAD"]));
    expect(gitOut(fx.a, ["log", "-1", "--format=%s"])).toBe(`metrics: log 2 gym.set, 1 sport.boxing (capture ${cap})`);
  });
});

describe("exo log: standard input must be valid UTF-8", () => {
  test("bytes \\xff\\xfe: error outcome (exit 1) saying so, nothing written", async () => {
    const v = makeVault();
    const before = snapshot(v);
    const run = async (args: string[]) => {
      const p = Bun.spawn(["bun", MAIN_TS, "--vault", v.root, ...args, "log"], {
        env: { ...process.env, EXO_NOW: "2026-11-23T10:00:00.000Z", EXO_NO_SYNC: "1" },
        stdin: new Uint8Array([0x7b, 0x22, 0x74, 0x65, 0x78, 0x74, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0x22, 0x7d]), // {"text":"\xff\xfe"}
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      return { stdout, stderr, code };
    };
    const r = await run([]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("standard input is not valid UTF-8");
    const j = await run(["--json"]);
    expect(j.code).toBe(1);
    expect(JSON.parse(j.stdout)).toMatchObject({ status: "error", errors: [{ code: "invalid-utf8" }] });
    expect(snapshot(v)).toEqual(before);
  });
});
