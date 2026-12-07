#!/usr/bin/env bun
// Builds fixtures/vault-plan/, the sample vault of the plan (docs/plan.md "Plan notes" and the plan
// commands). It is shaped like the real vault: the vision, a year note with its GPS, personal
// goals, two quarters and three months, project notes with a Roadmap and their INBOX.md (two
// projects in one folder, one with its own inbox), Plan/INBOX.md, twelve weekly notes (2026-W37 …
// 2026-W48) labelled with `###` headings and bold-only lines, move tags, scheduled tasks, an inbox
// embed and a delegated callout, Cyrillic task texts, subtasks, an old-style weekly note name, a
// daily note, old task files, a note marked `plan: none`, a template that must not count, and a
// tracker log with ticket, write, sync and pull records. Every text in it is invented; none comes
// from a real vault.
//
//   bun run scripts/make-plan-fixtures.ts     rewrite fixtures/vault-plan/
//
// The docs examples read this vault with EXO_NOW=2026-11-23T10:00:00.000Z: Monday of 2026-W48.

import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { addDays, weekRange } from "../packages/core/src/index.ts";

export const PLAN_FIXTURE = resolve(import.meta.dir, "..", "fixtures", "vault-plan");

const files = new Map<string, string>();
const put = (path: string, text: string): void => {
  files.set(path, text.endsWith("\n") ? text : `${text}\n`);
};

// --- the vision and the year ---------------------------------------------------------------------

put(
  "Plan/Vision.md",
  `---
title: "Vision"
type: planning
tags: [plan]
plan: root
circles: [Job, Business, Finances, Physical health, Personal life, Key relationships, Spiritual life]
values: [Curiosity, Craft, Kindness, Health, Courage]
---
Method: [[How to set goals]]

# Vision

## Someday
- [ ] Open a small bakery [circle:: Business]
- [ ] Walk the whole coast path [circle:: Physical health]

## Five years
- [ ] Teach a course of my own at a university [circle:: Job] [due:: 2031-07-31]
- [ ] A house with a garden [circle:: Personal life] [due:: 2031-07-31]
`,
);

put(
  "Plan/Years/2026.md",
  `---
title: "2026"
type: planning
tags: [plan]
plan: year
year: 2026
---
Method: [[How to plan a year]]

## GPS
**Goal:** By Jul 2027 the thesis is defended and the first seminar taught

### P1 Finish the thesis [circle:: Job]
- [x] S1 First full draft [due:: 2026-09-30] [completion:: 2026-09-28]
- [ ] S2 Thesis to the department [due:: 2026-11-20]
- [ ] S3 Extended session passed [due:: 2026-12-25]
### P2 Teach one seminar [circle:: Job]
- [ ] S1 Syllabus agreed [due:: 2027-02-01]
### P3 Bakery fund started [circle:: Business]
- [ ] S1 Open a savings account for it [due:: 2027-03-31]

## Personal
### Half marathon under two hours [circle:: Physical health] [due:: 2027-05-31]
- [ ] Run 10 km without stopping [due:: 2027-01-31]

## Q3 · Jul–Sep
Method: [[How to plan a quarter]]
**Focus:** a full draft of the thesis
- [x] P1 S1 lands → [[#P1 Finish the thesis|P1]]

### September
Method: [[How to plan a month]]
- [x] Professional: the last chapter written → [[#P1 Finish the thesis|P1]]

## Q4 · Oct–Dec
Method: [[How to plan a quarter]]
**Focus:** thesis to the department, the seminar syllabus drafted
- [ ] P1 S2 and S3 land → [[#P1 Finish the thesis|P1]]
- [ ] P2 syllabus first draft

### November
Method: [[How to plan a month]]
- [ ] Professional: pre-defense papers → [[#P1 Finish the thesis|P1]]
- [ ] Personal: three runs a week [circle:: Physical health]

### December
Method: [[How to plan a month]]
- [ ] Professional: extended session → [[#P1 Finish the thesis|P1]]
- [ ] Personal: plant the tulips [circle:: Personal life]
- [ ] Tidy the shed
`,
);

