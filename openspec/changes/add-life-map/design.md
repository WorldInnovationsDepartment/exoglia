# Design

## Context

See `proposal.md` for why. The facts that shape the design:

1. **The repository.** Code lives in `~/my/projects/exoglia`, a Bun workspace.
   - `packages/core` is pure: no file system, no Node or Bun API, enforced by a test. It parses frontmatter with the `yaml` package.
   - `packages/cli` and `packages/plugin` each list the vault's files themselves and hand the contents to core.
   - Before this change the CLI had no network code. It writes JSONL through one append path and commits with `git commit --only`.
   - The plugin registers one code block, `exo`, and nothing else. It never writes a file. Its bundle is 1.7 MB of a 2.5 MB budget.
   - Groups 2 and 3 of this change are built: the plan model, the line scanner, the edit functions with their byte-preservation test, the note write path and the commands `plan`, `task` and `week new`. They read the earlier format (root on `Circles of life.md`, goal notes, a `Backlog` section); decisions 1 to 4 below change what they read.
2. **The vault.**
   - It holds 1,066 notes. 191 of them carry `type: project`, so that property cannot mark a project record.
   - Weekly notes are `Journal/Weeks/YYYY-Www.md`, 64 of them, plus 8 older ones named by date range. Their tasks stand under `## Active Projects`, grouped by `###` headings and by lines that hold only bold text. Since W39 each week holds 30 to 53 tasks.
   - Daily notes in `Journal/Daily Notes/` fell from 11–12 a month in May–June to 2–3 a month since September; they hold meeting notes, not plans.
   - The Tasks plugin, version 8.7.0, is set to the Dataview format: `[completion:: …]`, `[scheduled:: …]`. Its status `>` is set up as Carried.
   - The year plan already exists in `Construct/GOALS/os/`: `03-goal-setting-to-the-now.md` (someday, five-year and one-year goals), `04-gps.md` (one goal, three priorities, five dated strategies each, Aug 2026 to Jul 2027) and `05-411.md` (annual goals in a professional and a personal column, the values Freedom · Love · Health then Achievement · Impact, monthly big rocks filled for August only).
   - Obsidian is set to update links when a note is renamed. A wikilink without a path resolves by file name.
   - `SCHEMA.md` protects `Construct/` (frontmatter and links may be added), `Templates/`, `.obsidian/` and the `TASKS.md` files.
3. **The existing view named `goals`** returns the weekly and monthly targets of metrics. Plan goals need other names.
4. **Trackers.** Linear was read on 2026-11-30 through a connector: tickets expose creator, assignee, subscribers, state name, state type, due date, project and state history. Jira (`initech.atlassian.net`) answered `/rest/api/3/myself` with the stored token and e-mail on 2026-11-30. On 2026-11-23 a bulk edit touched 68 tickets assigned to the user, so he holds at least that many.
5. **Hallmark** is a design skill, version 2.0.0, at `~/my/projects/agent-os/Hive/packs/design/skills/hallmark-upstream/skills/hallmark`, linked into the exoglia repository for this change. It has a branch for app screens and a linter, `scripts/sloplint.mjs --scope app`.
6. **Earlier research** in [[Projects/Exoglia/Dashboard UI research]] and decision 10 of `add-metrics-dashboards` already fix the panel rules: theme tokens, four states, no entry animation, a layout checked on a phone.
7. **The interview of 2026-11-30** settled the shape that decisions 1 to 4, 6, 8, 11 to 13 and 16 follow: a cascade from vision to day, calendar quarters, quarters and months written by the user inside one note per year, an inbox per project picked with tags, daily notes for reflection with the day's tasks shown in them, his own tickets in his notes with status written back, tickets created on request, a Sunday 22:00 accountability report, the Map as an Obsidian tab only, migration project by project, method notes linked from every level, and no use of the name "ONE Thing".

## Goals / Non-Goals

**Goals:**

1. One model of the plan, built by core from note text, identical in the CLI and the plugin.
2. The user travels one cascade: vision, year, quarter, month, week, day. He writes every level above the week himself; the tool never fills them.
3. The user keeps writing tasks in the weekly note the way he does now; tags move work between inboxes, the week and the day.
4. His tracker work and his delegated work show up in his notes without him recording it, and his ticks reach the tracker.
5. What is not moving towards a goal is visible without being looked for.
6. The Map opens without the SQL engine and works on the iPhone.
7. A migration that ends in a state a command can check.

**Non-Goals:**

1. Edits to notes from the agent host. That needs a queue of intents applied on the Mac, which is the follow-up change `add-task-intents`.
2. A general markdown parser. Core reads lines, headings, checkboxes, callouts and inline fields, nothing else.
3. Writes to a tracker beyond ticket status, creation and the fields title, description, assignee and due date.
4. A design system of the Map's own. Colours and fonts come from the Obsidian theme.
5. Publishing the plan outside the vault.

## Decisions

### 1. One marker property, `plan`, on ordinary notes

A note takes part in the plan when its frontmatter carries `plan`, with one of five values:

