import { describe, expect, test } from "bun:test";
import { computeStatus, formatRange, renderStatus } from "../src/index.ts";
import { ev, metric } from "./helpers/views-fixtures.ts";

const boxing = metric("sport.boxing", { goal_week: 210, goal_month: 800 });
const basket = metric("sport.basketball", { goal_week: 90 });

test("180 of 210 boxing minutes in the current ISO week: 30 remaining, with that week's dates", () => {
  const r = computeStatus({
    events: [ev("2026-11-23", "sport.boxing", 90), ev("2026-11-26", "sport.boxing", 90)],
    metrics: [boxing],
    period: "week",
    today: "2026-11-27",
  });
  expect(r).toEqual({
    period: "week",
    label: "2026-W48",
    start: "2026-11-23",
    end: "2026-11-29",
    goals: [{ metric: "sport.boxing", unit: "min", agg: "sum", current: 180, target: 210, remaining: 30, done: false }],
  });
});

test("README example renders exactly (largest goal first)", () => {
  const r = computeStatus({
    events: [ev("2026-11-23", "sport.boxing", 90)],
    metrics: [basket, boxing],
    period: "week",
    today: "2026-11-23",
  });
  expect(renderStatus(r)).toBe(
    [
      "Week 2026-W48 (Nov 23-29)",
      "sport.boxing       90 / 210 min   120 left",
      "sport.basketball    0 /  90 min    90 left",
    ].join("\n"),
  );
});

test("goals are ordered by target, largest first, then by metric id", () => {
  const r = computeStatus({ events: [], metrics: [basket, boxing], period: "week", today: "2026-11-23" });
  expect(r.goals.map((g) => g.metric)).toEqual(["sport.boxing", "sport.basketball"]);
  const tie = computeStatus({
    events: [],
    metrics: [metric("sport.zumba", { goal_week: 90 }), basket],
    period: "week",
    today: "2026-11-23",
  });
  expect(tie.goals.map((g) => g.metric)).toEqual(["sport.basketball", "sport.zumba"]);
});

test("a reached goal prints done", () => {
  const r = computeStatus({
    events: [ev("2026-11-23", "sport.boxing", 210), ev("2026-11-24", "sport.basketball", 30)],
    metrics: [boxing, basket],
    period: "week",
    today: "2026-11-25",
  });
  expect(r.goals.find((g) => g.metric === "sport.boxing")).toMatchObject({ done: true, remaining: 0 });
  expect(renderStatus(r)).toBe(
    [
      "Week 2026-W48 (Nov 23-29)",
      "sport.boxing       210 / 210 min      done",
      "sport.basketball    30 /  90 min   60 left",
    ].join("\n"),
  );
});

test("remaining is never negative", () => {
  const r = computeStatus({ events: [ev("2026-11-23", "sport.boxing", 500)], metrics: [boxing], period: "week", today: "2026-11-23" });
  expect(r.goals[0]).toMatchObject({ current: 500, remaining: 0, done: true });
});

test("events outside the period are ignored", () => {
  const r = computeStatus({
    events: [
      ev("2026-11-22", "sport.boxing", 100), // Sunday before
      ev("2026-11-30", "sport.boxing", 100), // Monday after
      ev("2026-11-23", "sport.boxing", 10),
      ev("2026-11-29", "sport.boxing", 5),
      ev("2026-11-24", "other", 999),
    ],
    metrics: [boxing],
    period: "week",
    today: "2026-11-25",
  });
  expect(r.goals[0]!.current).toBe(15);
});

