// runPanel end to end, the read-only and row limits (task 4.4), data-as-of and notices, and the
// default panel templates (task 6.1).
import { describe, expect, test } from "bun:test";
import {
  addDefaultPanels,
  buildPanelSource,
  defaultPanels,
  loadMetrics,
  parseMetricNote,
  parseNotePanels,
  PANEL_ROW_LIMIT,
  readerNotice,
  renderMetricNote,
  renderNewMetricNote,
  runPanel,
  serializeRecords,
  type MetricDef,
  type PanelSource,
} from "../src/index.ts";
import { realNotes, REAL_NOTES } from "./helpers/metric-notes.ts";
import { dbWith, ev, metric, sqlJs } from "./helpers/views-fixtures.ts";

const TODAY = "2026-11-23";

async function source(events = [ev("2026-11-20", "sport.boxing", 60)]): Promise<PanelSource> {
  return { db: await dbWith({ events }), dataAsOf: "2026-11-20T10:05:00.000Z", notices: [] };
}

describe("runPanel: read-only and bounded", () => {
  test("a delete statement: only read queries are allowed, nothing changes", async () => {
    const s = await source();
    const r = runPanel({ source: s, block: "type: table\nsql: delete from events", today: TODAY });
    expect(r).toMatchObject({ ok: false, code: "read-only", message: 'only read queries are allowed: only SELECT or WITH … SELECT is allowed, found "delete"' });
    const hidden = runPanel({ source: s, block: "type: table\nsql: with x as (select 1) delete from _events", today: TODAY });
    expect(hidden.ok === false && hidden.message).toStartWith("only read queries are allowed: ");
    const two = runPanel({ source: s, block: "type: table\nsql: select 1; drop table _events", today: TODAY });
    expect(two.ok === false && two.code).toBe("read-only");
    expect(s.db.exec("select count(*) from events")[0]!.values).toEqual([[1]]);
    s.db.close();
  });

  test("a syntax error is an error result, not a throw; the other panels still run", async () => {
    const s = await source();
    const blocks = [
      "type: table\nsql: select metric from events",
      "type: table\nsql: select date, sum(value as minutes from events",
      "type: values\nsql: select count(*) as n from events",
    ];
    const runs = blocks.map((block) => runPanel({ source: s, block, today: TODAY }));
    expect(runs.map((r) => r.ok)).toEqual([true, false, true]);
    expect(runs[1]).toMatchObject({ ok: false, code: "sql-error", message: 'near "as": syntax error' });
    expect(runs[1]!.panel?.type).toBe("table");
    s.db.close();
  });

  test(`more than ${PANEL_ROW_LIMIT} rows: the first ${PANEL_ROW_LIMIT} and truncated`, async () => {
    const s = await source();
    const block = "type: table\nsql: with recursive c(n) as (select 1 union all select n + 1 from c where n < 6000) select n from c";
    const r = runPanel({ source: s, block, today: TODAY });
    expect(r.ok && [r.rows.length, r.truncated, r.rows[PANEL_ROW_LIMIT - 1]]).toEqual([PANEL_ROW_LIMIT, true, [PANEL_ROW_LIMIT]]);
    const exact = runPanel({ source: s, block: block.replace("6000", String(PANEL_ROW_LIMIT)), today: TODAY });
    expect(exact.ok && [exact.rows.length, exact.truncated]).toEqual([PANEL_ROW_LIMIT, false]);
    s.db.close();
  });

  test("a bad block or a wrong shape is an error, never a throw", async () => {
    const s = await source();
    expect(runPanel({ source: s, block: "type: nope\nsql: select 1", today: TODAY })).toMatchObject({ ok: false, code: "unknown-type", panel: null });
    expect(runPanel({ source: s, block: "type: heatmap\nsql: select 'x' as a, 1 as b", today: TODAY })).toMatchObject({ ok: false, code: "bad-shape" });
    expect(runPanel({ source: s, block: "type: table\nsql: select 1", today: "soon" })).toMatchObject({ ok: false, code: "bad-today" });
    s.db.close();
  });

  test("ok result: rows, params, chart, data-as-of", async () => {
    const s = await source([ev("2026-11-20", "sport.boxing", 60), ev("2026-11-23", "sport.boxing", 90)]);
    const r = runPanel({
      source: s,
      block: "type: values\ngoal: goal_week\nsql: select coalesce(sum(value), 0) as minutes from events where metric = :metric and week = strftime('%G-W%V', :today)",
      properties: { metric: "sport.boxing", goal_week: 210 },
      today: TODAY,
    });
    expect(r).toMatchObject({
      ok: true,
      params: { from: "2026-09-07", to: TODAY, today: TODAY, goal: 210 },
      columns: ["minutes"],
      rows: [[90]],
      truncated: false,
      dataAsOf: "2026-11-20T10:05:00.000Z",
      chart: { kind: "values", goal: { text: "90 of 210, 120 remaining" } },
    });
    s.db.close();
  });
});

