import { describe, expect, test } from "bun:test";
import { mayBePlanNote, parsePlanNote, parseWikilink, personName } from "../../src/index.ts";
import { codes, fm, GPS_2026, plan, project, root, year } from "./helpers.ts";

describe("parsePlanNote", () => {
  test("not a plan note without front matter or without `plan`", () => {
    expect(parsePlanNote("a.md", "# A\n")).toBeNull();
    expect(parsePlanNote("a.md", fm({ type: "project" }))).toBeNull();
  });

  test("each kind is read", () => {
    expect(parsePlanNote("r.md", root().text)?.kind).toBe("root");
    expect(parsePlanNote("y.md", year(2026, "").text)?.kind).toBe("year");
    expect(parsePlanNote("p.md", project("P", { circle: "Job", status: "active" }).text)?.kind).toBe("project");
    expect(parsePlanNote("n.md", fm({ plan: "none" }))?.kind).toBe("none");
    const t = parsePlanNote("t.md", fm({ plan: "trackers", sources: "[{id: acme, kind: linear, team: ATL}, {id: globex, kind: jira, site: 'https://globex.atlassian.net/', project: GBX}]" }));
    expect(t?.kind === "trackers" && t.sources.map((s) => [s.id, s.kind, s.site, s.team, s.project])).toEqual([
      ["acme", "linear", null, "ATL", null],
      ["globex", "jira", "https://globex.atlassian.net", null, "GBX"],
    ]);
  });

  test("the goal kind of the earlier format is no longer a plan kind", () => {
    expect(parsePlanNote("g.md", fm({ plan: "goal", circle: "Job" }))?.kind).toBe("invalid");
  });

  test("a year note needs its year", () => {
    const r = parsePlanNote("y.md", fm({ plan: "year" }));
    expect(r?.kind === "year" && r.problems.map((p) => p.code)).toEqual(["missing-year"]);
    const bad = parsePlanNote("y.md", fm({ plan: "year", year: "twenty" }));
    expect(bad?.kind === "year" && bad.year).toBeNull();
  });

  test("unquoted wikilinks, which YAML reads as nested lists, are understood", () => {
    const r = parsePlanNote("p.md", fm({ plan: "project", status: "active", serves: "[[2026#P1 Ship]]", owner: "[[People/Olena Koval]]" }));
    if (r?.kind !== "project") throw new Error("not a project");
    expect(r.serves).toBe("[[2026#P1 Ship]]");
    expect(r.owner).toEqual({ name: "Olena Koval", link: "People/Olena Koval" });
  });

  test("inbox property: a path or a link, read as a .md path", () => {
    const r = parsePlanNote("p.md", fm({ plan: "project", status: "active", circle: "Job", inbox: '"[[Projects/Initech/Pipeline inbox]]"' }));
    expect(r?.kind === "project" && r.inbox).toBe("Projects/Initech/Pipeline inbox.md");
  });

  test("heading links", () => {
    expect(parseWikilink("[[2026#P1 Ship|P1]]")).toEqual({ target: "2026", heading: "P1 Ship", alias: "P1" });
    expect(parseWikilink("[[#P1 Ship]]")).toEqual({ target: "", heading: "P1 Ship", alias: null });
    expect(parseWikilink("[[]]")).toBeNull();
  });

  test("a jira source without its site is a problem", () => {
    const r = parsePlanNote("t.md", fm({ plan: "trackers", sources: "[{id: initech, kind: jira}]" }));
    expect(r?.kind === "trackers" && r.problems.map((p) => p.code)).toEqual(["bad-source"]);
  });

  test("mayBePlanNote looks only at front matter", () => {
    expect(mayBePlanNote(fm({ plan: "year" }))).toBe(true);
    expect(mayBePlanNote("---\ntitle: x\n---\nplan: year\n")).toBe(false);
    expect(mayBePlanNote("plan: year\n")).toBe(false);
  });
});

