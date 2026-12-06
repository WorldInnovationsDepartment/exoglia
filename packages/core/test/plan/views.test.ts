import { describe, expect, test } from "bun:test";
import type { Database } from "sql.js";
import { namesPlanView, PLAN_VIEW_COLUMNS, planRows, runQuery } from "../../src/index.ts";
import { dbWith, metric } from "../helpers/views-fixtures.ts";
import { GPS_2026, plan, project, root, week, year } from "./helpers.ts";

function q(db: Database, sql: string): unknown[][] {
  const r = runQuery(db, sql);
  if (!r.ok) throw new Error(r.problems[0]!.message);
  return r.value.rows;
}

function rows(db: Database, sql: string): unknown[][] {
  return db.exec(sql)[0]?.values ?? [];
}

const P = plan(
  [
    root({}, "Plan/Vision.md", "Method: [[How to set goals]]\n\n## Five years\n- [ ] Teach [circle:: Job] [due:: 2031-07-31]\n"),
    year(2026, `${GPS_2026}\n## Q4 · Oct–Dec\n- [ ] P1 S2 lands\n### November\n- [ ] Professional: draft → [[#P3 Dissertation|P3]]\n`),
    project("Studies", { status: "focus", serves: '"[[2026#P3 Dissertation]]"' }, "\n## Roadmap\n- [ ] Extended session [due:: 2026-12-25]\n"),
    project("Budget", { circle: "Finances", status: "maintain" }),
    project("Garden", { circle: "Personal life", status: "active" }),
    project("Choir", { circle: "Personal life", status: "active" }),
  ],
  [
    week("2026-W46", "**Studies**\n- [x] a [completion:: 2026-11-12]\n- [x] b [completion:: 2026-11-13]\n"),
    week("2026-W47", "**Studies**\n- [x] c [completion:: 2026-11-19]\n**Garden**\n- [x] d [completion:: 2026-11-18]\n"),
    week("2026-W48", "**Studies**\n- [ ] e\n- [x] f [completion:: 2026-11-24]\n"),
  ],
  "2026-11-26",
);

describe("plan views", () => {
  test("exist with the documented columns, empty when no plan data is given", async () => {
    const db = await dbWith({});
    for (const [view, cols] of Object.entries(PLAN_VIEW_COLUMNS)) {
      expect(rows(db, `select name from pragma_table_info('${view}') order by cid`).map((r) => r[0])).toEqual([...cols]);
      expect(rows(db, `select count(*) from ${view}`)).toEqual([[0]]);
    }
  });

  test("projects per circle", async () => {
    const db = await dbWith({ plan: planRows(P) });
    const r = q(db, "select circle, count(*) from plan_projects where status in ('focus', 'active') group by circle order by circle");
    expect(r).toEqual([
      ["Job", 1],
      ["Personal life", 2],
    ]);
  });

  test("done per week from a query", async () => {
    const db = await dbWith({ plan: planRows(P) });
    const r = q(db, "select week, count(*) from plan_tasks where project = 'Studies' and status = 'done' group by week order by week");
    expect(r).toEqual([
      ["2026-W46", 2],
      ["2026-W47", 1],
      ["2026-W48", 1],
    ]);
  });

  test("project row: what it serves, circle and next milestone", async () => {
    const db = await dbWith({ plan: planRows(P) });
    expect(rows(db, "select project, circle, serves, next_milestone, next_milestone_due, open_tasks from plan_projects where project = 'Studies'")).toEqual([
      ["Studies", "Job", "P3 Dissertation", "Extended session", "2026-12-25", 1],
    ]);
  });

  test("goals of every horizon, strategies, periods and commitments", async () => {
    const db = await dbWith({ plan: planRows(P) });
    expect(rows(db, "select horizon, count(*) from plan_goals group by horizon order by horizon")).toEqual([
      ["five-year", 1],
      ["year", 4],
    ]);
    expect(rows(db, "select goal_key, strategy from plan_strategies where status = 'todo' and due < '2026-12-01'")).toEqual([["P1", "S2 Thesis to the department"]]);
    expect(rows(db, "select period, kind from plan_periods order by period")).toEqual([
      ["2026", "year"],
      ["2026-11", "month"],
      ["2026-Q4", "quarter"],
    ]);
    expect(rows(db, "select kind, period, serves from plan_commitments order by line")).toEqual([
      ["commitment", "2026-Q4", "P1 Finish the thesis"],
      ["rock", "2026-11", "P3 Dissertation"],
    ]);
  });

  test("metric targets unchanged: the goals view returns metric targets and no plan goal", async () => {
    const db = await dbWith({ metrics: [metric("sport.boxing", { goal_week: 180 })], plan: planRows(P) });
    expect(rows(db, "select metric, period, target from goals")).toEqual([["sport.boxing", "week", 180]]);
    expect(rows(db, "select count(*) from plan_goals")).toEqual([[5]]);
  });

  test("namesPlanView", () => {
    expect(namesPlanView("select * from plan_tasks")).toBe(true);
    expect(namesPlanView("select * from plan_strategies")).toBe(true);
    expect(namesPlanView("select * from plan_writes")).toBe(true);
    expect(namesPlanView("select * from events where metric = 'plan'")).toBe(false);
  });
});
