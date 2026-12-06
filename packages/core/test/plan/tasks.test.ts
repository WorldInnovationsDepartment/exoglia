import { describe, expect, test } from "bun:test";
import { weekPeriod } from "../../src/index.ts";
import { inbox, plan, project, root, week } from "./helpers.ts";

const PROJECTS = [
  root(),
  project("Studies", { circle: "Job", status: "focus" }),
  project("Orion", { circle: "Job", status: "active" }),
];

describe("weekly note names", () => {
  test("ISO and old-style names", () => {
    expect(weekPeriod("Journal/Weeks/2026-W48.md")).toEqual({ start: "2026-11-23", end: "2026-11-29", week: "2026-W48", monday: "2026-11-23", style: "iso" });
    expect(weekPeriod("Journal/Weeks/2025-04-14 to 2025-04-21.md")?.end).toBe("2025-04-21");
    expect(weekPeriod("Journal/Weeks/2025-04-27 - 2025-05-04.md")?.monday).toBe("2025-04-21");
    expect(weekPeriod("Journal/Weeks/Notes.md")).toBeNull();
  });
});

describe("where tasks are read", () => {
  test("habit box above the task section and the review checklist are not tasks", () => {
    const p = plan(PROJECTS, [
      week("2026-W49", "**Studies**\n- [ ] one task\n", {
        before: "## This Week's ONE Thing\n### Personal\n- [ ] 📖 Read at 22:30 — 7/7 nights\n\n",
        after: "## Sunday 20:00–21:30 — 411 Review & Planning\n- [ ] Read the GPS\n",
      }),
    ]);
    expect(p.tasks.map((t) => t.text)).toEqual(["one task"]);
  });

  test("project inbox: a task in Projects/Exoglia/INBOX.md belongs to Exoglia", () => {
    const p = plan([root(), project("Exoglia", { circle: "Business", status: "active" })], [], "2026-11-30", {
      inboxes: [inbox("Projects/Exoglia/INBOX.md", "## Ideas\n- [ ] map zoom shortcuts\n")],
    });
    expect(p.tasks.map((t) => [t.place, t.project, t.text])).toEqual([["inbox", "Exoglia", "map zoom shortcuts"]]);
    expect(p.projects[0]!.inboxTasks).toBe(1);
  });

  test("two projects in one folder: the check fails naming both and the shared INBOX.md", () => {
    const p = plan([root(), project("Alpha", { circle: "Job", status: "active" }, "", "Projects/Initech"), project("Beta", { circle: "Job", status: "active" }, "", "Projects/Initech")]);
    const e = p.problems.find((x) => x.code === "shared-inbox")!;
    expect(e.severity).toBe("error");
    expect(e.message).toContain("Alpha");
    expect(e.message).toContain("Beta");
    expect(e.message).toContain("Projects/Initech/INBOX.md");
  });

  test("a project in a shared folder with an inbox of its own is fine", () => {
    const p = plan([root(), project("Alpha", { circle: "Job", status: "active" }, "", "Projects/Initech"), project("Beta", { circle: "Job", status: "active", inbox: '"Projects/Initech/Beta inbox.md"' }, "", "Projects/Initech")], [], "2026-11-30", {
      inboxes: [inbox("Projects/Initech/Beta inbox.md", "- [ ] b\n"), inbox("Projects/Initech/INBOX.md", "- [ ] a\n")],
    });
    expect(p.problems.filter((x) => x.code === "shared-inbox")).toEqual([]);
    expect(p.tasks.map((t) => [t.project, t.text])).toEqual([["Alpha", "a"], ["Beta", "b"]]);
  });

  test("callout lines are never tasks: the inbox embed and the delegated block", () => {
    const p = plan(PROJECTS, [week("2026-W49", "**Studies**\n- [ ] one task\n> [!note]- Inbox\n> ![[Projects/Studies/INBOX]]\n> - [ ] inside a callout\n> [!exo-delegated]- Delegated (1) · acme · 14:00\n> - ATL-1 · something · Tom · In Review · 16d\n")]);
    expect(p.tasks.map((t) => t.text)).toEqual(["one task"]);
  });

  test("task in progress, carried line, placeholder", () => {
    const p = plan(PROJECTS, [
      week("2026-W48", "**Studies**\n- [>] carried on\n"),
      week("2026-W49", "**Studies**\n- [/] become acceptable (article)\n- [ ] \n"),
    ]);
    expect(p.tasks.map((t) => [t.status, t.text])).toEqual([["started", "become acceptable (article)"]]);
  });
});

