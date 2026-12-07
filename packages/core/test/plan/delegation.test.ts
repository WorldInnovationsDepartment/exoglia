// Owners and people (4.8), own tickets as lines (4.9), the decisions of the status sync (4.10) and
// the delegated blocks (4.12).
import { describe, expect, test } from "bun:test";
import { buildPlan, carriesTicket, delegatedBlocks, delegatedItems, type NoteText, ownTicketLines, parseTrackerLink, People, planLineSync } from "../../src/index.ts";
import { fm, inbox, project, root, week } from "./helpers.ts";

const TRACKERS: NoteText = {
  path: "Plan/Trackers.md",
  text: fm(
    { plan: "trackers", sources: "[{id: orion, kind: linear, workspace: orionhq}, {id: initech, kind: jira, site: 'https://initech.atlassian.net'}]" },
    "Method: [[Trackers and delegation]]\n",
  ),
};

let n = 0;
const ME = { id: "u_me", name: "Alex Morgan" };
function ticket(key: string, f: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: `01JD${String(++n).padStart(22, "0")}`, kind: "ticket", recorded_at: "2026-11-30T09:00:00.000Z", src: "mac", source: "orion", key,
    url: null, title: key.toLowerCase(), state: "In Progress", state_type: "started", state_since: "2026-11-25T09:00:00.000Z", assignee: ME, author: ME,
    watched: true, due: null, part: null, created_at: null, started_at: null, closed_at: null, updated_at: null, watch: ["assigned"], ...f,
  });
}
function sync(key: string, line: string, type: string): string {
  return JSON.stringify({ id: `01JD${String(++n).padStart(22, "0")}`, kind: "sync", recorded_at: "2026-11-30T09:00:01.000Z", src: "mac", source: "orion", key, line_status: line, ticket_type: type });
}
const log = (...lines: string[]): NoteText[] => [{ path: "Plan/tracker/2026-11/mac.jsonl", text: lines.join("\n") + "\n" }];

function plan(opts: { week?: string; inboxes?: NoteText[]; log?: NoteText[]; projects?: NoteText[] } = {}) {
  return buildPlan({
    notes: [root(), TRACKERS, ...(opts.projects ?? [project("Exoglia", { circle: "Business", status: "active", tracker: "[https://linear.app/orionhq/project/exoglia-0a1b2c3d4e5f]" })])],
    weeks: opts.week === undefined ? [] : [week("2026-W49", opts.week)],
    inboxes: opts.inboxes ?? [],
    trackerLog: opts.log ?? [],
    today: "2026-12-02",
  });
}

const ROMAN = { id: "u_rom", name: "Tom Petrov" };
const OLEK = { id: "u_olek", name: "Andrew Nash" };
const OLENA = { id: "j_olena", name: "Olena Koval" };

