# Plan

<sub>[Docs](README.md) · [Development](development.md) · [Obsidian plugin](plugin.md) · [Data format](format.md) · [Commands](commands.md) · [Plan](plan.md) · [Operations](operations.md)</sub>

The plan is one cascade, kept in ordinary notes: the **vision** (values, circles, someday and
five-year goals), one **year note** per calendar year (the GPS goal, its priorities and personal
goals with dated strategies, the quarters with their commitments and the months with their rocks),
**projects** with their milestones, and **tasks** in the weekly note and in one inbox per project.
`exo plan`, `exo task` and `exo week` read and change it; core's `buildPlan` turns note texts and the
tracker log into one model, so the CLI and the Obsidian plugin show the same records. The user writes
every level above the week himself: the tool scaffolds periods and never fills them.

The examples read the sample plan vault `fixtures/vault-plan/` (synthetic, built by
`bun run scripts/make-plan-fixtures.ts`) on Monday 2026-11-23; writing examples use a copy made by
`bun run scripts/make-fixtures.ts --demo-plan /tmp/exo-plan-demo`, which is marked as a note editor.
The behavioural requirements are the specs of the vault's OpenSpec change `add-life-map`.

### Plan notes

A note takes part in the plan when its front matter carries `plan` with one of five values. The
folder a note lies in does not change what it is.