// The page the vision replaces: still in the vault until it is retired.
put(
  "Construct/Circles of life.md",
  `---
title: "Circles of life"
type: construct
tags: [construct]
---
1. Job
	1. Finish the thesis and start teaching
2. Business
	1. A small bakery, some day
3. Finances
	1. Keep the budget boring
`,
);

// --- projects ------------------------------------------------------------------------------------

put(
  "Projects/Thesis/Thesis.md",
  `---
title: "Thesis"
type: project
tags: [project]
plan: project
status: focus
serves: "[[2026#P1 Finish the thesis]]"
aliases: [Thesis work, Dissertation]
reviewed: 2026-10-20
---
Method: [[How to run a project]]

# Thesis

The record of the thesis project.

## Roadmap
- [x] Pre-defense [due:: 2026-11-10] [completion:: 2026-11-09]
- [ ] Extended session [due:: 2026-12-25]
- [ ] Defense [due:: 2027-03-01]
- [ ] Print the bound copies

---
**See also:** [[Notes on sources]]
`,
);

put(
  "Projects/Thesis/INBOX.md",
  `Method: [[Inboxes and tags]]

# Inbox · Thesis

- [ ] reread the methods chapter [created:: 2026-10-05]
- [ ] get the act signed by the department [created:: 2026-11-02] #w
- [x] compile the bibliography [completion:: 2026-11-12]
`,
);

put(
  "Projects/Thesis/Notes on sources.md",
  `---
title: "Notes on sources"
type: project
tags: [project]
---
# Notes on sources

A project page that is not the project record.
`,
);

put(
  "Projects/Thesis/Reading list.md",
  `---
title: "Reading list"
type: project
tags: [project]
plan: none
---
# Reading list

- [ ] Paper on graded rings
- [ ] Paper on tropical curves
- [x] Book on category theory
`,
);

put(
  "Projects/Thesis/ROADMAP.md",
  `---
title: "Thesis roadmap"
type: project
tags: [project, tasks]
---
# Thesis roadmap

- [x] Topic approved [due:: 2026-03-01]
- [x] First chapter [due:: 2026-06-01]
- [ ] Submit to the journal [due:: 2026-12-15]
- [ ] Ask about the printing office
`,
);

put(
  "Projects/Atlas/Atlas.md",
  `---
title: "Atlas"
type: project
tags: [project]
plan: project
status: focus
circle: Job
owner: "[[Mira Stone]]"
tracker:
  - https://linear.app/acme/project/atlas-5c1e2f
reviewed: 2026-11-20
---
Method: [[How to run a project]]

# Atlas

A client project run by Mira.

## Roadmap
- [ ] Beta to first customers [due:: 2026-12-04]
`,
);

put(
  "Projects/Garden/Garden.md",
  `---
title: "Garden"
type: project
tags: [project]
plan: project
status: active
circle: Personal life
aliases: [Garden]
reviewed: 2026-11-02
---
Method: [[How to run a project]]

# Garden
`,
);

put(
  "Projects/Garden/INBOX.md",
  `Method: [[Inboxes and tags]]

# Inbox · Garden

- [ ] build raised beds [created:: 2026-10-30]
	- [ ] buy boards
	- [x] measure the corner [completion:: 2026-11-01]
- [ ] water the thujas in winter
`,
);

put(
  "Projects/Garden/TASKS.md",
  `---
title: "Garden tasks"
type: project
tags: [project, tasks]
---
# Garden tasks

- [ ] order compost
- [ ] fix the hose reel
- [x] rake the leaves
- [ ] prune the raspberries
`,
);

put(
  "Projects/Budget/Budget.md",
  `---
title: "Budget"
type: project
tags: [project]
plan: project
status: maintain
circle: Finances
---
Method: [[How to run a project]]

# Budget
`,
);

put(
  "Projects/Bakery/Bakery.md",
  `---
title: "Bakery"
type: project
tags: [project]
plan: project
status: someday
serves: P3
reviewed: 2026-09-01
---
Method: [[How to run a project]]

# Bakery
`,
);

