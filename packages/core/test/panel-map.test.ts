// Result mapping (task 4.2).
import { describe, expect, test } from "bun:test";
import { mapPanelResult, panelGoalProgress, type PanelChart } from "../src/index.ts";

function chart(...args: Parameters<typeof mapPanelResult>): PanelChart {
  const r = mapPanelResult(...args);
  if (!r.ok) throw new Error(r.problems[0]!.message);
  return r.value;
}

describe("series", () => {
  test("two numeric columns: a bar chart with two series over the weeks", () => {
    const c = chart("bar", ["week", "boxing", "basketball"], [["2026-W46", 165, 60], ["2026-W47", 180, 45], ["2026-W48", 90, 0]], { goal: 210, unit: "min" });
    expect(c).toEqual({
      kind: "series",
      type: "bar",
      xName: "week",
      labels: ["2026-W46", "2026-W47", "2026-W48"],
      series: [
        { name: "boxing", values: [165, 180, 90] },
        { name: "basketball", values: [60, 45, 0] },
      ],
      goal: 210,
      unit: "min",
    });
  });

  test("pivot by exercise: one line per distinct series value, gaps are null", () => {
    const rows = [
      ["2026-W45", "dumbbell bench press", 68],
      ["2026-W45", "cable pull vertical", 50],
      ["2026-W47", "dumbbell bench press", 62.5],
    ];
    const c = chart("timeseries", ["week", "series", "top_kg"], rows);
    expect(c).toMatchObject({
      kind: "series",
      xName: "week",
      labels: ["2026-W45", "2026-W47"],
      series: [
        { name: "dumbbell bench press", values: [68, 62.5] },
        { name: "cable pull vertical", values: [50, null] },
      ],
    });
  });

  test("the series column may come first; several value columns get combined names", () => {
    const c = chart("bar", ["series", "week", "sets", "reps"], [["a", "W1", 3, 30], ["b", "W1", 2, 16]]);
    expect(c).toMatchObject({ xName: "week", labels: ["W1"], series: [{ name: "a · sets" }, { name: "a · reps" }, { name: "b · sets" }, { name: "b · reps" }] });
  });

  test("text columns are not series; no numeric column is an error naming the columns", () => {
    const c = chart("bar", ["week", "note", "n"], [["W1", "x", 1]]);
    expect(c.kind === "series" && c.series.map((s) => s.name)).toEqual(["n"]);
    const r = mapPanelResult("bar", ["week", "note"], [["W1", "x"]]);
    expect(!r.ok && r.problems[0]!.message).toBe("a bar panel needs a numeric column after the first; got columns week (text), note (text)");
  });

  test("pie keeps the first numeric column; no rows give empty series", () => {
    expect(chart("pie", ["exercise", "sets", "reps"], [["a", 3, 30]])).toMatchObject({ labels: ["a"], series: [{ name: "sets", values: [3] }] });
    expect(chart("timeseries", ["date", "kg"], [])).toMatchObject({ labels: [], series: [{ name: "kg", values: [] }] });
  });
});

describe("values", () => {
  test("first row's numeric columns, labelled by column name", () => {
    expect(chart("values", ["sets", "top_kg", "who"], [[14, 68, "me"], [1, 2, "x"]])).toEqual({
      kind: "values",
      items: [
        { label: "sets", value: 14 },
        { label: "top_kg", value: 68 },
      ],
      goal: null,
      unit: null,
    });
  });
  test("goal 210 with 180 this week: 180 of 210, 30 remaining", () => {
    const c = chart("values", ["minutes"], [[180]], { goal: 210, unit: "min" });
    expect(c.kind === "values" && c.goal).toEqual({ target: 210, current: 180, remaining: 30, reached: false, text: "180 of 210, 30 remaining" });
  });
  test("reached, fractional, no rows", () => {
    expect(panelGoalProgress(230, 210).text).toBe("230 of 210, goal reached");
    expect(panelGoalProgress(12.25, 20).text).toBe("12.3 of 20, 7.8 remaining");
    const empty = chart("values", ["minutes"], [], { goal: 90 });
    expect(empty.kind === "values" && [empty.items, empty.goal?.text]).toEqual([[{ label: "minutes", value: null }], "0 of 90, 90 remaining"]);
  });
});

describe("heatmap and table", () => {
  test("a date column and one numeric column", () => {
    expect(chart("heatmap", ["date", "minutes"], [["2026-11-10", 30], ["2026-11-19", 20]])).toEqual({
      kind: "heatmap",
      dateName: "date",
      valueName: "minutes",
      days: [
        { date: "2026-11-10", value: 30 },
        { date: "2026-11-19", value: 20 },
      ],
      min: 20,
      max: 30,
      goal: null,
      unit: null,
    });
  });
  test("without a date column it is an error", () => {
    const r = mapPanelResult("heatmap", ["week", "n"], [["2026-W47", 1]]);
    expect(!r.ok && r.problems[0]!.message).toContain("a heatmap panel needs a column of dates YYYY-MM-DD");
  });
  test("table passes rows through", () => {
    expect(chart("table", ["a"], [[1], [null]])).toEqual({ kind: "table", columns: ["a"], rows: [[1], [null]] });
  });
});
