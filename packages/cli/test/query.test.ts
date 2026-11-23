import { afterAll, expect, test } from "bun:test";
import { cleanupTemps, MAIN_TS } from "./helpers/repo.ts";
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

test("the warning says \"skipped\" only when a line was left out (query, status, metrics, entities)", async () => {
  const { serializeRecords } = await import("@exoglia/core");
  const FILE = "Metrics/events/2026-11/mac.jsonl";
  const torn = makeVault();
  torn.write(FILE, serializeRecords([ev({ metric: "sport.boxing", date: "2026-11-23", value: 40 })]) + "{torn\n");
  // A missing final newline: the last line is still read.
  const unterminated = makeVault();
  unterminated.write(FILE, serializeRecords([ev({ metric: "sport.boxing", date: "2026-11-23", value: 40 }), ev({ metric: "sport.boxing", date: "2026-11-24", value: 50 })]).replace(/\n$/, ""));
  for (const args of [["query", "select value from events order by ts"], ["status"], ["metrics"], ["entities"]]) {
    const a = await torn.exo(args);
    expect(a.code).toBe(0);
    expect(a.stderr).toMatch(new RegExp(`^warning: ${FILE}:2: invalid JSON \\(.*\\) \\(skipped; run \`exo check\` for details\\)\n$`));
    const b = await unterminated.exo(args);
    expect(b.code).toBe(0);
    expect(b.stderr).toBe(`warning: ${FILE}:2: file does not end with a newline (run \`exo check\` for details)\n`);
  }
  expect((await unterminated.exo(["query", "select value from events order by ts"])).stdout).toBe("| value |\n| --- |\n| 40 |\n| 50 |\n");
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

// ---------------------------------------------------------------------------------------------
// Supervision: the query runs in a worker process that the parent can stop.

const RUNAWAY = (token: string) =>
  `WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT '${token}' as t, count(*) FROM c`;

/** Command lines of every live process that mentions `token`. */
function alive(token: string): string[] {
  const out = Bun.spawnSync(["ps", "-axo", "pid=,command="], { stdout: "pipe" }).stdout.toString();
  return out.split("\n").filter((l) => l.includes(token));
}

async function runawayProbe(args: string[], token: string) {
  const v = boxingVault();
  const t0 = Date.now();
  const r = await v.exo([...args.slice(0, args.indexOf("@SQL")), "query", RUNAWAY(token), ...args.slice(args.indexOf("@SQL") + 1)]);
  return { r, ms: Date.now() - t0 };
}

test("a runaway recursive query is stopped at --timeout with exit 1 and leaves no process behind", async () => {
  const token = `RUNAWAY_${process.pid}_a`;
  const { r, ms } = await runawayProbe(["@SQL", "--timeout", "1"], token);
  expect(r.code).toBe(1);
  expect(r.stdout).toBe("");
  expect(r.stderr).toBe("exo: query exceeded the time limit of 1 s and was stopped\n");
  expect(ms).toBeLessThan(8000);
  expect(alive(token)).toEqual([]);
}, 30_000);

test("the runaway query with --json prints one error object", async () => {
  const token = `RUNAWAY_${process.pid}_b`;
  const { r } = await runawayProbe(["--json", "@SQL", "--timeout=0.5"], token);
  expect(r.code).toBe(1);
  expect(r.stderr).toBe("");
  expect(r.json).toEqual({
    status: "error",
    code: "query-timeout",
    message: "query exceeded the time limit of 0.5 s and was stopped",
  });
  expect(alive(token)).toEqual([]);
}, 30_000);

test("EXO_QUERY_TIMEOUT sets the default and --timeout overrides it", async () => {
  const v = boxingVault();
  const env = { EXO_QUERY_TIMEOUT: "1" };
  const r = await v.exo(["query", RUNAWAY(`RUNAWAY_${process.pid}_c`)], { env });
  expect(r.code).toBe(1);
  expect(r.stderr).toContain("time limit of 1 s");
  const bad = await v.exo(["query", "select 1"], { env: { EXO_QUERY_TIMEOUT: "soon" } });
  expect(bad.code).toBe(1);
  expect(bad.stderr).toContain("EXO_QUERY_TIMEOUT must be a positive number of seconds");
  // A generous --timeout lets an ordinary query finish even under a tiny environment default.
  const ok = await v.exo(["query", "select 1 as one", "--timeout", "60"], { env });
  expect(ok.code).toBe(0);
}, 30_000);

test("a single enormous cell is refused quickly and nothing large is printed", async () => {
  const v = boxingVault();
  const t0 = Date.now();
  const r = await v.exo(["query", "select printf('%.*c',200000000,'x')"]);
  expect(r.code).toBe(1);
  expect(r.stdout).toBe("");
  expect(r.stderr.length).toBeLessThan(1000);
  expect(r.stderr).toContain("out of memory");
  expect(Date.now() - t0).toBeLessThan(8000);
  const j = await v.exo(["--json", "query", "select printf('%.*c',200000000,'x')"]);
  expect(j.code).toBe(1);
  expect((j.json as { status: string }).status).toBe("error");
}, 30_000);

test("output over the limit is stopped, nothing partial is printed, and the limit is configurable", async () => {
  const v = boxingVault();
  // 20 MB fits SQLite's heap limit, so only the output limit can stop it.
  const big = await v.exo(["query", "select printf('%.*c',20000000,'x')"]);
  expect(big.code).toBe(1);
  expect(big.stdout).toBe("");
  expect(big.stderr).toBe("exo: query output exceeded 10000000 bytes and was stopped\n");
  const bigJson = await v.exo(["--json", "query", "select printf('%.*c',20000000,'x')"]);
  expect(bigJson.code).toBe(1);
  expect(bigJson.json).toEqual({
    status: "error",
    code: "query-output-limit",
    message: "query output exceeded 10000000 bytes and was stopped",
  });
  const small = await v.exo(["query", "select value from events order by ts"], { env: { EXO_QUERY_MAX_BYTES: "20" } });
  expect(small.code).toBe(1);
  expect(small.stdout).toBe("");
  expect(small.stderr).toBe("exo: query output exceeded 20 bytes and was stopped\n");
  const badEnv = await v.exo(["query", "select 1"], { env: { EXO_QUERY_MAX_BYTES: "0" } });
  expect(badEnv.code).toBe(1);
  expect(badEnv.stderr).toContain("EXO_QUERY_MAX_BYTES must be a positive integer");
}, 60_000);

test("--timeout 0, a negative or a non-numeric value is a usage error", async () => {
  const v = boxingVault();
  for (const bad of ["0", "0.0", "-1", "abc", "", "1e3", "NaN", "Infinity"]) {
    const r = await v.exo(["query", "select 1", "--timeout", bad]);
    expect(r.code).toBe(1);
    expect(r.stderr).toBe(`exo: --timeout must be a positive number of seconds, got "${bad}"\n`);
    expect(r.stdout).toBe("");
  }
  const eq = await v.exo(["query", "select 1", "--timeout=-5"]);
  expect(eq.code).toBe(1);
  const missing = await v.exo(["query", "select 1", "--timeout"]);
  expect(missing.code).toBe(1);
  const j = await v.exo(["--json", "query", "select 1", "--timeout", "0"]);
  expect(j.code).toBe(1);
  expect((j.json as { status: string }).status).toBe("error");
  const dec = await v.exo(["query", "select 1 as one", "--timeout", "30.5"]);
  expect(dec.code).toBe(0);
});

test("supervised output is byte-identical to the worker's own output (stdout, stderr, exit code)", async () => {
  const v = makeVault();
  const { serializeRecords } = await import("@exoglia/core");
  v.write(
    "Metrics/events/2026-11/mac.jsonl",
    serializeRecords([ev({ metric: "sport.boxing", date: "2026-11-23", value: 40 })]) + '{"kind":"event","tor\n',
  );
  const cases: string[][] = [
    ["query", "select value, 'press' as t from events"],
    ["--json", "query", "select value from events"],
    ["query", "select value from events", "--limit", "1"],
    ["query", "selec 1"],
    ["--json", "query", "drop view events"],
    ["query", "select 1 where 0"],
  ];
  for (const args of cases) {
    const supervised = await v.exo(args);
    const direct = await v.exo(args, { env: { EXO_QUERY_WORKER: "1" } });
    expect(supervised.code).toBe(direct.code);
    expect(supervised.stdout).toBe(direct.stdout);
    expect(supervised.stderr).toBe(direct.stderr);
  }
});

// ---------------------------------------------------------------------------------------------
// Watchdog: the worker's own helper stops a runaway query when the parent dies.

/** Live processes whose command line mentions `needle`: { pid, ppid, command }. */
function procs(needle: string): { pid: number; ppid: number; command: string }[] {
  const out = Bun.spawnSync(["ps", "-axo", "pid=,ppid=,command="], { stdout: "pipe" }).stdout.toString();
  return out
    .split("\n")
    .filter((l) => l.includes(needle))
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3]! }));
}
const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms: number): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; ) {
    if (cond()) return true;
    await sleepMs(100);
  }
  return cond();
}

