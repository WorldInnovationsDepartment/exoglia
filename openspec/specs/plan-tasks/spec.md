# plan-tasks Specification

## Purpose

Defines which checkbox lines are tasks, how they are grouped under projects and circles, how their status, age and day are read, the three tags that move them between inboxes, the week and the day, and the commands that add tasks, change them and start a new week, so that tasks stay in the notes the user writes and still roll up into the plan.

## Requirements

### Requirement: Task lines
A task SHALL be a markdown checkbox line with text. Its status SHALL be read from the box: a space for to do, `/` for in progress, `x` for done, `-` for dropped and `>` for carried into a later week. A carried line SHALL count as neither open, done nor dropped. A checkbox line without text SHALL NOT be a task.

#### Scenario: Task in progress
- **WHEN** a line reads `- [/] become acceptable (an article on MCP Tools)`
- **THEN** it is a task in progress

#### Scenario: Carried line in a past week
- **WHEN** `2026-W47.md` holds `- [>] Submit CVP`
- **THEN** that line is not an open task and is counted neither as done nor as dropped

#### Scenario: Placeholder left by the template
- **WHEN** a line reads `- [ ] ` with nothing after the box
- **THEN** it is ignored

### Requirement: Task fields
A task MAY carry inline fields in the form the vault's Tasks plugin writes: `due`, `scheduled`, `created`, `completion`, `cancelled`, `owner` and `ticket`. A `ticket` field, or a link to a ticket of a declared tracker anywhere on the line, SHALL tie the task to that ticket. Text that is not a field SHALL be kept as written.

#### Scenario: Completed by the Tasks plugin
- **WHEN** a line reads `- [x] find a glossary of AI terms  [completion:: 2026-11-23]`
- **THEN** the task was done on 2026-11-23 and its text is "find a glossary of AI terms"

#### Scenario: Ticket link
- **WHEN** a line reads `- [ ] Docs update https://linear.app/orionhq/issue/AI-666/update-mcp-docs-in-notion-and-mono-repo`
- **THEN** the task is tied to the ticket AI-666

### Requirement: Subtasks
A checkbox line indented under a task SHALL be its subtask. A subtask SHALL belong to the project or circle of its parent, and SHALL be moved, copied, imported or dropped together with it.

#### Scenario: Task with four subtasks
- **WHEN** a task in `Projects/INBOX.md` has four indented checkbox lines below it and is imported into a project's inbox
- **THEN** the five lines arrive together, indented as before

#### Scenario: Dropped with its subtasks
- **WHEN** a task with two open subtasks in `Projects/Studies/ROADMAP.md` is dropped during the migration
- **THEN** the task and both subtasks are marked dropped, and the report lists all three texts

### Requirement: Where tasks are read
Tasks SHALL be read from three places: the task section of weekly notes, whose heading the vision names and which defaults to `Active Projects`; every project's inbox, which is the note named in the project's `inbox` property or, by default, `INBOX.md` in the folder of the project note; and `Plan/INBOX.md`, the inbox for tasks without a project. Checkbox lines anywhere else SHALL NOT be tasks. Two projects whose inbox is the same note SHALL be an error.

#### Scenario: Habit box in the Focus section
- **WHEN** a weekly note has `- [ ] 📖 Read at 22:30 — 7/7 nights, marked the same night` above the task section
- **THEN** that line is not a task

#### Scenario: Review checklist
- **WHEN** a weekly note has checkbox lines under `Sunday 20:00–21:30 — 411 Review & Planning`
- **THEN** those lines are not tasks

#### Scenario: Project inbox
- **WHEN** `Projects/Exoglia/INBOX.md` holds `- [ ] map zoom shortcuts` and `Projects/Exoglia/Exoglia.md` is a project without an `inbox` property
- **THEN** it is an inbox task of Exoglia

#### Scenario: Two projects in one folder
- **WHEN** `Projects/Initech/` holds two project notes and neither names its own inbox
- **THEN** the check fails and names both projects and the shared `INBOX.md`

### Requirement: Grouping under labels
Inside the task section of a weekly note and inside `Plan/INBOX.md`, a heading or a line that holds only bold text SHALL be a label, and a task SHALL belong to the nearest label above it. A label SHALL resolve to a project by title or alias, otherwise to a circle by name. A task under the label `Inbox`, or under no label, SHALL be unsorted. Every task in a project's inbox SHALL belong to that project, whatever headings the inbox holds.

#### Scenario: Bold label under an area heading
- **WHEN** `### Personal` is followed by `**Studies**` and four tasks
- **THEN** the four tasks belong to the project Studies

#### Scenario: Label that names a circle
- **WHEN** tasks stand under `### Finances` and no project has that title or alias
- **THEN** they belong to the circle Finances and to no project