describe("grouping under labels", () => {
  test("bold label under an area heading: the tasks belong to the project", () => {
    const p = plan(PROJECTS, [week("2026-W49", "### Personal\n**Studies**\n- [ ] a\n- [ ] b\n- [ ] c\n- [ ] d\n")]);
    expect(p.tasks.map((t) => t.project)).toEqual(["Studies", "Studies", "Studies", "Studies"]);
    expect(p.problems.filter((x) => x.code === "unresolved-label")).toEqual([]);
  });

  test("label that names a circle", () => {
    const p = plan(PROJECTS, [week("2026-W49", "### Finances\n- [ ] check the insurance\n")]);
    expect(p.tasks.map((t) => [t.project, t.circle, t.unsorted])).toEqual([[null, "Finances", false]]);
  });

  test("unknown label under a known one: tasks belong to that project, the check warns about the label", () => {
    const p = plan(PROJECTS, [week("2026-W49", "### Orion\n- [ ] a\n**AI Strategy**\n- [ ] b\n")]);
    expect(p.tasks.map((t) => [t.project, t.label])).toEqual([
      ["Orion", "Orion"],
      ["Orion", "AI Strategy"],
    ]);
    const w = p.problems.filter((x) => x.code === "unresolved-label");
    expect(w.length).toBe(1);
    expect(w[0]!.message).toContain("`AI Strategy`");
    expect(w[0]!.severity).toBe("warning");
  });

  test("unknown area: unsorted under the label as written, and named", () => {
    const p = plan(PROJECTS, [week("2026-W49", "### Writing Desk\n- [ ] connect a channel\n")]);
    expect(p.tasks.map((t) => [t.unsorted, t.label])).toEqual([[true, "Writing Desk"]]);
    expect(p.problems.find((x) => x.code === "unresolved-label")?.message).toContain("Writing Desk");
  });

  test("Inbox and no label: unsorted without a warning", () => {
    const p = plan(PROJECTS, [week("2026-W49", "- [ ] before any label\n### Inbox\n- [ ] buy a present\n")]);
    expect(p.tasks.map((t) => [t.unsorted, t.label])).toEqual([
      [true, null],
      [true, "Inbox"],
    ]);
    expect(p.problems.filter((x) => x.code === "unresolved-label")).toEqual([]);
  });

  test("a subtask belongs to its parent's project and points at its parent", () => {
    const p = plan(PROJECTS, [week("2026-W49", "**Studies**\n- [ ] parent\n\t- [ ] child\n")]);
    expect(p.tasks[1]!.project).toBe("Studies");
    expect(p.tasks[1]!.parent).toBe(p.tasks[0]!.handle);
  });
});

describe("the active week", () => {
  test("old unchecked boxes do not count as open tasks", () => {
    const p = plan(PROJECTS, [week("2026-W47", "**Studies**\n- [ ] old one\n- [ ] old two\n"), week("2026-W48", "**Studies**\n- [ ] current\n")]);
    expect(p.tasks.filter((t) => t.status === "todo").map((t) => t.text)).toEqual(["current"]);
    expect(p.projects.find((x) => x.title === "Studies")!.openTasks).toBe(1);
  });

  test("Monday before planning: week 48 is active and the current week has no note", () => {
    const p = plan(PROJECTS, [week("2026-W48", "**Studies**\n- [ ] x\n")], "2026-11-30");
    expect(p.weeks.active).toBe("Journal/Weeks/2026-W48.md");
    expect(p.weeks.current).toBe("2026-W49");
    expect(p.weeks.currentHasNote).toBe(false);
  });

  test("from Friday, the next week's note is active once it exists; the ending week's unchecked lines are history", () => {
    const p = plan(PROJECTS, [week("2026-W48", "- [>] a\n- [x] done here [completion:: 2026-11-25]\n"), week("2026-W49", "- [ ] a\n- [ ] picked\n")], "2026-11-27");
    expect(p.weeks.active).toBe("Journal/Weeks/2026-W49.md");
    expect(p.weeks.activeWeek).toBe("2026-W49");
    expect(p.weeks.ahead).toBe(true);
    expect(p.weeks.current).toBe("2026-W48");
    expect(p.weeks.currentHasNote).toBe(true);
    expect(p.weeks.upcoming).toBe(null);
    expect(p.tasks.filter((t) => t.place === "week").map((t) => t.text)).toEqual(["a", "picked"]);
    expect(p.tasks.find((t) => t.text === "done here")).toMatchObject({ place: "history", week: "2026-W48" });
  });

  test("a note two weeks ahead is never active, even from Friday", () => {
    const p = plan(PROJECTS, [week("2026-W48", "- [ ] a\n"), week("2026-W50", "- [ ] far\n")], "2026-11-28");
    expect(p.weeks.active).toBe("Journal/Weeks/2026-W48.md");
    expect(p.weeks.ahead).toBe(false);
    expect(p.weeks.upcoming).toBe("Journal/Weeks/2026-W50.md");
  });

  test("a note for the following week is not active yet and is reported as upcoming", () => {
    const p = plan(PROJECTS, [week("2026-W48", "- [ ] a\n"), week("2026-W49", "- [ ] b\n")], "2026-11-26");
    expect(p.weeks.active).toBe("Journal/Weeks/2026-W48.md");
    expect(p.weeks.upcoming).toBe("Journal/Weeks/2026-W49.md");
    expect(p.tasks.map((t) => t.text)).toEqual(["a"]);
  });
});