| `plan` | The note is | Properties |
|---|---|---|
| `root` | the vision, `Plan/Vision.md` | `circles` (list, display order, required), `values` (list, order of precedence), `tasks_heading` (default `Active Projects`) |
| `year` | the plan of one calendar year, `Plan/Years/<year>.md` | `year` (required) |
| `project` | the record of one project | `status` (`focus`, `active`, `maintain`, `someday`, `done`, `dropped`; required), `serves` (the year goal) or `circle`, optional `owner`, `due`, `outcome`, `tracker` (links to the project's tracker parts), `inbox` (default `INBOX.md` beside the note), `reviewed`, `aliases`, `title` |
| `trackers` | the tracker sources, `Plan/Trackers.md` (see [Trackers](#trackers-and-delegated-work)) | `sources`, `stalled_days` |
| `none` | not plan content: its checkboxes are never tasks and the inventory skips it | |

- Plan notes are searched everywhere except `Templates/`, `Assets/`, `Archive/`, `data/`, `raw/`,
  `openspec/`, `Metrics/` and hidden folders. A note that cannot be read (an iCloud file not
  downloaded to this machine) is skipped and named on stderr.
- **Method lines.** Every plan note, quarter and month section, inbox and weekly note starts with
  a link to the method note of its level, `Method: [[How to plan a week]]`. The tool writes it into
  everything it creates, and `exo plan check` warns where one is missing. The method notes live in
  the vault, in `Projects/Exoglia/Method/`.

### The vision

```markdown
---
plan: root
circles: [Job, Business, Finances, Physical health, Personal life, Key relationships, Spiritual life]
values: [Curiosity, Craft, Kindness, Health, Courage]
---
Method: [[How to set goals]]

## Someday
- [ ] Open a small bakery [circle:: Business]

## Five years
- [ ] Teach a course of my own at a university [circle:: Job] [due:: 2031-07-31]
```

Exactly one note is the vision; every plan command reads circles and values from it and from
nowhere else. The checkbox lines under `Someday` and `Five years` are the someday and five-year
goals; a checked one is achieved, a `[-]` one dropped.

### Year notes

```markdown
---
plan: year
year: 2026
---
Method: [[How to plan a year]]

## GPS
**Goal:** By Jul 2027 the thesis is defended and the first seminar taught

### P1 Finish the thesis [circle:: Job]
- [x] S1 First full draft [due:: 2026-09-30] [completion:: 2026-09-28]
- [ ] S2 Thesis to the department [due:: 2026-11-20]

## Personal
### Half marathon under two hours [circle:: Physical health] [due:: 2027-05-31]
- [ ] Run 10 km without stopping [due:: 2027-01-31]

## Q4 · Oct–Dec
Method: [[How to plan a quarter]]
**Focus:** thesis to the department, the seminar syllabus drafted
- [ ] P1 S2 and S3 land → [[#P1 Finish the thesis|P1]]

### December
Method: [[How to plan a month]]
- [ ] Professional: extended session → [[#P1 Finish the thesis|P1]]
- [ ] Personal: plant the tulips [circle:: Personal life]
```

- The `###` headings under `GPS` are the **priorities**, those under `Personal` the **personal
  goals**; together they are the year goals. A heading may carry `[circle:: …]`, `[due:: …]` and
  `[status:: achieved|dropped]`; its leading key (`P1`) is a name it can be referred to by. More
  than three priorities, or more than five strategies under one goal, is warned about.
- The checkbox lines under a year goal are its **strategies**, each dated with `due` and reached
  when checked.
- A `##` heading that starts with `Q1`…`Q4` is that calendar quarter; a `###` heading under it that
  starts with an English month name is that month (a month in the wrong quarter is an error).
  `**Focus:**` gives a period's focus. A quarter's checkbox lines outside its months are its
  **commitments**, a month's are its **rocks**.
- **What serves what.** A commitment or rock names the year goal it serves by a heading link
  (`[[#P1 Finish the thesis|P1]]`, `[[2026#P1 …]]`), a `[serves:: …]` field or its leading key
  (`P1 …`), or names a circle with `[circle:: …]`. One that names neither serves nothing and is
  warned about. A project names its year goal in `serves` (a heading link, a key or a title) and
  takes its circle from it; a `circle` that disagrees is an error. Heading links are compared the
  way Obsidian writes them, so renaming a heading in Obsidian keeps everything serving it.
- Two notes for one year are an error. A year runs January to December; a goal keeps its own date,
  so "by July 2027" shows in 2027.

### Projects, milestones and inboxes

```yaml
---
title: "Thesis"
type: project
plan: project
status: focus
serves: "[[2026#P1 Finish the thesis]]"
aliases: [Thesis work, Dissertation]
reviewed: 2026-10-20
---
Method: [[How to run a project]]
```

- A project needs no year goal when it names a circle; one in `focus` or `active` that serves no
  year goal is listed as serving nothing. More than three projects in `focus`, or a `focus` project
  without a year goal, is warned about. `owner` absent means the project is the user's; any owner
  makes it delegated.
- The checkbox lines under a project note's `Roadmap` heading are its **milestones**, dated with
  `due` and reached when checked. The next milestone is the open one with the earliest date; one
  without a date is listed after the dated ones and warned about.
- Each project keeps its not-yet-scheduled tasks in its **inbox**: `INBOX.md` beside the project
  note, or the note its `inbox` property names. Every task line in it belongs to the project,
  whatever headings it holds. Two projects whose inbox is the same note are an error. Tasks without
  a project go to `Plan/INBOX.md`, where headings and bold lines are labels as in the week.
- A record refers to another by wikilink or by the exact title or alias, without regard to letter
  case. A reference that matches nothing, or more than one record, is a problem and is never
  guessed. Two projects that share a title or alias are an error, and the name resolves to neither.

### Tasks in weekly notes and inboxes

Weekly notes are the notes of `Journal/Weeks/`, named `YYYY-Www.md` (or by an old-style date range,
`2025-04-14 to 2025-04-21.md`). The **active** note is the latest one whose week has started, or,
from Friday, the next week's note once it exists (`exo week new` makes it then); its task section, the heading named by the vision's `tasks_heading`, holds the week's tasks. Open tasks
are those of the active week and of the inboxes. Checkbox lines anywhere else (habits, the Sunday
review, daily notes) are not tasks, an unchecked line in an older weekly note is never an open
task, and callout lines (`> …`: the inbox embed, the delegated block) are never tasks.

```markdown
## Active Projects

### Job
**Thesis**
- [/] rewrite the introduction [scheduled:: 2026-11-23]
- [ ] idea: a glossary of terms #i
- [ ] print the forms #d
> [!note]- Inbox
> ![[Projects/Thesis/INBOX]]

### Inbox
- [ ] buy batteries [created:: 2026-11-20]
```

- **Labels.** Inside the section, a heading or a line that holds only bold text is a label, and a
  task belongs to the nearest label above it. A label resolves to a project by title or alias,
  otherwise to a circle by name. A label that resolves to neither falls back to the label above it;
  when none resolves the task is unsorted under the label as written. `exo plan check` warns about
  every such label in the active note. Tasks under `Inbox`, or under no label, are unsorted.
- **Statuses.** `[ ]` to do, `[/]` in progress, `[x]` done, `[-]` dropped, `[>]` carried into a
  later week (neither open, done nor dropped). A checkbox without text is ignored. Any other
  character reads as to do and is warned about.
- **Fields** use the Tasks plugin's form: `[created:: …]`, `[due:: …]`, `[scheduled:: …]`,
  `[completion:: …]`, `[cancelled:: …]`, `[owner:: …]`, `[ticket:: ORN-142]` (or
  `[ticket:: orion:ORN-142]`); `(key:: value)` is read too. A link to a ticket of a declared
  tracker also ties the task to that ticket. Everything else on the line is the task's text.
- **The day.** A task with `scheduled` is a task for that day. It stays in the weekly note; the
  daily note shows it through a Tasks query, whose controls tick and reschedule it in place.
- **Tags.** `#i`/`#inbox`, `#w`/`#week` and `#d`/`#day`, as separate words on a task line of the
  week or an inbox, ask the sweep to move the task (see `exo task sweep`). The same words elsewhere,
  inside a word or inside a field, are left alone.
- **Subtasks.** A checkbox line indented under a task is its subtask; it belongs to its parent's
  project and moves with it.
- **Age** runs from `created`; without it, from the Monday of the earliest week in the unbroken run
  of weekly notes, ending at the active one, that hold a line with the same text.
- **Done history.** A checked task in any weekly note or inbox counts as done on its `completion`
  date, or on the last day of its note's week when it has none.
- **Handles.** Listings print a handle per task (`@wf5c0x2`): a hash of the note, the line and its
  place among identical lines. It survives lines added above it and changes when the line changes,
  so a command given a handle from an old listing refuses instead of changing the wrong line.

### Blind spots

One function finds what is not moving, for a date: a strategy past its date; a strategy due within
14 days whose projects did nothing for two weeks; a year goal of this year with nothing planned
this quarter; a commitment or rock that serves nothing; a project in `focus` or `active` that serves
no year goal, or has no task this week and no ticket moving; a circle with no open goal and no
project in flight; this year, quarter or month without a note or section; a scheduled day that
passed with the task still open; a delegated ticket that is overdue, due soon or stalled. `exo plan
check` warns about the ones that are faults of the notes (past-due strategies, commitments that
serve nothing, missing periods); `exo plan check --json` lists them all, and the Sunday report and
the Map read the same list.

### How the tool edits notes

Commands that change notes (`plan new|adopt|set|milestone|period|ignore|retire|move`, `task`,
`week new`, the refresh) run only in a clone marked as a note editor,
`git config --local exo.editNotes true` (the Mac); elsewhere they write nothing and say that notes
are edited on the Mac. They take the lock of [Locking and sync](operations.md#locking-and-sync) and refuse in an
unsafe repository as every write does. Each reads its notes, computes the new text with core's pure
edit functions (which change or insert only the lines the action needs and keep every other byte,
line endings included), checks that the notes are still what it read, and replaces each by a
temporary file and a rename. When a note changed in between (Obsidian saved it), the edit is made
again on the new content, once. A move between two notes writes both or neither. **Note edits are
never committed**: they stay in the working tree like the user's own typing, for the next sync.

### `exo plan`

`exo plan` prints the outline from the vision through this year's goals to the projects serving
them. `goals` (every horizon), `projects`, `quarter`, `month`, `show`, `check`, `review` and `tasks`
list one kind of thing, each also as JSON with `--json`. Reading subcommands take no lock and write
nothing.

```sh example
exo --vault fixtures/vault-plan plan show P1
```

```text
goal P1 Finish the thesis (Plan/Years/2026.md:13)
  horizon: 2026 priority
  circle: Job
  status: open
  strategies:
    [x] S1 First full draft · 2026-09-30
    [ ] S2 Thesis to the department · 2026-11-20, 3 day(s) late
    [ ] S3 Extended session passed · 2026-12-25
  served by:
    2026-Q3 commitment [x] P1 S1 lands → [[#P1 Finish the thesis|P1]]
    2026-09 rock [x] Professional: the last chapter written → [[#P1 Finish the thesis|P1]]
    2026-Q4 commitment [ ] P1 S2 and S3 land → [[#P1 Finish the thesis|P1]]
    2026-11 rock [ ] Professional: pre-defense papers → [[#P1 Finish the thesis|P1]]
    2026-12 rock [ ] Professional: extended session → [[#P1 Finish the thesis|P1]]
  project Thesis · focus · next Extended session 2026-12-25 · 5 open this week · 2 in inbox
```

```sh example
exo --vault fixtures/vault-plan plan quarter
```

```text
2026-Q4 · Q4 · Oct–Dec (Plan/Years/2026.md:35)
Focus: thesis to the department, the seminar syllabus drafted
Commitments:
  [ ] P1 S2 and S3 land → [[#P1 Finish the thesis|P1]] · serves P1 Finish the thesis
  [ ] P2 syllabus first draft · serves P2 Teach one seminar
October: no section
November: 2 rock(s)
December: 3 rock(s)
```

`exo plan tasks` lists task lines with their handles, filtered by `--project`, `--circle`,
`--status`, `--older-than <days>` and `--place week|inbox|unsorted`; `--today` or `--day <date>`
lists the open tasks scheduled for that day and, apart, those whose scheduled day has passed.

```sh example
exo --vault fixtures/vault-plan plan tasks --project Thesis
exo --vault fixtures/vault-plan plan tasks --today
```

```text
| handle | status | task | project or circle | place | age | scheduled | due | owner | ticket |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| @wf5c0x2 | todo | Submit the grant application | Thesis | week | 9w |  |  |  |  |
| @ae0yy7s | started | rewrite the introduction | Thesis | week | 0d | 2026-11-23 |  |  |  |
| @vyfjzje | todo | send the draft to the supervisor | Thesis | week | 0d | 2026-11-20 |  |  |  |
| @xe8k98q | todo | idea: a glossary of terms | Thesis | week | 0d |  |  |  |  |
| @s4d65c0 | todo | print the forms | Thesis | week | 0d |  |  |  |  |
| @vq4cfav | todo | reread the methods chapter | Thesis | inbox | 7w |  |  |  |  |
| @2nhdpdq | todo | get the act signed by the department | Thesis | inbox | 3w |  |  |  |  |
| handle | status | task | project or circle | place | age | scheduled | due | owner | ticket |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| @ae0yy7s | started | rewrite the introduction | Thesis | week | 0d | 2026-11-23 |  |  |  |

Days that passed (1):
| handle | task | project or circle | scheduled | days |
| --- | --- | --- | --- | --- |
| @vyfjzje | send the draft to the supervisor | Thesis | 2026-11-20 | 3 |
```

`exo plan check` prints every problem and exits 1 when one is an error (an unusable or ambiguous
record), 0 when only warnings remain. Warnings: labels that resolve to nothing, milestones and
strategies without a date, past-due strategies, commitments and rocks that serve nothing, missing
periods and method lines, the focus rules, and notes outside the plan that still hold unchecked
task lines. `exo plan review` lists the projects due for review, never-reviewed first, then oldest:
`focus` and `active` 30 days after `reviewed`, `maintain` after 90, `someday` after 180.

```sh example
exo --vault fixtures/vault-plan plan check
exo --vault fixtures/vault-plan plan review
```

```text
warning: Journal/Weeks/2026-W48.md:57: label `Reading group` names no project and no circle; give a project the alias `Reading group` or rename the label
warning: Journal/Weeks/2026-W48.md:61: label `Ceramics club` names no project and no circle; give a project the alias `Ceramics club` or rename the label
warning: Projects/Thesis/Thesis.md:21: milestone `Print the bound copies` of Thesis has no due date
warning: Projects/Atlas/Atlas.md: project Atlas is in focus but serves no year goal
warning: Plan/Years/2026.md:15: strategy `S2 Thesis to the department` of P1 Finish the thesis is 3 day(s) past its date 2026-11-20
warning: Plan/Years/2026.md:50: rock `Tidy the shed` of 2026-12 names no year goal and no circle
warning: 3 note(s) and 11 unchecked task line(s) are outside the plan; exo plan inventory lists them
ok: 8 goal(s), 7 project(s), 26 task(s); 0 error(s), 7 warning(s)
| project | status | reviewed | days | every |
| --- | --- | --- | --- | --- |
| Budget | maintain | never |  | 90 |
| Pottery | someday | never |  | 180 |
| Thesis | focus | 2026-10-20 | 34 | 30 |
```

Records are created and changed through named properties. `exo plan new project "<title>"
key=value...` writes `Projects/<title>/<title>.md` (or `--path`) with its method line and an empty
`Roadmap`, and never overwrites a file; `exo plan adopt <note> --as root|year|project key=value...`
adds plan properties to a note's front matter (creating it when absent) and the method line at the
top of its body, and changes nothing else; `exo plan set <project | vision> key=value...` changes
properties and the note's `updated` date (`key=` removes one); `exo plan milestone add|done`
appends to or checks a line of the `Roadmap` section. Lists are comma-separated
(`aliases=Thesis work,Dissertation`). A change that would leave the record invalid (an unknown
circle, an impossible date) writes nothing. Year goals are not set through the tool: The user writes
them in the year note.

`exo plan period new <yyyy | yyyy-Qn | yyyy-mm>` scaffolds a year note, a quarter section or a
month section inside its quarter (the quarter, and the year note, created when missing), in
calendar order, each with its method line. It never overwrites a section and never writes
commitments or rocks.

```sh example writes
exo --vault /tmp/exo-plan-demo plan set Bakery status=active
exo --vault /tmp/exo-plan-demo plan milestone add Thesis "Defense rehearsal" --due 2027-02-15
exo --vault /tmp/exo-plan-demo plan period new 2027-01
exo --vault /tmp/exo-plan-demo plan set Thesis due=2027-02-30 # exit 1
exo --vault /tmp/exo-plan-demo plan period new 2026-12 # exit 1
```

```text
project Bakery: status=active.
Changed Projects/Bakery/Bakery.md; not committed (the next sync picks it up).
Milestone added to Thesis: Defense rehearsal on 2027-02-15.
Changed Projects/Thesis/Thesis.md; not committed (the next sync picks it up).
Added to Plan/Years/2027.md: 2027, Q1 · Jan–Mar, January.
Changed Plan/Years/2027.md; not committed (the next sync picks it up).
```

### `exo task`

`exo task add "<text>" [--project <p> | --circle <c>] [--inbox] [--day | --on <date>] [--due <date>] [--owner <name>]`
appends `- [ ] <text> [created:: <today>]` to the active weekly note after the last task under the
project's or circle's label (the label is created at the end of the section when missing), or under
`Inbox` when no target is named; `--inbox` appends to the project's inbox instead (created with its
method line when missing), or to `Plan/INBOX.md` without a project; `--day` adds
`[scheduled:: <today>]`, and `--on <date>` puts the task on another day of the active week, from
today to its Sunday. `exo task done|start|drop|reopen <handle | part of the text>` changes one
task's box and fields as the Tasks plugin does (`done` adds `completion`, `drop` adds `cancelled`,
`reopen` and `start` remove both). `exo task move <task> --inbox | --week` moves a task with its
subtasks between the week and its project's inbox (`Plan/INBOX.md` without a project), stamping
`created`; `exo task move <task> --project <p>` moves it, from the week or any inbox, to the end of
that project's inbox. A part of the text that matches several tasks changes nothing and lists them with their
handles.

```sh example writes
exo --vault /tmp/exo-plan-demo task add "write the introduction" --project Dissertation
exo --vault /tmp/exo-plan-demo task done "send"
exo --vault /tmp/exo-plan-demo task add "map zoom shortcuts" --project Garden --inbox
exo --vault /tmp/exo-plan-demo task move "buy batteries" --inbox
exo --vault /tmp/exo-plan-demo task done "buy" # exit 1
```

```text
Added to 2026-W48 under Thesis: write the introduction
Changed Journal/Weeks/2026-W48.md; not committed (the next sync picks it up).
Done: send the draft to the supervisor (Thesis)
Changed Journal/Weeks/2026-W48.md; not committed (the next sync picks it up).
Added to Projects/Garden/INBOX.md: map zoom shortcuts
Changed Projects/Garden/INBOX.md; not committed (the next sync picks it up).
Moved to Plan/INBOX.md: buy batteries
Changed Journal/Weeks/2026-W48.md, Plan/INBOX.md; not committed (the next sync picks it up).
```

`exo task sweep [--dry-run]` applies the tags on the task lines of the active week and the inboxes
and removes them: `#i` in the week moves the task to the end of its project's inbox (or
`Plan/INBOX.md`); `#w` in an inbox moves it under its project's label in the active week (the label
is created when missing); `#d` adds `[scheduled:: <today>]`, and in an inbox also moves the task
into the week. A moved task keeps its subtasks and fields and gains `created` with the date its age
runs from. A tag that cannot be applied stays on its line and is named: an inbox task tagged `#w`
while the current week has no note, a tag on a subtask, a line that asks for the inbox and the week
at once. "Today" is the date of the sweep, so a tag typed late on Sunday and swept after midnight
lands on Monday. The hourly refresh runs the sweep.