describe("loadMetrics and buildPanelSource", () => {
  const line = (o: object) => serializeRecords([o as never]);
  const e1 = ev("2026-11-19", "sport.boxing", 60, { recorded_at: "2026-11-20T18:00:00.000Z" });
  const e2 = ev("2026-11-20", "sport.boxing", 30, { recorded_at: "2026-11-21T07:00:00.000Z" });

  test("data as of the newest record read; a malformed line is skipped and named", async () => {
    const loaded = loadMetrics({
      events: [
        { path: "Metrics/events/2026-11/mac.jsonl", text: `${line(e1)}{"kind":"event", torn\n${line(e2)}` },
        { path: "Metrics/events/2026-11/relay.jsonl", text: "" },
      ],
      registry: [],
      notes: realNotes(),
    });
    expect(loaded.dataAsOf).toBe("2026-11-21T07:00:00.000Z");
    expect(loaded.problems.map((p) => [p.code, p.file, p.line])).toEqual([["invalid-json", "Metrics/events/2026-11/mac.jsonl", 2]]);
    expect(readerNotice(loaded.problems[0]!)).toMatch(/^Metrics\/events\/2026-11\/mac\.jsonl:2: invalid JSON .*\(line skipped\)$/);

    const s = buildPanelSource(await sqlJs(), loaded);
    const r = runPanel({ source: s, block: "type: table\nsql: select date, value from events order by date", today: TODAY });
    expect(r.ok && r.rows).toEqual([
      ["2026-11-19", 60],
      ["2026-11-20", 30],
    ]);
    expect(r.notices).toHaveLength(1);
    expect(r.dataAsOf).toBe("2026-11-21T07:00:00.000Z");
    s.db.close();
  });

  test("an empty log has no data-as-of", () => {
    expect(loadMetrics({ events: [], registry: [], notes: [] }).dataAsOf).toBe(null);
  });
});

