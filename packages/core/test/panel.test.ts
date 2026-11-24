// Panel blocks: parser, note extraction, ranges and parameter binding (task 4.1).
import { describe, expect, test } from "bun:test";
import { bindPanelParams, panelRange, panelToday, parseNotePanels, parsePanelBlock, runPanel, selectNotePanel, type PanelSpec } from "../src/index.ts";
import { dbWith, ev } from "./helpers/views-fixtures.ts";

const TODAY = "2026-11-23"; // a Monday, ISO week 2026-W48

function spec(src: string): PanelSpec {
  const r = parsePanelBlock(src);
  if (!r.ok) throw new Error(r.problems[0]!.message);
  return r.value;
}
function problem(src: string): { code: string; message: string } {
  const r = parsePanelBlock(src);
  if (r.ok) throw new Error("expected a problem");
  return { code: r.problems[0]!.code, message: r.problems[0]!.message };
}

describe("parsePanelBlock", () => {
  test("every field", () => {
    const p = spec("type: bar\ntitle: Boxing minutes per week\nrange: 6w\ngoal: 210\nunit: min\nsql: |\n  select week, sum(value) as minutes\n  from events\n");
    expect(p).toEqual({ type: "bar", title: "Boxing minutes per week", range: "6w", goal: 210, unit: "min", sql: "select week, sum(value) as minutes\nfrom events\n" });
  });
  test("defaults: range 12w, no title, goal or unit", () => {
    expect(spec("type: table\nsql: select 1")).toEqual({ type: "table", title: null, range: "12w", goal: null, unit: null, sql: "select 1" });
  });
  test("renderer: optional, passed through unchecked (the plugin owns the names); absent when not set", () => {
    const p = spec("type: bar\nrenderer: svg\nsql: select 1");
    expect(p.renderer).toBe("svg");
    expect(p).toEqual({ type: "bar", title: null, range: "12w", goal: null, unit: null, renderer: "svg", sql: "select 1" });
    expect(spec("type: bar\nrenderer: canvas\nsql: select 1").renderer).toBe("canvas");
    expect("renderer" in spec("type: bar\nsql: select 1")).toBe(false);
    expect(problem("type: bar\nrenderer: [svg]\nsql: select 1")).toEqual({ code: "bad-field", message: "renderer must be text, got a list" });
  });
  test("goal may name a note property", () => {
    expect(spec("type: values\ngoal: goal_week\nsql: select 1").goal).toBe("goal_week");
  });
  test("unknown type", () => {
    expect(problem("type: line\nsql: select 1")).toEqual({
      code: "unknown-type",
      message: 'unknown panel type "line"; use one of timeseries, bar, table, values, pie, heatmap',
    });
  });
  test("missing type", () => expect(problem("sql: select 1").code).toBe("missing-type"));
  test("missing sql", () => {
    expect(problem("type: bar\ntitle: x").code).toBe("missing-sql");
    expect(problem("type: bar\nsql: '   '").code).toBe("missing-sql");
  });
  test("bad range", () => {
    for (const r of ["12", "weeks", "0w", "12q", "-3d", "[1]"]) {
      const p = problem(`type: bar\nrange: ${r}\nsql: select 1`);
      expect(p.code).toBe("bad-range");
      expect(p.message).toContain("such as 12w");
    }
  });
  test("bad goal, unknown field, not a mapping, invalid YAML", () => {
    expect(problem("type: bar\ngoal: [1]\nsql: select 1").code).toBe("bad-goal");
    expect(problem("type: bar\ntittle: x\nsql: select 1")).toEqual({
      code: "unknown-field",
      message: 'unknown panel field "tittle"; the fields are type, title, range, goal, unit, renderer, sql',
    });
    expect(problem("- a\n- b").code).toBe("bad-panel-yaml");
    expect(problem("type: bar\nsql: [unclosed").code).toBe("bad-panel-yaml");
    expect(problem("").code).toBe("missing-type");
  });
});