```sh example writes
exo --vault /tmp/exo-plan-demo task sweep
```

```text
#i idea: a glossary of terms → Projects/Thesis/INBOX.md
#d print the forms → Journal/Weeks/2026-W48.md
#w get the act signed by the department → Journal/Weeks/2026-W48.md
Changed Journal/Weeks/2026-W48.md, Projects/Thesis/INBOX.md; not committed (the next sync picks it up).
```

### `exo week new [--dry-run]`

Creates the weekly note that follows the active one (the current week's when weeks were skipped)
from `Templates/Weekly Note Template.md`, which it only reads, and starts it with its method line.
Its task section holds every open task of the active week under the labels it stood under, with
open subtasks and nested lines; done, dropped and carried lines and the delegated blocks stay
behind. A copied line without `created` gains the date its age runs from. Each `focus` or `active`
project without a task gets a heading, and under the first label of every project stands a folded
callout that embeds its inbox. In the active note the copied lines become `[>]`; nothing else
changes. An existing note is never overwritten, and the next week's note is made at most 3 days
before that week starts (from Friday), because carrying empties the week it carries from. From that
moment the new note is the active one: tasks added, moved, swept or traced by a ticket go into it,
while the ending week keeps its done lines, its review and its Sunday report.
`--dry-run` prints the note and writes nothing.

```sh example writes
EXO_NOW=2026-11-29T18:00:00.000Z exo --vault /tmp/exo-plan-demo week new
EXO_NOW=2026-11-29T18:00:00.000Z exo --vault /tmp/exo-plan-demo week new # exit 1
```

```text
Created Journal/Weeks/2026-W49.md: 14 task line(s) carried from Journal/Weeks/2026-W48.md and marked [>] there.
Inboxes embedded under: Thesis, Garden, Atlas, Choir.
Changed Journal/Weeks/2026-W49.md, Journal/Weeks/2026-W48.md; not committed (the next sync picks it up).
```

### Migration

`exo plan inventory` lists every note outside the plan's task places that holds unchecked task
lines, with their number; it leaves out weekly and daily notes, plan notes (`plan: none`
included), the inboxes and the excluded folders. The plan is **clean** when it is empty, and
`exo plan check` warns until then.

```sh example
exo --vault fixtures/vault-plan plan inventory
```

```text
| note | unchecked |
| --- | --- |
| Projects/INBOX.md | 6 |
| Projects/Garden/TASKS.md | 3 |
| Projects/Thesis/ROADMAP.md | 2 |
3 note(s), 11 unchecked line(s) outside the plan.
```

- `exo task import <note> --to inbox|week|roadmap [--project <p>] [--section <heading>]
  [--match <text>]... [--line <n>]... [--dated] [--dry-run]` moves unchecked task lines with their
  open subtasks out of a note: into a project's inbox (or `Plan/INBOX.md`), under a label of the
  active week, or into a project's `Roadmap` as milestones (`--dated` takes only lines with `due`).
  Both notes change or neither. From a past weekly note it copies instead, leaves the note as it
  is, and stamps each copy with the Monday of that week. `--drop` marks the selected lines `[-]`
  where they stand.
- `exo plan ignore <note>` marks a note `plan: none` and changes nothing else.
- `exo plan retire <note>` moves a note to `Archive/` under the same path and name and rewrites
  every wikilink that names it by path; links by name keep working. It refuses while the note
  holds unchecked task lines, when the target exists, or when the name would no longer find exactly
  one note. `exo plan move <note> --to <folder>` moves a note the same way (the method sources).
  Nothing is deleted.
- Every import, copy, drop, ignore, retirement and move adds an entry to `Plan/Migration.md`: the
  date, the source, the target, the number of lines, and the full text of every dropped line.

```sh example writes
EXO_NOW=2026-11-24T10:00:00.000Z exo --vault /tmp/exo-plan-demo task import Projects/Garden/TASKS.md --to inbox --project Garden
exo --vault /tmp/exo-plan-demo plan retire Projects/Thesis/ROADMAP.md # exit 1
```

```text
Moved 3 task line(s) from Projects/Garden/TASKS.md to Projects/Garden/INBOX.md.
Changed Projects/Garden/TASKS.md, Projects/Garden/INBOX.md, Plan/Migration.md; not committed (the next sync picks it up).
```

### Plan views

`exo query` and `exo panel` see the plan as read-only views; their data is loaded only when the SQL
names a `plan_` view, because reading the plan means reading every note. The `goals` view keeps
its meaning: the targets of metrics.

| View | Columns |
|---|---|
| `plan_circles` | `circle`, `position` |
| `plan_goals` | `goal`, `horizon` (`someday`, `five-year`, `year`), `kind` (`priority`, `personal`), `key`, `year`, `circle`, `status`, `due`, `completion`, `path`, `line`, `problems` |
| `plan_strategies` | `strategy`, `goal`, `goal_key`, `status`, `due`, `completion`, `path`, `line` |
| `plan_periods` | `period`, `kind` (`year`, `quarter`, `month`), `year`, `quarter`, `month`, `start`, `end`, `heading`, `focus`, `path`, `line` |
| `plan_commitments` | `commitment`, `kind` (`commitment`, `rock`), `period`, `status`, `serves`, `circle`, `path`, `line` |
| `plan_projects` | `project`, `path`, `circle`, `serves`, `status`, `owner`, `delegated`, `due`, `outcome`, `next_milestone`, `next_milestone_due`, `open_tasks`, `inbox_tasks`, `inbox`, `reviewed`, `aliases`, `tracker`, `problems` |
| `plan_milestones` | `project`, `milestone`, `status`, `due`, `completion`, `path`, `line` |
| `plan_tasks` | `handle`, `status`, `text`, `project`, `circle`, `label`, `place` (`week`, `inbox`, `history`), `week`, `created`, `due`, `scheduled`, `completion`, `cancelled`, `closed_on`, `owner`, `ticket`, `age_days`, `path`, `line`, `parent` |
| `plan_tickets` | `source`, `key`, `title`, `state`, `state_type`, `open`, `own`, `assignee`, `author`, `due`, `days_in_state`, `signals`, `project`, `part`, `watch`, `left`, `url`, `recorded_at` |
| `plan_pulls` | `source`, `recorded_at`, `seen`, `recorded`, `src` |
| `plan_writes` | `source`, `key`, `action`, `from_state`, `to_state`, `ok`, `reason`, `line`, `recorded_at`, `src` |

`plan_tasks` holds the active week, the inboxes, and the done and dropped lines of past weeks;
`week` is the ISO week a closed task was closed in. `plan_tickets` holds the latest snapshot of
every ticket in the tracker log.

```sh example
exo --vault fixtures/vault-plan query "select circle, count(*) as projects from plan_projects where status in ('focus', 'active') group by circle order by circle"
exo --vault fixtures/vault-plan query "select goal_key, strategy, due from plan_strategies where status = 'todo' and due < '2026-12-01'"
```

```text
| circle | projects |
| --- | --- |
| Job | 2 |
| Personal life | 2 |
| goal_key | strategy | due |
| --- | --- | --- |
| P1 | S2 Thesis to the department | 2026-11-20 |
```

### Trackers and delegated work

The user's tickets and the work he delegates come into the plan from Linear and Jira, and the family's
to-dos from a Notion database. The tool reads them into an append-only log, keeps the lines of his own tickets in step with their tickets in both
directions, shows his delegated tickets in the weekly note, and creates or changes tickets only on
his explicit request.

**The trackers note.** One note with `plan: trackers` declares the sources, their defaults for new
tickets, and where each person's tickets go:

```yaml
---
plan: trackers
stalled_days: 14
sources:
  - id: orion
    kind: linear
    workspace: orionhq        # linear.app/<workspace>/…
    team: ORN                    # the team of new tickets
    started_state: In Progress   # when a team has several states of one type
  - id: initech
    kind: jira
    site: https://initech.atlassian.net
    project: AI                  # the project and issue type of new tickets
    issue_type: Task
    started_state: In Progress
  - id: family
    kind: notion
    database: 0123456789abcdef0123456789abcdef   # the To-dos database (its id, dashes or not)
    me: Alex Morgan            # his name in that workspace
    circle: Key relationships    # the circle his to-dos serve
    properties: { status: Status, assignees: Assign, due: Due, key: ID }
people:                          # where a new ticket for each person goes
  - name: Andrew Nash
    source: orion
    team: AI
  - name: Leo Hart
    source: initech
    project: NWD
    issue_type: Task
---
```

A person's place wins over the source's defaults for tickets in that person's source. A ticket in
another team or project (Hart in LAB) is made only when the user names it, with `--in`. A person
whose to-dos go to a Notion source names only the source: a database has no teams or projects.

When two users of a source share a name (two Notion accounts of one person, say), `exo tracker
create` and `update --assignee` stop and list them with their ids. Pin the right one with `account`
under the person, the user id the error printed (dashes or not; never an e-mail address):

```yaml
  - name: Sam Rivera
    source: family
    account: 0a1b2c3d-4e5f-6789-abcd-ef0123456789
```

The pinned account is then used among the users called by the person's name; one that is none of
them stops the request with both ids named. Listings are unchanged: a holder is grouped by name.

A Jira project may require a component on every new ticket. Give it with `--component <name>`
(repeat it for several), or once under the person, for the tickets that go to their own project:

```yaml
  - name: Leo Hart
    source: initech
    project: NWD
    issue_type: Task
    component: AI & Automation   # or a list: [AI & Automation, Data]
```

Names are checked against the project's components before anything is sent (letter case does not
matter); a name the project lacks stops the request with the list. When Jira refuses a ticket
because a component is required and none was given, the error lists the project's components.
`--component` is for Jira sources only.

