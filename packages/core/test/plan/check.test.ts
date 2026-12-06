import { describe, expect, test } from "bun:test";
import { checkStatus, reviewDue } from "../../src/index.ts";
import { GPS_2026, plan, project, root, year } from "./helpers.ts";

describe("focus rules", () => {
  test("fourth project in focus: a warning that names the four", () => {
    const ps = ["A", "B", "C", "D"].map((t) => project(t, { status: "focus", serves: "P1" }));
    const p = plan([root(), year(2026, GPS_2026), ...ps]);
    const w = p.problems.find((x) => x.code === "too-many-in-focus")!;
    expect(w.severity).toBe("warning");
    for (const t of ["A", "B", "C", "D"]) expect(w.message).toContain(t);
    expect(checkStatus(p.problems)).toBe(0);
  });

  test("focus project without a year goal: a warning", () => {
    const p = plan([root(), project("Loose", { circle: "Job", status: "focus" })]);
    expect(p.problems.filter((x) => x.code === "focus-without-goal").map((x) => x.file)).toEqual(["Projects/Loose/Loose.md"]);
  });

  test("maintained project without a year goal: no warning", () => {
    const p = plan([root(), project("Budget", { circle: "Finances", status: "maintain" })]);
    expect(p.problems.filter((x) => x.file === "Projects/Budget/Budget.md")).toEqual([]);
  });
});

describe("exit status", () => {
  test("misspelt status fails the check; warnings alone do not", () => {
    expect(checkStatus(plan([root(), project("X", { circle: "Job", status: "actve" })]).problems)).toBe(1);
    expect(checkStatus(plan([root(), project("X", { circle: "Job", status: "active" }, "\n## Roadmap\n- [ ] undated\n")]).problems)).toBe(0);
  });
});

describe("review dates (projects only)", () => {
  test("active project reviewed in October is due, 41 days after its review", () => {
    const p = plan([root(), project("A", { circle: "Job", status: "active", reviewed: "2026-10-20" })]);
    expect(reviewDue(p, "2026-11-30")).toMatchObject([{ title: "A", days: 41, interval: 30 }]);
  });

  test("someday project reviewed in September is not due", () => {
    const p = plan([root(), project("S", { circle: "Job", status: "someday", reviewed: "2026-09-01" })]);
    expect(reviewDue(p, "2026-11-30")).toEqual([]);
  });

  test("never reviewed first, then oldest; done and dropped never", () => {
    const p = plan([
      root(),
      project("Old", { circle: "Job", status: "maintain", reviewed: "2026-05-01" }),
      project("Never", { circle: "Job", status: "active" }),
      project("Done", { circle: "Job", status: "done" }),
      project("Dropped", { circle: "Job", status: "dropped" }),
    ]);
    expect(reviewDue(p, "2026-11-30").map((r) => r.title)).toEqual(["Never", "Old"]);
  });
});