describe("the vision (2.13)", () => {
  test("vision declared: seven circles and five values in order", () => {
    const p = plan([root({ values: "[Curiosity, Craft, Health, Family, Calm]" })]);
    expect(p.circles.map((c) => c.name)).toEqual(["Job", "Business", "Finances", "Physical health", "Personal life", "Key relationships", "Spiritual life"]);
    expect(p.values).toEqual(["Curiosity", "Craft", "Health", "Family", "Calm"]);
    expect(codes(p, "error")).toEqual([]);
  });

  test("five-year goal: in Job, due on 2031-07-31", () => {
    const p = plan([root({}, "Plan/Vision.md", "Method: [[How to set goals]]\n\n## Five years\n- [ ] Initech at $15M ARR [circle:: Job] [due:: 2031-07-31]\n\n## Someday\n- [ ] A bakery [circle:: Business]\n")]);
    expect(p.goals.map((g) => [g.horizon, g.title, g.circle, g.due])).toEqual([
      ["someday", "A bakery", "Business", null],
      ["five-year", "Initech at $15M ARR", "Job", "2031-07-31"],
    ]);
  });

  test("no root: nothing listed, the problem names the command that creates it", () => {
    const p = plan([project("Studies", { circle: "Job", status: "active" })]);
    expect(p.circles).toEqual([]);
    const pr = p.problems.find((x) => x.code === "no-root")!;
    expect(pr.severity).toBe("error");
    expect(pr.message).toContain("exo plan adopt");
  });

  test("two roots: the check fails and names both notes", () => {
    const p = plan([root({}, "A/One.md"), root({}, "B/Two.md")]);
    const pr = p.problems.find((x) => x.code === "two-roots")!;
    expect(pr.severity).toBe("error");
    expect(pr.message).toContain("A/One.md");
    expect(pr.message).toContain("B/Two.md");
  });
});