Every source may also set `stalled_days` (a number, or `none`) and `weekly_block` (`true` or
`false`). Linear and Jira default to the note's `stalled_days` and a weekly block; a `notion` source
defaults to `none` and `false`: family to-dos are never stalled and never listed in the weekly
note's delegated blocks, while overdue and due soon apply as for tickets.

A project links to its part of a tracker in `tracker`: a Linear project
(`https://linear.app/<ws>/project/<slug>-<id>`), a Jira epic or a single ticket
(`https://<site>/browse/TL-103`). A link into no declared source is warned about. A project may
also link a Notion source's database (`https://www.notion.so/<id>`, or the database's link with its
workspace, title and dashes): every to-do of that source then belongs to the project, as with a
whole Linear workspace, so a closer link of another project still wins. The user's new to-dos then go
to the project's inbox, and the others' are listed under the project.

**Credentials** come from the environment or from `~/.config/exo/credentials` (`KEY=value` lines):
`<SOURCE>_LINEAR_API_KEY` for a Linear source, `<SOURCE>_JIRA_API_KEY` and `<SOURCE>_JIRA_EMAIL`
for a Jira source, `<SOURCE>_NOTION_TOKEN` for a Notion source (the token of an internal
integration the database is shared with), where `<SOURCE>` is the source id in capitals
(`MERIDIAN_LINEAR_API_KEY`, `FAMILY_NOTION_TOKEN`). The
tool refuses the file when other users can read it or when it lies inside the vault or any git
repository, and never prints a credential. A source without credentials is skipped and named. The
Linear key needs write permission on issues; the Jira token acts with its owner's rights.

