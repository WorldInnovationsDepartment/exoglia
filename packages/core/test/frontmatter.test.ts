import { describe, expect, test } from "bun:test";
import {
  type MetricNoteParse,
  parseFrontMatter,
  parseMetricNote,
  renderMetricNote,
  splitFrontMatter,
} from "../src/frontmatter.ts";
import type { MetricDef } from "../src/types.ts";
import { REAL_NOTES } from "./helpers/metric-notes.ts";

function def(r: MetricNoteParse): MetricDef {
  if (r.kind !== "metric") throw new Error(`expected a metric, got ${JSON.stringify(r)}`);
  return r.def;
}
function problems(r: MetricNoteParse) {
  if (r.kind !== "invalid") throw new Error(`expected invalid, got ${JSON.stringify(r)}`);
  return r.problems;
}

const base = (props: string, path = "Metrics/sport.test.md"): MetricNoteParse =>
  parseMetricNote(path, `---\ntype: metric\nmetric: sport.test\n${props}\n---\n\n# Test\n`);

describe("the six real metric notes", () => {
  const parsed = Object.fromEntries(Object.entries(REAL_NOTES).map(([p, t]) => [p, parseMetricNote(p, t)]));

  test("all parse as metrics without warnings", () => {
    for (const [p, r] of Object.entries(parsed)) {
      expect(r.kind, p).toBe("metric");
      if (r.kind === "metric") expect(r.warnings, p).toEqual([]);
    }
  });

  test("expected MetricDefs", () => {
    expect(def(parsed["Metrics/sport.boxing.md"]!)).toEqual({
      metric: "sport.boxing",
      title: "Boxing",
      value_type: "duration",
      unit: "min",
      agg: "sum",
      entity: null,
      aliases: ["boxing", "boxeo"],
      tags: ["metric", "sport"],
      goal_week: 210,
      goal_month: null,
      path: "Metrics/sport.boxing.md",
    });
    expect(def(parsed["Metrics/sport.basketball.md"]!)).toMatchObject({ value_type: "duration", unit: "min", goal_week: 90, aliases: ["basketball", "baloncesto"] });
    expect(def(parsed["Metrics/gym.set.md"]!)).toEqual({
      metric: "gym.set",
      title: "Gym set",
      value_type: "set",
      unit: "sets",
      agg: "count",
      entity: "exercise",
      aliases: ["set", "sets", "serie", "series"],
      tags: ["metric", "gym"],
      goal_week: null,
      goal_month: null,
      path: "Metrics/gym.set.md",
    });
    expect(def(parsed["Metrics/body.weight.md"]!)).toMatchObject({
      title: "Body weight",
      value_type: "mass",
      unit: "kg",
      agg: "last",
      entity: null,
      aliases: ["weight", "body weight", "peso"],
    });
    expect(def(parsed["Metrics/food.meal.md"]!)).toMatchObject({
      value_type: "energy",
      unit: "kcal",
      agg: "sum",
      entity: "item",
      aliases: ["meal", "food", "comida"],
      tags: ["metric", "food"],
    });
    expect(def(parsed["Metrics/habit.read.md"]!)).toMatchObject({
      title: "Reading",
      value_type: "duration",
      unit: "min",
      agg: "sum",
      entity: "book",
      aliases: ["reading", "lectura"],
      goal_week: null,
    });
  });
});