### Requirement: Labels that resolve to nothing
A task whose nearest label resolves to neither a project nor a circle SHALL fall back to the next label above it. When none resolves, the task SHALL be listed as unsorted under the label as written. In both cases the check SHALL warn and name the label.

#### Scenario: Unknown label under a known one
- **WHEN** `### Orion` resolves to a project and `**AI Strategy**` below it resolves to nothing
- **THEN** the tasks under AI Strategy belong to that project and the check warns about `AI Strategy`

#### Scenario: Unknown area
- **WHEN** `### Writing Desk` resolves to nothing and has no label above it
- **THEN** its tasks are unsorted under "Writing Desk" and the check names the label

### Requirement: Open tasks come from the active week and the inboxes
The active weekly note SHALL be the latest weekly note whose week has started or, from three days before the next week starts (Friday), the next week's note once it exists. Open tasks SHALL be those of the active weekly note and of the inboxes. Unchecked lines in older weekly notes SHALL NOT count as open tasks, and past weekly notes SHALL never be changed by the tool.

#### Scenario: Old unchecked boxes
- **WHEN** the weekly notes before 2026-W48 hold 653 unchecked boxes that were never closed, and 2026-W48 is the active note with 40 open tasks
- **THEN** the plan has 40 open tasks for the week

#### Scenario: Monday before planning
- **WHEN** today is Monday 2026-11-30, `2026-W48.md` exists and `2026-W49.md` does not
- **THEN** 2026-W48 is the active note and listings say that the current week has no note

#### Scenario: Next week planned on Sunday
- **WHEN** today is Sunday 2026-11-29 and `exo week new` has just made `2026-W49.md`
- **THEN** 2026-W49 is the active note: `exo task add`, `exo task move --week`, the sweep and the trace lines of new tickets write into it, `exo task done` finds the carried tasks there, and `exo week report` still reports on 2026-W48

#### Scenario: A note two weeks ahead
- **WHEN** today is Saturday 2026-11-28 and `2026-W50.md` exists
- **THEN** 2026-W48 stays the active note

### Requirement: Done tasks keep their history
A checked task in any weekly note or inbox SHALL count as done on its `completion` date, or on the last day of its note's week when it stands in a weekly note without one. Listings and views SHALL give the number of tasks done per project per week for at least the last 12 weeks.

#### Scenario: Done in week 47
- **WHEN** a task under Studies carries `[completion:: 2026-11-19]`
- **THEN** it is counted for Studies in 2026-W47

#### Scenario: Checked by hand without a date
- **WHEN** `- [x] Align with CS` stands in `2026-W46.md` with no `completion` field
- **THEN** it is counted on 2026-11-15, the Sunday of that week

### Requirement: Task age
A task's age SHALL run from its `created` date. Without one, it SHALL run from the Monday of the earliest week in the unbroken run of weekly notes, ending at the active one, that hold a line with the same text.

#### Scenario: Carried by copying
- **WHEN** `Submit CVP` stands unchecked in every weekly note from 2026-W39 to 2026-W48 and has no `created` field
- **THEN** its age runs from 2026-09-21 and it is shown as carried for 10 weeks

#### Scenario: Stamped task
- **WHEN** a task carries `[created:: 2026-11-24]`
- **THEN** its age runs from that date, whatever older notes hold

### Requirement: Tasks for a day
A task with a `scheduled` field SHALL be a task for that day. `exo plan tasks --day <date>`, and `--today`, SHALL list the open tasks scheduled for that day, and a separate list SHALL give the open tasks whose scheduled day has passed. The field SHALL use the form the Tasks plugin reads, so that a Tasks query in the daily note lists the same tasks and the plugin's own controls can tick and reschedule them.

#### Scenario: Today's tasks
- **WHEN** two lines of the active week carry `[scheduled:: 2026-12-01]` and today is 2026-12-01
- **THEN** `exo plan tasks --today` lists those two tasks

#### Scenario: Day that passed
- **WHEN** an open task carries `[scheduled:: 2026-11-28]` and today is 2026-12-01
- **THEN** it is listed among the tasks whose day has passed, with 3 days

### Requirement: Tags that move tasks
On a task line, the tag `#i` or `#inbox` SHALL ask for the task to go to its project's inbox, `#w` or `#week` for it to come into the active week, and `#d` or `#day` for it to be put on the day the tag is applied. A tag SHALL count only as a separate word on a task line in a weekly note or an inbox. The same words elsewhere SHALL be left alone.

#### Scenario: Tag on an idea line outside the plan
- **WHEN** `Construct/IDEAS.md` holds a line that carries `#inbox`
- **THEN** nothing is moved and the line is unchanged