**What is watched.** A pull records the open tickets assigned to the authenticated user, the open
tickets that user watches that are assigned to someone else (Linear subscribers, Jira watchers),
and every ticket tied to a task line; then, for each ticket open in the log that was not returned,
it asks once by key and records why it left: `closed`, `unwatched` or `unreachable`. Nothing else
is recorded, whatever tracker part it lies in.

- *Linear*: GraphQL at `https://api.linear.app/graphql`; the issues query filters on the server by
  assignee (`isMe`) and by subscriber (`subscribers: { some: { isMe } }`), open states only. The
  time in a state comes from the issue's history.
- *Jira*: REST v3 with Basic auth (e-mail and API token). Searches use the enhanced endpoint
  `GET /rest/api/3/search/jql` with `nextPageToken` pagination (the old `/rest/api/3/search` is
  being removed), with the bounded queries `assignee = currentUser() AND statusCategory != Done` and
  `watcher = currentUser() AND assignee != currentUser() AND assignee IS NOT EMPTY AND
  statusCategory != Done`. A ticket's epic is its part (`parent` with hierarchy level 1). Transitions
  are read with `expand=transitions.fields`, which says whether a field is required, and sent as
  `{"transition": {"id": …}}`; a new ticket's description is sent as an Atlassian document. A 429
  answer carries `Retry-After`. (Read from Atlassian's OpenAPI description on 2026-11-30.)
- *Notion*: REST at `https://api.notion.com/v1`, `Notion-Version: 2022-06-28` (its database query
  endpoint; `2025-09-03` moves queries to data sources). Only the declared database is read. Its
  schema is checked once per run: the one title property, and the named status, people, date and
  ID (`unique_id`) properties; a missing or mistyped one fails the source and is named. Notion has
  no watching, so every open to-do is followed: the query filters out every status option of the
  group Complete and asks only for the five properties (`filter_properties`), page by page. A to-do
  is the user's (`assigned`) when he is among its assignees, alone or with others; otherwise the
  first assignee in alphabetical order holds it (`watched`), and one with no assignee is listed as
  unassigned. The key is the ID property's prefix and number (`FAM-12`): add an ID property with a
  prefix in Notion first, or the source fails and says so. Status groups give the type: To-do is
  `todo`, In progress `started`, Complete `done`. `me` is found by name among the workspace's
  users, or, when the integration may not read users (403), among the people named on the
  database's to-dos. The author is the creator's name when known; `state_since` is null, since
  Notion keeps no state history. Requests are spaced by 350 ms (Notion allows about three a
  second), and a 429 is sent again after its `Retry-After`, at most three times; a limit that
  persists fails the source. A due date with a time is the day in the vault's zone. (Checked
  against the real database on 2026-12-04: the property types, the 403 on users, names on people.)