describe("owners and people (4.8)", () => {
  test("delegated project and delegated task without a ticket", () => {
    const p = plan({ projects: [project("MCP Coverage", { circle: "Job", status: "active", owner: '"[[Tom]]"' })], week: "### MCP Coverage\n- [ ] Indexes help [owner:: Tom]\n" });
    expect(p.projects[0]).toMatchObject({ delegated: true, owner: { name: "Tom" } });
    expect(p.tasks[0]).toMatchObject({ delegated: true, owner: { name: "Tom", link: null } });
    expect(delegatedItems(p).map((i) => [i.kind, i.person.name, i.title])).toEqual([["task", "Tom", "Indexes help"]]);
  });

  test("epic linked from a project, and a ticket outside every linked part", () => {
    const p = plan({
      projects: [project("Tally", { circle: "Job", status: "active", tracker: "[https://initech.atlassian.net/browse/TL-103]" })],
      log: log(
        ticket("TL-171", { source: "initech", part: { kind: "epic", id: "TL-103", name: "Tally" }, assignee: OLENA, watch: ["watched"] }),
        ticket("AI-634", { assignee: ROMAN, watch: ["watched"] }),
      ),
    });
    expect(p.tracker.tickets.map((t) => [t.key, t.project])).toEqual([["TL-171", "Tally"], ["AI-634", null]]);
  });

  test("a Jira project, a Linear team and the whole workspace; the closest link wins", () => {
    const p = plan({
      projects: [
        project("Orion", { circle: "Job", status: "active", tracker: "[https://linear.app/orionhq]" }),
        project("Pipeline", { circle: "Job", status: "active", tracker: "[https://linear.app/orionhq/team/PIPE/all, https://initech.atlassian.net/browse/AI-19]" }),
        project("Initech", { circle: "Business", status: "active", tracker: "[https://initech.atlassian.net/browse/AI, https://initech.atlassian.net/jira/software/projects/LAB/boards/3]" }),
      ],
      log: log(
        ticket("AI-569", { assignee: ROMAN, watch: ["watched"] }),
        ticket("PIPE-17", { assignee: ROMAN, watch: ["watched"] }),
        ticket("PIPE-40", { title: "measure adoption", state: "Todo", state_type: "todo" }),
        ticket("AI-7", { source: "initech", assignee: OLENA, watch: ["watched"] }),
        ticket("AI-30", { source: "initech", part: { kind: "epic", id: "AI-19", name: "x" }, assignee: OLENA, watch: ["watched"] }),
        ticket("LAB-3", { source: "initech", assignee: OLENA, watch: ["watched"] }),
        ticket("AISCX-1", { source: "initech", assignee: OLENA, watch: ["watched"] }),
      ),
    });
    expect(Object.fromEntries(p.tracker.tickets.map((t) => [`${t.source}:${t.key}`, t.project]))).toEqual({
      "orion:AI-569": "Orion",
      "orion:PIPE-17": "Pipeline",
      "orion:PIPE-40": "Pipeline",
      "initech:AI-7": "Initech",
      "initech:AI-30": "Pipeline",
      "initech:LAB-3": "Initech",
      "initech:AISCX-1": null,
    });
    expect(p.projects.flatMap((x) => x.problems).filter((x) => x.code === "undeclared-tracker")).toEqual([]);
    expect(ownTicketLines(p, "2026-12-02").map((l) => l.inbox)).toEqual(["Projects/Pipeline/INBOX.md"]);
  });

  test("link kinds: a board link with a selected ticket is that ticket; an unknown site is unknown", () => {
    const src = [{ id: "initech", kind: "jira" as const, site: "https://initech.atlassian.net", workspace: null }, { id: "orion", kind: "linear" as const, site: null, workspace: "orionhq" }];
    expect(parseTrackerLink("https://initech.atlassian.net/jira/software/projects/LAB/boards/3?selectedIssue=LAB-4", src)).toEqual({ kind: "issue", source: "initech", key: "LAB-4" });
    expect(parseTrackerLink("https://initech.atlassian.net/browse/lab/", src)).toEqual({ kind: "team", source: "initech", key: "LAB" });
    expect(parseTrackerLink("https://linear.app/orionhq/", src)).toEqual({ kind: "workspace", source: "orion" });
    expect(parseTrackerLink("https://linear.app/otherco", src)).toEqual({ kind: "unknown" });
    expect(parseTrackerLink("https://other.atlassian.net/browse/LAB", src)).toEqual({ kind: "unknown" });
  });

  test("same person in a note and in a tracker; first name only is merged with no one", () => {
    const p = plan({
      week: "### Exoglia\n- [ ] review [owner:: [[Olena Koval]]]\n- [ ] align [owner:: Tom]\n",
      log: log(ticket("TL-1", { source: "initech", assignee: OLENA, watch: ["watched"] }), ticket("AI-1", { assignee: ROMAN, watch: ["watched"] }), ticket("AI-2", { assignee: { id: "u_r2", name: "Tom Ivanenko" }, watch: ["watched"] })),
    });
    const people = new People(p.tracker.tickets);
    expect(people.ofOwner(p.tasks[0]!.owner!)).toEqual({ key: "initech:j_olena", name: "Olena Koval" });
    expect(people.ofOwner(p.tasks[1]!.owner!)).toEqual({ key: "name:tom", name: "Tom" });
  });

  test("a person note joins a written name to an assignee", () => {
    const p = plan({ week: "### Exoglia\n- [ ] x [owner:: [[Olek]]]\n", log: log(ticket("AI-5", { assignee: OLEK, watch: ["watched"] })) });
    const people = new People(p.tracker.tickets, [{ path: "People/Olek.md", title: "Olek", aliases: ["Andrew Nash"] }]);
    expect(people.ofOwner(p.tasks[0]!.owner!).key).toBe("orion:u_olek");
  });
});