| Value | Meaning | Where it lives by default |
|---|---|---|
| `root` | the vision: values, circles, someday and five-year goals | `Plan/Vision.md` |
| `year` | the plan of one calendar year | `Plan/Years/<year>.md` |
| `project` | the record of one project | inside the project's folder under `Projects/` |
| `trackers` | declares the tracker sources | `Plan/Trackers.md` |
| `none` | holds checklists that are not tasks | anywhere |

Inboxes are found by place, not by marker: `INBOX.md` beside a project note, or the note in its `inbox` property, and `Plan/INBOX.md`.

```yaml
---
title: "Studies"
type: project
tags: [project, studies]
plan: project
status: focus                        # focus | active | maintain | someday | done | dropped
serves: "[[2026#P3 Dissertation]]"   # optional; the circle comes from the year goal
owner: "[[Tom]]"                   # optional; absent means the user
due: 2027-03-01                      # optional
outcome: "Dissertation defended"     # optional
tracker:                             # optional
  - https://linear.app/orionhq/project/example
inbox: "Projects/Studies/INBOX.md"       # optional; this is the default
reviewed: 2026-12-01
aliases: [Studies thesis, Diss]
---
Method: [[How to run a project]]
```

Records refer to each other by wikilink, heading link, title or alias. They have no ids.

Why this shape:

1. Nothing append-only refers to a record, so a record needs no id that survives a rename. Obsidian keeps wikilinks and heading links correct when a note or a heading is renamed.
2. The marker does not depend on the folder, so a note can move without changing the tool.
3. `plan: none` gives every note outside the plan an explicit answer, which the inventory relies on.

Alternatives considered:

1. **`type: goal` and `type: project`.** Rejected: `type: project` already marks 191 pages.
2. **One note per goal** (the earlier design, `Plan/Goals/`). Rejected in the interview: the user wants the year read top-down in one place, as the GPS and the 411 are written today.
3. **Stable ids, as metrics have.** Rejected: unreadable in the notes and not needed.
4. **Obsidian Bases.** Rejected for the reason recorded in `add-metrics-dashboards`: its API broke in 1.12, and the CLI cannot read it.

### 2. The cascade: one vision note and one note per year

```markdown
---
plan: year
year: 2026
---
Method: [[How to plan a year]]

## GPS
**Goal:** By Jul 2027 Initech at $3M ARR, methodology v1 proven on 3+ projects, ≥$0.5M mine

### P1 Ship AI delivery methodology v1 [circle:: Job]
- [x] S1 Methodology core v0.9 [due:: 2026-09-30] [completion:: 2026-09-28]
- [ ] S2 v1 toolkit package assembled [due:: 2026-11-30]
- [ ] S3 Pilot v1, v1.0 declared live [due:: 2026-12-31]
### P2 Prove v1 on 3+ projects [circle:: Job]
### P3 Dissertation [circle:: Job]

## Personal
### Move-abroad plan locked [circle:: Key relationships] [due:: 2027-07-31]
- [ ] Country and visa path chosen [due:: 2027-03-31]

## Q4 · Oct–Dec
Method: [[How to plan a quarter]]
**Focus:** v1 live, dissertation topic registered
- [ ] P1 S2 and S3 land → [[#P1 Ship AI delivery methodology v1|P1]]

### December
Method: [[How to plan a month]]
- [ ] Professional: pilot v1 on one project → [[#P1 Ship AI delivery methodology v1|P1]]
- [ ] Personal: first journaling cohort finished [circle:: Personal life]
```

1. **Year goals** are the `###` headings under `GPS` (priorities) and under `Personal` (personal goals). Their **strategies** are the checkbox lines under them, each with `due`. A strategy is reached when it is checked.
2. **Quarters** are `##` headings starting with `Q1` to `Q4`; **months** are `###` headings under them starting with an English month name. A quarter's checkbox lines outside its months are its **commitments**; a month's checkbox lines are its **rocks**. Both are checkboxes, so done and not done are visible.
3. **What serves what.** A commitment or rock names its year goal by heading link, by leading key (`P1`) or by `[serves:: …]`, or names a circle. A project names its year goal in `serves`. The one-year goal line may link to a five-year goal in the vision. Everything that names nothing is a blind spot (decision 13).
4. **Calendar years and calendar quarters.** The current GPS runs Aug 2026 to Jul 2027; it lives in `2026.md` and carries Q3 and Q4. Each goal keeps its own date, so "by July 2027" stays July 2027 and shows in 2027-Q3. The GPS is renewed in December in the next year's note.
5. **The vision note** holds `circles` and `values` as properties and the goals under `## Someday` and `## Five years` as checkbox lines with `circle` and `due` fields.
6. **The tool scaffolds, the user writes.** `exo plan period new` adds an empty year note, quarter or month section with its method line. Nothing else above the week is written by the tool or an agent without his words.

Alternatives considered:

1. **A note per quarter and per month.** Rejected in the interview: the user asked for one cascade he reads in one place.
2. **A table of strategies by quarter beside the GPS.** Offered; the user took the sections.
3. **A year from August to July.** Rejected: the user wants classic Q1 to Q4.

