import { afterAll, expect, test } from "bun:test";
import { cleanupTemps } from "./helpers/repo.ts";
import { cap, del, ev, seedEvents, snapshot, supersede } from "./helpers/seed.ts";
import { makeVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const WEEKLY = "select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week order by week";

function boxingVault() {
  const v = makeVault();
  seedEvents(v, [
    ev({ metric: "sport.boxing", date: "2026-11-02", value: 60 }),
    ev({ metric: "sport.boxing", date: "2026-11-04", value: 30 }),
    ev({ metric: "sport.boxing", date: "2026-11-10", value: 90 }),
    ev({ metric: "sport.boxing", date: "2026-11-23", value: 45 }),
    ev({ metric: "sport.basketball", date: "2026-11-23", value: 500 }),
  ]);
  return v;
}

test("weekly boxing minutes over three ISO weeks, as a markdown table", async () => {
  const v = boxingVault();
  const r = await v.exo(["query", WEEKLY]);
  expect(r.code).toBe(0);
  expect(r.stdout).toBe("| week | minutes |\n| --- | --- |\n| 2026-W45 | 90 |\n| 2026-W46 | 90 |\n| 2026-W48 | 45 |\n");
  expect(r.stderr).toBe("");
});

test("weekly boxing minutes as --json", async () => {
  const v = boxingVault();
  const r = await v.exo(["--json", "query", WEEKLY]);
  expect(r.code).toBe(0);
  expect(r.json).toEqual({
    status: "ok",
    columns: ["week", "minutes"],
    rows: [
      { week: "2026-W45", minutes: 90 },
      { week: "2026-W46", minutes: 90 },
      { week: "2026-W48", minutes: 45 },
    ],
    truncated: false,
  });
});

test("an event dated 2026-12-31 shows week 2026-W53", async () => {
  const v = makeVault();
  seedEvents(v, [ev({ metric: "sport.boxing", date: "2026-12-31", value: 10 })], { month: "2026-12" });
  const r = await v.exo(["--json", "query", "select date, week, month from events"]);
  expect(r.code).toBe(0);
  expect((r.json as { rows: unknown[] }).rows).toEqual([{ date: "2026-12-31", week: "2026-W53", month: "2026-12" }]);
});

test("same result on a second machine: file layout does not matter", async () => {
  const a = boxingVault();
  const b = makeVault({ writer: "other" });
  // Same records, split over different writer files and months.
  const recs = [
    ev({ metric: "sport.boxing", date: "2026-11-02", value: 60, id: "01KAM8X0000000000000000100", src: "mac" }),
    ev({ metric: "sport.boxing", date: "2026-11-04", value: 30, id: "01KAM8X0000000000000000101", src: "other" }),
  ];
  seedEvents(a, [recs[0]!]);
  seedEvents(a, [recs[1]!], { writer: "other", month: "2026-12" });
  seedEvents(b, [recs[1]!], { writer: "other" });
  seedEvents(b, [recs[0]!], { month: "2026-10" });
  const q = "select id, ts, value from events where id like '01KAM8X00000000000000001%' order by ts, id";
  expect((await a.exo(["--json", "query", q])).stdout).toBe((await b.exo(["--json", "query", q])).stdout);
});

const WRITES: [string, string][] = [
  ["insert", "insert into events(id) values ('x')"],
  ["update", "update events set value = 1"],
  ["delete", "delete from events"],
  ["drop", "drop view events"],
  ["attach", "attach database 'evil.db' as evil"],
  ["pragma", "pragma query_only = off"],
  ["two statements", "select 1; select 2"],
  ["write after a select", "select 1; drop view events"],
];

for (const [name, sql] of WRITES) {
  test(`write statement rejected: ${name}`, async () => {
    const v = boxingVault();
    const before = snapshot(v);
    const r = await v.exo(["query", sql]);
    expect(r.code).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/^exo: .+/);
    const j = await v.exo(["--json", "query", sql]);
    expect(j.code).toBe(1);
    const o = j.json as { status: string; code: string; message: string };
    expect(o.status).toBe("error");
    expect(typeof o.code).toBe("string");
    expect(o.message.length).toBeGreaterThan(0);
    expect(snapshot(v)).toBe(before);
    expect(v.exists("evil.db")).toBe(false);
  });
}

test("a SQL syntax error exits 1 with SQLite's message", async () => {
  const v = boxingVault();
  const r = await v.exo(["query", "select from events where"]);
  expect(r.code).toBe(1);
  expect(r.stdout).toBe("");
  expect(r.stderr).toContain('near "from": syntax error');
  const j = await v.exo(["--json", "query", "selec 1"]);
  expect(j.code).toBe(1);
  expect((j.json as { status: string }).status).toBe("error");
});