describe("year notes (2.14)", () => {
  test("GPS read from the year note: one statement, priorities and their strategies with dates", () => {
    const p = plan([root(), year(2026, GPS_2026)]);
    expect(p.years.map((y) => [y.year, y.statement])).toEqual([[2026, "By Jul 2027 the thesis is defended"]]);
    expect(p.goals.filter((g) => g.kind === "priority").map((g) => [g.key, g.title, g.circle])).toEqual([
      ["P1", "P1 Finish the thesis", "Job"],
      ["P2", "P2 Teach one seminar", "Job"],
      ["P3", "P3 Dissertation", "Job"],
    ]);
    expect(p.strategies.map((s) => [s.goal, s.text, s.due])).toEqual([
      ["P1 Finish the thesis", "S1 First full draft", "2026-09-30"],
      ["P1 Finish the thesis", "S2 Thesis to the department", "2026-11-30"],
      ["P2 Teach one seminar", "S1 Syllabus agreed", "2027-02-01"],
      ["Move abroad", "Country chosen", "2027-03-31"],
    ]);
    expect(p.goals.find((g) => g.kind === "personal")).toMatchObject({ title: "Move abroad", circle: "Key relationships", due: "2027-07-31" });
  });

  test("strategy reached: checked, on its completion date", () => {
    const p = plan([root(), year(2026, GPS_2026)]);
    expect(p.strategies[0]).toMatchObject({ status: "done", completion: "2026-09-28" });
  });

  test("strategy past due: overdue by 1 day on 2026-12-01", () => {
    const p = plan([root(), year(2026, GPS_2026)], [], "2026-12-01");
    const b = p.blindSpots.find((x) => x.kind === "strategy-past-due")!;
    expect([b.subject, b.days]).toEqual(["S2 Thesis to the department", 1]);
  });

  test("fourth priority: a warning that names them", () => {
    const p = plan([root(), year(2026, "## GPS\n### P1 A [circle:: Job]\n### P2 B [circle:: Job]\n### P3 C [circle:: Job]\n### P4 D [circle:: Job]\n")]);
    const w = p.problems.find((x) => x.code === "too-many-priorities")!;
    expect(w.severity).toBe("warning");
    expect(w.message).toContain("P4 D");
  });

  test("sixth strategy: a warning", () => {
    const six = Array.from({ length: 6 }, (_, k) => `- [ ] S${k + 1} step [due:: 2027-0${k + 1}-01]`).join("\n");
    const p = plan([root(), year(2026, `## GPS\n### P1 A [circle:: Job]\n${six}\n`)]);
    expect(p.problems.find((x) => x.code === "too-many-strategies")?.severity).toBe("warning");
  });

  test("calendar quarters: Q4 from 2026-10-01 to 2026-12-31 with December inside", () => {
    const p = plan([root(), year(2026, "## Q4 · Oct–Dec\nMethod: [[How to plan a quarter]]\n\n### December\nMethod: [[How to plan a month]]\n")]);
    expect(p.quarters.map((q) => [q.id, q.start, q.end, q.heading])).toEqual([["2026-Q4", "2026-10-01", "2026-12-31", "Q4 · Oct–Dec"]]);
    expect(p.months.map((m) => [m.id, m.quarter, m.start, m.end])).toEqual([["2026-12", "2026-Q4", "2026-12-01", "2026-12-31"]]);
  });

  test("month in the wrong quarter: the check fails and names the heading", () => {
    const p = plan([root(), year(2026, "## Q4 · Oct–Dec\n### February\n")]);
    const e = p.problems.find((x) => x.code === "month-in-wrong-quarter")!;
    expect(e.severity).toBe("error");
    expect(e.message).toContain("February");
  });

  test("two notes for one year: the check fails and names both", () => {
    const p = plan([root(), year(2026, ""), year(2026, "", "Plan/Years/2026 copy.md")]);
    const e = p.problems.find((x) => x.code === "two-year-notes")!;
    expect(e.severity).toBe("error");
    expect(e.message).toContain("Plan/Years/2026.md");
    expect(e.message).toContain("2026 copy.md");
  });

  test("quarter commitments: the focus and two commitments above the first month", () => {
    const p = plan([root(), year(2026, `${GPS_2026}\n## Q4 · Oct–Dec\n**Focus:** v1 live\n- [ ] P1 S2 lands\n- [ ] P2 syllabus draft\n\n### October\n- [ ] Professional: kickoff → [[#P1 Finish the thesis|P1]]\n`)]);
    expect(p.quarters[0]!.focus).toBe("v1 live");
    expect(p.commitments.map((c) => [c.kind, c.period, c.text, c.serves])).toEqual([
      ["commitment", "2026-Q4", "P1 S2 lands", "P1 Finish the thesis"],
      ["commitment", "2026-Q4", "P2 syllabus draft", "P2 Teach one seminar"],
      ["rock", "2026-10", "Professional: kickoff → [[#P1 Finish the thesis|P1]]", "P1 Finish the thesis"],
    ]);
  });

  test("rock linked to a priority, and a rock that serves nothing", () => {
    const p = plan([root(), year(2026, `${GPS_2026}\n## Q4 · Oct–Dec\n### December\n- [ ] Professional: pilot v1 → [[#P1 Finish the thesis|P1]]\n- [ ] Tidy the shed\n- [ ] Personal: plant tulips [circle:: Personal life]\n`)], [], "2026-12-01");
    expect(p.commitments.map((c) => [c.text.slice(0, 13), c.serves, c.circle])).toEqual([
      ["Professional:", "P1 Finish the thesis", "Job"],
      ["Tidy the shed", null, null],
      ["Personal: pla", null, "Personal life"],
    ]);
    const w = p.problems.filter((x) => x.code === "serves-nothing");
    expect(w.map((x) => x.message)).toEqual(["Plan/Years/2026.md:25: rock `Tidy the shed` of 2026-12 names no year goal and no circle"]);
  });

  test("current period without a section: the month says it has no plan, the check warns", () => {
    const p = plan([root(), year(2026, "## Q4 · Oct–Dec\n### November\n")], [], "2026-12-01");
    expect(p.now.monthHeading).toBeNull();
    expect(p.problems.find((x) => x.code === "period-without-section")?.message).toContain("2026-12 has no plan");
  });
});