describe("default panels", () => {
  const def = (path: string): MetricDef => {
    const p = parseMetricNote(path, REAL_NOTES[path]!);
    if (p.kind !== "metric") throw new Error(path);
    return p.def;
  };

  test("by value type (design decision 7)", () => {
    const kinds = (d: Parameters<typeof defaultPanels>[0]) =>
      defaultPanels(d).map((b) => /^type: (\w+)\ntitle: "([^"]*)"/.exec(b)!.slice(1).join(" "));
    expect(kinds(def("Metrics/sport.boxing.md"))).toEqual(["bar Boxing per week", "values Boxing this week"]);
    expect(kinds(def("Metrics/food.meal.md"))).toEqual(["bar Meal per week", "values Meal this week"]);
    expect(kinds(def("Metrics/body.weight.md"))).toEqual(["timeseries Body weight, last 90 days"]);
    expect(kinds(def("Metrics/gym.set.md"))).toEqual([
      "bar Sets per week",
      "timeseries Estimated 1RM per exercise per week",
      "timeseries Top reps per exercise per week, no weight",
    ]);
    expect(kinds(metric("misc.walk", { value_type: "boolean", agg: "count", unit: null }))).toEqual(["heatmap misc.walk by day", "values Current streak"]);
    expect(kinds(metric("misc.pushups", { value_type: "count", agg: "sum", unit: "reps" }))).toEqual(["heatmap misc.pushups by day", "values Current streak"]);
    expect(kinds(metric("misc.n", { value_type: "number", agg: "avg", unit: null }))).toEqual(["bar misc.n per week", "values misc.n this week"]);
  });

  test("a new duration metric with goal_week: weekly bar with the goal line and a values panel for this week", async () => {
    const d = metric("sport.sparring", { title: "Sparring", goal_week: 120, tags: ["metric", "sport"] });
    const note = renderNewMetricNote(d, TODAY);
    expect(parseMetricNote(d.path, note)).toEqual({ kind: "metric", def: d, warnings: [] });
    const { properties, panels } = parseNotePanels(note);
    const s = { db: await dbWith({ events: [ev("2026-11-17", "sport.sparring", 40), ev("2026-11-23", "sport.sparring", 50)] }), dataAsOf: null, notices: [] };
    const runs = panels.map((p) => runPanel({ source: s, block: p.source, properties, today: TODAY }));
    expect(runs[0]).toMatchObject({ ok: true, panel: { type: "bar" }, params: { goal: 120 }, rows: [["2026-W47", 40], ["2026-W48", 50]] });
    expect(runs[1]).toMatchObject({ ok: true, panel: { type: "values" }, rows: [[50]], chart: { goal: { text: "50 of 120, 70 remaining" } } });
    s.db.close();
  });

  test("every template runs on every agg; mass keeps the last value per day; streaks count back from today", async () => {
    const events = [
      ev("2026-11-20", "body.weight", 82.5, { ts: "2026-11-20T06:00:00.000Z" }),
      ev("2026-11-20", "body.weight", 82.1, { ts: "2026-11-20T20:00:00.000Z" }),
      ev("2026-11-21", "misc.walk", 1),
      ev("2026-11-22", "misc.walk", 1),
      ev("2026-11-23", "misc.walk", 1),
      ev("2026-11-19", "misc.walk", 1),
      ev("2026-11-21", "misc.pushups", 20),
      ev("2026-11-22", "misc.pushups", 30),
      ev("2026-11-04", "gym.set", undefined, { attrs: { exercise: "pull-up", reps: 8 } }),
      ev("2026-11-04", "gym.set", undefined, { attrs: { exercise: "bench", reps: 8, kg: 60 } }),
      ev("2026-11-05", "gym.set", undefined, { attrs: { exercise: "bench", reps: 6, kg: 70 } }),
    ];
    // gym.set is declared so that the views fill the `entity` column the set panels group by.
    const gymSet = metric("gym.set", { value_type: "set", agg: "count", unit: "sets", entity: "exercise" });
    const s = { db: await dbWith({ events, metrics: [gymSet] }), dataAsOf: null, notices: [] };
    const run = (d: MetricDef, i: number) => {
      const { properties, panels } = parseNotePanels(renderNewMetricNote(d, TODAY));
      return runPanel({ source: s, block: panels[i]!.source, properties, today: TODAY });
    };
    const weight = metric("body.weight", { value_type: "mass", unit: "kg", agg: "last" });
    expect(run(weight, 0)).toMatchObject({ ok: true, rows: [["2026-11-20", 82.1]] });
    const walk = metric("misc.walk", { value_type: "boolean", agg: "count", unit: null });
    expect(run(walk, 0)).toMatchObject({ ok: true, chart: { kind: "heatmap", days: [{ date: "2026-11-19", value: 1 }, { date: "2026-11-21", value: 1 }, { date: "2026-11-22", value: 1 }, { date: "2026-11-23", value: 1 }] } });
    expect(run(walk, 1)).toMatchObject({ ok: true, rows: [[3]] });
    const pushups = metric("misc.pushups", { value_type: "count", agg: "sum", unit: "reps" });
    expect(run(pushups, 0)).toMatchObject({ ok: true, rows: [["2026-11-21", 20], ["2026-11-22", 30]] });
    expect(run(pushups, 1)).toMatchObject({ ok: true, rows: [[2]] }); // no pushups today: counts from yesterday
    const sets = metric("gym.set", { value_type: "set", agg: "count", unit: "sets", entity: "exercise" });
    expect(run(sets, 0)).toMatchObject({ ok: true, rows: [["2026-W45", 3]] });
    // Epley: 8x60 → 76, 6x70 → 84.
    expect(run(sets, 1)).toMatchObject({ ok: true, rows: [["2026-W45", "bench", 84]], chart: { series: [{ name: "bench", values: [84] }] } });
    expect(run(sets, 2)).toMatchObject({ ok: true, rows: [["2026-W45", "pull-up", 8]] });
    for (const agg of ["sum", "count", "max", "avg", "last"] as const)
      for (const i of [0, 1]) expect(run(metric("misc.n", { value_type: "number", agg, unit: null }), i).ok).toBe(true);
    s.db.close();
  });

  test("addDefaultPanels: before the See also footer, nothing else changes, idempotent", () => {
    for (const n of realNotes()) {
      const r = addDefaultPanels(n.text, def(n.path));
      expect(r.changed).toBe(true);
      const footer = "\n---\n**See also:**";
      const [head, tail] = [n.text.slice(0, n.text.indexOf(footer)), n.text.slice(n.text.indexOf(footer))];
      expect(r.text.startsWith(`${head}\n## Panels\n\n\`\`\`exo\n`)).toBe(true);
      expect(r.text.endsWith(`\`\`\`\n${tail}`)).toBe(true);
      expect(parseMetricNote(n.path, r.text)).toEqual(parseMetricNote(n.path, n.text));
      expect(addDefaultPanels(r.text, def(n.path))).toEqual({ changed: false, reason: "has-panels", text: r.text });
    }
  });

  test("addDefaultPanels: a note with its own exo block, without a footer, with CRLF", () => {
    const d = metric("sport.sparring");
    const own = "---\ntype: metric\n---\n\n```exo\ntype: table\nsql: select 1\n```\n";
    expect(addDefaultPanels(own, d).changed).toBe(false);
    const plain = addDefaultPanels("---\ntype: metric\n---\n\n# Sparring\n", d);
    expect(plain.changed && plain.text).toStartWith("---\ntype: metric\n---\n\n# Sparring\n\n## Panels\n\n```exo\n");
    const crlf = addDefaultPanels(renderMetricNote(d, TODAY).replaceAll("\n", "\r\n"), d);
    expect(crlf.text.replaceAll("\r\n", "")).not.toContain("\n");
    expect(parseNotePanels(crlf.text).panels).toHaveLength(2);
  });
});