test("--limit truncates and says so", async () => {
  const v = boxingVault();
  const r = await v.exo(["query", "select date from events order by ts, id", "--limit", "2"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("(showing the first 2 rows; more exist)");
  expect(r.stdout.match(/^\| 2026/gm)).toHaveLength(2);
  const j = await v.exo(["--json", "query", "select date from events", "--limit=2"]);
  expect((j.json as { truncated: boolean; rows: unknown[] }).truncated).toBe(true);
  expect((j.json as { rows: unknown[] }).rows).toHaveLength(2);
  const exact = await v.exo(["--json", "query", "select date from events", "--limit", "5"]);
  expect((exact.json as { truncated: boolean }).truncated).toBe(false);
});

test("an invalid --limit is a usage error", async () => {
  const v = boxingVault();
  for (const bad of ["0", "-1", "abc", "1.5", "", "1e3"]) {
    const r = await v.exo(["query", "select 1", "--limit", bad]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("--limit must be a positive integer");
    expect(r.stdout).toBe("");
  }
  const missing = await v.exo(["query", "select 1", "--limit"]);
  expect(missing.code).toBe(1);
  const j = await v.exo(["--json", "query", "select 1", "--limit", "0"]);
  expect(j.code).toBe(1);
  expect((j.json as { status: string }).status).toBe("error");
});

test("missing SQL, extra arguments and unknown flags are usage errors", async () => {
  const v = boxingVault();
  const none = await v.exo(["query"]);
  expect(none.code).toBe(1);
  expect(none.stderr).toContain("one argument");
  const two = await v.exo(["query", "select 1", "select 2"]);
  expect(two.code).toBe(1);
  expect(two.stderr).toContain("exactly one argument");
  const flag = await v.exo(["query", "select 1", "--frobnicate"]);
  expect(flag.code).toBe(1);
  expect(flag.stderr).toContain("--frobnicate");
});

test("--help prints usage and exits 0", async () => {
  const v = boxingVault();
  const r = await v.exo(["query", "--help"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("Usage: exo query");
});

test("attrs->>'$.kg' and a Cyrillic exercise name come through intact", async () => {
  const v = makeVault();
  seedEvents(v, [
    ev({ metric: "gym.set", date: "2026-11-23", attrs: { exercise: "cable pull vertical", reps: 10, kg: 56.5 } }),
    ev({ metric: "gym.set", date: "2026-11-23", ts: "2026-11-23T11:00:00.000Z", attrs: { exercise: "press | dumbbell", reps: 8 } }),
  ]);
  const r = await v.exo(["query", "select attrs->>'$.exercise' as exercise, attrs->>'$.kg' as kg from events order by ts"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toBe("| exercise | kg |\n| --- | --- |\n| cable pull vertical | 56.5 |\n| press \\| dumbbell |  |\n");
  const j = await v.exo(["--json", "query", "select attrs->>'$.exercise' as e, attrs->>'$.kg' as kg from events order by ts"]);
  expect((j.json as { rows: unknown[] }).rows).toEqual([
    { e: "cable pull vertical", kg: 56.5 },
    { e: "press | dumbbell", kg: null },
  ]);
});

test("a torn line is skipped and reported; the other rows still answer", async () => {
  const v = makeVault();
  const good = ev({ metric: "sport.boxing", date: "2026-11-23", value: 40 });
  const good2 = ev({ metric: "sport.boxing", date: "2026-11-24", value: 50 });
  const { serializeRecords } = await import("@exoglia/core");
  v.write(
    "Metrics/events/2026-11/mac.jsonl",
    serializeRecords([good]) + '{"kind":"event","id":"01KAM8X00000000000000000ZZ","ts":"2026-11-2\n' + serializeRecords([good2]),
  );
  for (const args of [["query", "select value from events order by ts"], ["--json", "query", "select value from events order by ts"]]) {
    const r = await v.exo(args);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("Metrics/events/2026-11/mac.jsonl:2");
    expect(r.stderr).toContain("exo check");
    expect(r.stderr.trim().split("\n")).toHaveLength(1);
    if (args[0] === "--json") expect((r.json as { rows: unknown[] }).rows).toEqual([{ value: 40 }, { value: 50 }]);
    else expect(r.stdout).toBe("| value |\n| --- |\n| 40 |\n| 50 |\n");
  }
});

test("corrected and deleted events: query sees the corrected value and not the deleted event", async () => {
  const v = makeVault();
  const a = ev({ metric: "sport.boxing", date: "2026-11-23", value: 60 });
  const b = ev({ metric: "sport.boxing", date: "2026-11-23", ts: "2026-11-23T11:00:00.000Z", value: 30 });
  const c = ev({ metric: "sport.boxing", date: "2026-11-23", ts: "2026-11-23T12:00:00.000Z", value: 20 });
  seedEvents(v, [cap("x"), a, b, c, supersede(ev({ metric: "sport.boxing", date: "2026-11-23", value: 75, id: a.id })), del(b.id)]);
  const r = await v.exo(["--json", "query", "select id, value from events order by ts"]);
  expect((r.json as { rows: unknown[] }).rows).toEqual([
    { id: a.id, value: 75 },
    { id: c.id, value: 20 },
  ]);
  const caps = await v.exo(["--json", "query", "select count(*) as n from captures"]);
  expect((caps.json as { rows: unknown[] }).rows).toEqual([{ n: 1 }]);
});

test("the five views and the metrics and goals views are queryable", async () => {
  const v = makeVault();
  const r = await v.exo(["--json", "query", "select metric, period, target from goals order by target desc, metric"]);
  expect((r.json as { rows: unknown[] }).rows).toEqual([
    { metric: "sport.boxing", period: "week", target: 210 },
    { metric: "sport.basketball", period: "week", target: 90 },
  ]);
});

test("query works in a clone with no writer id and writes nothing", async () => {
  const v = makeVault({ writer: null });
  seedEvents(v, [ev({ metric: "sport.boxing", date: "2026-11-23", value: 40 })], { writer: "someone" });
  const before = snapshot(v);
  const r = await v.exo(["query", "select count(*) as n from events"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("| 1 |");
  expect(snapshot(v)).toBe(before);
});
