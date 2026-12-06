// exo plan, exo task, exo week: the scenarios of plan-registry, plan-tasks, plan-migration and the
// note write path, against the sample plan vault (fixtures/vault-plan). EXO_NOW defaults to Monday
// 2026-11-23 of 2026-W48.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cleanupTemps } from "./helpers/repo.ts";
import { changedLines, makePlanVault } from "./helpers/plan-vault.ts";

afterAll(cleanupTemps);

type J = Record<string, unknown>;
const NOW_W48 = "2026-11-24T10:00:00.000Z";

describe("listing (3.1, 3.9)", () => {
  test("project note moved: still the same project with the same tasks", async () => {
    const v = makePlanVault();
    mkdirSync(join(v.root, "Projects/Hobbies/Choir"), { recursive: true });
    v.git(["mv", "Projects/Hobbies/Choir.md", "Projects/Hobbies/Choir/Choir.md"]);
    const r = await v.exo(["--json", "plan", "show", "Choir"]);
    expect(r.code).toBe(0);
    expect((r.json as J).record).toMatchObject({ path: "Projects/Hobbies/Choir/Choir.md", openTasks: 1 });
  });

  test("template with a plan property is not a record", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "projects"]);
    expect((r.json as { projects: { path: string }[] }).projects.map((p) => p.path)).not.toContain("Templates/Project Template.md");
  });

  test("a note in Archive/ is not a record", async () => {
    const v = makePlanVault();
    v.write("Archive/Projects/Old/Old.md", "---\nplan: project\nstatus: active\ncircle: Job\n---\n");
    const r = await v.exo(["--json", "plan", "projects"]);
    expect((r.json as { projects: { path: string }[] }).projects.map((p) => p.path)).not.toContain("Archive/Projects/Old/Old.md");
  });
});

describe("reading commands (3.2, 3.9)", () => {
  test("projects in focus: each with circle, year goal, owner, next milestone and open tasks", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "projects", "--status", "focus"]);
    expect(r.code).toBe(0);
    const ps = (r.json as { projects: J[] }).projects;
    expect(ps.map((p) => p.title)).toEqual(["Atlas", "Thesis"]);
    expect(ps[1]).toMatchObject({ circle: "Job", serves: "P1 Finish the thesis", owner: null, openTasks: 5, inboxTasks: 2, nextMilestone: { text: "Extended session", due: "2026-12-25" } });
    expect(ps[0]).toMatchObject({ owner: { name: "Mira Stone" }, delegated: true });
  });

  test("priority shown with what serves it: strategies, commitments and rocks, projects", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "show", "P1"]);
    expect(r.code).toBe(0);
    const j = r.json as { record: J; strategies: J[]; commitments: J[]; projects: J[] };
    expect(j.record).toMatchObject({ title: "P1 Finish the thesis", circle: "Job" });
    expect(j.strategies.map((s) => [s.text, s.due])).toEqual([
      ["S1 First full draft", "2026-09-30"],
      ["S2 Thesis to the department", "2026-11-20"],
      ["S3 Extended session passed", "2026-12-25"],
    ]);
    expect(j.commitments.map((c) => c.period)).toEqual(["2026-Q3", "2026-09", "2026-Q4", "2026-11", "2026-12"]);
    expect(j.projects.map((p) => p.title)).toEqual(["Thesis"]);
    const text = await v.exo(["plan", "show", "[[2026#P1 Finish the thesis]]"]);
    expect(text.stdout).toContain("[ ] S2 Thesis to the department · 2026-11-20, 3 day(s) late");
  });

  test("shown by alias", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "show", "Dissertation"]);
    expect(r.code).toBe(0);
    expect((r.json as J).record).toMatchObject({ title: "Thesis" });
  });

  test("goals of every horizon", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "goals"]);
    const gs = (r.json as { goals: J[] }).goals;
    expect(gs.map((g) => g.horizon)).toEqual(["someday", "someday", "five-year", "five-year", "year", "year", "year", "year"]);
    const five = await v.exo(["--json", "plan", "goals", "--horizon", "five-year", "--circle", "Job"]);
    expect((five.json as { goals: J[] }).goals.map((g) => g.title)).toEqual(["Teach a course of my own at a university"]);
  });

  test("the quarter and the month", async () => {
    const v = makePlanVault();
    const q = await v.exo(["plan", "quarter"]);
    expect(q.stdout).toContain("2026-Q4 · Q4 · Oct–Dec");
    expect(q.stdout).toContain("Focus: thesis to the department, the seminar syllabus drafted");
    expect(q.stdout).toContain("October: no section\nNovember: 2 rock(s)\nDecember: 3 rock(s)");
    const m = await v.exo(["plan", "month", "2026-12"]);
    expect(m.stdout).toContain("[ ] Tidy the shed · serves nothing");
    const none = await v.exo(["plan", "month", "2027-01"]);
    expect(none.stdout).toContain("2027-01 has no plan yet: exo plan period new 2027-01");
  });

  test("misspelt status: the check exits 1 and names the value", async () => {
    const v = makePlanVault();
    v.write("Projects/Hobbies/Choir.md", v.read("Projects/Hobbies/Choir.md").replace("status: active", "status: actve"));
    const r = await v.exo(["plan", "check"]);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("unknown status `actve`");
  });

  test("warnings only: the check exits 0, and names what is outside the plan", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "check"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("milestone `Print the bound copies` of Thesis has no due date");
    expect(r.stdout).toContain("strategy `S2 Thesis to the department` of P1 Finish the thesis is 3 day(s) past its date 2026-11-20");
    expect(r.stdout).toContain("3 note(s) and 11 unchecked task line(s) are outside the plan");
    expect(r.stdout).toMatch(/^ok: /m);
  });

  test("outline: the vision, this year and its goals with their projects", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("2026: By Jul 2027 the thesis is defended and the first seminar taught");
    expect(r.stdout).toContain("Job\n  five years: Teach a course of my own at a university · 2031-07-31\n  P1 Finish the thesis · 1 of 3 strategies reached");
    expect(r.stdout).toContain("    project Thesis · focus");
    expect(r.stdout).toContain("Spiritual life\n  nothing planned");
  });

  test("review: projects due, never reviewed first", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "review"]);
    expect((r.json as { due: J[] }).due.map((d) => d.title)).toEqual(["Budget", "Pottery", "Thesis"]);
  });

  test("no root: nothing listed, the command that creates it is named", async () => {
    const v = makePlanVault();
    v.write("Plan/Vision.md", "# Vision\n");
    const r = await v.exo(["plan"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("exo plan adopt");
  });
});

