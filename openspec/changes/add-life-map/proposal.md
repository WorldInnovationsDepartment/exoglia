# Proposal

## Why

The user's life is described in six places that use different breakdowns: `Construct/Circles of life.md`, the "Current focus" list on `Home.md`, the "Active Projects" section of each weekly note, the goal-setting documents in `Construct/GOALS/os/`, the folders under `Projects/`, and the trackers of two companies. Only the weekly note is alive, and nothing stands above it. In 2026-W48 it holds 40 open tasks under 14 labels; 11 of them have been carried for four weeks or more and one for ten. The Sunday review block is empty in all 16 weeks that have it. The year plan (the GPS and the 411, August 2026 to July 2027) has dated strategies, but no note says whether they happened: "v1 toolkit package assembled by 30 Nov 2026" and "dissertation topic registered by 30 Sep 2026" have no status anywhere. The monthly big rocks were filled in for August and once in November. Delegated work is invisible: on 2026-11-30 Linear held at least 29 tickets in work that the user had created for four other people, two of them overdue since 28 August and two due on 4 December, and the weekly notes mention one of the 29. [[Projects/Exoglia/Concept|Exoglia]] names this gap as part 3, "Goals, projects, tasks: one structured format for all three", and it is still open.

The user asked for one clean hierarchy that he can travel from the highest level to today: a strategic view of his circles, this year and this quarter, and a tactical view of this month, this week and today's tasks. He asked for an agent that holds him to it like an accountability partner, for his tickets and his delegated work to come into the same notes, and for everything he already has to be migrated, project by project, instead of a clean start beside the old material. That material is wide: the 71 weekly notes before the current one hold 653 unchecked task boxes, thirteen files are task lists, roadmaps or inboxes, and `Construct/VALUES.md` and the goal-setting documents name two different sets of values. The interview of 2026-11-30 settled the shape; this proposal follows it.

## What Changes

- **One cascade in plain notes.**
  - `Plan/Vision.md` declares values, the seven circles, the someday goals and the five-year goals.
  - One note per calendar year, `Plan/Years/<year>.md`, holds the GPS (one goal, three priorities, up to five dated strategies each), the personal goals of the 411, and the quarters Q1 to Q4 with their months inside. The user writes quarters and months himself. Every quarter line and monthly rock links to the year goal it serves.
  - A project is one note with a few properties and a roadmap of milestones. It names the year goal it serves.
  - `Home.md` holds only the links to this year, this quarter and this month, kept current by the tool.
  - Every plan note and template carries a link to a short method note that explains its level.
- **Tasks stay where the user writes them.**
  - The weekly note lists every project in flight with its tasks, his own and delegated.
  - Each project keeps its not-yet-scheduled tasks in its own `INBOX.md`; tasks without a project go to `Plan/INBOX.md`. The user picks what he works on this week.
  - Three tags move work fast: `#i`/`#inbox` sends a task to its project's inbox, `#w`/`#week` brings it into the week, `#d`/`#day` puts it on today. The tool moves tagged lines within the hour.
  - The daily note shows today's tasks through the Tasks plugin, where they can be ticked and rescheduled. Daily notes are otherwise for reflection and capture.
- **Trackers are read and written.**
  - Linear (Orion) and Jira (Initech) are read every hour: tickets assigned to the user, and tickets he watches that are assigned to someone else.
  - His own tickets become task lines. Ticking one moves the ticket in the tracker; a change made in the tracker comes back to the line. The tracker wins when both changed.
  - Delegated tickets show under their project in the weekly note, refreshed every hour, until the tracker marks them done.
  - On the user's instruction an agent creates or updates a ticket for someone and leaves a trace line in the notes.
  - Every read and write is recorded in an append-only log in the vault. Descriptions, comments and e-mail addresses are never stored.
- **A Sunday accountability report.** At 22:00 every Sunday an agent reads the week's facts and the user's answers to the six review questions and writes at most six lines into the ending week's note: facts, what is not moving, and one question back.
- **A Map tab in the Obsidian plugin.** A strategic view (circles, year goals, strategies, projects) and an operational view (quarter, month, week, day), connected so that every element leads up to what it serves and down to what serves it, with the blind spots highlighted: a priority with nothing planned this quarter, a strategy past due, a project in flight that serves nothing, a delegated ticket that has stalled. Tasks can be ticked, added and pulled into the week from it. Its design is produced with the Hallmark design skill and has the smooth feel of Linear. Nothing is published outside the vault.
- **An agent skill that interviews instead of asking for forms**: the migration, weekly planning, review of stale records, quick capture, ticket creation on request, the delegated digest and the Sunday report.
- **Everything that exists is migrated, project by project, and the old copies are retired.** The method notes are written first. Then the vision and the year note are built from the goal-setting documents, and each project in flight gets its note, its roadmap and its inbox from every place its tasks are scattered today, after the user's yes for each. Retired notes move to `Archive/`; nothing is deleted. Past weekly notes stay as history, unchanged.
- **Rules about who may change what.** Agents change the plan only through the tool. Goals, statuses and owners change only on the user's instruction. Tracker tickets change only through his ticks or his explicit request. Notes are edited only on the Mac.
- **The tool's commit and validation rules extend to the tracker log.**