describe("front matter split and parse", () => {
  test("missing front matter → not a metric note", () => {
    expect(parseMetricNote("Metrics/x.md", "# Just a note\n")).toEqual({ kind: "not-metric" });
    expect(splitFrontMatter("# hi\n").yaml).toBeNull();
  });

  test("non-metric note → not a metric note, no problem", () => {
    expect(parseMetricNote("Metrics/AGENTS.md", "---\ntitle: Agents\ntype: guide\n---\nbody\n")).toEqual({ kind: "not-metric" });
    expect(parseMetricNote("Metrics/a.md", "---\ntype: metric\n---\n")).toEqual({ kind: "not-metric" });
    expect(parseMetricNote("Metrics/a.md", "---\nmetric: a.b\n---\n")).toEqual({ kind: "not-metric" });
  });

  test("malformed YAML becomes a problem, never a throw", () => {
    const r = parseMetricNote("Metrics/sport.x.md", "---\ntype: metric\nmetric: sport.x\naliases: [a, b\nunit: min\n---\n");
    const ps = problems(r);
    expect(ps[0]?.code).toBe("bad-front-matter");
    expect(ps[0]?.file).toBe("Metrics/sport.x.md");
    expect(typeof ps[0]?.line).toBe("number");
    expect(problems(parseMetricNote("Metrics/a.md", "---\na: 1\na: 2\n---\n"))[0]?.code).toBe("bad-front-matter");
    expect(problems(parseMetricNote("Metrics/a.md", "---\n- a\n- b\n---\n"))[0]?.code).toBe("bad-front-matter");
  });

  test("unclosed front matter is reported", () => {
    expect(problems(parseMetricNote("Metrics/a.md", "---\ntype: metric\nmetric: a.b\n"))[0]?.code).toBe("unclosed-front-matter");
  });

  test("CRLF line ends and a BOM are accepted", () => {
    const text = "﻿---\r\ntype: metric\r\nmetric: sport.test\r\nvalue_type: number\r\n---\r\nbody\r\n";
    expect(def(parseMetricNote("Metrics/sport.test.md", text)).value_type).toBe("number");
  });

  test("property lines are reported", () => {
    const fm = parseFrontMatter("---\ntitle: x\nunit: kg\n---\n");
    expect(fm.lines).toEqual({ title: 2, unit: 3 });
    const ps = problems(base("value_type: duration\nunit: kg"));
    expect(ps[0]).toMatchObject({ code: "bad-unit", field: "unit", line: 5, file: "Metrics/sport.test.md" });
  });
});

describe("metric property validation", () => {
  test("block-list aliases", () => {
    expect(def(base("value_type: number\naliases:\n  - one\n  - two")).aliases).toEqual(["one", "two"]);
  });
  test("inline-list aliases", () => {
    expect(def(base("value_type: number\naliases: [one, two]")).aliases).toEqual(["one", "two"]);
  });
  test("single-string alias", () => {
    expect(def(base("value_type: number\naliases: sparring")).aliases).toEqual(["sparring"]);
    expect(def(base("value_type: number\ntags: metric")).tags).toEqual(["metric"]);
  });
  test("empty aliases (null) → []", () => {
    expect(def(base("value_type: number\naliases:")).aliases).toEqual([]);
  });
  test("aliases containing a mapping are rejected", () => {
    expect(problems(base("value_type: number\naliases: [{a: b}]"))[0]?.code).toBe("bad-type");
  });
  test("quoted values", () => {
    const d = def(base(`value_type: 'duration'\nunit: "min"\ntitle: "Sparring: hard"\naliases: ["a: b", 'it''s']`));
    expect(d).toMatchObject({ value_type: "duration", unit: "min", title: "Sparring: hard", aliases: ["a: b", "it's"] });
  });
  test("wrong unit for a value type", () => {
    expect(problems(base("value_type: duration\nunit: h"))[0]?.code).toBe("bad-unit");
    expect(problems(base("value_type: mass"))[0]?.code).toBe("bad-unit");
    expect(problems(base("value_type: energy\nunit: kj"))[0]?.message).toContain("must have unit kcal");
  });
  test("free unit for count/number/set/boolean, or absent", () => {
    expect(def(base("value_type: count\nunit: steps")).unit).toBe("steps");
    expect(def(base("value_type: boolean")).unit).toBeNull();
  });
  test("unknown value type", () => {
    const ps = problems(base("value_type: distance\nunit: km"));
    expect(ps[0]?.code).toBe("bad-value-type");
    expect(ps[0]?.message).toContain("duration, mass, energy, count, set, boolean, number");
  });
  test("unknown agg; agg absent → default for the type", () => {
    expect(problems(base("value_type: number\nagg: median"))[0]?.code).toBe("bad-agg");
    expect(def(base("value_type: mass\nunit: kg")).agg).toBe("last");
  });
  test("bad metric id", () => {
    const r = parseMetricNote("Metrics/Boxing.md", "---\ntype: metric\nmetric: Boxing\nvalue_type: number\n---\n");
    expect(problems(r)[0]?.code).toBe("bad-metric");
  });
  test("goals must be positive numbers", () => {
    expect(def(base("value_type: number\ngoal_week: 210\ngoal_month: 900.5"))).toMatchObject({ goal_week: 210, goal_month: 900.5 });
    expect(problems(base("value_type: number\ngoal_week: 0"))[0]?.code).toBe("bad-goal");
    expect(problems(base("value_type: number\ngoal_month: lots"))[0]?.code).toBe("bad-goal");
    expect(def(base("value_type: number\ngoal_week:")).goal_week).toBeNull();
  });
  test("entity must be a simple key", () => {
    expect(def(base("value_type: set\nentity: exercise")).entity).toBe("exercise");
    expect(problems(base("value_type: set\nentity: Exercise Name"))[0]?.code).toBe("bad-entity");
  });
  test("title absent → metric id; unknown properties ignored", () => {
    expect(def(base("value_type: number\ncolour: red\ncssclasses: [x]")).title).toBe("sport.test");
  });
  test("file name mismatch is a warning, not an error", () => {
    const r = base("value_type: number", "Metrics/sport-test.md");
    expect(r.kind).toBe("metric");
    if (r.kind === "metric") expect(r.warnings.map((w) => [w.code, w.severity])).toEqual([["file-name-mismatch", "warning"]]);
  });
});