describe("projects (2.15)", () => {
  test("circle taken from the year goal", () => {
    const p = plan([root(), year(2026, GPS_2026), project("Studies", { status: "focus", serves: '"[[2026#P3 Dissertation]]"' })]);
    expect([p.projects[0]!.circle, p.projects[0]!.serves]).toEqual(["Job", "P3 Dissertation"]);
    expect(p.projects[0]!.problems).toEqual([]);
  });

  test("year goal and circle disagree: a problem that names both", () => {
    const p = plan([root(), year(2026, GPS_2026), project("Studies", { status: "focus", serves: "P3", circle: "Business" })]);
    const pr = p.projects[0]!.problems.find((x) => x.code === "circle-mismatch")!;
    expect(pr.message).toContain("Business");
    expect(pr.message).toContain("Job");
  });

  test("serves by leading key and by title", () => {
    const p = plan([root(), year(2026, GPS_2026), project("A", { status: "active", serves: "P2" }), project("B", { status: "active", serves: '"Move abroad"' })]);
    expect(p.projects.map((x) => x.serves)).toEqual(["P2 Teach one seminar", "Move abroad"]);
  });

  test("renamed priority heading: Obsidian rewrote the link, the project still serves it", () => {
    const renamed = GPS_2026.replace("### P3 Dissertation", "### P3 Dissertation defended");
    const p = plan([root(), year(2026, renamed), project("Studies", { status: "focus", serves: '"[[2026#P3 Dissertation defended]]"' })]);
    expect(p.projects[0]!.serves).toBe("P3 Dissertation defended");
  });

  test("a link to a heading that does not exist is an error and is not guessed", () => {
    const p = plan([root(), year(2026, GPS_2026), project("Studies", { status: "focus", serves: '"[[2026#P9 Nothing]]"' })]);
    expect(p.projects[0]!.serves).toBeNull();
    expect(p.projects[0]!.problems.map((x) => x.code)).toEqual(["unresolved-ref"]);
  });

  test("misspelt status: listed with `unknown status` and the allowed values, an error", () => {
    const p = plan([root(), project("Sidequest", { circle: "Job", status: "actve" })]);
    const pr = p.projects[0]!.problems[0]!;
    expect(pr.severity).toBe("error");
    expect(pr.message).toContain("unknown status `actve`");
    expect(pr.message).toContain("focus, active, maintain, someday, done, dropped");
  });

  test("one project record among other project pages", () => {
    const pages = Array.from({ length: 11 }, (_, k) => ({ path: `Projects/Exo/Page ${k}.md`, text: fm({ type: "project" }) }));
    const p = plan([root(), ...pages, project("Exo", { circle: "Business", status: "active" }, "", "Projects/Exo")]);
    expect(p.projects.map((x) => x.path)).toEqual(["Projects/Exo/Exo.md"]);
  });

  test("ongoing work without a year goal: listed under its circle, no problem", () => {
    const p = plan([root(), project("Budget", { circle: "Finances", status: "maintain" })]);
    expect(p.projects[0]!.circle).toBe("Finances");
    expect(p.problems.filter((x) => x.file === "Projects/Budget/Budget.md")).toEqual([]);
  });

  test("a project with neither circle nor year goal belongs to no circle", () => {
    const p = plan([root(), project("Loose", { status: "active" })]);
    expect(p.projects[0]!.problems.map((x) => x.code)).toEqual(["no-circle"]);
  });

  test("an invalid date is a problem and the value is dropped", () => {
    const p = plan([root(), project("Studies", { circle: "Job", status: "active", due: "2027-02-30" })]);
    expect(p.projects[0]!.due).toBeNull();
    expect(p.projects[0]!.problems.map((x) => x.code)).toEqual(["bad-date"]);
  });

  test("project note without a method line: the check warns and names the method note", () => {
    const p = plan([root(), { path: "Projects/X/X.md", text: fm({ plan: "project", status: "active", circle: "Job" }, "# X\n") }]);
    const w = p.problems.find((x) => x.code === "missing-method-line" && x.file === "Projects/X/X.md")!;
    expect(w.severity).toBe("warning");
    expect(w.message).toContain("[[How to run a project]]");
  });
});