### 3. Tasks live in the week and in one inbox per project

```markdown
## Focus
Pilot kickoff doc → [[2026#December]]

## Active Projects
### Exoglia
- [ ] ship tracker pull
- [ ] retry queue [ticket:: ORN-142] [scheduled:: 2026-12-01]
- [ ] Retry queue backoff [ticket:: ORN-150] [owner:: Andrew Nash] [due:: 2026-12-04]
- [ ] idea: map zoom shortcuts #i
> [!note]- Inbox
> ![[Projects/Exoglia/INBOX]]
> [!exo-delegated]- Delegated (1) · orion · 14:00
> - ORN-131 · flaky e2e · Tom · In Review · 16d · stalled

### Inbox
- [ ] buy a present [created:: 2026-12-01]
```

1. Task places are the task section of weekly notes (`Active Projects` unless the vision names another heading), every project inbox and `Plan/INBOX.md`. The `Backlog` section of the earlier design is replaced by the project inbox.
2. In the week and in `Plan/INBOX.md`, a heading or a bold-only line is a label. A label resolves to a project by title or alias, then to a circle by name; an unresolved label falls back to the label above it, then to unsorted, and the check names it. Every task in a project inbox belongs to that project.
3. Fields use the Tasks plugin's Dataview form, so a box checked in Obsidian, by the CLI or on the Map produces the same line.
4. Callout lines (`> …`) are never tasks. That is what keeps the inbox embed and the delegated block out of the task index.
5. Past weekly notes are history. The tool never changes them; only the active note and the inboxes hold open tasks.

Alternatives considered:

1. **One file per task.** Rejected: heavy to write by hand and on the phone.
2. **One inbox for everything** (`Projects/INBOX.md` today). Rejected in the interview: the user reviews project by project.
3. **Tasks plugin queries as the index.** Rejected: the CLI and the agent host cannot run them. The daily note uses one for display only (decision 5).

### 4. Tags move tasks; the sweep applies them

| Tag | On a line in | Effect |
|---|---|---|
| `#i`, `#inbox` | the week | moves to the project's inbox, or `Plan/INBOX.md` |
| `#w`, `#week` | an inbox | moves under the project's label in the active week |
| `#d`, `#day` | the week | gains `[scheduled:: <today>]` |
| `#d`, `#day` | an inbox | moves into the week and gains `[scheduled:: <today>]` |

1. A tag is a separate word on a task line in a task place. The same word elsewhere is left alone; `Construct/IDEAS.md` already uses `#inbox` on an idea line.
2. `exo task sweep` applies every tag, removes it, keeps fields and subtasks, and stamps `created` when the line has none. It runs inside the hourly refresh and can be run by hand.
3. "Today" for `#d` is the date of the sweep. A tag typed late on Sunday and swept after midnight lands on Monday; the method note says so.
4. A tag that cannot be applied stays on its line and is named.

Why tags: they work on the phone, in any editor, with no plugin, and they are fast to type. The cost is up to an hour between the tag and the move, which the user accepted.

Alternatives considered:

1. **Moves by command or button only.** Offered; the user chose tags.
2. **Moving on every save from the plugin.** Rejected: it would edit a note while the user types in it, and the plugin does not run when Obsidian is closed.

### 5. The day is a field, shown in the daily note

1. A task is on a day when it carries `[scheduled:: YYYY-MM-DD]`. It stays in the weekly note; nothing is copied into the daily note.
2. The daily template holds a Tasks query for the note's date. It lists the day's tasks, and the Tasks plugin's own controls tick them and change their date, which edits the weekly note directly. This works on the iPhone.
3. The tool cannot count how often a task was rescheduled: the plugin overwrites the date. The Sunday report shows tasks whose scheduled day passed undone instead.
4. The daily note keeps a `## Focus` line and its reflection and capture. The tool does not read daily notes for tasks.

### 6. One open line per task: copy forward and mark the old line carried

`exo week new` copies each open line into the next week's note and changes the box of the old line to `>`. A carried line is neither open, done nor dropped.

1. The active weekly note is the latest one whose week has started or, from Friday, the next week's note once it exists. Open tasks are its lines and the inbox lines. (Changed 2026-12-05: with the note made ahead staying inactive until Monday, picks, new tasks and ticket trace lines written over the weekend landed in the ending week and dropped out of the plan on Monday.)
2. A task's age runs from `created`. For lines copied by hand before this change, it runs from the first week of the unbroken run of notes that hold the same text, and `exo week new` stamps that date into `created` on the next copy.
3. The new note gets the method line, a label for each `focus` and `active` project, and under each label a folded callout that embeds the project's inbox.
4. The next week's note is made at most three days before its week starts.

Why: each task has one open line in the vault, and a past week still shows what was open when it ended.

### 7. Notes are edited line by line, on one clone only