describe("own tickets become lines (4.9)", () => {
  test("new ticket for Alex: one line in the inbox of the project its tracker part belongs to", () => {
    const p = plan({ log: log(ticket("ORN-142", { title: "retry queue", state: "Todo", state_type: "todo", part: { kind: "project", id: "0a1b2c3d4e5f", name: "Exoglia" } }), ticket("ORN-143", { title: "loose one" })) });
    expect(ownTicketLines(p, "2026-12-02").map((l) => [l.inbox, l.line])).toEqual([
      ["Projects/Exoglia/INBOX.md", "- [ ] retry queue [ticket:: ORN-142] [created:: 2026-12-02]"],
      ["Plan/INBOX.md", "- [ ] loose one [ticket:: ORN-143] [created:: 2026-12-02]"],
    ]);
  });

  test("ticket already in the week, or that had a line before: no line is added", () => {
    const p = plan({ week: "### Exoglia\n- [ ] retry queue [ticket:: ORN-142]\n", log: log(ticket("ORN-142"), ticket("ORN-144"), sync("ORN-144", "dropped", "started")) });
    expect(ownTicketLines(p, "2026-12-02")).toEqual([]);
  });

  test("a key whose prefix another source uses is written with its source", () => {
    const p = plan({ log: log(ticket("AI-666"), ticket("AI-1", { source: "initech", assignee: OLENA, watch: ["watched"] })) });
    expect(ownTicketLines(p, "2026-12-02")[0]!.line).toContain("[ticket:: orion:AI-666]");
  });

  test("two refreshes overlap: the inbox text the second one writes to already carries the ticket", () => {
    const t = { key: "NWD-2518", source: "initech" };
    expect(carriesTicket("- [ ] AI use-case discovery [ticket:: NWD-2518] [created:: 2026-12-02]\n", t)).toBe(true);
    expect(carriesTicket("- [ ] AI use-case discovery [ticket:: initech:nwd-2518]\n", t)).toBe(true);
    expect(carriesTicket("- [ ] Other [ticket:: NWD-25180]\n- [ ] Other [ticket:: orion:NWD-2518]\n", t)).toBe(false);
    expect(carriesTicket(null, t)).toBe(false);
  });
});