## Capabilities

### New Capabilities

- `plan-registry`: the vision, year notes with quarters and months, projects and milestones; how they are found, linked, checked, listed, reviewed and changed; method links.
- `plan-tasks`: task lines in weekly notes and inboxes; grouping, status, age, scheduling, the three tags and the sweep that applies them, the commands that add and change tasks, and the creation of the next weekly note.
- `plan-delegation`: owners on projects and tasks, tracker sources and credentials, the watch rules, the ticket log, the open-until-done rule, status sync in both directions, ticket creation and update on request, the delegated block in the weekly note and the attention signals.
- `plan-schedule`: the hourly refresh and the Sunday report job on the Mac, how they are installed and checked, and the report's facts and form.
- `plan-map`: the Map tab: its strategic and operational views, navigation along the cascade, the blind spots, the three write actions, keyboard use, states, refresh, theme and phone layout.
- `plan-migration`: the inventory, the method notes, the project-by-project import of task lines, the retirement of old notes to `Archive/` and the migration report.
- `plan-agent-skill`: how agents migrate what exists with the user, plan the week, review stale records, capture tasks, create tickets on request, report on delegated work and write the Sunday report, and what they may not change.

### Modified Capabilities

- `metrics-cli`: the requirement on which files the tool commits is renamed and widened to cover tracker log lines, and now states that edits to notes stay uncommitted.
- `vault-sync`: validation before a commit also covers tracker log files.

## Impact

- **Vault:**
  - New folder `Plan/` with `Vision.md`, `Years/`, `INBOX.md`, `AGENTS.md`, `Trackers.md`, `Migration.md` and the machine-written `Plan/tracker/YYYY-MM/<writer>.jsonl`.
  - Each project in flight gets a project note and an `INBOX.md` in its folder under `Projects/`.
  - Method notes in `Projects/Exoglia/Method/`; the goal-setting documents of `Construct/GOALS/os/` move unchanged to `Projects/Exoglia/Method/Sources/`.
  - Retired after the user's yes for each, moved to `Archive/` with their names: `Construct/PROJECTS.md`, `Construct/VALUES.md`, `Construct/Circles of life.md`, the ROADMAP and TASKS files, `Projects/INBOX.md` and `Projects/Initech/INBOX.md`. `SCHEMA.md` drops the rule that keeps `TASKS.md` files in place and gains the new layout.
  - `Home.md` is reduced to three links. Past weekly notes are not changed.
  - The tool edits the active weekly note every hour (tagged lines, ticket statuses, the delegated block) and never commits a note edit.
  - `Templates/` stays protected: the user aligns the weekly and daily templates himself with text the agent provides.
- **Repository (`~/my/projects/exoglia`):**
  - Core gains a plan model, a task-line parser, the year-note parser and the ticket log format.
  - The CLI gains the command groups `plan`, `task`, `week`, `tracker` and `schedule`, its first network code and its first writes to outside systems.
  - The plugin gains its first full-page view and three write actions. This ends the rule that the plugin never writes a file, for explicit user actions only.
  - A second skill, `skills/plan`, is added. The README stays the normative reference for formats and commands.
- **Mac:** two launchd jobs, installed by `exo schedule install`: an hourly refresh and the Sunday 22:00 report, which runs Claude Code headless with the plan skill.
- **Design:** the Hallmark skill (v2.0.0, in `~/my/projects/agent-os/Hive/packs/design/skills/hallmark-upstream`) must be available in the session that designs the Map. The agent collects reference screenshots of Linear.
- **Trackers and secrets:**
  - The Linear key and the Jira token live in `~/.config/exo/credentials`, outside every repository. The Linear key needs write permission for issues.
  - Ticket titles, states, dates and assignee names from two companies enter the private vault repository. Descriptions, comments and e-mail addresses do not.
  - The tool changes a ticket only on the user's tick on his own ticket or on his explicit request, never more than 10 writes per run, and records every write.
- **Agent host:** receives the new tool build and the skill in the same step as the Mac. On the host the plan is read-only in this change.
- **Dependency:** none added at run time. The plugin bundle stays within its 2.5 MB budget.
- **Out of scope:**
  - Publishing the Map outside Obsidian, for example as a claude.ai artifact.
  - Adding or completing tasks from Telegram through the agent host, sending the Sunday report to Telegram, and a tracker pull on the host. These are a follow-up change, `add-task-intents`.
  - Comments, attachments, deletion and bulk edits of tickets; writes to any tracker other than Linear and Jira.
  - People pages (Exoglia part 4) and meeting transcripts as a source of updates (part 7).
  - Circle scores and decisions as their own record type.
  - Renaming past weekly notes or changing their text, and counting how often a task was rescheduled.
  - Documents that are not lists of goals, projects or tasks: research notes, strategy papers, meeting notes. They stay as they are and are linked from the records they belong to.
  - Notion, unless the user names a page or database during the migration. Nothing is ever changed there.
  - New metrics for habits found during the migration. Each is proposed through the metrics skill and needs its own yes.