// Two projects in one folder: Choir uses the folder's INBOX.md, Pottery names its own.
put(
  "Projects/Hobbies/Choir.md",
  `---
title: "Choir"
type: project
tags: [project]
plan: project
status: active
circle: Personal life
aliases: [Choir]
reviewed: 2026-11-15
---
Method: [[How to run a project]]

# Choir
`,
);

put(
  "Projects/Hobbies/INBOX.md",
  `Method: [[Inboxes and tags]]

# Inbox · Choir

- [ ] find the sheet music for the Christmas concert [created:: 2026-11-10]
`,
);

put(
  "Projects/Hobbies/Pottery.md",
  `---
title: "Pottery"
type: project
tags: [project]
plan: project
status: someday
circle: Personal life
inbox: "Projects/Hobbies/Pottery inbox.md"
---
Method: [[How to run a project]]

# Pottery
`,
);

put(
  "Projects/Hobbies/Pottery inbox.md",
  `Method: [[Inboxes and tags]]

- [ ] try the wheel class
`,
);

put(
  "Plan/INBOX.md",
  `Method: [[Inboxes and tags]]

# Inbox

- [ ] replace the bulb in the hallway [created:: 2026-11-18]

### Finances
- [ ] compare two insurance offers [created:: 2026-11-19]
`,
);

// The inbox before the plan: an old task file to be migrated.
put(
  "Projects/INBOX.md",
  `---
title: "Inbox"
type: project
tags: [tasks]
---
# Inbox

## Garden
- [ ] ask the neighbour about the fence
- [ ] find a winter cover

## Thesis
- [ ] prepare the slides for the seminar
	- [ ] outline
	- [ ] figures
	- [ ] rehearsal
	- [x] book the room
- [x] send the abstract
`,
);

// --- trackers ------------------------------------------------------------------------------------

put(
  "Plan/Trackers.md",
  `---
title: "Trackers"
type: planning
tags: [plan]
plan: trackers
stalled_days: 14
sources:
  - id: acme
    kind: linear
    workspace: acme
    team: ATL
  - id: globex
    kind: jira
    site: https://globex.atlassian.net
    project: GBX
    issue_type: Task
  - id: home
    kind: notion
    database: 0123456789abcdef0123456789abcdef
    me: Dana Reyes
    circle: Key relationships
    properties: { status: Status, assignees: Assign, due: Due, key: ID }
people:
  - name: Sam Rivera
    source: home
---
Method: [[Trackers and delegation]]

# Trackers

The trackers whose tickets the plan follows.
`,
);

// --- templates -----------------------------------------------------------------------------------

put(
  "Templates/Project Template.md",
  `---
title: "{{title}}"
type: project
plan: project
status: active
---
Method: [[How to run a project]]

# {{title}}

## Roadmap
`,
);

put(
  "Templates/Weekly Note Template.md",
  `Method: [[How to plan a week]]

## Focus

## Active Projects

## Sunday Review & Planning

**What moved?**
-
`,
);

// --- a daily note --------------------------------------------------------------------------------

put(
  "Journal/Daily Notes/2026-11-23.md",
  `Method: [[How to plan a day]]

## Focus
Draft the introduction

## Today
\`\`\`tasks
scheduled on 2026-11-23
\`\`\`

## Notes
- [ ] a checkbox in a daily note, which is not a task of the plan
`,
);

// --- weekly notes --------------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function span(week: string): string {
  const r = weekRange(week);
  const d = (s: string): string => `${MONTHS[Number(s.slice(5, 7)) - 1]} ${Number(s.slice(8, 10))}`;
  return `${d(r.start)} – ${Number(r.end.slice(8, 10))}`;
}

type WeekSpec = {
  n: number;
  /** Extra lines under the Thesis label (after the carried grant task). */
  thesis: string[];
  garden: string[];
  other: string[];
  /** Use bold-only labels (true) or `###` headings (false) for projects. */
  bold: boolean;
  method?: boolean;
};

const CARRIED = "- [ ] Submit the grant application";
const LEFT_BEHIND = "- [ ] Fix the shed door";