describe("renderMetricNote", () => {
  const sparring: MetricDef = {
    metric: "sport.sparring",
    title: "Sparring",
    value_type: "duration",
    unit: "min",
    agg: "sum",
    entity: null,
    aliases: ["sparring"],
    tags: ["metric", "sport"],
    goal_week: null,
    goal_month: null,
    path: "Metrics/sport.sparring.md",
  };

  test("keys in docs order, body with H1, sentence and see-also line", () => {
    const text = renderMetricNote(sparring, "2026-11-23");
    expect(text).toBe(
      [
        "---",
        'title: "Sparring"',
        "created: 2026-11-23",
        "updated: 2026-11-23",
        "type: metric",
        "tags: [metric, sport]",
        "ai_page: true",
        "metric: sport.sparring",
        "value_type: duration",
        "unit: min",
        "agg: sum",
        "aliases: [sparring]",
        "---",
        "",
        "# Sparring",
        "",
        "Sparring (`sport.sparring`) records a duration per event, stored as `value` in minutes (min).",
        "",
        "---",
        "**See also:** [[Metrics/AGENTS|Metrics]] · [[Projects/Exoglia/Concept|Exoglia]]",
        "",
      ].join("\n"),
    );
    expect(def(parseMetricNote(sparring.path, text))).toEqual(sparring);
  });

  test("round-trip: Cyrillic title, aliases with a colon and quotes, goals and entity", () => {
    const d: MetricDef = {
      metric: "habit.chytannia",
      title: "Reading: books \"aloud\"",
      value_type: "set",
      unit: "sets",
      agg: "count",
      entity: "book",
      aliases: ["reading", "read: aloud", 'the "big" one', "it's", "2024", "true", "null", "- dash", "#tag", "a, b", "[x]", "  spaced  "],
      tags: ["metric", "habit"],
      goal_week: 3,
      goal_month: 12.5,
      path: "Metrics/habit.chytannia.md",
    };
    const text = renderMetricNote(d, "2026-01-02");
    expect(text).toContain("goal_week: 3\ngoal_month: 12.5\nentity: book\n---");
    const back = def(parseMetricNote(d.path, text));
    expect(back).toEqual(d);
  });

  test("tags default to [metric, area]; unit null omitted", () => {
    const text = renderMetricNote({ ...sparring, metric: "misc.walk", value_type: "boolean", unit: null, agg: "count", tags: [] }, "2026-11-23");
    expect(text).toContain("tags: [metric, misc]\n");
    expect(text).not.toContain("unit:");
  });

  test("bad date throws (caller bug)", () => {
    expect(() => renderMetricNote(sparring, "23.11.2026")).toThrow(RangeError);
  });
});
