import { afterAll, expect, test } from "bun:test";
import { cleanupTemps } from "./helpers/repo.ts";
import { cap, del, ev, seedEvents, snapshot, supersede } from "./helpers/seed.ts";
import { makeVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

test("boxing goal 210 with 180 minutes this ISO week: 180 / 210 min, 30 left", async () => {
  const v = makeVault();
  seedEvents(v, [
    ev({ metric: "sport.boxing", date: "2026-11-23", value: 90 }),
    ev({ metric: "sport.boxing", date: "2026-11-25", value: 60 }),
    ev({ metric: "sport.boxing", date: "2026-11-27", value: 30 }),
  ]);
  const r = await v.exo(["status"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("Week 2026-W48 (Nov 23-29)\n");
  expect(r.stdout).toMatch(/sport\.boxing\s+180 \/ 210 min\s+30 left/);
  expect(r.stdout.split("\n")[0]).toBe("Week 2026-W48 (Nov 23-29)");
});

test("the README example, byte for byte", async () => {
  const v = makeVault();
  seedEvents(v, [ev({ metric: "sport.boxing", date: "2026-11-23", value: 90 })]);
  const r = await v.exo(["status"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toBe(
    "Week 2026-W48 (Nov 23-29)\nsport.boxing       90 / 210 min   120 left\nsport.basketball    0 /  90 min    90 left\n",
  );
  expect(r.stderr).toBe("");
});

test("an event from the previous week is not counted", async () => {
  const v = makeVault();
  seedEvents(v, [
    ev({ metric: "sport.boxing", date: "2026-11-22", value: 100 }),
    ev({ metric: "sport.boxing", date: "2026-11-23", value: 20 }),
    ev({ metric: "sport.boxing", date: "2026-11-30", value: 500 }),
  ]);
  const r = await v.exo(["--json", "status"]);
  const boxing = (r.json as { goals: { metric: string; current: number }[] }).goals.find((g) => g.metric === "sport.boxing");
  expect(boxing?.current).toBe(20);
});

test("--period month: month goals only, month label", async () => {
  const v = makeVault();
  seedEvents(v, [ev({ metric: "sport.boxing", date: "2026-11-02", value: 90 })]);
  const r = await v.exo(["status", "--period", "month"]);
  expect(r.code).toBe(0);
  // The six real notes carry no goal_month.
  expect(r.stdout).toBe("Month 2026-11 (Nov 1-30)\nNo goals for this month.\n");
  const j = await v.exo(["--json", "status", "--period=month"]);
  expect(j.json).toMatchObject({ status: "ok", period: "month", label: "2026-11", start: "2026-11-01", end: "2026-11-30", goals: [] });
});

test("--period month with a monthly goal counts the whole month", async () => {
  const v = makeVault();
  const note = v.read("Metrics/sport.boxing.md").replace("goal_week: 210\n", "goal_week: 210\ngoal_month: 900\n");
  v.write("Metrics/sport.boxing.md", note);
  seedEvents(v, [
    ev({ metric: "sport.boxing", date: "2026-11-02", value: 90 }),
    ev({ metric: "sport.boxing", date: "2026-11-23", value: 60 }),
    ev({ metric: "sport.boxing", date: "2026-10-31", value: 999 }),
  ]);
  const r = await v.exo(["status", "--period", "month"]);
  expect(r.stdout).toBe("Month 2026-11 (Nov 1-30)\nsport.boxing   150 / 900 min   750 left\n");
});

test("--json shape", async () => {
  const v = makeVault();
  seedEvents(v, [ev({ metric: "sport.boxing", date: "2026-11-24", value: 210 })]);
  const r = await v.exo(["--json", "status"]);
  expect(r.code).toBe(0);
  expect(r.json).toEqual({
    status: "ok",
    period: "week",
    label: "2026-W48",
    start: "2026-11-23",
    end: "2026-11-29",
    goals: [
      { metric: "sport.boxing", unit: "min", agg: "sum", current: 210, target: 210, remaining: 0, done: true },
      { metric: "sport.basketball", unit: "min", agg: "sum", current: 0, target: 90, remaining: 90, done: false },
    ],
  });
  expect((await v.exo(["status"])).stdout).toContain("done");
});

test("today comes from the clone's time zone", async () => {
  // 23:30 UTC on Sunday 29 Nov is already Monday 30 Nov in Kyiv: a new week.
  const v = makeVault({ now: "2026-11-29T23:30:00.000Z" });
  expect((await v.exo(["status"])).stdout).toContain("Week 2026-W49 (Nov 30-Dec 6)");
  const utc = makeVault({ now: "2026-11-29T23:30:00.000Z", tz: "UTC" });
  expect((await utc.exo(["status"])).stdout).toContain("Week 2026-W48 (Nov 23-29)");
});

test("an invalid period and stray arguments are usage errors", async () => {
  const v = makeVault();
  for (const args of [["status", "--period", "year"], ["status", "--period"], ["status", "--period="], ["status", "extra"], ["status", "--nope"]]) {
    const r = await v.exo(args);
    expect(r.code).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/^exo: /);
  }
  const j = await v.exo(["--json", "status", "--period", "year"]);
  expect(j.code).toBe(1);
  expect((j.json as { status: string }).status).toBe("error");
});

test("corrected and deleted events: status sees the corrected value and not the deleted event", async () => {
  const v = makeVault();
  const a = ev({ metric: "sport.boxing", date: "2026-11-23", value: 60 });
  const b = ev({ metric: "sport.boxing", date: "2026-11-24", value: 100 });
  const c = ev({ metric: "sport.boxing", date: "2026-11-25", value: 20 });
  seedEvents(v, [cap("t"), a, b, c, supersede(ev({ metric: "sport.boxing", date: "2026-11-23", value: 90, id: a.id })), del(b.id)]);
  const r = await v.exo(["status"]);
  expect(r.stdout).toMatch(/sport\.boxing\s+110 \/ 210 min\s+100 left/);
});

test("a torn line is skipped, reported on stderr, and status still answers", async () => {
  const v = makeVault();
  const { serializeRecords } = await import("@exoglia/core");
  v.write(
    "Metrics/events/2026-11/mac.jsonl",
    serializeRecords([ev({ metric: "sport.boxing", date: "2026-11-23", value: 40 })]) + '{"kind":"even\n',
  );
  const r = await v.exo(["status"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toMatch(/40 \/ 210 min/);
  expect(r.stderr).toContain("Metrics/events/2026-11/mac.jsonl:2");
  expect(r.stderr).toContain("exo check");
});

test("status works with no writer id and writes nothing", async () => {
  const v = makeVault({ writer: null });
  seedEvents(v, [ev({ metric: "sport.boxing", date: "2026-11-23", value: 90 })], { writer: "someone" });
  const before = snapshot(v);
  const r = await v.exo(["status"]);
  expect(r.code).toBe(0);
  expect(snapshot(v)).toBe(before);
});

test("--help prints usage", async () => {
  const r = await makeVault().exo(["status", "--help"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("Usage: exo status");
});