#### Scenario: Tag inside a word
- **WHEN** a task reads `- [ ] fix #include order`
- **THEN** no tag is read from it

### Requirement: The sweep applies the tags
`exo task sweep` SHALL apply every tag on the task lines of the active weekly note and of the inboxes, and SHALL remove the tag from the line it applied. A moved task SHALL keep its subtasks and fields, and SHALL gain `created` with the date from which its age runs when it has none. A tag that cannot be applied SHALL stay on its line and SHALL be named in the output.

#### Scenario: No week to pull into
- **WHEN** an inbox task carries `#w` and the current week has no note
- **THEN** the line keeps its tag and the output says that the week has no note

### Requirement: What each tag does
A task tagged `#i` in the week SHALL move to the end of its project's inbox, or of `Plan/INBOX.md` when it has no project. A task tagged `#w` in an inbox SHALL move under its project's label in the active week, creating the label when it is missing. A task tagged `#d` SHALL gain `[scheduled:: <today>]`, and when it stands in an inbox it SHALL also move into the week.

#### Scenario: Idea sent to the inbox
- **WHEN** the active week holds `- [ ] idea: map zoom shortcuts #i` under the Exoglia label
- **THEN** the line leaves the week and `Projects/Exoglia/INBOX.md` ends with `- [ ] idea: map zoom shortcuts [created:: …]`

#### Scenario: Picked for the week
- **WHEN** `Projects/Studies/INBOX.md` holds `- [ ] write the introduction #w [created:: 2026-10-02]`
- **THEN** the line leaves the inbox and stands under the Studies label of the active week as `- [ ] write the introduction [created:: 2026-10-02]`

#### Scenario: Put on today
- **WHEN** on 2026-12-01 a week task reads `- [ ] pilot kickoff doc #d`
- **THEN** it reads `- [ ] pilot kickoff doc [scheduled:: 2026-12-01]` and stays where it is

### Requirement: Adding a task
`exo task add` SHALL append one task line to the active weekly note under the label of the named project or circle, creating the label when the section lacks it, or under `Inbox` when no target is named. With the inbox option it SHALL append to the named project's inbox instead, or to `Plan/INBOX.md` when no project is named. With the day option it SHALL add today's date in `scheduled`, and with a date (`--on`) that date, which SHALL fall between today and the last day of the active week. The new line SHALL carry today's date in `created`.

#### Scenario: Task for a project
- **WHEN** an agent runs `exo task add "write the introduction" --project Studies` on 2026-12-01
- **THEN** the line `- [ ] write the introduction [created:: 2026-12-01]` is appended after the last task under the Studies label of the active weekly note

#### Scenario: No target
- **WHEN** an agent runs `exo task add "buy a present"`
- **THEN** the line is appended under `Inbox`, which is created at the end of the task section when it is absent

#### Scenario: Into a project's inbox
- **WHEN** an agent runs `exo task add "map zoom shortcuts" --project Exoglia --inbox`
- **THEN** the line is appended to `Projects/Exoglia/INBOX.md` and the week is unchanged

#### Scenario: Unknown project
- **WHEN** the named project matches no record
- **THEN** nothing is written and the error lists the nearest project names

### Requirement: Changing a task's status
`exo task done`, `start`, `drop` and `reopen` SHALL change the box of one task and maintain its fields: `done` adds `completion` with today's date, `drop` adds `cancelled`, and `reopen` removes both. The result SHALL match what the Tasks plugin writes for the same action.

#### Scenario: Completed from the command line
- **WHEN** `exo task done` names the open task `propose elective courses` on 2026-12-02
- **THEN** its line becomes `- [x] propose elective courses [completion:: 2026-12-02]`

#### Scenario: Reopened
- **WHEN** `exo task reopen` names a done task
- **THEN** its box is empty again and its `completion` field is removed

### Requirement: Naming the task to change
A command that changes a task SHALL accept the handle printed by a listing or a fragment of the task's text. A fragment that matches several open tasks SHALL change nothing and SHALL return the candidates with their handles. A handle whose line has changed since the listing SHALL be rejected.

#### Scenario: Two matches
- **WHEN** `exo task done "create"` matches `create an offer and start advertising it` and `create a strategy — value prop`
- **THEN** nothing changes and both tasks are returned with their handles

#### Scenario: Stale handle
- **WHEN** the line behind a handle was edited in Obsidian after the listing
- **THEN** the command changes nothing and asks for a fresh listing

### Requirement: Edits preserve the note
A command that edits a note SHALL change or insert only the lines its action needs and SHALL leave every other byte, line endings included, as it was. It SHALL write the file in one step. When the note changed between its read and its write, it SHALL apply the edit to the new content and SHALL never overwrite the other change.

#### Scenario: One line among many
- **WHEN** a task on line 31 of a 180-line weekly note is completed
- **THEN** the other 179 lines are byte for byte as before