describe("the note write path (3.3)", () => {
  test("agent host: a clone that is not a note editor refuses and says where notes are edited", async () => {
    const v = makePlanVault({ editor: false });
    const before = v.read("Journal/Weeks/2026-W48.md");
    const r = await v.exo(["task", "add", "test"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("notes are edited on the Mac");
    expect(v.read("Journal/Weeks/2026-W48.md")).toBe(before);
  });

  test("rebase in progress: nothing is written and the error says to finish or abort it", async () => {
    const v = makePlanVault();
    const gitDir = v.git(["rev-parse", "--absolute-git-dir"]).trim();
    mkdirSync(join(gitDir, "rebase-merge"));
    const r = await v.exo(["task", "add", "test"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("rebase");
    expect(r.stderr).toContain("abort");
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("the edit stays uncommitted: git status shows the note modified, no commit is made", async () => {
    const v = makePlanVault();
    const head = v.git(["rev-parse", "HEAD"]);
    const r = await v.exo(["task", "add", "buy a present"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(v.git(["status", "--porcelain"]).trim()).toBe("M Journal/Weeks/2026-W48.md");
    expect(v.git(["rev-parse", "HEAD"])).toBe(head);
  });
});

describe("records (3.4, 3.10)", () => {
  test("status change: only the status and updated lines change", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "set", "Bakery", "status=active"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(changedLines(v, "Projects/Bakery/Bakery.md")).toEqual(["-status: someday", "+status: active", "+updated: 2026-11-24"]);
  });

  test("invalid date: nothing changes and the error names the value", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "set", "Thesis", "due=2027-02-30"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("2027-02-30");
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("an unknown circle is refused by validation against the plan", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "set", "Choir", "circle=Career"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("unknown circle `Career`");
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("a year goal is not set through the tool", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "set", "P1", "status=done"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("year goal");
  });

  test("path already taken: nothing is written and the error names the path", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "new", "project", "Thesis", "circle=Job"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Projects/Thesis/Thesis.md");
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("new project: front matter, its method line and an empty Roadmap", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "new", "project", "Stand-up", "serves=P2", "aliases=Standup"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    const text = v.read("Projects/Stand-up/Stand-up.md");
    expect(text).toContain("plan: project\nserves: P2\naliases: [Standup]\nstatus: active\n---\nMethod: [[How to run a project]]\n\n# Stand-up\n\n## Roadmap\n");
    const show = await v.exo(["--json", "plan", "show", "Standup"]);
    expect((show.json as J).record).toMatchObject({ circle: "Job", serves: "P2 Teach one seminar", problems: [] });
  });

  test("milestone added and reached", async () => {
    const v = makePlanVault();
    expect((await v.exo(["plan", "milestone", "add", "Thesis", "Defense rehearsal", "--due", "2027-02-20"])).code).toBe(0);
    expect(v.read("Projects/Thesis/Thesis.md")).toContain("- [ ] Print the bound copies\n- [ ] Defense rehearsal [due:: 2027-02-20]\n");
    const r = await v.exo(["plan", "milestone", "done", "Thesis", "Extended session"], { env: { EXO_NOW: "2026-12-25T10:00:00.000Z" } });
    expect(r.code).toBe(0);
    expect(v.read("Projects/Thesis/Thesis.md")).toContain("- [x] Extended session [due:: 2026-12-25] [completion:: 2026-12-25]\n");
  });

  test("milestone moved to another date; an undated one gains its date", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "milestone", "due", "Thesis", "Defense rehearsal", "--due", "2027-02-27"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('no open milestone of Thesis matches "Defense rehearsal"');
    const moved = await v.exo(["plan", "milestone", "due", "Thesis", "Extended session", "--due", "2027-01-15"]);
    expect(moved.code).toBe(0);
    expect(moved.stdout).toContain("Extended session, 2026-12-25 → 2027-01-15");
    const dated = await v.exo(["plan", "milestone", "due", "Thesis", "Print the bound copies", "--due", "2027-03-01"]);
    expect(dated.code).toBe(0);
    const t = v.read("Projects/Thesis/Thesis.md");
    expect(t).toContain("- [ ] Print the bound copies [due:: 2027-03-01]\n");
    expect(t).toContain("- [ ] Extended session [due:: 2027-01-15]\n");
    expect((await v.exo(["plan", "milestone", "due", "Thesis", "Extended session", "--due", "2027-02-30"])).code).toBe(1);
  });

  test("existing project page adopted: front matter gains the plan properties, the body its method line", async () => {
    const v = makePlanVault();
    const body = "# Notes on sources\n\nA project page that is not the project record.\n";
    v.write("Projects/Sources/Sources.md", `---\ntitle: "Sources"\ntype: project\n---\n${body}`);
    v.git(["add", "-A"]);
    v.git(["commit", "-qm", "page"]);
    const r = await v.exo(["plan", "adopt", "Projects/Sources/Sources.md", "--as", "project", "status=focus", "serves=P1"]);
    expect(r.code).toBe(0);
    expect(v.read("Projects/Sources/Sources.md")).toBe(`---\ntitle: "Sources"\ntype: project\nplan: project\nstatus: focus\nserves: P1\n---\nMethod: [[How to run a project]]\n${body}`);
  });
});

describe("periods (3.12)", () => {
  test("month scaffolded: the year note is created, then the quarter and the month", async () => {
    const v = makePlanVault();
    expect((await v.exo(["plan", "period", "new", "2027"])).code).toBe(0);
    const r = await v.exo(["plan", "period", "new", "2027-01"]);
    expect(r.code).toBe(0);
    expect(v.read("Plan/Years/2027.md")).toContain("## Personal\n\n## Q1 · Jan–Mar\nMethod: [[How to plan a quarter]]\n\n### January\nMethod: [[How to plan a month]]\n");
  });

  test("section already there: nothing written, the section named", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "period", "new", "2026-12"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("December");
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("today's tasks, and the days that passed", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "tasks", "--today"]);
    const j = r.json as { tasks: J[]; passed: J[] };
    expect(j.tasks.map((t) => t.text)).toEqual(["rewrite the introduction"]);
    expect(j.passed.map((t) => [t.text, t.daysPassed])).toEqual([["send the draft to the supervisor", 3]]);
  });
});

describe("tasks (3.5, 3.10)", () => {
  test("task for a project: appended after the last task under its label", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "add", "write the introduction", "--project", "Thesis"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(changedLines(v, "Journal/Weeks/2026-W48.md")).toEqual(["+- [ ] write the introduction [created:: 2026-11-24]"]);
    expect(v.read("Journal/Weeks/2026-W48.md")).toContain("- [ ] print the forms #d\n- [ ] write the introduction [created:: 2026-11-24]\n→ next: ");
  });

  test("no target: appended under Inbox; --day puts it on today", async () => {
    const v = makePlanVault();
    await v.exo(["task", "add", "buy a present", "--day"], { env: { EXO_NOW: NOW_W48 } });
    expect(v.read("Journal/Weeks/2026-W48.md")).toContain("### Inbox\n- [ ] buy batteries [created:: 2026-11-20]\n- [ ] buy a present [created:: 2026-11-24] [scheduled:: 2026-11-24]\n");
  });

  test("into a project's inbox: the week is unchanged", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "add", "map zoom shortcuts", "--project", "Garden", "--inbox"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(v.git(["status", "--porcelain"]).trim()).toBe("M Projects/Garden/INBOX.md");
    expect(v.read("Projects/Garden/INBOX.md").trimEnd().split("\n").pop()).toBe("- [ ] map zoom shortcuts [created:: 2026-11-24]");
  });

  test("an inbox that does not exist yet is created with its method line", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "add", "plan the budget review", "--project", "Budget", "--inbox"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(v.read("Projects/Budget/INBOX.md")).toBe("---\ntitle: \"Inbox · Budget\"\ncreated: 2026-11-24\nupdated: 2026-11-24\ntype: plan\ntags: [plan, inbox]\nai_page: true\n---\nMethod: [[Inboxes and tags]]\n\n# Inbox · Budget\n\n- [ ] plan the budget review [created:: 2026-11-24]\n");
  });

  test("unknown project: nothing written, the nearest project names listed", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "add", "x", "--project", "Garde"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("nearest: Garden");
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("two matches: nothing changes and both come back with their handles", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "task", "done", "buy"]);
    expect(r.code).toBe(1);
    const cands = ((r.json as J).details as { candidates: J[] }).candidates;
    expect(cands.map((c) => c.text)).toEqual(["buy mulch", "buy batteries"]);
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("done by handle; a stale handle is refused", async () => {
    const v = makePlanVault();
    const list = await v.exo(["--json", "plan", "tasks", "--project", "Thesis"]);
    const t = (list.json as { tasks: J[] }).tasks.find((x) => x.text === "Submit the grant application")!;
    const done = await v.exo(["task", "done", String(t.handle)], { env: { EXO_NOW: "2026-12-02T10:00:00.000Z" } });
    expect(done.code).toBe(0);
    expect(changedLines(v, "Journal/Weeks/2026-W48.md")).toEqual(["-- [ ] Submit the grant application", "+- [x] Submit the grant application [completion:: 2026-12-02]"]);
    const again = await v.exo(["task", "reopen", String(t.handle)]);
    expect(again.code).toBe(1);
    expect(again.stderr).toContain("List the tasks again");
  });

  test("deferred task: the line leaves the week and joins the project's inbox with the same fields", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "move", "plant the tulips", "--inbox"]);
    expect(r.code).toBe(0);
    expect(changedLines(v, "Journal/Weeks/2026-W48.md")).toEqual(["-- [ ] plant the tulips"]);
    expect(changedLines(v, "Projects/Garden/INBOX.md")).toEqual(["+- [ ] plant the tulips [created:: 2026-11-16]"]);
  });

  test("task without a project: moved to Plan/INBOX.md", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "move", "buy batteries", "--inbox"]);
    expect(r.code).toBe(0);
    expect(changedLines(v, "Plan/INBOX.md")).toEqual(["+- [ ] buy batteries [created:: 2026-11-20]"]);
  });

  test("picked for the week by command", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "move", "water the thujas", "--week"]);
    expect(r.code).toBe(0);
    expect(changedLines(v, "Projects/Garden/INBOX.md")).toEqual(["-- [ ] water the thujas in winter"]);
    expect(v.read("Journal/Weeks/2026-W48.md")).toContain("**Garden**\n- [ ] plant the tulips\n- [ ] water the thujas in winter [created:: 2026-11-23]\n");
  });

  test("given to a project: the line leaves Plan/INBOX.md and joins that project's inbox, keeping its age", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "move", "replace the bulb", "--project", "Garden"]);
    expect(r.code).toBe(0);
    expect(changedLines(v, "Plan/INBOX.md")).toEqual(["-- [ ] replace the bulb in the hallway [created:: 2026-11-18]"]);
    expect(changedLines(v, "Projects/Garden/INBOX.md")).toEqual(["+- [ ] replace the bulb in the hallway [created:: 2026-11-18]"]);
  });

  test("given to the project it is already in: nothing changes", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "move", "water the thujas", "--project", "Garden"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("already in the inbox of Garden");
    expect(changedLines(v, "Projects/Garden/INBOX.md")).toEqual([]);
  });

  test("--project with --week is refused", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "move", "replace the bulb", "--project", "Garden", "--week"]);
    expect(r.code).not.toBe(0);
    expect(changedLines(v, "Plan/INBOX.md")).toEqual([]);
  });

  test("tasks older than four weeks, oldest first", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "tasks", "--older-than", "28"]);
    expect((r.json as { tasks: J[] }).tasks.map((t) => t.text)).toEqual(["Submit the grant application", "reread the methods chapter"]);
  });
});