**The tracker log** is `Plan/tracker/YYYY-MM/<writer>.jsonl`, under the file rules of the event
log: one file per writer per month, lines never changed or removed, ULID ids, instants in UTC.

| Record | Holds |
|---|---|
| `ticket` | a snapshot: `source`, `key`, `url`, `title`, `state` and `state_type`, `state_since`, `assignee` and `author` (`{id, name}`), `watched`, `due`, `part` (`{kind: project|epic, id, name}`), `created_at`, `started_at`, `closed_at`, `updated_at`, `watch` (`assigned`, `watched`, `task`), `left` |
| `write` | every write, refused write and failed write: `key`, `action` (`status`, `create`, `update`), `from`, `to`, `fields`, `line`, `ok`, `reason` |
| `sync` | the state a task line and its ticket were left in: `line_status`, `ticket_type`, `conflict` |
| `pull` | a source read in full: `seen`, `recorded`, `me` |

A snapshot is written when a ticket is first seen and when its title, state, assignee, due date,
part or watch changes; the latest one wins (by `recorded_at`, then id). No description, comment,
attachment or e-mail address is ever stored. `exo check`, the pre-commit hook and the commit rule
treat these files as they treat event files. **State types**: Linear's triage and backlog, and
Jira's statuses without a category, are `backlog`; unstarted and To Do are `todo`; started and In
Progress are `started`; completed and Done are `done`; canceled and duplicates are `cancelled`.
Only `done` and `cancelled` close a ticket. **Attention**, computed when data is read and never
stored: overdue, due within 7 days, and stalled (`started` with no change of state for
`stalled_days`, default 14). The time in a state runs from the tracker's own moment, from the
first snapshot that shows it, or, for a ticket first seen in it, from the tracker's last update.

