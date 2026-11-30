import { describe, expect, test } from "bun:test";
import type { Database } from "sql.js";
import { isoWeek, VIEW_COLUMNS } from "../src/index.ts";
import { capture, dbWith, entity, ev, metric } from "./helpers/views-fixtures.ts";

function rows(db: Database, sql: string): unknown[][] {
  return db.exec(sql)[0]?.values ?? [];
}

test("the five views exist with exactly the documented columns in order", async () => {
  const db = await dbWith({});
  const documented: Record<string, string[]> = {
    events: "id ts recorded_at tz date day week month metric entity value attrs src session capture dedupe_key".split(" "),
    captures: "id recorded_at src text dedupe_key".split(" "),
    metrics: "metric title value_type unit agg entity aliases tags goal_week goal_month path".split(" "),
    entities: "metric kind name description facets tags aliases src recorded_at".split(" "),
    goals: "metric period target agg unit".split(" "),
  };
  for (const [view, cols] of Object.entries(documented)) {
    const got = rows(db, `select name from pragma_table_info('${view}') order by cid`).map((r) => r[0]);
    expect(got).toEqual(cols);
    expect(Array.from(VIEW_COLUMNS[view as keyof typeof VIEW_COLUMNS]) as string[]).toEqual(cols);
  }
});

test("weekly boxing query returns one row per ISO week with the right sums", async () => {
  const db = await dbWith({
    events: [
      ev("2026-11-16", "sport.boxing", 60),
      ev("2026-11-18", "sport.boxing", 45),
      ev("2026-11-23", "sport.boxing", 90),
      ev("2026-11-24", "sport.basketball", 30),
      ev("2026-11-29", "sport.boxing", 30),
    ],
  });
  expect(
    rows(db, "select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week order by week"),
  ).toEqual([
    ["2026-W47", 105],
    ["2026-W48", 120],
  ]);
});

test("2026-12-31 is 2026-W53, 2027-01-03 is 2026-W53, 2027-01-04 is 2027-W01", async () => {
  const db = await dbWith({
    events: [ev("2026-12-31", "m", 1), ev("2027-01-03", "m", 1), ev("2027-01-04", "m", 1)],
  });
  expect(rows(db, "select date, week from events order by date")).toEqual([
    ["2026-12-31", "2026-W53"],
    ["2027-01-03", "2026-W53"],
    ["2027-01-04", "2027-W01"],
  ]);
});

test("the view's week equals isoWeek(date) over a spread of dates", async () => {
  const dates: string[] = [];
  for (let y = 2019; y <= 2030; y++) {
    for (const md of ["01-01", "01-03", "01-04", "02-28", "06-15", "12-28", "12-29", "12-31"]) dates.push(`${y}-${md}`);
  }
  const db = await dbWith({ events: dates.map((d) => ev(d, "m", 1)) });
  const got = rows(db, "select date, week from events");
  expect(got).toHaveLength(dates.length);
  for (const [date, week] of got) expect(week).toBe(isoWeek(date as string));
});

describe("events columns", () => {
  test("month and day columns", async () => {
    const db = await dbWith({ events: [ev("2026-11-23", "m", 1)] });
    expect(rows(db, "select day, date, month from events")).toEqual([["2026-11-23", "2026-11-23", "2026-11"]]);
  });

  test("value is REAL, NULL when absent", async () => {
    const db = await dbWith({ events: [ev("2026-11-23", "m", 5), ev("2026-11-23", "m")] });
    const r = rows(db, "select typeof(value), value from events order by value is null, value");
    expect(r).toEqual([
      ["real", 5],
      ["null", null],
    ]);
  });

  test("attrs->> works, including Cyrillic values", async () => {
    const db = await dbWith({
      events: [
        ev("2026-11-23", "gym.set", 8, { attrs: { kg: 90.5, exercise: "bench press" } }),
        ev("2026-11-23", "gym.set", 5, { attrs: {} }),
      ],
    });
    expect(rows(db, "select attrs->>'$.kg', attrs->>'$.exercise' from events where attrs->>'$.kg' is not null")).toEqual([
      [90.5, "bench press"],
    ]);
    expect(rows(db, "select count(*) from events where attrs->>'$.exercise' = 'bench press'")).toEqual([[1]]);
  });

  test("optional fields come back as NULL", async () => {
    const db = await dbWith({ events: [ev("2026-11-23", "m", 1, { session: "S1", dedupe_key: "k" })] });
    expect(rows(db, "select session, capture, dedupe_key from events")).toEqual([["S1", null, "k"]]);
  });
});

test("longest-streak window query returns length, start and end", async () => {
  const days = [
    "2026-11-01", "2026-11-02", "2026-11-02", // duplicate day in the same island
    "2026-11-03",
    "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10", // streak of 5
    "2026-11-12", "2026-11-13",
  ];
  const db = await dbWith({
    events: [...days.map((d) => ev(d, "habit.read", 1)), ev("2026-11-04", "habit.other", 1), ev("2026-11-05", "habit.other", 1)],
  });
  const r = rows(
    db,
    `with d as (select distinct day from events where metric = 'habit.read'),
          g as (select day, julianday(day) - row_number() over (order by day) as grp from d)
     select count(*) as len, min(day) as start, max(day) as end from g group by grp order by len desc, start limit 1`,
  );
  expect(r).toEqual([[5, "2026-11-06", "2026-11-10"]]);
});

test("metrics, goals, entities and captures content", async () => {
  const db = await dbWith({
    metrics: [
      metric("sport.boxing", { goal_week: 210, aliases: ["boxing", "boxing"], tags: ["sport"], entity: "exercise" }),
      metric("body.weight", { value_type: "mass", unit: "kg", agg: "last", goal_week: null, goal_month: 85 }),
      metric("food.water", { goal_week: 14, goal_month: 60, unit: null, agg: "count" }),
    ],
    entities: [entity("gym.set", "Bench press", { aliases: ["bench", "press"], tags: ["chest"] })],
    captures: [capture("C1", "boxing 90 minutes")],
  });
  expect(rows(db, "select metric, unit, agg, entity, aliases, tags, goal_week, goal_month, path from metrics where metric = 'sport.boxing'")).toEqual([
    ["sport.boxing", "min", "sum", "exercise", '["boxing","boxing"]', '["sport"]', 210, null, "Metrics/sport.boxing.md"],
  ]);
  expect(rows(db, "select metric, period, target, agg, unit from goals order by metric, period")).toEqual([
    ["body.weight", "month", 85, "last", "kg"],
    ["food.water", "month", 60, "count", null],
    ["food.water", "week", 14, "count", null],
    ["sport.boxing", "week", 210, "sum", "min"],
  ]);
  expect(rows(db, "select j.value from metrics, json_each(aliases) j where metric = 'sport.boxing' order by j.key")).toEqual([
    ["boxing"],
    ["boxing"],
  ]);
  expect(rows(db, "select metric, kind, name, tags, aliases, src, recorded_at from entities")).toEqual([
    ["gym.set", "exercise", "Bench press", '["chest"]', '["bench","press"]', "mac", "2026-11-01T00:00:00.000Z"],
  ]);
  expect(rows(db, "select id, text from captures")).toEqual([["C1", "boxing 90 minutes"]]);
});

test("base tables are indexed on metric and date", async () => {
  const db = await dbWith({});
  const idx = rows(db, "select name from pragma_index_list('_events')").map((r) => r[0]);
  expect(idx).toContain("_events_metric");
  expect(idx).toContain("_events_date");
});