describe("a task on a day of the week (--on)", () => {
  test("on Thursday of the active week: the line carries that day", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "add", "call the bank", "--on", "2026-11-26"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(v.read("Journal/Weeks/2026-W48.md")).toContain("- [ ] call the bank [created:: 2026-11-24] [scheduled:: 2026-11-26]");
  });

  test("a day in the past, after the week, or with --inbox or --day is refused and nothing changes", async () => {
    const v = makePlanVault();
    for (const extra of [["--on", "2026-11-23"], ["--on", "2026-11-30"], ["--on", "2026-11-26", "--inbox"], ["--on", "2026-11-26", "--day"], ["--on", "26.11"]]) {
      const r = await v.exo(["task", "add", "x", ...extra], { env: { EXO_NOW: NOW_W48 } });
      expect(r.code).toBe(1);
    }
    expect(v.git(["status", "--porcelain"])).toBe("");
  });
});

describe("the sweep (3.11)", () => {
  test("the four tags: to the inbox, into the week, on today", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "task", "sweep"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    const j = r.json as { applied: J[]; refused: J[] };
    expect(j.applied.map((x) => [x.tag, x.text])).toEqual([
      ["inbox", "idea: a glossary of terms"],
      ["day", "print the forms"],
      ["week", "get the act signed by the department"],
    ]);
    const w = v.read("Journal/Weeks/2026-W48.md");
    expect(w).toContain("- [ ] print the forms [scheduled:: 2026-11-24]\n- [ ] get the act signed by the department [created:: 2026-11-02]\n→ next: ");
    expect(w).not.toContain("glossary");
    expect(v.read("Projects/Thesis/INBOX.md")).toContain("- [x] compile the bibliography [completion:: 2026-11-12]\n- [ ] idea: a glossary of terms [created:: 2026-11-23]\n");
    expect(v.read("Projects/Thesis/INBOX.md")).not.toContain("department");
  });

  test("dry run writes nothing", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "sweep", "--dry-run"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("a move writes both notes or neither", async () => {
    const v = makePlanVault();
    // The target inbox cannot be read: a folder stands at its path.
    v.git(["rm", "-q", "Projects/Thesis/INBOX.md"]);
    v.git(["commit", "-qm", "no inbox"]);
    mkdirSync(join(v.root, "Projects/Thesis/INBOX.md"));
    const r = await v.exo(["task", "sweep"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).not.toBe(0);
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("a sweep with nothing to do writes nothing", async () => {
    const v = makePlanVault();
    await v.exo(["task", "sweep"], { env: { EXO_NOW: NOW_W48 } });
    v.git(["add", "-A"]);
    v.git(["commit", "-qm", "swept"]);
    const r = await v.exo(["task", "sweep"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.stdout).toContain("Nothing to sweep.");
    expect(v.git(["status", "--porcelain"])).toBe("");
  });
});

describe("migration (plan-migration)", () => {
  test("inventory: task files outside the plan, without past weeks, daily notes and plan: none", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "inventory"]);
    expect((r.json as { items: J[] }).items).toEqual([
      { path: "Projects/INBOX.md", open: 6 },
      { path: "Projects/Garden/TASKS.md", open: 3 },
      { path: "Projects/Thesis/ROADMAP.md", open: 2 },
    ]);
  });

  test("task file of a project imported into its inbox; the report gains the entry", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "import", "Projects/Garden/TASKS.md", "--to", "inbox", "--project", "Garden"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(changedLines(v, "Projects/Garden/INBOX.md")).toEqual([
      "+- [ ] order compost [created:: 2026-11-24]",
      "+- [ ] fix the hose reel [created:: 2026-11-24]",
      "+- [ ] prune the raspberries [created:: 2026-11-24]",
    ]);
    expect(v.read("Projects/Garden/TASKS.md")).toContain("- [x] rake the leaves\n");
    expect(v.read("Plan/Migration.md")).toContain("## 2026-11-24 · import\n- source: Projects/Garden/TASKS.md\n- target: Projects/Garden/INBOX.md\n- lines: 3\n");
  });

  test("one section of the old inbox: those lines leave it, subtasks with them, every other line unchanged", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "import", "Projects/INBOX.md", "--section", "Thesis", "--to", "inbox", "--project", "Thesis"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(changedLines(v, "Projects/INBOX.md")).toEqual(["-- [ ] prepare the slides for the seminar", "-\t- [ ] outline", "-\t- [ ] figures", "-\t- [ ] rehearsal", "-\t- [x] book the room"]);
    expect(v.read("Projects/Thesis/INBOX.md")).toContain("- [ ] prepare the slides for the seminar [created:: 2026-11-24]\n\t- [ ] outline\n\t- [ ] figures\n\t- [ ] rehearsal\n");
  });

  test("dated lines of a roadmap file become milestones", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "import", "Projects/Thesis/ROADMAP.md", "--to", "roadmap", "--project", "Thesis", "--dated"]);
    expect(r.code).toBe(0);
    expect(v.read("Projects/Thesis/Thesis.md")).toContain("- [ ] Print the bound copies\n- [ ] Submit to the journal [due:: 2026-12-15]\n");
    expect(v.read("Projects/Thesis/ROADMAP.md")).toContain("- [ ] Ask about the printing office");
  });

  test("line still alive in an old week: copied with the date its age runs from; the old week unchanged", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "import", "Journal/Weeks/2026-W41.md", "--match", "order bulbs", "--to", "inbox", "--project", "Garden"]);
    expect(r.code).toBe(0);
    expect(changedLines(v, "Journal/Weeks/2026-W41.md")).toEqual([]);
    expect(changedLines(v, "Projects/Garden/INBOX.md")).toEqual(["+- [ ] order bulbs [created:: 2026-10-05]"]);
  });

  test("dropped lines are marked dropped and listed in the report", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "import", "Projects/INBOX.md", "--section", "Garden", "--drop"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(v.read("Projects/INBOX.md")).toContain("- [-] ask the neighbour about the fence [cancelled:: 2026-11-24]");
    expect(v.read("Plan/Migration.md")).toContain("- dropped:\n  - ask the neighbour about the fence\n  - find a winter cover\n");
  });

  test("a dropped task takes its open subtasks with it", async () => {
    const v = makePlanVault();
    const r = await v.exo(["task", "import", "Projects/INBOX.md", "--match", "prepare the slides", "--drop"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(v.read("Projects/INBOX.md")).toContain(
      "- [-] prepare the slides for the seminar [cancelled:: 2026-11-24]\n\t- [-] outline [cancelled:: 2026-11-24]\n\t- [-] figures [cancelled:: 2026-11-24]\n\t- [-] rehearsal [cancelled:: 2026-11-24]\n",
    );
  });

  test("--line names one open subtask: only that line is dropped", async () => {
    const v = makePlanVault();
    const lineNo = v.read("Projects/INBOX.md").split("\n").indexOf("\t- [ ] figures") + 1;
    const r = await v.exo(["task", "import", "Projects/INBOX.md", "--line", String(lineNo), "--drop"], { env: { EXO_NOW: NOW_W48 } });
    expect(r.code).toBe(0);
    expect(v.read("Projects/INBOX.md")).toContain("- [ ] prepare the slides for the seminar\n\t- [ ] outline\n\t- [-] figures [cancelled:: 2026-11-24]\n\t- [ ] rehearsal\n");
  });

  test("ignore: plan: none added, the body unchanged", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "ignore", "Projects/Thesis/ROADMAP.md"]);
    expect(r.code).toBe(0);
    expect(changedLines(v, "Projects/Thesis/ROADMAP.md")).toEqual(["+plan: none"]);
  });

  test("retire: refused while unchecked lines remain; then moved to Archive/, links by path rewritten", async () => {
    const v = makePlanVault();
    const no = await v.exo(["plan", "retire", "Projects/Garden/TASKS.md"]);
    expect(no.code).toBe(1);
    expect(no.stderr).toContain("3 unchecked task line(s)");
    v.write("Projects/Garden/Garden.md", `${v.read("Projects/Garden/Garden.md")}\nSee [[Construct/Circles of life|the circles]] and [[Circles of life]].\n`);
    v.git(["commit", "-qam", "links"]);
    const r = await v.exo(["plan", "retire", "Construct/Circles of life.md"]);
    expect(r.code).toBe(0);
    expect(v.read("Archive/Construct/Circles of life.md")).toContain("1. Job");
    expect(v.read("Projects/Garden/Garden.md")).toContain("See [[Archive/Construct/Circles of life|the circles]] and [[Circles of life]].");
  });

  test("move: a note whose name other notes already share still moves, links by path rewritten", async () => {
    const v = makePlanVault();
    v.write("Notes/Draft/ROADMAP.md", "# old roadmap\n");
    v.write("Other/ROADMAP.md", "# another roadmap\n");
    v.write("Notes/Index.md", "See [[Notes/Draft/ROADMAP|the old one]].\n");
    v.git(["add", "-A"]);
    v.git(["commit", "-qm", "two roadmaps"]);
    const r = await v.exo(["plan", "move", "Notes/Draft/ROADMAP.md", "--to", "Archive/Draft"]);
    expect(r.code).toBe(0);
    expect(v.read("Archive/Draft/ROADMAP.md")).toBe("# old roadmap\n");
    expect(v.read("Other/ROADMAP.md")).toBe("# another roadmap\n");
    expect(v.read("Notes/Index.md")).toBe("See [[Archive/Draft/ROADMAP|the old one]].\n");
  });
});