**Own tickets become lines.** An open ticket assigned to the user that no task line carries, and
that never had one, gets one line, once, in the inbox of its project (`Plan/INBOX.md` without one):
`- [ ] retry queue [ticket:: ORN-142] [created:: …]` (with `orion:ORN-142` when another source
uses the same prefix). A line of no project (a Notion source that no project links) gets its
source's circle, so the Map can place it:
`- [ ] Book the dentist [ticket:: FAM-12] [circle:: Key relationships] [created:: …]`. Never in
the week: he picks it with `#w`.

**Status sync.** For each task line tied to a ticket, the last `sync` record says what the line
and the ticket were left in. Only the line changed, on his own ticket: a done line moves the ticket
to its done state, a started line to its started state; a dropped line is not sent. Only the
ticket changed: the line follows (done, dropped for cancelled, started, open again). Both changed:
the tracker wins and the conflict is recorded. The target state is the team's one state of that
type (Linear), the one transition into that category (Jira) or the one status option of the group
Complete or In progress (Notion); several, or a transition with a
required field, sends nothing and records why, unless `done_state` / `started_state` names the one
to use. A line whose ticket is assigned to someone else is never sent; ticked while its ticket is
open, it is named in the Sunday report. When a ticket is reassigned, its line gains or loses
`[owner:: …]`. One run sends at most 10 writes: more sends none and names them.

**The delegated block.** Under each project label of the active week that has open delegated
tickets without a task line, the refresh keeps one folded callout the tool owns, and one at the end
of the task section for tickets of no project:

```markdown
> [!exo-delegated]- Delegated (2) · initech · 14:00
> - TL-171 · Indexes · Olena Koval · In Progress · 10d
> - TL-172 · Docs · Olena Koval · To Do · 10d
```

The title gives the time of the data. Only these blocks are rewritten, empty ones are removed, and
anything typed into them is lost. A ticket with a task line is shown by its line, never twice.

**People.** A ticket's owner is its assignee, by source and tracker id, shown by full name. A name
written in `owner` joins an assignee when it equals the assignee's name, or is the title or an
alias of a person note (`type: person`) that carries that name; otherwise it is shown as written.

`exo tracker pull [--source <id>] [--dry-run]` reads the sources, appends what changed (one append
per source) and commits the tracker log only; a source that fails leaves no line and makes the
command exit 2, naming it. `exo tracker ingest --source <id>` records a JSON list of tickets in the
ticket form (an agent fetched them through a connector) as a pull; one invalid ticket rejects the
list. `exo tracker status` says when each source was last read in full, flags it stale after 24
hours, and whether its credentials are set. `exo plan delegated [--by person|project|state]
[--attention]` lists open delegated tickets and tasks, attention items first, with the age of each
source.

```sh example
EXO_CREDENTIALS=/nonexistent exo --vault fixtures/vault-plan tracker status
exo --vault fixtures/vault-plan plan delegated --attention --by project
```