describe("done history", () => {
  test("done in week 47 by its completion date", () => {
    const p = plan(PROJECTS, [week("2026-W47", "**Studies**\n- [x] send the draft [completion:: 2026-11-19]\n"), week("2026-W48", "- [ ] x\n")], "2026-11-24");
    const t = p.tasks.find((x) => x.text === "send the draft")!;
    expect([t.place, t.project, t.closedOn, t.week]).toEqual(["history", "Studies", "2026-11-19", "2026-W47"]);
  });

  test("checked by hand without a date: counted on the Sunday of its note's week", () => {
    const p = plan(PROJECTS, [week("2026-W46", "**Orion**\n- [x] Align with CS\n"), week("2026-W48", "- [ ] x\n")], "2026-11-24");
    const t = p.tasks.find((x) => x.text === "Align with CS")!;
    expect([t.closedOn, t.week]).toEqual(["2026-11-15", "2026-W46"]);
  });
});

describe("task age", () => {
  const weeks = Array.from({ length: 10 }, (_, k) => week(`2026-W${39 + k}`, "### Initech\n- [ ] Submit the application\n"));

  test("carried by copying: age runs from 2026-09-21, ten weeks", () => {
    const p = plan([root()], weeks, "2026-11-30");
    const t = p.tasks.find((x) => x.place === "week")!;
    expect(t.ageFrom).toBe("2026-09-21");
    expect(Math.floor(t.ageDays! / 7)).toBe(10);
  });

  test("a gap in the run ends it", () => {
    const broken = weeks.map((w, k) => (k === 5 ? week("2026-W44", "### Initech\n- [ ] something else\n") : w));
    expect(plan([root()], broken, "2026-11-30").tasks.find((x) => x.place === "week")!.ageFrom).toBe("2026-11-02");
  });

  test("stamped task: age runs from created, whatever older notes hold", () => {
    const stamped = [...weeks.slice(0, 9), week("2026-W48", "### Initech\n- [ ] Submit the application [created:: 2026-11-24]\n")];
    expect(plan([root()], stamped, "2026-11-30").tasks.find((x) => x.place === "week")!.ageFrom).toBe("2026-11-24");
  });
});

describe("milestones", () => {
  const roadmap = "\n## Roadmap\n- [x] Pre-defense [due:: 2026-11-10]\n- [ ] Defense [due:: 2027-03-01]\n- [ ] Extended session [due:: 2026-12-25]\n- [ ] Bound copies\n";

  test("next milestone: the unreached one with the earliest date", () => {
    const p = plan([root(), project("Studies", { circle: "Job", status: "focus" }, roadmap)]);
    expect(p.projects[0]!.nextMilestone).toMatchObject({ text: "Extended session", due: "2026-12-25" });
  });

  test("milestone without a date: listed after the dated ones, and warned about", () => {
    const p = plan([root(), project("Studies", { circle: "Job", status: "focus" }, roadmap)]);
    expect(p.milestones.map((m) => m.text)).toEqual(["Pre-defense", "Extended session", "Defense", "Bound copies"]);
    const w = p.problems.find((x) => x.code === "milestone-without-date")!;
    expect(w.severity).toBe("warning");
    expect(w.message).toContain("Bound copies");
  });
});

describe("tasks for a day (2.16)", () => {
  test("today's tasks: two lines scheduled for 2026-12-01", () => {
    const p = plan(PROJECTS, [week("2026-W49", "**Studies**\n- [ ] a [scheduled:: 2026-12-01]\n- [ ] b [scheduled:: 2026-12-01]\n- [ ] c\n")], "2026-12-01");
    expect(p.tasks.filter((t) => t.scheduled === "2026-12-01").map((t) => t.text)).toEqual(["a", "b"]);
  });

  test("day that passed: an open task scheduled for 2026-11-28 is listed with 3 days", () => {
    const p = plan(PROJECTS, [week("2026-W49", "**Studies**\n- [ ] late [scheduled:: 2026-11-28]\n- [x] done late [scheduled:: 2026-11-28] [completion:: 2026-11-29]\n")], "2026-12-01");
    const b = p.blindSpots.filter((x) => x.kind === "scheduled-passed");
    expect(b.map((x) => [x.subject, x.days])).toEqual([["late", 3]]);
  });
});

describe("move tags (2.16)", () => {
  test("tags are read as separate words on task lines; a tag inside a word is not", () => {
    const p = plan(PROJECTS, [week("2026-W49", "**Studies**\n- [ ] fix #include order\n- [ ] send it #w #d\n- [ ] a#i b\n- [ ] #inbox first\n")], "2026-12-01");
    expect(p.tasks.map((t) => t.tags)).toEqual([[], ["week", "day"], [], ["inbox"]]);
  });

  test("a tag inside a field is not read", () => {
    const p = plan(PROJECTS, [week("2026-W49", "**Studies**\n- [ ] x [note:: see #i]\n")], "2026-12-01");
    expect(p.tasks[0]!.tags).toEqual([]);
  });

  test("ticket field and ticket link", () => {
    const p = plan(PROJECTS, [week("2026-W49", "**Studies**\n- [ ] retry queue [ticket:: ORN-142]\n- [ ] docs [ticket:: orion:AI-666]\n")], "2026-12-01");
    expect(p.tasks.map((t) => t.ticket)).toEqual([
      { key: "ORN-142", source: null },
      { key: "AI-666", source: "orion" },
    ]);
  });
});