describe("people of the trackers note", () => {
  test("each person's default place, checked against the sources", () => {
    const t = parsePlanNote(
      "t.md",
      fm({
        plan: "trackers",
        sources: "[{id: acme, kind: linear}, {id: globex, kind: jira, site: 'https://globex.atlassian.net'}]",
        people: "[{name: Mira Stone, source: acme, team: AI}, {name: Theo Grant, source: globex, project: NWD, issue_type: Task}, {name: Nobody, source: other}, {name: x@y.com, source: acme}]",
      }),
    );
    expect(t?.kind === "trackers" && t.people).toEqual([
      { name: "Mira Stone", source: "acme", team: "AI", project: null, issueType: null, account: null, components: [] },
      { name: "Theo Grant", source: "globex", team: null, project: "NWD", issueType: "Task", account: null, components: [] },
    ]);
    expect(t?.kind === "trackers" && t.problems.map((p) => p.code)).toEqual(["bad-person", "bad-person"]);
  });

  test("a person's account (add-notion-family-todos 7.1): read for any kind; an address is refused", () => {
    const t = parsePlanNote(
      "t.md",
      fm({
        plan: "trackers",
        sources: "[{id: acme, kind: linear}, {id: globex, kind: jira, site: 'https://globex.atlassian.net'}]",
        people: "[{name: Mira Stone, source: acme, account: 0a1b2c3d-4e5f-6789-abcd-ef0123456789}, {name: Theo Grant, source: globex, account: '712020:5b10ac8d82e05b22cc7d4ef5'}, {name: Sam Rivera, source: acme, account: sam@example.com}, {name: Ivy Chen, source: acme, account: ''}]",
      }),
    );
    if (t?.kind !== "trackers") throw new Error("not a trackers note");
    expect(t.people.map((p) => [p.name, p.account])).toEqual([
      ["Mira Stone", "0a1b2c3d-4e5f-6789-abcd-ef0123456789"],
      ["Theo Grant", "712020:5b10ac8d82e05b22cc7d4ef5"],
    ]);
    expect(t.problems.map((p) => p.message)).toEqual([
      "t.md:4: property people: person 3 (Sam Rivera): account must be the person's user id in acme (letters, digits, -, _ and :; never an e-mail address), got \"sam@example.com\"",
      "t.md:4: property people: person 4 (Ivy Chen): account must be the person's user id in acme (letters, digits, -, _ and :; never an e-mail address), got \"\"",
    ]);
  });
});

describe("a person's Jira component (Alex, 2026-12-04: a project that requires Components)", () => {
  test("one name or a list, for a jira source only", () => {
    const t = parsePlanNote(
      "t.md",
      fm({
        plan: "trackers",
        sources: "[{id: acme, kind: linear}, {id: globex, kind: jira, site: 'https://globex.atlassian.net'}]",
        people: "[{name: Theo Grant, source: globex, project: NWD, component: AI & Automation}, {name: Ada North, source: globex, component: [Data, Data]}, {name: Mira Stone, source: acme, component: Web}, {name: Ivy Chen, source: globex, component: ''}]",
      }),
    );
    if (t?.kind !== "trackers") throw new Error("not a trackers note");
    expect(t.people.map((p) => [p.name, p.components])).toEqual([
      ["Theo Grant", ["AI & Automation"]],
      ["Ada North", ["Data"]],
    ]);
    expect(t.problems.map((p) => p.message)).toEqual([
      "t.md:4: property people: person 3 (Mira Stone): component is for a jira source; acme is linear",
      "t.md:4: property people: person 4 (Ivy Chen): component must be a Jira component name, or a list of them, got \"\"",
    ]);
  });
});