describe("the status sync decides (4.10)", () => {
  const W = (line: string) => `### Exoglia\n${line}\n`;
  const kinds = (p: ReturnType<typeof plan>) => planLineSync(p).map((a) => [a.kind, a.ticket.key, a.kind === "send" ? a.want : a.kind === "line" ? `${a.status}/${a.owner}/${a.conflict}` : ""]);

  test("ticked in the notes: the ticket is to move to done", () => {
    expect(kinds(plan({ week: W("- [x] retry queue [ticket:: ORN-142] [completion:: 2026-12-02]"), log: log(ticket("ORN-142"), sync("ORN-142", "todo", "started")) }))).toEqual([["send", "ORN-142", "done"]]);
  });

  test("reopened in Linear: the done line becomes started", () => {
    expect(kinds(plan({ week: W("- [x] retry queue [ticket:: ORN-142] [completion:: 2026-12-02]"), log: log(ticket("ORN-142"), sync("ORN-142", "done", "done")) }))).toEqual([["line", "ORN-142", "started/undefined/false"]]);
  });

  test("both changed: the tracker wins and the conflict is named", () => {
    expect(kinds(plan({ week: W("- [x] retry queue [ticket:: ORN-142]"), log: log(ticket("ORN-142", { state: "Canceled", state_type: "cancelled" }), sync("ORN-142", "todo", "started")) }))).toEqual([["line", "ORN-142", "dropped/undefined/true"]]);
  });

  test("both moved to the same state: recorded, no conflict and no line change", () => {
    expect(kinds(plan({ week: W("- [x] retry queue [ticket:: ORN-142] [completion:: 2026-12-04]"), log: log(ticket("ORN-142", { state: "Done", state_type: "done" }), sync("ORN-142", "started", "started")) }))).toEqual([["record", "ORN-142", ""]]);
  });

  test("ticket handed to a colleague: the line gains the owner", () => {
    expect(kinds(plan({ week: W("- [ ] retry queue [ticket:: ORN-142]"), log: log(ticket("ORN-142", { assignee: OLEK, watch: ["watched", "task"] }), sync("ORN-142", "todo", "started")) }))).toEqual([["line", "ORN-142", "null/Andrew Nash/false"]]);
  });

  test("delegated line ticked while its ticket is open: never sent, named", () => {
    expect(kinds(plan({ week: W("- [x] Retry queue backoff [ticket:: ORN-150] [owner:: Andrew Nash]"), log: log(ticket("ORN-150", { assignee: OLEK, state: "In Review", watch: ["watched", "task"] }), sync("ORN-150", "todo", "started")) }))).toEqual([["delegated-ticked", "ORN-150", ""]]);
  });

  test("a dropped line is not sent; a first sync with matching sides is recorded", () => {
    expect(kinds(plan({ week: W("- [-] x [ticket:: ORN-1]\n- [/] y [ticket:: ORN-2]"), log: log(ticket("ORN-1"), sync("ORN-1", "started", "started"), ticket("ORN-2")) }))).toEqual([
      ["record", "ORN-1", ""],
      ["record", "ORN-2", ""],
    ]);
  });

  test("weekly note pasted with old ticks: every ticked own line asks for a write", () => {
    const lines = Array.from({ length: 23 }, (_, k) => `- [x] t${k} [ticket:: ORN-${k + 1}]`).join("\n");
    const tickets = Array.from({ length: 23 }, (_, k) => ticket(`ORN-${k + 1}`));
    expect(planLineSync(plan({ week: W(lines), log: log(...tickets) })).filter((a) => a.kind === "send").length).toBe(23);
  });
});

describe("the delegated blocks (4.12)", () => {
  test("two delegated tickets under a project; a ticket with a task line is shown only by its line", () => {
    const p = plan({
      projects: [project("Pipeline", { circle: "Job", status: "active", tracker: "[https://initech.atlassian.net/browse/AIS-1]" })],
      week: "### Pipeline\n- [ ] follow up [ticket:: initech:AIS-9] [owner:: Olena Koval]\n",
      log: log(
        ticket("AIS-7", { source: "initech", part: { kind: "epic", id: "AIS-1", name: "x" }, assignee: OLENA, watch: ["watched"] }),
        ticket("AIS-8", { source: "initech", part: { kind: "epic", id: "AIS-1", name: "x" }, assignee: OLENA, watch: ["watched"] }),
        ticket("AIS-9", { source: "initech", part: { kind: "epic", id: "AIS-1", name: "x" }, assignee: OLENA, watch: ["watched", "task"] }),
        ticket("AIS-10", { source: "initech", part: { kind: "epic", id: "AIS-1", name: "x" }, assignee: OLENA, state: "Done", state_type: "done", watch: [], left: "closed" }),
      ),
    });
    const b = delegatedBlocks(p, (s) => `${s.join(", ")} · 14:00`);
    expect(b.map((x) => [x.project?.title, x.tickets.map((t) => t.key), x.stamp])).toEqual([["Pipeline", ["AIS-7", "AIS-8"], "initech · 14:00"]]);
  });
});