describe("week new (3.6, 3.13)", () => {
  const SUNDAY = "2026-11-29T18:00:00.000Z";

  test("carry-over: open tasks under the same labels, in progress kept, done left behind and marked carried", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "week", "new"], { env: { EXO_NOW: SUNDAY } });
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ path: "Journal/Weeks/2026-W49.md", carried: 14 });
    const w49 = v.read("Journal/Weeks/2026-W49.md");
    expect(w49).toContain("### Job\n**Thesis**\n- [ ] Submit the grant application [created:: 2026-09-21]\n- [/] rewrite the introduction [scheduled:: 2026-11-23] [created:: 2026-11-23]\n");
    expect(w49).not.toContain("find a title page template");
    expect(w49).not.toContain("exo-delegated");
    const old = changedLines(v, "Journal/Weeks/2026-W48.md");
    expect(old.filter((l) => l.startsWith("+")).every((l) => l.startsWith("+- [>]"))).toBe(true);
    expect(old.length).toBe(28);
  });

  test("week created by the tool: it starts with its method line, and each project label embeds its inbox", async () => {
    const v = makePlanVault();
    await v.exo(["week", "new"], { env: { EXO_NOW: SUNDAY } });
    const w49 = v.read("Journal/Weeks/2026-W49.md");
    expect(w49.startsWith("Method: [[How to plan a week]]\n")).toBe(true);
    expect(w49).toContain("**Garden**\n- [ ] plant the tulips [created:: 2026-11-16]\n> [!note]- Inbox\n> ![[Projects/Garden/INBOX]]\n");
    expect(w49).toContain("> ![[Projects/Thesis/INBOX]]");
  });

  test("old task copied forward: the copy carries the date its age runs from", async () => {
    const v = makePlanVault();
    await v.exo(["week", "new"], { env: { EXO_NOW: SUNDAY } });
    expect(v.read("Journal/Weeks/2026-W49.md")).toContain("- [ ] Submit the grant application [created:: 2026-09-21]");
  });

  test("note already there: nothing written, the error names the note", async () => {
    const v = makePlanVault();
    v.write("Journal/Weeks/2026-W49.md", "## Active Projects\n");
    const r = await v.exo(["week", "new"], { env: { EXO_NOW: SUNDAY } });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Journal/Weeks/2026-W49.md");
    expect(v.read("Journal/Weeks/2026-W49.md")).toBe("## Active Projects\n");
  });

  test("dry run: prints the note, writes nothing", async () => {
    const v = makePlanVault();
    const r = await v.exo(["week", "new", "--dry-run"], { env: { EXO_NOW: SUNDAY } });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("- [/] rewrite the introduction");
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("from the moment it exists, the new note is active: a new task, a pick and a done task land in it, the ending week stays as it was", async () => {
    const v = makePlanVault();
    await v.exo(["week", "new"], { env: { EXO_NOW: SUNDAY } });
    const w48 = v.read("Journal/Weeks/2026-W48.md");
    const add = await v.exo(["task", "add", "write the conclusions", "--project", "Thesis"], { env: { EXO_NOW: SUNDAY } });
    expect(add.code).toBe(0);
    expect(add.stdout).toContain("2026-W49");
    const move = await v.exo(["task", "move", "water the thujas", "--week"], { env: { EXO_NOW: SUNDAY } });
    expect(move.code).toBe(0);
    const done = await v.exo(["task", "done", "Submit the grant application"], { env: { EXO_NOW: SUNDAY } });
    expect(done.code).toBe(0);
    const w49 = v.read("Journal/Weeks/2026-W49.md");
    expect(w49).toContain("- [ ] write the conclusions [created:: 2026-11-29]");
    expect(w49).toContain("- [ ] water the thujas in winter");
    expect(w49).toMatch(/- \[x\] Submit the grant application .*\[completion:: 2026-11-29\]/);
    expect(v.read("Journal/Weeks/2026-W48.md")).toBe(w48);
    expect(v.read("Projects/Garden/INBOX.md")).not.toContain("water the thujas");
    const tasks = await v.exo(["--json", "plan", "tasks"], { env: { EXO_NOW: SUNDAY } });
    expect(tasks.json).toMatchObject({ week: "2026-W49", ahead: true, currentHasNote: true });
  });

  test("the Sunday report still reads the ending week after the new note is made", async () => {
    const v = makePlanVault();
    await v.exo(["week", "new"], { env: { EXO_NOW: SUNDAY } });
    const r = await v.exo(["--json", "week", "report", "--facts"], { env: { EXO_NOW: SUNDAY } });
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ week: "2026-W48", path: "Journal/Weeks/2026-W48.md" });
  });

  test("run twice: the second run names the note that is already active and writes nothing", async () => {
    const v = makePlanVault();
    await v.exo(["week", "new"], { env: { EXO_NOW: SUNDAY } });
    const before = v.read("Journal/Weeks/2026-W49.md");
    const r = await v.exo(["week", "new"], { env: { EXO_NOW: SUNDAY } });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Journal/Weeks/2026-W49.md already exists and is the active note");
    expect(v.read("Journal/Weeks/2026-W49.md")).toBe(before);
  });

  test("too early: on Monday the next week's note is refused", async () => {
    const v = makePlanVault();
    await v.exo(["week", "new"], { env: { EXO_NOW: SUNDAY } });
    const r = await v.exo(["week", "new"], { env: { EXO_NOW: "2026-11-30T08:00:00.000Z" } });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("2026-W50");
  });
});

describe("plan views in queries (3.7)", () => {
  test("projects per circle", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "query", "select circle, count(*) as n from plan_projects where status in ('focus', 'active') group by circle order by circle"]);
    expect(r.code).toBe(0);
    expect((r.json as { rows: unknown[] }).rows).toEqual([
      { circle: "Job", n: 2 },
      { circle: "Personal life", n: 2 },
    ]);
  });

  test("done per week from a query", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "query", "select week, count(*) as n from plan_tasks where project = 'Thesis' and status = 'done' group by week order by week"]);
    expect(r.code).toBe(0);
    const rows = (r.json as { rows: { week: string; n: number }[] }).rows;
    expect(rows.find((x) => x.week === "2026-W46")?.n).toBe(3);
  });
});