describe("a notion source (add-notion-family-todos 2.1, 2.2)", () => {
  const HOME = "{id: home, kind: notion, database: '01234567-89ab-cdef-0123-456789ABCDEF', me: Sam Rivera, circle: Home life, properties: {status: Status, assignees: Assign, due: Due, key: ID}}";
  const sources = (yaml: string) => {
    const t = parsePlanNote("t.md", fm({ plan: "trackers", sources: yaml }));
    if (t?.kind !== "trackers") throw new Error("not a trackers note");
    return t;
  };

  test("family source declared: database, me, circle and properties, quiet by default", () => {
    const t = sources(`[${HOME}]`);
    expect(t.problems).toEqual([]);
    expect(t.sources).toEqual([
      {
        id: "home",
        kind: "notion",
        site: null,
        workspace: null,
        team: null,
        project: null,
        issueType: null,
        doneState: null,
        startedState: null,
        circle: "Home life",
        notion: { database: "0123456789abcdef0123456789abcdef", me: "Sam Rivera", properties: { status: "Status", assignees: "Assign", due: "Due", key: "ID" } },
        stalledDays: "none",
        weeklyBlock: false,
      },
    ]);
  });

  test("the Linear and Jira declarations are unchanged: the note's stall, the weekly block, no notion settings", () => {
    const t = sources("[{id: acme, kind: linear, team: ATL}, {id: globex, kind: jira, site: 'https://globex.atlassian.net'}]");
    expect(t.sources.map((s) => [s.id, s.notion, s.circle, s.stalledDays, s.weeklyBlock])).toEqual([
      ["acme", null, null, null, true],
      ["globex", null, null, null, true],
    ]);
  });

  test("a source may set its own stall and weekly block", () => {
    const t = sources(`[{id: acme, kind: linear, stalled_days: 30, weekly_block: false}, {id: home, kind: notion, database: 0123456789abcdef0123456789abcdef, me: Sam Rivera, properties: {status: S, assignees: A, key: K}, stalled_days: 21, weekly_block: true}]`);
    expect(t.problems).toEqual([]);
    expect(t.sources.map((s) => [s.id, s.stalledDays, s.weeklyBlock, s.notion?.properties.due ?? null])).toEqual([
      ["acme", 30, false, null],
      ["home", 21, true, null],
    ]);
  });

  test("a missing field is named", () => {
    const msg = (yaml: string) => sources(yaml).problems.map((p) => p.message);
    expect(msg("[{id: home, kind: notion, me: Sam Rivera, properties: {status: S, assignees: A, key: K}}]")[0]).toContain("needs its database id");
    expect(msg("[{id: home, kind: notion, database: 0123456789abcdef0123456789abcdef, properties: {status: S, assignees: A, key: K}}]")[0]).toContain("me must be");
    expect(msg("[{id: home, kind: notion, database: 0123456789abcdef0123456789abcdef, me: Sam Rivera, properties: {status: S, assignees: A}}]")[0]).toContain("properties.key");
    expect(msg("[{id: home, kind: notion, database: 0123456789abcdef0123456789abcdef, me: Sam Rivera, properties: {status: S, assignees: A, key: K, owner: O}}]")[0]).toContain("properties has owner");
    expect(msg("[{id: home, kind: notion, database: 0123456789abcdef0123456789abcdef, me: sam@example.com, properties: {status: S, assignees: A, key: K}}]")[0]).toContain("me must be");
    expect(sources("[{id: home, kind: notion, me: Sam Rivera}]").sources).toEqual([]);
  });

  test("an unknown kind is refused, and notion fields on another kind are named", () => {
    expect(sources("[{id: tasks, kind: asana}]").problems.map((p) => p.message)[0]).toContain("kind must be one of linear, jira, notion");
    expect(sources("[{id: acme, kind: linear, database: 0123456789abcdef0123456789abcdef, me: Sam}]").problems.map((p) => p.message)[0]).toContain("database, me are for a notion source; acme is linear");
    expect(sources("[{id: acme, kind: linear, stalled_days: soon}]").problems.map((p) => p.message)[0]).toContain("stalled_days must be");
  });
});

describe("personName", () => {
  test("a name stays; an address becomes the display name or a name made from its local part", () => {
    expect(personName("Mira Stone")).toBe("Mira Stone");
    expect(personName("andrew.nash@orion.test", "andrew.nash")).toBe("Andrew Nash");
    expect(personName("kit@acme.test", "Kit L.")).toBe("Kit L.");
    expect(personName("ann_lee@acme.test")).toBe("Ann Lee");
  });
});