describe("panelRange and panelToday", () => {
  const range = (r: string, today = TODAY) => {
    const x = panelRange(r, today);
    if (!x.ok) throw new Error(x.problems[0]!.message);
    return x.value;
  };
  test("weeks start on the Monday of the first week", () => {
    expect(range("12w")).toEqual({ start: "2026-09-07", end: TODAY });
    expect(range("1w", "2026-11-26")).toEqual({ start: "2026-11-23", end: "2026-11-26" });
  });
  test("days, months, years", () => {
    expect(range("90d")).toEqual({ start: "2026-08-26", end: TODAY });
    expect(range("1d")).toEqual({ start: TODAY, end: TODAY });
    expect(range("3m")).toEqual({ start: "2026-09-01", end: TODAY });
    expect(range("12m", "2026-01-15")).toEqual({ start: "2025-02-01", end: "2026-01-15" });
    expect(range("1y")).toEqual({ start: "2025-12-01", end: TODAY });
  });
  test("today follows the zone, like exo status", () => {
    const now = new Date("2026-11-22T22:30:00.000Z");
    expect(panelToday(now, "Europe/Kyiv")).toBe("2026-11-23");
    expect(panelToday(now, "UTC")).toBe("2026-11-22");
  });
});

describe("bindPanelParams", () => {
  const bind = (src: string, props: Record<string, unknown> | null, today = TODAY) => bindPanelParams(spec(src), props, today);

  test("without from/to properties, :from/:to come from the range (default 12 weeks)", () => {
    const r = bind("type: bar\nsql: select :from, :to, :today", {});
    expect(r.ok && r.value).toMatchObject({ from: "2026-09-07", to: TODAY, today: TODAY });
    const six = bind("type: bar\nrange: 6w\nsql: select :from", null);
    expect(six.ok && six.value.from).toBe("2026-10-19");
  });

  test("the note's from/to override the range of every panel", () => {
    for (const range of ["12w", "90d", "1y"]) {
      const r = bind(`type: bar\nrange: ${range}\nsql: select :from, :to`, { from: "2026-09-01", to: "2026-11-30" });
      expect(r.ok && [r.value.from, r.value.to, r.value.params[":from"], r.value.params[":to"]]).toEqual(["2026-09-01", "2026-11-30", "2026-09-01", "2026-11-30"]);
    }
    const onlyFrom = bind("type: bar\nsql: select 1", { from: "2026-11-01" });
    expect(onlyFrom.ok && [onlyFrom.value.from, onlyFrom.value.to]).toEqual(["2026-11-01", TODAY]);
  });

  test("bad from/to properties", () => {
    const r = bind("type: bar\nsql: select 1", { from: "last week" });
    expect(!r.ok && r.problems[0]!.code).toBe("bad-from");
    const s = bind("type: bar\nsql: select 1", { from: "2026-12-01", to: "2026-11-01" });
    expect(!s.ok && s.problems[0]!.code).toBe("bad-dates");
  });

  test("every property is a named parameter; lists become JSON text, booleans 1/0", () => {
    const r = bind("type: table\nsql: select :metric, :goal_week, :tags, :ai_page", { metric: "sport.boxing", goal_week: 210, tags: ["a", "b"], ai_page: true, "not a name": 1 });
    expect(r.ok && r.value.params).toEqual({
      ":metric": "sport.boxing",
      ":goal_week": 210,
      ":tags": '["a","b"]',
      ":ai_page": 1,
      ":from": "2026-09-07",
      ":to": TODAY,
      ":today": TODAY,
    });
  });

  test("an unknown parameter is an error that lists what is available", () => {
    const r = bind("type: table\nsql: select :metirc", { metric: "x" });
    expect(!r.ok && r.problems[0]).toMatchObject({
      code: "unknown-parameter",
      message: "unknown parameter :metirc; available: :from, :to, :today and the note's properties :metric",
    });
    const at = bind("type: table\nsql: select @from", {});
    expect(!at.ok && at.problems[0]!.code).toBe("unknown-parameter");
    // Inside strings and comments it is not a parameter.
    expect(bind("type: table\nsql: select ':nope' -- :nope", {}).ok).toBe(true);
  });

  test("goal from a property; absent property means no goal; text is an error", () => {
    const g = bind("type: values\ngoal: goal_week\nsql: select 1", { goal_week: 210 });
    expect(g.ok && g.value.goal).toBe(210);
    const none = bind("type: values\ngoal: goal_week\nsql: select 1", {});
    expect(none.ok && none.value.goal).toBe(null);
    const bad = bind("type: values\ngoal: goal_week\nsql: select 1", { goal_week: "lots" });
    expect(!bad.ok && bad.problems[0]!.code).toBe("bad-goal");
  });

  test("a hostile property value stays a literal", async () => {
    const db = await dbWith({ events: [ev("2026-11-20", "sport.boxing", 60), ev("2026-11-21", "sport.basketball", 45)] });
    const hostile = "x' or 1=1 --";
    const block = "type: table\nsql: select count(*) as n, :name as echoed from events where metric = :name";
    const r = runPanel({ source: { db, dataAsOf: null, notices: [] }, block, properties: { name: hostile }, today: TODAY });
    expect(r.ok && r.rows).toEqual([[0, hostile]]);
    // The same query with a real metric id counts its rows, so the logic is unchanged.
    const ok = runPanel({ source: { db, dataAsOf: null, notices: [] }, block, properties: { name: "sport.boxing" }, today: TODAY });
    expect(ok.ok && ok.rows).toEqual([[1, "sport.boxing"]]);
    db.close();
  });
});