describe("aggregations", () => {
  const events = [
    ev("2026-11-23", "m", 10, { ts: "2026-11-23T09:00:00.000Z", id: "A" }),
    ev("2026-11-24", "m", 30, { ts: "2026-11-24T09:00:00.000Z", id: "B" }),
    ev("2026-11-24", "m", 20, { ts: "2026-11-24T09:00:00.000Z", id: "C" }), // same ts, later id
    ev("2026-11-25", "m", undefined, { ts: "2026-11-25T09:00:00.000Z", id: "D" }),
  ];
  const cur = (agg: "sum" | "count" | "max" | "avg" | "last", es = events) =>
    computeStatus({ events: es, metrics: [metric("m", { agg, goal_week: 100 })], period: "week", today: "2026-11-25" }).goals[0]!;

  test("sum", () => expect(cur("sum").current).toBe(60));
  test("count counts events, with or without a value", () => expect(cur("count").current).toBe(4));
  test("max", () => expect(cur("max").current).toBe(30));
  test("avg over events that have a value", () => expect(cur("avg").current).toBe(20));
  test("last is the latest event by ts then id", () => {
    expect(cur("last", events.slice(0, 3)).current).toBe(20);
    expect(cur("last", events.slice(0, 2)).current).toBe(30);
  });
  test("empty period: 0 for sum and count, null for the others", () => {
    for (const agg of ["sum", "count"] as const) expect(cur(agg, []).current).toBe(0);
    for (const agg of ["max", "avg", "last"] as const) {
      const g = cur(agg, []);
      expect(g.current).toBeNull();
      expect(g.remaining).toBe(100);
      expect(g.done).toBe(false);
    }
  });
  test("null current is shown as 0", () => {
    const r = computeStatus({ events: [], metrics: [metric("m", { agg: "max", goal_week: 100 })], period: "week", today: "2026-11-25" });
    expect(renderStatus(r)).toBe("Week 2026-W48 (Nov 23-29)\nm   0 / 100 min   100 left");
  });
});

test("month period", () => {
  const r = computeStatus({
    events: [ev("2026-11-01", "sport.boxing", 100), ev("2026-11-30", "sport.boxing", 50), ev("2026-12-01", "sport.boxing", 7), ev("2026-10-31", "sport.boxing", 7)],
    metrics: [boxing, basket],
    period: "month",
    today: "2026-11-15",
  });
  expect(r).toMatchObject({ period: "month", label: "2026-11", start: "2026-11-01", end: "2026-11-30" });
  expect(r.goals).toHaveLength(1); // basketball has no monthly goal
  expect(renderStatus(r)).toBe("Month 2026-11 (Nov 1-30)\nsport.boxing   150 / 800 min   650 left");
});

test("a week spanning two months", () => {
  const r = computeStatus({
    events: [ev("2026-11-30", "sport.boxing", 20), ev("2026-12-02", "sport.boxing", 30)],
    metrics: [boxing],
    period: "week",
    today: "2026-12-03",
  });
  expect(r).toMatchObject({ label: "2026-W49", start: "2026-11-30", end: "2026-12-06" });
  expect(r.goals[0]!.current).toBe(50);
  expect(renderStatus(r).split("\n")[0]).toBe("Week 2026-W49 (Nov 30-Dec 6)");
});

test("a week spanning a year boundary", () => {
  const r = computeStatus({ events: [], metrics: [], period: "week", today: "2026-12-31" });
  expect(r).toMatchObject({ label: "2026-W53", start: "2026-12-28", end: "2027-01-03" });
  expect(renderStatus(r).split("\n")[0]).toBe("Week 2026-W53 (Dec 28-Jan 3)");
});

test("no goals for the period", () => {
  const r = computeStatus({ events: [], metrics: [metric("x")], period: "week", today: "2026-11-23" });
  expect(r.goals).toEqual([]);
  expect(renderStatus(r)).toBe("Week 2026-W48 (Nov 23-29)\nNo goals for this week.");
  expect(renderStatus(computeStatus({ events: [], metrics: [], period: "month", today: "2026-11-23" }))).toBe(
    "Month 2026-11 (Nov 1-30)\nNo goals for this month.",
  );
});

test("fractions print with one decimal, whole numbers as integers", () => {
  const m = metric("body.fat", { unit: "kg", goal_week: 10.5 });
  const r = computeStatus({ events: [ev("2026-11-23", "body.fat", 2.25)], metrics: [m], period: "week", today: "2026-11-23" });
  expect(renderStatus(r)).toBe("Week 2026-W48 (Nov 23-29)\nbody.fat   2.3 / 10.5 kg   8.3 left");
});

test("month names do not depend on the locale", () => {
  expect(formatRange("2026-03-01", "2026-03-31")).toBe("Mar 1-31");
  expect(formatRange("2026-05-25", "2026-06-01")).toBe("May 25-Jun 1");
});

test("a goal without a unit renders without a unit column", () => {
  const r = computeStatus({ events: [ev("2026-11-23", "x")], metrics: [metric("x", { unit: null, agg: "count", goal_week: 3 })], period: "week", today: "2026-11-23" });
  expect(renderStatus(r)).toBe("Week 2026-W48 (Nov 23-29)\nx   1 / 3   2 left");
});