1. Core holds pure functions from note text to note text: add a task, change a status, move, import, carry, sweep, sync a line with its ticket, rewrite a delegated block, scaffold a period, rewrite the Home links, set a property, adopt a note. Each returns the new text and the lines it touched. A property test checks that every byte outside those lines is preserved, CRLF included.
2. The CLI reads the note, applies the function, checks that the file is still what it read, and replaces it by writing a temporary file and renaming it. If the file changed, it starts again from the new content, once.
3. The plugin applies the same functions through Obsidian's own atomic read-modify-write call.
4. Commands that edit notes run only where `git config --local exo.editNotes true` is set, which is the Mac. They take the shared lock and refuse in an unsafe repository.
5. The tool never commits a note edit. The edit is an ordinary change in the working tree, picked up by the next sync like the user's own typing.

Why: notes have no per-writer files to keep two machines apart. An edit made on the agent host would meet an edit made in Obsidian on the same line.

Alternatives considered:

1. **Commit note edits at once.** Rejected: `git commit --only` on a weekly note would also commit whatever the user was typing in it.
2. **Route edits through the running Obsidian app.** Rejected: it would tie the CLI and the hourly job to an open app.
3. **A queue of intents written on the host and applied on the Mac.** Deferred to `add-task-intents`.

### 8. Delegation is an owner, not a level

A project carries `owner` in its frontmatter and a task carries `[owner:: …]`. Both stay where they are in the hierarchy. A person is a tracker user, by source and tracker id, shown by full name. A name written in a note joins that person only when it equals the name or matches a person note.

Alternative considered: **a "Delegated" list of its own.** Rejected: a delegated project still serves a year goal, and a second list would be another place to keep.

### 9. Trackers are read and written by the tool with API credentials

`exo tracker pull` calls Linear's GraphQL API and Jira's REST API with the runtime's own `fetch`. No dependency is added.

1. **Watch rules.** A pull asks for the open tickets assigned to the user, the open tickets he watches that are assigned to someone else (Linear subscribers, Jira watchers), and every ticket tied to a task line. Then, for every ticket open in the log that was not returned, it asks once by key and records it as closed, no longer watched or unreachable. Linear subscribes the creator, so tickets he created for others stay watched unless he unsubscribes.
2. **Own tickets** become task lines in their project's inbox, once (`plan-delegation`). They never enter the week by themselves: with 68 or more own tickets, the week would drown, and the user picks with `#w`.
3. **Status sync.** Each sync records, per tied line, the line status and ticket state it left behind. At the next run: only the line changed → the ticket is moved; only the ticket changed → the line follows; both changed → the tracker wins and the conflict is recorded. Dropped lines are not sent. Lines of tickets assigned to others are never sent.
4. **Target states.** Linear: the team's one state of type completed or started. Jira: the one transition into a status of the Done or In Progress category. Several candidates, or a transition with required fields, means no write; the trackers note can name the state to use.
5. **Create and update** run only on the user's explicit request, through the skill's draft and his yes: title, description from a file, assignee resolved among the tracker's users, due date, the tracker part of the project (Linear project and team, Jira epic and project), and Jira components when the project requires one (from `--component`, or `component:` under the person; checked against the project's components first, and listed when Jira refuses for want of one; added 2026-12-04 after NWD refused a ticket). The trace line goes under the project's label in the week.
6. **Ceiling.** One run sends at most 10 writes. More means none, a count, and an explicit option to go on. This guards against a pasted note with old ticks closing tickets in bulk.
7. **Credentials** come from the environment or `~/.config/exo/credentials`. The tool refuses that file when other users can read it or when it lies inside a repository, and never prints a credential. The Linear key needs write permission on issues; the Jira token acts with the user's own rights.
8. **Tests never reach a real tracker.** Fetchers and writers are tested against recorded responses and a fake server. The first live write is made on one ticket the user names, watched by him.
9. The pull and the writes run hourly on the Mac. The agent host does not hold work tokens in this change.

Why this shape: a refresh must run unattended and give the same result twice, and it must never surprise a colleague with a change the user did not make.

Alternatives considered:

1. **Read only** (the earlier design). Rejected in the interview: the user wants his ticks to reach the tracker and agents to create tickets for others.
2. **An agent with a connector on every run.** Rejected as the main path: model time every hour and no repeatable result. Kept as the ingest path.
3. **Webhooks.** Rejected: they need a public endpoint.
4. **Every ticket in a linked tracker part** (the earlier watch rule). Rejected: at Orion and Initech that is hundreds of tickets; the user chose "watched by me".

### 10. Ticket snapshots and writes go into their own append-only log

The log is `Plan/tracker/YYYY-MM/<writer>.jsonl`, under the file rules of the event log.