describe("renderer field and runPanel", () => {
  test("a block with renderer: svg gives the same run as without it", async () => {
    const db = await dbWith({ events: [ev("2026-11-20", "sport.boxing", 60), ev("2026-11-10", "sport.boxing", 45)] });
    try {
      const block = "type: bar\nrange: 4w\nunit: min\nsql: |\n  select week, sum(value) as minutes from events where date between :from and :to group by week order by week\n";
      const source = { db, dataAsOf: null, notices: [] };
      const plain = runPanel({ source, block, properties: {}, today: TODAY });
      const svg = runPanel({ source, block: block.replace("unit: min\n", "unit: min\nrenderer: svg\n"), properties: {}, today: TODAY });
      expect(plain.ok && svg.ok).toBe(true);
      if (!plain.ok || !svg.ok) return;
      expect(svg.panel.renderer).toBe("svg");
      const { renderer: _r, ...rest } = svg.panel;
      expect(rest).toEqual(plain.panel);
      expect(plain.rows.length).toBe(2);
      expect([svg.columns, svg.rows, svg.params, svg.chart]).toEqual([plain.columns, plain.rows, plain.params, plain.chart]);
    } finally {
      db.close();
    }
  });
});

describe("parseNotePanels", () => {
  const note = [
    "---",
    "title: Sport",
    "from: 2026-09-01",
    "to: 2026-11-30",
    "---",
    "",
    "# Sport",
    "",
    "```exo",
    "type: bar",
    "title: Boxing",
    "sql: select 1",
    "```",
    "",
    "````markdown",
    "```exo",
    "type: table",
    "sql: select 'nested, not a panel'",
    "```",
    "````",
    "",
    "~~~exo extra words",
    "type: table",
    "sql: select 2",
    "~~~",
    "",
    "```js",
    "console.log(1)",
    "```",
    "",
    "  ```exo",
    "  type: values",
    "  sql: select 3",
    "  ```",
  ].join("\n");

  test("front matter properties (dates stay text) and every top-level exo block with its line", () => {
    const r = parseNotePanels(note);
    expect(r.problems).toEqual([]);
    expect(r.properties).toEqual({ title: "Sport", from: "2026-09-01", to: "2026-11-30" });
    expect(r.panels).toEqual([
      { index: 1, line: 9, source: "type: bar\ntitle: Boxing\nsql: select 1", title: "Boxing" },
      { index: 2, line: 22, source: "type: table\nsql: select 2", title: null },
      { index: 3, line: 31, source: "type: values\nsql: select 3", title: null },
    ]);
  });

  test("no front matter, CRLF, unclosed fence runs to the end", () => {
    const r = parseNotePanels("text\r\n```exo\r\ntype: table\r\nsql: select 1\r\n");
    expect(r.properties).toEqual({});
    expect(r.panels).toEqual([{ index: 1, line: 2, source: "type: table\nsql: select 1\n", title: null }]);
  });

  test("selectNotePanel by number, title (case-insensitive) and the only panel", () => {
    const { panels } = parseNotePanels(note);
    const pick = (s: string) => selectNotePanel(panels, s);
    expect(pick("2").ok && (pick("2") as { value: { index: number } }).value.index).toBe(2);
    expect(pick("boxing").ok).toBe(true);
    expect(!pick("9").ok && (pick("9") as { problems: { message: string }[] }).problems[0]!.message).toBe(
      'there is no panel 9; the note\'s panels: 1 "Boxing", 2, 3',
    );
    expect(pick("").ok).toBe(false);
    expect(selectNotePanel(panels.slice(0, 1), "").ok).toBe(true);
  });
});