function weekNoteText(w: WeekSpec): string {
  const week = `2026-W${String(w.n).padStart(2, "0")}`;
  const prev = `2026-W${String(w.n - 1).padStart(2, "0")}`;
  const monday = weekRange(week).start;
  const L = (name: string): string => (w.bold ? `**${name}**` : `### ${name}`);
  const thesis = [...(w.n >= 39 ? [CARRIED] : []), ...w.thesis];
  const home = w.n <= 42 ? [LEFT_BEHIND] : [];
  return [
    "---",
    `title: "${week}"`,
    `created: ${monday}`,
    "type: journal",
    "tags: [journal, weekly-review]",
    "---",
    ...(w.method ? ["Method: [[How to plan a week]]", ""] : []),
    `*${span(week)} · previous: [[${prev}]]*`,
    "",
    "## This Week's ONE Thing",
    "",
    "### Personal",
    "- [ ] Stretch every morning — 7/7",
    "- [ ] Call home on Sunday",
    "",
    "### Professional",
    "- [ ] ",
    "",
    "## Active Projects",
    "",
    ...(w.bold ? ["### Job"] : []),
    L("Thesis"),
    ...thesis,
    "→ next: ",
    ...(w.n === 48 ? ["> [!note]- Inbox", "> ![[Projects/Thesis/INBOX]]"] : []),
    "",
    ...(w.bold ? ["### Personal"] : []),
    L("Garden"),
    ...w.garden,
    ...home,
    "",
    ...w.other,
    "## Sunday Review & Planning",
    "",
    "**How did the week go?**",
    "- ",
    "",
    "- [ ] Read the plan",
    "- [ ] Fill next week's note",
    "",
  ].join("\n");
}

const weeks: WeekSpec[] = [
  { n: 37, bold: false, thesis: ["- [x] draft the abstract [completion:: 2026-09-10]"], garden: ["- [ ] plant garlic"], other: [] },
  { n: 38, bold: false, thesis: ["- [x] meet the supervisor [completion:: 2026-09-16]"], garden: ["- [x] plant garlic [completion:: 2026-09-15]"], other: [] },
  { n: 39, bold: false, thesis: ["- [ ] collect the reviews"], garden: [], other: [] },
  { n: 40, bold: false, thesis: ["- [x] collect the reviews [completion:: 2026-09-30]"], garden: ["- [-] build a greenhouse [cancelled:: 2026-10-02]"], other: [] },
  { n: 41, bold: false, thesis: [], garden: ["- [ ] order bulbs"], other: [] },
  { n: 42, bold: true, thesis: ["- [x] fix the bibliography style [completion:: 2026-10-15]"], garden: ["- [x] order bulbs [completion:: 2026-10-13]"], other: [] },
  { n: 43, bold: true, thesis: [], garden: [], other: [] },
  { n: 44, bold: true, thesis: ["- [x] send chapter two [completion:: 2026-10-29]"], garden: [], other: [] },
  { n: 45, bold: true, thesis: ["- [x] answer the reviewer [completion:: 2026-11-05]"], garden: [], other: [] },
  {
    n: 46,
    bold: true,
    thesis: ["- [x] Align with the department", "- [x] book the defense room [completion:: 2026-11-13]"],
    garden: [],
    other: [],
  },
  { n: 47, bold: true, thesis: ["- [x] submit the pre-defense papers [completion:: 2026-11-19]", "- [>] Submit the report to the department"], garden: ["- [ ] plant the tulips"], other: [] },
  {
    n: 48,
    bold: true,
    method: true,
    thesis: [
      "- [/] rewrite the introduction [scheduled:: 2026-11-23]",
      "- [ ] send the draft to the supervisor [scheduled:: 2026-11-20]",
      "- [x] find a title page template [completion:: 2026-11-23]",
      "- [ ] idea: a glossary of terms #i",
      "- [ ] print the forms #d",
    ],
    garden: ["- [ ] plant the tulips"],
    other: [
      "**Garden**",
      "- [ ] buy mulch",
      "",
      "**Atlas**",
      "- [ ] review the onboarding flow [owner:: Mira Stone]",
      "- [ ] Sync on pricing https://linear.app/acme/issue/ATL-12/sync-on-pricing",
      "> [!exo-delegated]- Delegated (2) · acme · 09:00",
      "> - ATL-15 · Flaky end-to-end suite · Mira Stone · In Review · 22d · stalled",
      "> - ATL-20 · Pricing page copy · Mira Stone · Todo · 3d · due 2026-11-27",
      "",
      "**Choir**",
      "- [ ] learn the alto part",
      "	1. the first eight bars",
      "	2. the chorus",
      "",
      "### Finances",
      "- [ ] check the insurance renewal",
      "",
      "### Job",
      "**Reading group**",
      "- [ ] pick the next paper",
      "",
      "### Side bets",
      "**Ceramics club**",
      "- [ ] ask about the kiln schedule",
      "",
      "### Inbox",
      "- [ ] buy batteries [created:: 2026-11-20]",
      "",
    ],
  },
];
for (const w of weeks) put(`Journal/Weeks/2026-W${w.n}.md`, weekNoteText(w));