```jsonl
{"id":"01JE0000000000000000000001","kind":"ticket","recorded_at":"2026-12-01T09:00:02.114Z","src":"mac","source":"orion","key":"AI-666","url":"https://linear.app/orionhq/issue/AI-666","title":"Update MCP docs in Notion & mono repo","state":"Ready for QA [PROD]","state_type":"started","state_since":"2026-11-25T13:39:24.117Z","assignee":{"id":"u_1","name":"Tom"},"author":{"id":"u_0","name":"Alex Morgan"},"watched":true,"due":null,"part":null,"created_at":"2026-11-16T14:33:58.764Z","started_at":"2026-11-20T18:17:58.529Z","closed_at":null,"updated_at":"2026-11-25T13:39:24.132Z","watch":["watched"]}
{"id":"01JE0000000000000000000002","kind":"write","recorded_at":"2026-12-01T09:00:03.020Z","src":"mac","source":"orion","key":"ORN-142","action":"status","from":"In Progress","to":"Done","line":"Projects/Exoglia/INBOX.md","ok":true}
{"id":"01JE0000000000000000000003","kind":"sync","recorded_at":"2026-12-01T09:00:03.100Z","src":"mac","source":"orion","key":"ORN-142","line_status":"done","ticket_type":"done"}
{"id":"01JE0000000000000000000004","kind":"pull","recorded_at":"2026-12-01T09:00:02.114Z","src":"mac","source":"orion","seen":97,"recorded":3}
```

1. A snapshot is written when a ticket is first seen and when its title, state, assignee, due date, tracker part or watch changes. The latest snapshot of a ticket wins, by `recorded_at` and then by id.
2. `watch` names the rules that matched: `assigned`, `watched`, `task`. An empty list means the ticket left the watch, and `left` gives the reason.
3. A `write` record is appended for every write, refused write and failed write. A `sync` record holds the state a line and its ticket were left in, which decision 9.3 compares against.
4. A `pull` record is written only when a source was read in full. The age of the data is the time of the last such record.
5. No description, comment or e-mail address is stored, not even a description the tool wrote.
6. `exo check`, the staged guard, `.gitattributes` and the commit rule treat these files as they treat event files.

Alternatives considered:

1. **A new record kind inside `Metrics/events/`.** Rejected: tickets are not metric events.
2. **One cache file rewritten by each pull.** Rejected: two writers would conflict in git, and the moment a state changed would be lost.

### 11. A ticket is open until it is done; attention is computed when data is read

| Linear state type | Jira status category | Type in the log |
|---|---|---|
| triage, backlog | none | `backlog` |
| unstarted | To Do | `todo` |
| started | In Progress | `started` |
| completed | Done | `done` |
| canceled, and states that mark a duplicate | none | `cancelled` |

1. Only `done` and `cancelled` close a ticket. A ticket in `Ready for QA [PROD]` stays open.
2. Overdue, due within 7 days and stalled (type `started`, no change of state for 14 days) are computed from the latest snapshot and today's date. They are never stored.
3. The time in a state comes from the tracker when it reports one, otherwise from the tracker's last-updated time, which can only make a stall look shorter.

### 12. The delegated block is a callout the tool owns

Under each project label of the active week, one folded callout of type `exo-delegated` lists that project's open delegated tickets that have no task line. Tickets without a project get one block at the end of the task section. The refresh rewrites only these blocks and removes empty ones; anything typed in them is lost, which the method note says. A ticket with a task line (a trace line from `exo tracker create`, or a line the user wrote) is shown by its line, never twice.

Why a callout: it folds, it reads as generated, it renders on the phone, and its lines are never tasks (decision 3.4).

Alternatives considered:

1. **A Map block in the weekly note.** Rejected: it needs the plugin and does not exist in other editors.
2. **Delegated tickets as task lines.** Rejected: the user said a delegated ticket is done when the tracker says so; a box he could tick would invite a write the tool may not send.

### 13. Blind spots are computed in core

One function returns the blind spots of a plan for a date: year goals with nothing planned this quarter, strategies past due, strategies due within 14 days with no project activity for two weeks, commitments and rocks that serve nothing, `focus` and `active` projects that serve nothing or have no task this week and no ticket moving, circles with nothing, the current quarter or month without a section, scheduled days that passed undone, and delegated attention items. The Map's panel, `exo plan check` and the Sunday report's facts all read it, so they never disagree.

### 14. One plan model in core, with the SQL views as a projection of it

Core's `buildPlan` takes note texts and tracker log files and returns the vision, years, quarters, months, year goals, strategies, commitments, projects, milestones, tasks, tickets, writes, pulls, blind spots and problems.

1. CLI listings, the Sunday facts and every view of the Map are drawn from this model.
2. `buildDatabase` gains tables filled from the model and the views `plan_circles`, `plan_goals`, `plan_strategies`, `plan_periods`, `plan_commitments`, `plan_projects`, `plan_milestones`, `plan_tasks`, `plan_tickets`, `plan_pulls` and `plan_writes`. The `goals` view is untouched.
3. Each host finds the files its own way and core parses them the same way.
4. The plugin loads plan data for SQL only when a panel's query names a `plan_` view.

Why: the Map must start on the phone without the 1.5 MB engine, and the requirement that the Map and the CLI show the same records is then true by construction.

### 15. The hourly refresh and the Sunday report run under launchd on the Mac