```text
acme (linear): read 0 h ago; credentials missing ACME_LINEAR_API_KEY; 2 own and 2 delegated open ticket(s), 2 need attention
globex (jira): read 48 h ago, stale; credentials missing GLOBEX_JIRA_API_KEY, GLOBEX_JIRA_EMAIL; 0 own and 1 delegated open ticket(s), 1 need attention
home (notion): read 49 h ago, stale; credentials missing HOME_NOTION_TOKEN; 0 own and 3 delegated open ticket(s), 1 need attention
Tracker data: acme read 0 h ago, globex read 48 h ago (STALE), home read 49 h ago (STALE).

Atlas (2)
| key | title | person | state | days | due | attention |
| --- | --- | --- | --- | --- | --- | --- |
| ATL-20 | Pricing page copy | Mira Stone | Todo | 3 | 2026-11-27 | due-soon |
| ATL-15 | Flaky end-to-end suite | Mira Stone | In Review | 22 |  | stalled |

no project (2)
| key | title | person | state | days | due | attention |
| --- | --- | --- | --- | --- | --- | --- |
| GBX-7 | Seminar room booking | Ivan Petrenko | In Progress | 13 | 2026-08-28 | overdue |
| FAM-5 | Order the birthday cake | Sam Rivera | Not started | 34 | 2026-11-24 | due-soon |
```

FAM-3, Sam's to-do of the Notion source `home`, has stood in progress for 34 days and is not
listed: family to-dos are never stalled.

**Tickets on request.** `exo tracker create --title "<title>" --assignee <name> [--source <id>]
[--in <team or project>] [--project <p>] [--description-file <file>] [--due <date>] [--inbox]
[--dry-run]` creates one ticket and adds a trace line under the project's label in the active week
(`--inbox`: in its inbox):
`- [ ] Retry queue [ticket:: ORN-150] [owner:: Andrew Nash] [due:: 2026-12-04] [created:: …]`.
The ticket goes to the assignee's place in the trackers note (found by full, first or last name),
else to `--source` and its defaults; `--in` names another Linear team or Jira project for this one
ticket, and the ticket lands in the tracker part of `--project` when that project links one. A
person with no place and no `--source` is refused. `exo tracker update <KEY> [--title …] [--assignee …] [--due …] [--description-file …]` changes one
ticket. The assignee is resolved among the tracker's users by full name, display name or first
name; a name that matches no one or several refuses, with the candidates. Both record the write
(field names only, never the description). Agents run them only after the user said yes to the draft.

In a Notion source a new to-do has a title, an assignee, and optionally a due date and a
description (sent as paragraphs of the page); `--in` and `--project` are refused. Its write and its
snapshot are recorded at once. One for the user gets its line in the same run: in the inbox of the
project that links the database, or in `Plan/INBOX.md` with the source's circle when none does; one for anyone else changes no note and shows in the Delegated
view under its holder. A name that matches nobody lists the people of the workspace. `update`
changes the title, the assignee and the due date; a description update is refused, since it would
replace the page's contents.

### The hourly refresh

`exo plan refresh [--dry-run] [--max-writes <n>]` runs, in this order: pull every source; send the
status writes ticked lines ask for (at most 10; `--max-writes` lets more through once); bring lines
in line with their tickets; add lines for new own tickets; the sweep; rewrite the delegated blocks
of the active week; rewrite the Home links. A failing step is named (exit 2) and the steps that do
not depend on it go on: with a tracker down, the other source, the sweep and the Home links still
run. Only tracker log lines are committed. A run with nothing to do writes no note and appends no
line: a pull that found no change records its pull line only when the last one is older than 12
hours.

**Home links.** `Home.md` holds, between `<!-- exo:plan-links -->` and `<!-- /exo:plan-links -->`,
links to this year's note, its current quarter and its current month
(`- Year: [[2027]]`, `- Quarter: [[2027#Q1 · Jan–Mar]]`, `- Month: [[2027#January]]`); a period
without a section says so and names `exo plan period new`. Nothing outside the markers changes.

### The Sunday report

At 22:00 every Sunday an agent reads the week's facts and the user's answers to the review questions
and writes at most six lines into the ending week's note. The report's week is the one of the
latest Sunday on or before today, so a run that starts on Monday after sleep reports the week that
ended. `exo week report --facts [--week <yyyy-Www>]` returns: tasks done, open and carried; the
Focus line and whether it was done; scheduled days that passed undone; tasks carried four weeks or
more; the blind spots; delegated attention items; tracker conflicts and refused writes of the week;
delegated lines ticked while their ticket is open; and the answers under the review section's bold
questions (`review.done` is false when all are empty). `exo week report --write [--text …]` (or the
text on stdin) adds `## Accountability · Www` with the lines at the end of that week's note; more
than six non-empty lines writes nothing, and a second report for the week writes nothing unless
`--replace` is given.

```sh example
EXO_NOW=2026-11-29T20:00:00.000Z exo --vault fixtures/vault-plan --json week report --facts | grep -o '"tasks":{[^}]*}'
```

```text
"tasks":{"done":1,"open":14,"carried":0,"dropped":0,"total":15}
```

### The schedule

`exo schedule install` writes two LaunchAgent definitions for the current user and loads them with
`launchctl bootstrap`: `exo.plan.refresh` runs `exo plan refresh` every hour, and `exo.plan.report`
runs Claude Code headless (`claude -p`) in the vault on Sunday at 22:00, with the plan skill's
report conversation and an allowlist of `exo week report --facts` and `--write` only. launchd runs
the report on wake when the Mac slept through Sunday 22:00. Each run appends its output and a line
`exo-schedule: exit <code> at <instant>` to `~/Library/Logs/exo/<job>.log`, outside the vault.
`exo schedule status` says whether each job is loaded, when it last ran, with what result, and its
next run; `exo schedule remove` unloads and deletes both; `--dry-run` prints the definitions. The
commands run only on the note-editing clone (the Mac); the definitions are never edited by hand.