describe("family to-dos of a notion source (add-notion-family-todos 2.2, 2.4)", () => {
  const SAM = { id: "n_sam", name: "Sam Rivera" };
  const IVY = { id: "n_ivy", name: "Ivy Rivera" };
  const FAMILY: NoteText = {
    path: "Plan/Trackers.md",
    text: fm({
      plan: "trackers",
      sources:
        "[{id: orion, kind: linear, workspace: orionhq}, {id: home, kind: notion, database: 0123456789abcdef0123456789abcdef, me: Sam Rivera, circle: Home life, properties: {status: Status, assignees: Assign, due: Due, key: ID}}]",
    }),
  };
  const todo = (key: string, f: Record<string, unknown>) =>
    ticket(key, { source: "home", state: "Not started", state_type: "todo", state_since: null, assignee: IVY, author: SAM, watch: ["watched"], ...f });
  const pull = (source: string, me: { id: string; name: string }) =>
    JSON.stringify({ id: `01JD${String(++n).padStart(22, "0")}`, kind: "pull", recorded_at: "2026-12-02T08:00:00.000Z", src: "mac", source, seen: 5, recorded: 5, me });
  const LOG = log(
    pull("orion", ME),
    pull("home", SAM),
    // Tom's ticket has stood in its state for a month: stalled, as before.
    ticket("AI-5", { assignee: ROMAN, watch: ["watched"], state_since: "2026-11-01T09:00:00.000Z", title: "Retry queue" }),
    todo("FAM-7", { title: "Paint the fence", state: "In progress", state_type: "started", updated_at: "2026-11-01T09:00:00.000Z" }),
    todo("FAM-8", { title: "Order the cake", due: "2026-12-03" }),
    todo("FAM-9", { title: "Fix the gate", assignee: null }),
    todo("FAM-12", { title: "Book the dentist", assignee: SAM, watch: ["assigned"] }),
  );
  const familyPlan = (body?: string) =>
    buildPlan({ notes: [root(), FAMILY], weeks: body === undefined ? [] : [week("2026-W49", body)], inboxes: [], trackerLog: LOG, today: "2026-12-02", now: "2026-12-02T09:00:00.000Z" });

  test("untouched for a month: a family to-do is not stalled; a Linear ticket still is", () => {
    const p = familyPlan();
    expect(p.problems.filter((x) => JSON.stringify(x).includes("Plan/tracker"))).toEqual([]);
    const by = new Map(p.tracker.tickets.map((t) => [t.key, t]));
    expect(by.get("FAM-7")!.daysInState).toBeGreaterThanOrEqual(30);
    expect(by.get("FAM-7")!.signals).toEqual([]);
    expect(by.get("AI-5")!.signals).toEqual(["stalled"]);
  });

  test("weekly note: none of the family to-dos is listed in a delegated block", () => {
    const blocks = delegatedBlocks(familyPlan(), () => "stamp");
    expect(blocks.flatMap((b) => b.tickets.map((t) => t.key))).toEqual(["AI-5"]);
  });

  test("due tomorrow leads Ivy's group; the unassigned to-do stands under unassigned", () => {
    const items = delegatedItems(familyPlan()).filter((i) => i.source === "home");
    const ivy = items.filter((i) => i.person.name === "Ivy Rivera").map((i) => [i.key, i.signals]);
    expect(ivy[0]).toEqual(["FAM-8", ["due-soon"]]);
    expect(ivy).toContainEqual(["FAM-7", []]);
    expect(items.filter((i) => i.person.name === "unassigned").map((i) => i.key)).toEqual(["FAM-9"]);
    expect(items.map((i) => i.key)).not.toContain("FAM-12");
  });

  test("new to-do for Alex: one line in Plan/INBOX.md with its key and the source's circle", () => {
    expect(ownTicketLines(familyPlan(), "2026-12-02").map((l) => [l.inbox, l.line])).toEqual([
      ["Plan/INBOX.md", "- [ ] Book the dentist [ticket:: FAM-12] [circle:: Home life] [created:: 2026-12-02]"],
    ]);
  });

  test("already in the week: no line is added", () => {
    const p = familyPlan("### Home\n- [ ] Book the dentist [ticket:: FAM-12]\n");
    expect(ownTicketLines(p, "2026-12-02")).toEqual([]);
  });
  // add-notion-family-todos 8.1, 8.2: a project holds the whole source through its database link.
  const holderPlan = (link: string, extra: NoteText[] = []) =>
    buildPlan({
      notes: [root(), FAMILY, project("Family", { circle: "Business", status: "maintain", tracker: `[${link}]` }, "", "Projects/Personal/Family"), ...extra],
      weeks: [],
      inboxes: [],
      trackerLog: LOG,
      today: "2026-12-02",
      now: "2026-12-02T09:00:00.000Z",
    });

  test("family project: every to-do of the source belongs to the project that links its database", () => {
    const p = holderPlan("https://www.notion.so/0123456789abcdef0123456789abcdef");
    expect(p.projects.flatMap((x) => x.problems).filter((x) => x.code === "undeclared-tracker")).toEqual([]);
    const projectOf = Object.fromEntries(p.tracker.tickets.map((t) => [t.key, t.project]));
    expect(projectOf).toMatchObject({ "FAM-7": "Family", "FAM-8": "Family", "FAM-9": "Family", "FAM-12": "Family", "AI-5": null });
    expect(delegatedItems(p).filter((i) => i.source === "home").map((i) => i.project)).toEqual(["Family", "Family", "Family"]);
  });

  test("project holds the source: Alex's new line goes to its inbox, without the circle field", () => {
    expect(ownTicketLines(holderPlan("https://www.notion.so/0123456789abcdef0123456789abcdef"), "2026-12-02").map((l) => [l.inbox, l.project, l.line])).toEqual([
      ["Projects/Personal/Family/INBOX.md", "Family", "- [ ] Book the dentist [ticket:: FAM-12] [created:: 2026-12-02]"],
    ]);
  });

  test("link with a workspace, a title and dashes holds the source as the plain link does", () => {
    const src = [{ id: "home", kind: "notion", site: null, workspace: null, notion: { database: "0123456789abcdef0123456789abcdef" } }];
    for (const url of [
      "https://www.notion.so/0123456789abcdef0123456789abcdef",
      "https://www.notion.so/family/To-dos-01234567-89ab-cdef-0123-456789abcdef?v=1",
      "https://notion.so/Cafe-0123456789abcdef0123456789abcdef/",
      "https://family.notion.site/0123456789abcdef0123456789abcdef#top",
    ])
      expect(parseTrackerLink(url, src)).toEqual({ kind: "workspace", source: "home" });
    expect(parseTrackerLink("https://www.notion.so/Task-3", src)).toEqual({ kind: "unknown" });
  });

  test("unknown database: the link is named and no to-do belongs to the project", () => {
    const p = holderPlan("https://www.notion.so/ffffffffffffffffffffffffffffffff");
    expect(p.projects.flatMap((x) => x.problems).filter((x) => x.code === "undeclared-tracker").map((x) => x.message)).toEqual([
      "Projects/Personal/Family/Family.md:6: property tracker: https://www.notion.so/ffffffffffffffffffffffffffffffff belongs to no declared tracker source",
    ]);
    expect(p.tracker.tickets.filter((t) => t.source === "home").every((t) => t.project === null)).toBe(true);
  });

  test("a closer link of another project still wins over the database link", () => {
    const p = holderPlan("https://www.notion.so/0123456789abcdef0123456789abcdef", [
      project("Dentist", { circle: "Business", status: "active", tracker: "[https://www.notion.so/x?p=1, https://linear.app/orionhq]" }),
    ]);
    expect(p.tracker.tickets.find((t) => t.key === "FAM-12")!.project).toBe("Family");
    expect(p.tracker.tickets.find((t) => t.key === "AI-5")!.project).toBe("Dentist");
  });
});