1. `exo schedule install` writes two LaunchAgent definitions for the current user and loads them with `launchctl bootstrap`: `exo plan refresh` every hour, and the report job on Sunday at 22:00 local time. launchd runs a calendar job missed during sleep when the Mac wakes. Logs go to `~/Library/Logs/exo/`, outside the vault. `exo schedule status` reads the last run and result; `remove` unloads and deletes.
2. The refresh runs its steps in a fixed order (pull, writes, line sync, own tickets, sweep, delegated blocks, Home links). A failing step is named and does not stop the steps that do not depend on it. It commits only tracker log lines.
3. The report job runs Claude Code headless (`claude -p`) in the vault with the plan skill's report conversation and a tool allowlist of the `exo` commands it needs. The agent reads `exo week report --facts`, writes at most six lines through `exo week report --write`, and nothing else. The week is the one whose Sunday the run was scheduled for, so a report that runs on Monday after sleep still reports the right week. A second run for the same week writes nothing.
4. Both jobs need the Mac. The agent host neither refreshes nor reports in this change.

Alternatives considered:

1. **cron.** Rejected: it does not catch up after sleep.
2. **Claude Code scheduled tasks in the cloud.** Rejected: the report must read and edit the local vault, and the refresh needs the work tokens kept on the Mac.
3. **The report computed without a model.** Rejected: comparing the user's written answers with the facts and asking one good question needs one.

### 16. Method notes explain every level, and every level links to its note

1. `Projects/Exoglia/Method/` holds eleven short notes: How the plan works, How to set goals, How to plan a year, How to plan a quarter, How to plan a month, How to plan a week, How to plan a day, How to run a project, Inboxes and tags, Trackers and delegation, The Sunday report. Each says what the user writes, what the tool and the agent do and what he sees, with one real example, and links to the source documents. None uses the name "ONE Thing"; GPS and 411 keep their names.
2. The source documents of `Construct/GOALS/os/` move unchanged to `Projects/Exoglia/Method/Sources/`.
3. Every plan note, quarter and month section, inbox, weekly note and template carries `Method: [[…]]` as its first body line. The tool writes it into everything it creates, and `exo plan check` warns when one is missing.
4. The method notes live in the vault, not in the repository, because Obsidian links work only inside the vault.

### 17. The Map is a tab drawn with plain DOM

1. The plugin registers a view, `exo-map`, with a command and a ribbon icon. It has three views (Strategic, Operational, Delegated) and a node page for every element. The `exo-map` code block of the earlier design is dropped: the user asked for a tab, and the weekly note gets its delegated work from the callout.
2. Navigation follows the cascade: every element links up to what it serves and down to what serves it; a node page shows the chain up to the circle and the direct children, and back steps return through the trail.
   - **The Strategic view is a mind map** (the user, 2026-12-04: "mind map from circles of life to projects and tasks"). It is a tidy tree, not a free graph: the vision on the left, then one column per level (circles, year goals, projects, week tasks), branches drawn as hairline connectors, every branch foldable. A horizon switch (the user, 2026-12-04: "add to strategic ability to see this quarter, this month") redraws the map for the current quarter or month: circles and year goals stay, and that horizon's commitments or rocks replace projects and tasks. The layout is computed from the plan's order, so a node keeps its place when data changes. Arrow keys walk the tree (left to the parent, right to the first child, up and down among siblings). On a phone the same tree is an indented outline. Inboxes and tickets are counts on the project node, not branches, so a project with 59 inbox lines stays one node.
3. The blind-spots panel (decision 13) sits on the Strategic and Operational views.
4. Views are functions from the plan model and the view state to DOM. A change re-renders the visible list and restores focus by row key. No framework is added. The state is kept in the view's own state, which Obsidian saves with the workspace: view, horizon, node, grouping, filter, and the mind map's last layout, which the loading skeleton draws (approved by the user on 2026-12-04). The Map's code is loaded when the view is first shown.
5. **Three writes**, each on an explicit user action and through the edit functions of decision 7: check or uncheck a task, add a task, pull a task from an inbox into the week. The row changes at once and returns with a message when the write fails. The Map sends nothing to a tracker; a ticked own ticket goes out with the next refresh.
6. **Folds and order live in the plugin's data file** (the user, 2026-12-04: "when I close some circle it must be closed after I open the page next time", "I need ability to reorder circles", people and projects too). The folded branches, the closed and opened groups, and the order given to circles, projects and people are one object in `.obsidian/plugins/exo-dashboards/data.json` (key `map`), shared by every open Map and saved a moment after a change; the data file syncs with the vault, and Obsidian's external-change hook brings another device's folds into an open Map. A tab keeps only its view, horizon, node, grouping, filter and last layout. Moving is by drag (a few pixels with a mouse, a long press on touch) and by Alt+↑/↓, among siblings only: the circles, the projects under one year goal or circle, the groups of the Delegated view. Items never moved follow in their own order. The order is applied to the Map's copy of the plan, so every list on the Map follows it; the vision note and the tool's listings keep theirs. A command resets the order.

This ends the repository's rule that the plugin never writes a file. The README states the new rule: panels never write, and the Map writes task lines on an explicit user action.

Alternatives considered:

1. **A free-form graph canvas.** Rejected: hard to read on a phone, no keyboard path, and a layout that moves every time the data changes. The tidy-tree mind map of point 2 keeps the picture and answers all three.
2. **A published HTML artifact.** Offered; the user chose the Obsidian tab only.
3. **A small UI framework.** Rejected: three views and a node page do not justify the plugin's first framework.
4. **Folds in each tab's state** (the first design). Rejected after use: a new tab, and the iPhone's own workspace, opened with every branch unfolded.
5. **The order of circles written into the vision note.** Rejected: projects and people have no note that holds an order, it would be a fourth write from the Map, and the agent's listings do not need it.

### 18. The design is produced with Hallmark, as an app screen, before the view is built

1. **Process.**
   - Hallmark runs in `packages/plugin` on its app-screen branch.
   - The material is real plan data after the migration. The user sends no reference screenshots and asked the agent to use its own judgement (2026-12-04); the written "feel of Linear" below is the reference.
   - The output is static HTML comps of the Strategic, Operational and Delegated views and a node page, each in its full, empty, loading and error state, in light and dark, at 1280 and 390 pixels wide.
   - `sloplint.mjs --scope app --render` must end with no failure of the Floor.
   - The user approves the comps. Only then is the view built, and the built view is compared with them on the Mac and the iPhone.
   - The approved system is locked with Hallmark's `design.md` export into `packages/plugin/DESIGN.md`.
2. **What "the smooth feel of Linear" means here**, written so it can be checked:
   - Every list is single-line rows of one height. No cards.
   - A row reads left to right: state glyph, key or label in a muted tone, title, then owner and date at the right edge.
   - Group headers carry a name and a count and can be collapsed. Groups and collapsed rows are native disclosures (`details`), so they fold by pointer, Enter and Space.
   - Surfaces are neutral. The accent marks the primary action, the selection and focus, and nothing else.
   - State lives in the shape of a small glyph. Colour repeats it.
   - Every action has a key. Focus is always visible.
   - Local changes show at once. A skeleton appears only on first load, drawn from the last known layout. Motion lasts at most 150 ms.
   - One top bar with the views, the trail of the current node and a filter. Hairline rules, no shadows.
3. **What is not copied:** Linear's name, logo, icons and colour values. Colours and fonts come from the Obsidian theme through tokens.
4. **Hallmark's Floor applies**, among others: every colour and font through a token, a visible focus on every control, no label in tracked capitals, no meta strings joined by middle dots, no decorative status dots, a reduced-motion fallback.

### 19. The skill interviews with evidence and writes only after a yes

A second skill, `skills/plan/SKILL.md`, ships beside `skills/metrics`. Its conversations are the migration (vision, year, then project by project), weekly planning, the review of stale projects, quick capture, ticket creation on request, the delegated digest and the Sunday report. Each starts from JSON that the tool returns, so the skill holds no logic of its own about dates or counts. Tool and skill are released together, and the agent host is updated in the same step, where the skill is read-only.

### 20. The migration goes project by project and ends in a state a command can check

**Clean** means:

1. The vision and the current year note exist and pass the check.
2. Every project in flight has a project note, a roadmap and an inbox, and every task lives once, in the week or an inbox.
3. `exo plan inventory` is empty: every other note with unchecked boxes was migrated, retired or marked `plan: none`.
4. Every dropped line is in the migration report.

**Sources and what happens to each:**

| Source | Goes to | Afterwards |
|---|---|---|
| `03-goal-setting…` (someday, five years), `Construct/Circles of life.md`, the values of the 411 | `Plan/Vision.md` | Circles of life retired to `Archive/` |
| `04-gps.md`, the 411 annual goals and August rocks | `Plan/Years/2026.md` (GPS, Personal, Q3, Q4, months from August) | sources moved to `Method/Sources/` |
| `os/01`–`07` and README | `Projects/Exoglia/Method/Sources/`, unchanged | — |
| `Construct/PROJECTS.md`, ROADMAP files, TASKS files, `Projects/INBOX.md`, `Projects/Initech/INBOX.md` | per project: project note, roadmap, `INBOX.md` | retired to `Archive/` |
| Unchecked lines of past weekly notes | copied into inboxes where the user says a task is alive | past notes unchanged |
| `Construct/VALUES.md` | superseded by the vision's values | retired to `Archive/` |
| `Home.md` "Current focus" | three links kept by the refresh | — |
| `Journal/0. Planning.md` to `10. Routine.md`, habit tables | reviewed; habits offered to the metrics skill | kept, or marked `plan: none` |
| Other notes with unchecked boxes | per note: import, or mark `plan: none` | unchanged |

**Mechanics:**

1. The method notes are written first, so every migrated note can link to them.
2. One round per project: the agent shows every open item found for the project in every source, the user says in flight, someday or dropped and which items live, and the tool moves lines (`exo task import`), copies lines from past weeks, writes the roadmap and the inbox, and records the round in `Plan/Migration.md`.
3. `exo plan retire` moves a note to `Archive/` under the same name and rewrites links that use its path. Links by name keep working. Nothing is deleted.
4. The vault carries the tag `pre-life-map` from the start.

