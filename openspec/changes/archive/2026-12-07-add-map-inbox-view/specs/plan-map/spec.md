# Spec Delta

## MODIFIED Requirements

### Requirement: Map tab
The plugin SHALL provide a full-page view, opened by a command and by a ribbon icon, with the views Strategic, Operational, Delegated and Inbox, and a node page reached from any of them for every circle, year goal, strategy, commitment, project and task. It SHALL work in Obsidian on the Mac and on the iPhone, and SHALL reopen on the view, horizon, node, grouping and filter it was left on. Nothing of the Map SHALL be published or sent outside the vault.

#### Scenario: Opened by command
- **WHEN** the user runs the command that opens the Map for the first time
- **THEN** the view opens on the Strategic view

#### Scenario: Reopened after a restart
- **WHEN** Obsidian restarts with the Map left on the node page of P1
- **THEN** the Map reopens on that node page

#### Scenario: Reopened on the Inbox view
- **WHEN** Obsidian restarts with the Map left on the Inbox view grouped by project
- **THEN** the Map reopens on the Inbox view grouped by project

### Requirement: Same data as the command line
For the same files, each view SHALL show the records that the matching listing of the command-line tool returns.

#### Scenario: Delegated by person
- **WHEN** the Delegated view grouped by person and `exo plan delegated --by person --json` read the same vault state
- **THEN** they show the same groups, counts and order

#### Scenario: Inbox view
- **WHEN** the Inbox view with no filter and `exo plan tasks --place inbox --json` read the same vault state
- **THEN** the view shows exactly the tasks the listing returns, and each project's count equals the number of listed tasks of that project

## ADDED Requirements

### Requirement: Inbox view
The Inbox view SHALL list every open task of every project's inbox and of `Plan/INBOX.md` in one place, opened by its tab and by the key `4`. Its tab SHALL show how many tasks wait. The filter of the Map SHALL apply to it, matching a task's text, ticket key, project and owner. With every inbox empty, the view SHALL say so and offer to add a task.

#### Scenario: All inboxes in one place
- **WHEN** Orion's inbox holds 61 open tasks, Family's 11 and `Plan/INBOX.md` one, and the user opens the Inbox view
- **THEN** all of them are reachable from the view without opening any project page, and the tab shows the total

#### Scenario: Filtered by ticket
- **WHEN** the user types `FAM-3` in the filter on the Inbox view
- **THEN** only inbox tasks whose text, ticket, project or owner holds `FAM-3` are listed, and the groups that hold them are opened

#### Scenario: Every inbox empty
- **WHEN** no inbox holds an open task
- **THEN** the view says that every inbox is empty and offers the Add task form

### Requirement: Grouping of the Inbox view
The Inbox view SHALL group by circle, by project, or list all tasks oldest first, chosen on the view and kept with its state. By circle, circles SHALL follow the order given on the Map and hold one group per project. By project, groups SHALL follow the order given on the Map, then by size. Inbox tasks of no project SHALL form one group named Unsorted, listed last. Oldest first SHALL list tasks by age, those of unknown age last.

#### Scenario: Family under its circle
- **WHEN** the project Family of the circle Personal life has 11 tasks in its inbox and the view is grouped by circle
- **THEN** Family is a group under Personal life with the count 11

#### Scenario: Oldest first
- **WHEN** the view lists all tasks oldest first and one task was created 40 days ago, another 2 days ago and a third has no `created`
- **THEN** the 40-day task comes first, then the 2-day task, and the task without an age last, each naming its project

#### Scenario: Unsorted inbox
- **WHEN** `Plan/INBOX.md` holds one open task under no label
- **THEN** a group named Unsorted holds it, after every project group

#### Scenario: Labelled line in the plan inbox
- **WHEN** `Plan/INBOX.md` holds an open task under the label `Family`
- **THEN** it is listed in Family's group, not in Unsorted

### Requirement: A project's inbox group
Grouped by circle or project, each project's inbox SHALL be one group that starts folded. Its header SHALL show the project's name, its status, its count, the age of its oldest task, and a mark when the project has open tasks in the active week. An opened group SHALL show its first 8 tasks and fold the rest into one row that names how many more there are.

#### Scenario: Large inbox opened
- **WHEN** the user opens Orion's group, which holds 61 tasks
- **THEN** 8 tasks are shown and one row says 53 more, which opens the rest

#### Scenario: Focus project idle this week
- **WHEN** AI powered SDLC is a `focus` project with 20 inbox tasks and no task in the active week
- **THEN** its header shows focus and 20, without the mark for tasks this week

### Requirement: Inbox rows
Each task of the Inbox view SHALL be one row with its text, ticket key, owner, due date and age, and a due date that has passed SHALL be marked by glyph and label. A row SHALL offer the task actions of the Map: pull into the week, check, and open its line in its note. A pulled task SHALL leave the view at once and return with a message when the note could not be written.

#### Scenario: Pulled from the Inbox view
- **WHEN** the user pulls `fix the drying rack (one rod fell off)` from Family's group
- **THEN** the line leaves `Projects/Personal/Family/INBOX.md`, stands under the Family label of the active week, and Family's count drops by one

#### Scenario: Overdue in an inbox
- **WHEN** an inbox task carries `[due:: 2026-12-01]` and today is 2026-12-07
- **THEN** its row is marked overdue by glyph and label

### Requirement: Inbox count on the Operational view
The week level of the Operational view SHALL show, for the active week only, one line that says how many tasks wait in how many inboxes, with a control that opens the Inbox view. It SHALL show no inbox tasks. A week other than the active one SHALL not show the line.

#### Scenario: Planning the week
- **WHEN** 165 tasks wait in 11 inboxes and the user views the active week
- **THEN** the week level says that 165 tasks wait in 11 inboxes, and its control opens the Inbox view

#### Scenario: Past week
- **WHEN** the user has stepped back to W47
- **THEN** no inbox line is shown