put(
  "Journal/Weeks/2025-04-14 to 2025-04-21.md",
  `# Week of April 14

- [x] book the dentist
- [ ] clean the balcony
- [ ] write to the landlord
`,
);

// --- the tracker log -----------------------------------------------------------------------------

const id = (n: number): string => `01JD${String(n).padStart(22, "0")}`;
const me = { id: "u_me", name: "Dana Reyes" };
const mira = { id: "u_mira", name: "Mira Stone" };
const ivan = { id: "j_ivan", name: "Ivan Petrenko" };
const atlas = { kind: "project", id: "5c1e2f", name: "Atlas" };
const ticket = (n: number, at: string, f: Record<string, unknown>): string =>
  JSON.stringify({
    id: id(n),
    kind: "ticket",
    recorded_at: at,
    src: "mac",
    source: "acme",
    url: null,
    state_since: null,
    author: me,
    watched: true,
    due: null,
    part: null,
    created_at: "2026-10-01T09:00:00.000Z",
    started_at: null,
    closed_at: null,
    updated_at: at,
    ...f,
  });
const log = [
  ticket(1, "2026-11-20T09:00:01.000Z", {
    key: "ATL-12", url: "https://linear.app/acme/issue/ATL-12", title: "Sync on pricing", state: "Todo", state_type: "todo",
    assignee: me, part: atlas, watch: ["assigned", "task"], updated_at: "2026-11-19T15:00:00.000Z",
  }),
  ticket(2, "2026-11-20T09:00:01.000Z", {
    key: "ATL-15", url: "https://linear.app/acme/issue/ATL-15", title: "Flaky end-to-end suite", state: "In Review", state_type: "started",
    state_since: "2026-11-01T10:00:00.000Z", assignee: mira, part: atlas, watch: ["watched"],
  }),
  ticket(3, "2026-11-20T09:00:01.000Z", {
    key: "ATL-20", url: "https://linear.app/acme/issue/ATL-20", title: "Pricing page copy", state: "Todo", state_type: "todo",
    assignee: mira, part: atlas, due: "2026-11-27", watch: ["watched"], updated_at: "2026-11-20T08:00:00.000Z",
  }),
  ticket(4, "2026-11-20T09:00:01.000Z", {
    key: "ATL-9", url: "https://linear.app/acme/issue/ATL-9", title: "Old spike", state: "Done", state_type: "done",
    assignee: mira, part: atlas, watch: [], left: "closed", closed_at: "2026-11-18T12:00:00.000Z",
  }),
  ticket(5, "2026-11-20T09:00:01.000Z", {
    key: "ATL-30", url: "https://linear.app/acme/issue/ATL-30", title: "Retry queue", state: "Todo", state_type: "todo",
    assignee: me, part: atlas, watch: ["assigned"],
  }),
  JSON.stringify({ id: id(6), kind: "pull", recorded_at: "2026-11-20T09:00:02.000Z", src: "mac", source: "acme", seen: 5, recorded: 5, me }),
  ticket(7, "2026-11-21T09:00:01.000Z", {
    source: "globex", key: "GBX-7", url: "https://globex.atlassian.net/browse/GBX-7", title: "Seminar room booking", state: "In Progress",
    state_type: "started", assignee: ivan, author: { id: "j_me", name: "Dana Reyes" }, due: "2026-08-28", watch: ["watched"],
    updated_at: "2026-11-10T10:00:00.000Z",
  }),
  JSON.stringify({ id: id(8), kind: "pull", recorded_at: "2026-11-21T09:00:02.000Z", src: "mac", source: "globex", seen: 1, recorded: 1, me: { id: "j_me", name: "Dana Reyes" } }),
  JSON.stringify({ id: id(9), kind: "write", recorded_at: "2026-11-23T09:00:03.000Z", src: "mac", source: "acme", key: "ATL-12", action: "status", from: "Todo", to: "In Progress", line: "Journal/Weeks/2026-W48.md", ok: true }),
  ticket(10, "2026-11-23T09:00:04.000Z", {
    key: "ATL-12", url: "https://linear.app/acme/issue/ATL-12", title: "Sync on pricing", state: "In Progress", state_type: "started",
    state_since: "2026-11-23T09:00:03.500Z", assignee: me, part: atlas, watch: ["assigned", "task"],
  }),
  JSON.stringify({ id: id(11), kind: "sync", recorded_at: "2026-11-23T09:00:05.000Z", src: "mac", source: "acme", key: "ATL-12", line_status: "todo", ticket_type: "started" }),
  JSON.stringify({ id: id(12), kind: "pull", recorded_at: "2026-11-23T09:00:05.000Z", src: "mac", source: "acme", seen: 5, recorded: 1, me }),
];
put("Plan/tracker/2026-11/mac.jsonl", log.join("\n"));

