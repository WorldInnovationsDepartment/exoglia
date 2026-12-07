# Spec Delta

## Purpose

Defines how content that already exists outside the plan format is found, brought into it project by project and retired at its old place, so that every goal, project and task lives in one place, the vault holds no second, stale copy, and every level of the plan links to the method that explains it.

## ADDED Requirements

### Requirement: Inventory of content outside the plan
`exo plan inventory` SHALL list every note outside the plan's task places that holds unchecked task lines, each with the number of such lines. It SHALL leave out past weekly notes, daily notes, the folders in which plan notes are not searched, and the notes marked `plan: none`.

#### Scenario: Consolidated inbox
- **WHEN** `Projects/INBOX.md` holds 69 unchecked task lines
- **THEN** the inventory lists that note with the count 69

#### Scenario: Past weekly notes
- **WHEN** the 71 weekly notes before the active one hold 653 unchecked task lines
- **THEN** the inventory lists none of them

### Requirement: Notes that are not plan content
A note marked `plan: none` SHALL be left out of the inventory, and its checkbox lines SHALL never be read as tasks. `exo plan ignore <note>` SHALL add that mark to the note's frontmatter and SHALL change nothing else in the note.

#### Scenario: Reading checklist
- **WHEN** a note under `Projects/Studies/Research/` holds 60 unchecked lines of a reading checklist and is marked `plan: none`
- **THEN** the inventory does not list it

#### Scenario: Note marked through the tool
- **WHEN** an agent runs `exo plan ignore "Construct/IDEAS.md"`
- **THEN** the note's frontmatter gains `plan: none` and its body is unchanged

### Requirement: Clean state
The plan SHALL count as clean when the inventory is empty. `exo plan check` SHALL warn while it is not, giving the number of notes and of lines that remain.

#### Scenario: After the migration
- **WHEN** every listed note has been migrated, retired or marked `plan: none`
- **THEN** the inventory is empty and the check gives no such warning

#### Scenario: New stray list
- **WHEN** a new note with five unchecked task lines appears under `Projects/`
- **THEN** the check warns about 1 note and 5 lines outside the plan

### Requirement: Method notes
The folder `Projects/Exoglia/Method/` SHALL hold one method note for each level and mechanism of the plan: how the plan works, how to set goals, how to plan a year, a quarter, a month, a week and a day, how to run a project, inboxes and tags, trackers and delegation, and the Sunday report. The method notes SHALL exist before the first project is migrated.

#### Scenario: Before the first round
- **WHEN** the agent is about to start the round for the first project
- **THEN** all eleven method notes exist

### Requirement: What a method note says
Each method note SHALL say what the user writes, what the tool and the agent do, and what he sees, with one real example, SHALL link to the source documents it draws on, and SHALL NOT use the name "ONE Thing".

#### Scenario: Week method
- **WHEN** the user opens `How to plan a week`
- **THEN** it explains the Focus line, the projects in flight, picking from inboxes with `#w`, the delegated blocks and the six review questions, with one example week, and links to the 411 source document

### Requirement: Importing task lines
`exo task import` SHALL move unchecked task lines, with their subtasks, from a named note into a project's inbox, into `Plan/INBOX.md`, into the active week, or into the roadmap of a named project. It SHALL keep each line's text and fields, SHALL remove the lines from the source note, and SHALL report how many it moved. From a past weekly note it SHALL copy the lines instead and SHALL leave the past note unchanged, stamping each copy with the date from which its age runs.

#### Scenario: Task file of a project
- **WHEN** the 9 unchecked lines of `Projects/Sidequest LLM/TASKS.md` are imported into the inbox of Sidequest LLM
- **THEN** `Projects/Sidequest LLM/INBOX.md` gains 9 lines and the task file keeps its 5 checked lines

#### Scenario: One section of the old inbox
- **WHEN** the unchecked lines under `## Tally` of `Projects/INBOX.md` are imported into the inbox of Tally
- **THEN** those lines leave the old inbox and every other line of it is unchanged

#### Scenario: Dated lines of a roadmap file
- **WHEN** the unchecked lines of `Projects/Studies/ROADMAP.md` that carry a date are imported into the roadmap of Studies
- **THEN** they become milestones of Studies and leave the file

#### Scenario: Line still alive in an old week
- **WHEN** the user says that a task left unchecked in `2026-W10.md` still matters for Studies
- **THEN** it is copied into `Projects/Studies/INBOX.md` with `[created:: 2026-03-02]`, and `2026-W10.md` is unchanged

### Requirement: Import moves and never copies, except from the past
An import from any note other than a past weekly note SHALL either move every selected line or change neither note. After it, each moved line SHALL exist once in the vault.

#### Scenario: Target cannot be written
- **WHEN** the target note cannot be written during an import
- **THEN** the source note is unchanged and no line was moved

### Requirement: Retiring a note
`exo plan retire <note>` SHALL move a note into `Archive/` under the same relative path and the same file name, SHALL rewrite every wikilink in the vault that names the note by its old path so that it names the new one, and SHALL refuse when the note still holds unchecked task lines, when the target exists, or when its name would no longer resolve to one note. It SHALL NOT delete any note.

#### Scenario: Projects list retired
- **WHEN** every item of `Construct/PROJECTS.md` has a disposition and the user has said yes
- **THEN** the note moves to `Archive/Construct/PROJECTS.md`, and links written as `[[PROJECTS]]` still open it

#### Scenario: Task file not yet empty
- **WHEN** `Projects/Personal/BLOG/TASKS.md` still holds 4 unchecked lines
- **THEN** nothing moves and the error gives the count

### Requirement: Moving the method sources
The documents of `Construct/GOALS/os/` SHALL move unchanged to `Projects/Exoglia/Method/Sources/` under the same names, with every link to them rewritten as for a retired note.

#### Scenario: GPS document
- **WHEN** `Construct/GOALS/os/04-gps.md` is moved
- **THEN** it stands in `Projects/Exoglia/Method/Sources/04-gps.md` with its text unchanged

### Requirement: Migration report
The tool SHALL keep one report note, `Plan/Migration.md`, that records each import, copy, retirement and drop: the date, the source note, the target, the number of lines, and the full text of every dropped line. Entries SHALL only be added to it.

#### Scenario: Entry for an import
- **WHEN** 9 lines are imported from `Projects/Sidequest LLM/TASKS.md` into the inbox of Sidequest LLM
- **THEN** the report gains one entry that names the file, the target and the count 9

#### Scenario: Dropped lines
- **WHEN** the user drops 14 lines of `Projects/INBOX.md` in one decision
- **THEN** they are marked dropped in their note and the report lists the 14 texts under that date
