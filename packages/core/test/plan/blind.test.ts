// Blind spots of a plan for a date (2.18), and the new weekly note's layout (2.19).
import { describe, expect, test } from "bun:test";
import { buildPlan, computeBlindSpots, newWeekNote } from "../../src/index.ts";
import { GPS_2026, inbox, plan, project, root, week, year } from "./helpers.ts";

const Q4 = `## Q4 · Oct–Dec\nMethod: [[How to plan a quarter]]\n- [ ] P1 S2 lands → [[#P1 Finish the thesis|P1]]\n\n### December\nMethod: [[How to plan a month]]\n- [ ] Professional: draft → [[#P1 Finish the thesis|P1]]\n`;

describe("blind spots (2.18)", () => {
  test("toolkit past due: the strategy is past its date", () => {
    const p = plan([root(), year(2026, GPS_2026 + Q4)], [], "2026-12-01");
    expect(p.blindSpots.filter((b) => b.kind === "strategy-past-due").map((b) => [b.subject, b.days])).toEqual([["S2 Thesis to the department", 1]]);
  });

  test("priority with nothing this quarter", () => {
    const p = plan([root(), year(2026, GPS_2026 + Q4)], [], "2026-12-01");
    expect(p.blindSpots.filter((b) => b.kind === "goal-nothing-this-quarter").map((b) => b.subject)).toEqual(["P2", "P3", "Move abroad"]);
  });

  test("current period without a section", () => {
    const p = plan([root(), year(2026, GPS_2026)], [], "2026-12-01");
    expect(p.blindSpots.filter((b) => b.kind === "period-without-section").map((b) => b.subject)).toEqual(["2026-Q4", "2026-12"]);
    const none = plan([root()], [], "2026-12-01");
    expect(none.blindSpots.filter((b) => b.kind === "period-without-section").map((b) => b.subject)).toEqual(["2026"]);
  });

  test("a project in flight that serves nothing, and one with no task this week", () => {
    const p = plan([root(), year(2026, GPS_2026 + Q4), project("Lone", { circle: "Job", status: "active" }), project("Studies", { status: "focus", serves: "P1" })], [week("2026-W49", "**Studies**\n- [ ] write\n")], "2026-12-01");
    expect(p.blindSpots.filter((b) => b.kind === "project-serves-nothing").map((b) => b.subject)).toEqual(["Lone"]);
    expect(p.blindSpots.filter((b) => b.kind === "project-idle").map((b) => b.subject)).toEqual(["Lone"]);
  });

  test("strategy due within two weeks whose projects did nothing", () => {
    const p = plan([root(), year(2026, GPS_2026.replace("2027-02-01", "2026-12-10") + Q4), project("Seminar", { status: "active", serves: "P2" })], [week("2026-W49", "**Seminar**\n- [ ] x\n")], "2026-12-01");
    expect(p.blindSpots.filter((b) => b.kind === "strategy-idle").map((b) => b.subject)).toEqual(["S1 Syllabus agreed"]);
  });

  test("circles with nothing", () => {
    const p = plan([root(), year(2026, GPS_2026 + Q4)], [], "2026-12-01");
    expect(p.blindSpots.filter((b) => b.kind === "circle-empty").map((b) => b.subject)).toEqual(["Business", "Finances", "Physical health", "Personal life", "Spiritual life"]);
  });

  test("the check, the facts and the panel read the same function", () => {
    const p = plan([root(), year(2026, GPS_2026 + Q4 + "- [ ] Tidy the shed\n")], [], "2026-12-01");
    const { blindSpots: _, ...rest } = p;
    expect(computeBlindSpots(rest, "2026-12-01")).toEqual(p.blindSpots);
    for (const kind of ["serves-nothing", "period-without-section", "strategy-past-due"] as const)
      expect(p.problems.filter((x) => x.code === kind).length).toBe(p.blindSpots.filter((b) => b.kind === kind).length);
  });
});

describe("the new weekly note (2.19)", () => {
  const notes = [root(), project("Exoglia", { circle: "Business", status: "active" }), project("Studies", { circle: "Job", status: "focus" }), project("Budget", { circle: "Finances", status: "maintain" })];
  const active = week("2026-W48", "### Studies\n- [ ] write the intro\n- [x] done one [completion:: 2026-11-24]\n> [!exo-delegated]- Delegated (1) · initech · 13:00\n> - TL-1 · x\n\n### Budget\n- [ ] Submit CVP\n");
  const template = "Method: [[How to plan a week]]\n\n## Focus\n\n## Active Projects\n\n## Sunday Review & Planning\n";

  function next() {
    const p = buildPlan({ notes, weeks: [active], inboxes: [inbox("Projects/Studies/INBOX.md", "- [ ] a\n")], today: "2026-11-28" });
    const r = newWeekNote({ plan: p, activePath: active.path, activeText: active.text, template });
    if (!r.ok) throw new Error(r.problem.message);
    return r.week;
  }

  test("starts with its method line; carry-over keeps labels and leaves the delegated block behind", () => {
    const w = next();
    expect(w.text.startsWith("Method: [[How to plan a week]]\n")).toBe(true);
    expect(w.text).toContain("### Studies\n- [ ] write the intro [created:: 2026-11-23]\n> [!note]- Inbox\n> ![[Projects/Studies/INBOX]]\n");
    expect(w.text).not.toContain("exo-delegated");
    expect(w.carried).toBe(2);
  });

  test("inbox under each project: a label for every project in flight, with its inbox embedded", () => {
    const w = next();
    expect(w.text).toContain("### Exoglia\n> [!note]- Inbox\n> ![[Projects/Exoglia/INBOX]]\n");
    expect(w.emptyLabels).toEqual(["Exoglia"]);
    expect(w.embeds).toEqual(["Studies", "Budget", "Exoglia"]);
  });

  test("old task copied forward: the copy carries the date its age runs from", () => {
    expect(next().text).toContain("- [ ] Submit CVP [created:: 2026-11-23]");
  });
});