// The family to-dos of the source home (a Notion database), pulled from another device: one of
// Sam's untouched for a month (never stalled), one of Sam's due tomorrow, one held by nobody.
export const HOME_ME = { id: "n_me", name: "Dana Reyes" };
export const HOME_SAM = { id: "n_sam", name: "Sam Rivera" };
const todo = (n: number, f: Record<string, unknown>): string =>
  JSON.stringify({
    id: id(n),
    kind: "ticket",
    recorded_at: "2026-11-21T08:00:01.000Z",
    src: "phone",
    source: "home",
    state_since: null,
    author: HOME_ME,
    watched: true,
    due: null,
    part: null,
    created_at: "2026-10-01T09:00:00.000Z",
    started_at: null,
    closed_at: null,
    updated_at: "2026-10-20T10:00:00.000Z",
    watch: ["watched"],
    ...f,
  });
const homeLog = [
  todo(101, { key: "FAM-3", url: "https://www.notion.so/Task-3", title: "Renew the car insurance", state: "In progress", state_type: "started", assignee: HOME_SAM }),
  todo(102, { key: "FAM-5", url: "https://www.notion.so/Task-5", title: "Order the birthday cake", state: "Not started", state_type: "todo", assignee: HOME_SAM, due: "2026-11-24" }),
  todo(103, { key: "FAM-8", url: "https://www.notion.so/Task-8", title: "Fix the garden gate", state: "Not started", state_type: "todo", assignee: null }),
  JSON.stringify({ id: id(104), kind: "pull", recorded_at: "2026-11-21T08:00:02.000Z", src: "phone", source: "home", seen: 3, recorded: 3, me: HOME_ME }),
];
put("Plan/tracker/2026-11/phone.jsonl", homeLog.join("\n"));

// --- write ---------------------------------------------------------------------------------------

if (import.meta.main) {
  for (const entry of ["Construct", "Journal", "Projects", "Templates", "Plan", "Metrics"]) {
    const p = join(PLAN_FIXTURE, entry);
    if (existsSync(p)) rmSync(p, { recursive: true, force: true });
  }
  for (const [path, text] of files) {
    const abs = join(PLAN_FIXTURE, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
  // A vault has a Metrics/ folder; this one holds no metrics.
  mkdirSync(join(PLAN_FIXTURE, "Metrics"), { recursive: true });
  writeFileSync(join(PLAN_FIXTURE, "Metrics", ".gitkeep"), "");
  console.log(`wrote ${files.size} notes to ${PLAN_FIXTURE}`);
}

export { files as PLAN_FIXTURE_FILES, addDays };