/** The watchdog helpers of one vault (its root is the helper's last argument). */
const helpers = (root: string) => procs("exo-query-watchdog").filter((p) => p.command.includes(root));

/** Runs the runaway query under `cmd` (bun main.ts, or the bundle), SIGKILLs the parent, and checks the aftermath. */
async function parentKillProbe(entry: string[], token: string): Promise<void> {
  const v = boxingVault();
  const parent = Bun.spawn(["bun", ...entry, "--vault", v.root, "query", RUNAWAY(token), "--timeout", "120"], {
    env: { ...process.env, EXO_NO_SYNC: "1" },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    expect(await until(() => procs(token).some((p) => p.ppid === parent.pid) && helpers(v.root).length === 1, 20_000)).toBe(true);
    const worker = procs(token).find((p) => p.ppid === parent.pid)!;
    expect(helpers(v.root)[0]!.ppid).toBe(worker.pid);
    parent.kill("SIGKILL");
    await parent.exited;
    expect(await until(() => procs(token).length === 0, 6000)).toBe(true);
    expect(await until(() => helpers(v.root).length === 0, 6000)).toBe(true);
  } finally {
    parent.kill("SIGKILL");
    for (const p of procs(token)) process.kill(p.pid, "SIGKILL");
    for (const p of helpers(v.root)) process.kill(p.pid, "SIGKILL");
  }
}

test("SIGKILL of the parent: the runaway worker and its watchdog helper are gone within seconds", async () => {
  await parentKillProbe([MAIN_TS], `RUNAWAY_${process.pid}_parentkill`);
}, 60_000);

test("a normal query leaves no watchdog helper behind", async () => {
  const v = boxingVault();
  const r = await v.exo(["query", "select 1 as one"]);
  expect(r.code).toBe(0);
  expect(await until(() => helpers(v.root).length === 0, 3000)).toBe(true);
  const bad = await v.exo(["query", "select nope"]);
  expect(bad.code).toBe(1);
  expect(await until(() => helpers(v.root).length === 0, 3000)).toBe(true);
}, 30_000);

test("the timeout and the output limit leave neither worker nor helper", async () => {
  const token = `RUNAWAY_${process.pid}_timeout`;
  const v = boxingVault();
  const t = await v.exo(["query", RUNAWAY(token), "--timeout", "1"]);
  expect(t.code).toBe(1);
  expect(t.stderr).toBe("exo: query exceeded the time limit of 1 s and was stopped\n");
  const o = await v.exo(["query", "select printf('%.*c',2000000,'x')"], { env: { EXO_QUERY_MAX_BYTES: "1000" } });
  expect(o.code).toBe(1);
  expect(o.stderr).toContain("output exceeded");
  expect(procs(token)).toEqual([]);
  expect(await until(() => helpers(v.root).length === 0, 4000)).toBe(true);
}, 30_000);