#### Scenario: Note saved by Obsidian meanwhile
- **WHEN** Obsidian saves the same note between the tool's read and its write
- **THEN** Obsidian's change is kept and the tool's edit is applied on top of it

### Requirement: Moving between the week and the inbox
`exo task move` SHALL move one task line between the active weekly note and an inbox, keeping its text and fields: to its project's inbox, or to `Plan/INBOX.md` when it has no project, and from an inbox under its project's label in the week. With `--project`, it SHALL move an open task of the week or of any inbox, with its subtasks, to the end of the named project's inbox. A move SHALL either change both notes or neither.

#### Scenario: Deferred task
- **WHEN** an agent runs `exo task move "Research router" --inbox` and the task belongs to Exoglia
- **THEN** the line leaves the weekly note and is appended to `Projects/Exoglia/INBOX.md` with the same fields

#### Scenario: Task without a project
- **WHEN** the task to move to an inbox is unsorted
- **THEN** it is appended to `Plan/INBOX.md`

#### Scenario: Ticket line given to a project
- **WHEN** `Plan/INBOX.md` holds `- [ ] Run AI SDLC for Northwind [ticket:: initech:AI-42] [created:: 2026-11-30]` and an agent runs `exo task move "Run AI SDLC for Northwind" --project "AI powered SDLC"`
- **THEN** the line leaves `Plan/INBOX.md` and is appended unchanged to that project's inbox

#### Scenario: Already in that inbox
- **WHEN** the task named is already in the inbox of the project given
- **THEN** nothing changes and the output says so

### Requirement: Starting a new week
`exo week new` SHALL create the weekly note that follows the active one from the weekly template, with every open task of the active week copied under its label. In the note it copies from, it SHALL mark each copied line as carried and SHALL change nothing else. It SHALL NOT overwrite an existing note, and SHALL NOT create the following week's note more than three days before that week starts.

#### Scenario: Carry-over
- **WHEN** `2026-W48.md` holds 40 open tasks, one of them in progress, and 9 done ones
- **THEN** `2026-W49.md` holds the 40 open tasks under the same labels, the one in progress still in progress, and none of the done ones; in `2026-W48.md` the 40 lines are marked carried and the 9 done ones are unchanged

#### Scenario: Note already there
- **WHEN** `2026-W49.md` exists
- **THEN** nothing is written and the error names the note

#### Scenario: Dry run
- **WHEN** the command runs with its dry-run option
- **THEN** it prints the note it would create and writes nothing

### Requirement: Layout of the new week
The note `exo week new` creates SHALL start with its method line, and its task section SHALL hold a label for each `focus` and `active` project, with or without tasks, and under each project label a folded callout that embeds that project's inbox.

#### Scenario: Inbox under each project
- **WHEN** Exoglia is an `active` project with an inbox
- **THEN** the new note holds, under the Exoglia label, a folded callout that embeds `Projects/Exoglia/INBOX.md`

### Requirement: Age survives the new week
When `exo week new` copies a task that has no `created` field, it SHALL add one to the copy, set to the date from which the task's age runs.

#### Scenario: Old task copied forward
- **WHEN** `Submit CVP`, carried since 2026-W39 without a `created` field, is copied into 2026-W49
- **THEN** the copy carries `[created:: 2026-09-21]`

### Requirement: Note edits only on a note-editing clone
Every command that creates or edits a note SHALL run only in a clone whose local git configuration marks it as a note editor, and SHALL refuse under the conditions in which the tool refuses any write into an unsafe repository. Elsewhere it SHALL change nothing and SHALL say where the edit can be made.

#### Scenario: Agent host
- **WHEN** `exo task add` runs on the agent host, which is not marked as a note editor
- **THEN** nothing is written and the message says that notes are edited on the Mac

#### Scenario: Rebase in progress
- **WHEN** `exo week new` runs on the Mac while a rebase is in progress
- **THEN** nothing is written and the error says to finish or abort the rebase

### Requirement: Task listings and view
`exo plan tasks` SHALL list tasks with handle, status, text, project or circle, age, scheduled day, due date, owner and ticket, filtered by project, circle, status, age, day or place (week, inbox, unsorted), as text and as JSON. The same rows SHALL be available to queries as the view `plan_tasks`.

#### Scenario: Tasks older than four weeks
- **WHEN** an agent runs `exo plan tasks --older-than 28`
- **THEN** it gets the open tasks of the active week that are older than 28 days, oldest first

#### Scenario: Done per week from a query
- **WHEN** an agent runs `select week, count(*) from plan_tasks where project = 'Studies' and status = 'done' group by week`
- **THEN** the tool returns one row per week with the number of Studies tasks done