Alternative considered: **closing past weeks** (`exo week close`, the earlier design). Dropped: the user keeps past weeks as history; only the tasks he names as alive are carried, as copies.

### 21. Vault layout and documentation

1. `Plan/AGENTS.md` is the folder guide, as `Metrics/AGENTS.md` is for metrics.
2. `SCHEMA.md` gains the folder `Plan/` and its layout, `Archive/`, the `plan` property, the type and tag `plan`, the project `INBOX.md` rule (replacing the rule that kept `TASKS.md` files in place), and protected-zone rows: `Plan/tracker/` is written only through `exo`, agents change plan notes only through `exo`, and `exo-delegated` callouts and the Home markers belong to the tool.
3. `.gitattributes` gains `Plan/**/*.jsonl merge=union`, as a safety net only.
4. The repository's README stays the normative reference for the note format, the ticket form and the commands. Its examples run as tests.

## Risks / Trade-offs

1. [The change is large: seven capabilities] → Groups are ordered so that each ends in something usable: the cascade and tasks from the CLI first, then trackers, then the hourly and Sunday jobs, then the migration, then the Map. A group can be set aside without undoing the earlier ones.
2. [A write reaches a colleague's tracker that the user did not mean] → Writes come only from his ticks on his own tickets and from requests he confirmed; at most 10 per run; every write is logged; tests never reach a real tracker; the first live write is on a ticket he names.
3. [The tool and the user edit the weekly note at the same time, every hour] → Edits touch single lines, re-read before writing, never overwrite another change, and a run with nothing to do writes nothing.
4. [The status sync flips a line back and forth] → The last synced state is logged per line, so each side's change is detected once; when both changed, the tracker wins once and the conflict is reported.
5. [The plugin now writes files] → Three actions only, each on an explicit gesture, through functions that are tested to preserve every other byte.
6. [A new view crashes Obsidian on the iPhone] → The Map loads lazily, every region is wrapped so that a failure stays inside it, and the build is tried in the iCloud test vault before the main vault.
7. [A token leaks] → Tokens live outside every repository in a file only the user can read and are never printed.
8. [Ticket titles of two companies enter a personal repository] → Titles, states, dates and names only, by the user's decision of 2026-11-30.
9. [Linear's subscriber filter or Jira's watcher search behave differently than assumed] → Each fetcher verifies its query against the real workspace in a dry run before any write is built on it.
10. [The headless report job fails silently] → The job logs its exit status, `exo schedule status` shows the last result, and the next refresh names a missing report for the past Sunday.
11. [The year note grows long] → Four quarters and twelve months of a few lines each; Obsidian's outline and heading links keep it navigable, and next year starts a new note.
12. [The system goes stale as the goal documents did] → Nothing is copied by hand: the week is carried by a command, tickets and statuses arrive by themselves, the Home links follow the calendar, and the Sunday report names what is not moving.
13. [Moving notes to `Archive/` breaks links] → Notes keep their names, links by name keep working, and links by path are rewritten by the tool.
14. [Old and new builds meet] → Tool and skill are released together and the host is updated in the same step.

## Migration Plan

1. Tag the vault `pre-life-map`.
2. Build core and the CLI for the cascade, the inboxes, the tags and the day. The new commands change nothing until they are used.
3. Build tracker reads and writes, tested against fakes; run the first pull as a dry run, then for real; make the first live write on a ticket the user names.
4. Build the schedule and the report; install both jobs on the Mac.
5. Release the tool and the skill to the vault and update the agent host in the same step.
6. Add `Plan/`, the guide, the trackers note, the `SCHEMA.md` changes and the `.gitattributes` line; write the method notes.
7. Run the migration: vision, year, then project by project; retire each source after its yes.
8. The user aligns the weekly and daily templates with the text the agent provides. The next Sunday's planning creates the new week with `exo week new`.
9. Design the Map with Hallmark on the migrated data, get the user's approval, build it, try it in the test vault and on the iPhone, then install it in the main vault.

**Rollback.** Until step 7 nothing existing has been rewritten: removing the `plan` properties and the `Plan/` folder returns the vault to its state, `exo schedule remove` stops both jobs, and the tracker log is inert without the tool. After step 7, a retired note is moved back from `Archive/`, and any note is restored from the tag. Tracker writes cannot be rolled back by the vault; the write log lists each one so it can be reversed in the tracker. The earlier plugin build and `exo.js` are in git history.

## Open Questions

1. **Linear's watch filter.** Whether the issues query filters by subscriber in one request is checked when the Linear fetcher is built (task 4.4). If not, the pull reads the user's subscribed issues through his user record.
2. **Jira transitions.** Whether Initech's workflows have exactly one transition into Done per project, and whether it requires a resolution, is checked in the dry run of task 4.5.
3. **The Linear key's scope.** The key in the credentials file must be able to change issue states and create issues. The user confirms or replaces it (task 1.8).
4. **Pulling on the agent host.** It would keep data fresh while the Mac is off. It waits for a decision on keeping work tokens on the Raspberry Pi, and belongs to the follow-up change.
