# plan-map Specification

## Purpose

Defines the Map, the tab in the Obsidian plugin from which the user travels the whole cascade: a strategic mind map from his circles through year goals and projects to tasks, an operational view of the quarter, month, week and day, his delegated work, and the blind spots of where he is heading. Defines the three task actions it allows, on the Mac and on the iPhone.

## Requirements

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

### Requirement: Strategic view
The Strategic view SHALL draw the plan as a mind map that grows from the vision to the circles in declared order, or in the order given on the Map; from each circle to its year goals of the current year, the projects that serve no year goal and its five-year goals; from a year goal to the projects that serve it; and from a project to its open tasks of the week. Each level SHALL keep its own column, branches SHALL keep their place when the data changes, and every branch SHALL fold and unfold.

#### Scenario: From a circle to a task
- **WHEN** the circle Business has the year goal P1, served by the project AI powered SDLC with two open tasks this week
- **THEN** the map shows the branch vision → Business → P1 → AI powered SDLC → the two tasks

#### Scenario: A task is ticked
- **WHEN** one of those tasks is ticked while the map is open
- **THEN** its node changes state and no other node moves

### Requirement: Horizons of the Strategic view
The Strategic view SHALL offer three horizons: the year, the current quarter and the current month. The quarter and the month SHALL keep the circles and the year goals and SHALL draw, in place of projects and tasks, that horizon's commitments or rocks under the year goal each one serves, with its state and whether anything moved for it in the last two weeks. One that serves no year goal SHALL hang from its circle, and a year goal with nothing in the horizon SHALL show one node that says so.

#### Scenario: Quarter horizon
- **WHEN** the user switches the Strategic view to Q4, P1 has two Q4 commitments and P3 has none
- **THEN** both commitments hang from P1, and P3 shows one node saying that nothing is planned in Q4

### Requirement: What a node of the mind map shows
A year goal SHALL show how many strategies are reached and its next strategy with its date. A project SHALL show status, delegated owner, next milestone, open tasks this week, open delegated tickets and how many tasks wait in its inbox. A circle with nothing planned SHALL show one node that says so.

#### Scenario: Priority with its strategies
- **WHEN** P1 has five strategies, one reached, and its next strategy S2 was due on 2026-11-30
- **THEN** P1 shows 1 of 5 reached and S2 marked overdue

#### Scenario: Circle with nothing planned
- **WHEN** the circle Spiritual life has no year goal and no project
- **THEN** the circle is shown with one node that says nothing is planned in it

#### Scenario: Project with a full inbox
- **WHEN** the project Orion has two open tasks this week and 59 in its inbox
- **THEN** its node shows both counts and only the two tasks are drawn as branches

### Requirement: Mind map on a narrow screen
On a narrow screen the Strategic view SHALL draw the same branches as an indented outline, one row per node, with the same folding, and SHALL NOT scroll sideways.

#### Scenario: Mind map on the iPhone
- **WHEN** the Strategic view is shown at 390 pixels wide
- **THEN** circles, goals, projects and tasks appear as nested rows and the page does not scroll sideways

### Requirement: Operational view
The Operational view SHALL show the current quarter with its focus and commitments, the current month with its rocks, the active week with its Focus line and its tasks grouped by label, and today with its scheduled tasks and everything due today: tasks, milestones and delegated tickets. Each commitment and rock SHALL show what it serves and whether anything moved for it in the last two weeks. A level without a plan SHALL say so and name the command that scaffolds it.

#### Scenario: December rocks
- **WHEN** December holds two rocks and the professional rock has tasks done this week
- **THEN** both rocks are shown with what they serve, and only the personal one is marked as not moving

#### Scenario: Milestone due today
- **WHEN** no task is scheduled for today and the next milestone of the project Northwind is due today
- **THEN** today lists that milestone with its project and the word due today

#### Scenario: Week without a note
- **WHEN** today is Monday 2026-11-30 and `2026-W49.md` does not exist
- **THEN** the week level shows the tasks of week 48 under a notice that week 49 has no note yet

### Requirement: Travelling the cascade
Every element on the Map SHALL lead up to what it serves and down to what serves it: a circle to its year goals and projects, a year goal to its circle, its strategies, the commitments and rocks that serve it and its projects, a project to its year goal, its milestones, its week tasks, its inbox and its tickets, a task to its project and its note. A node page SHALL show the element with its whole chain up to its circle and its direct children, and SHALL let the user step to any of them and back.

#### Scenario: From a circle to today
- **WHEN** the user opens Job, then P1, then the project Pipeline, then one of its week tasks
- **THEN** each step shows the chain Job → P1 → Pipeline above the current element, and going back returns to each earlier page in turn

#### Scenario: From a rock up
- **WHEN** the user opens a December rock
- **THEN** its page shows the priority it serves and the circle above it, and the tasks and tickets that moved for it

### Requirement: Blind spots of direction
The Map SHALL keep one panel of blind spots, shown on the Strategic and Operational views, in which each item leads to its element. It SHALL list year goals with nothing planned in the current quarter, commitments and rocks that serve nothing, `focus` and `active` projects that serve no year goal, circles with no year goal and no project, and the current quarter or month without a section.

#### Scenario: Priority with nothing this quarter
- **WHEN** no Q4 commitment and no December rock serves P3
- **THEN** the panel lists P3 as having nothing planned this quarter

### Requirement: Blind spots of execution
The same panel SHALL list strategies past due and unreached, strategies due within 14 days whose projects had no task done for two weeks, `focus` and `active` projects with no task this week and no ticket moving, tasks whose scheduled day passed undone, and delegated tickets that are overdue or stalled.

#### Scenario: Toolkit past due
- **WHEN** today is 2026-12-01 and the strategy "v1 toolkit package assembled" was due on 2026-11-30 and is unchecked
- **THEN** the panel lists it as past due by 1 day under P1

### Requirement: Delegated view
The Delegated view SHALL list open delegated tickets and tasks grouped by person, by project or by state type. In each group, overdue, due-soon and stalled rows SHALL come first. Tickets of type `backlog` and `todo`, and rows closed in the last 7 days, SHALL be collapsed until asked for, except that an overdue ticket or one due within 7 days SHALL be a row whatever its type. Every group and every collapsed row SHALL open and close by pointer and by keyboard.

#### Scenario: Four people
- **WHEN** 29 tickets in work are held by four people and two of them are overdue
- **THEN** the view shows four groups headed by name and count, and each overdue ticket leads its group

#### Scenario: Parked tickets
- **WHEN** 21 delegated tickets are of type `backlog`
- **THEN** they are shown as one collapsed row with the count 21

#### Scenario: Overdue in the backlog
- **WHEN** a person holds three `todo` tickets that are overdue and five that are not
- **THEN** the three overdue tickets are rows that lead the person's group, and the five are one collapsed row

### Requirement: Task actions on the Map
The Map SHALL let the user check or uncheck a task, add a task with a text and an optional project or circle, due date and owner, and pull a task from an inbox into the week. Each action SHALL change the notes exactly as the matching command of the tool would, and nothing else. The row SHALL change at once and SHALL return to its former state with a message when the note could not be written.

#### Scenario: Checked on the Operational view
- **WHEN** the user checks `propose elective courses` on 2026-12-02
- **THEN** its line becomes `- [x] propose elective courses [completion:: 2026-12-02]` and the row moves to the done tasks

#### Scenario: Pulled into the week
- **WHEN** the user pulls `map zoom shortcuts` from the inbox shown on the Exoglia page
- **THEN** the line leaves `Projects/Exoglia/INBOX.md` and stands under the Exoglia label of the active week

#### Scenario: Line changed in the note meanwhile
- **WHEN** the task's line was edited in the note after the Map last read it
- **THEN** nothing is written, the Map shows the task as it now is, and a message says that it changed

### Requirement: Nothing else is written
Apart from the three task actions on an explicit user action, and its own folds and order in the plugin's data file, the Map SHALL NOT modify any file and SHALL send nothing to a tracker. Year goals, strategies, commitments, rocks, projects, milestones and tickets SHALL be read-only on the Map.

#### Scenario: A day of looking
- **WHEN** the Map stays open for a day and is refreshed, filtered and navigated with no task action, fold or move
- **THEN** it has changed no file in the vault

### Requirement: Folds are kept
A folded branch of the mind map or the outline, and a closed or opened group or row, SHALL stay as the user left it in every Map tab, after a restart and on another device: they SHALL be kept in the plugin's own data file, not in a tab's state. A Map already open SHALL take the folds that reach the data file from another device.

#### Scenario: Folded circle reopened
- **WHEN** the user folds the circle Physical health, closes the Map tab and opens the Map again
- **THEN** Physical health is folded

#### Scenario: Folded on the iPhone
- **WHEN** the user folds the circle Business on the iPhone and the data file syncs to the Mac with the Map open
- **THEN** Business is folded on the Mac

### Requirement: Circles, projects and people can be reordered
The Map SHALL let the user move a circle among the circles, a project among the projects under the same year goal or circle, and a person or project group among the groups of the Delegated view: by dragging it, on a touch screen after a long press so a swipe still scrolls, and by Alt+↑ and Alt+↓ on the focused item. A line SHALL show where a dragged item lands, and the click that ends a drag SHALL NOT open the item.

#### Scenario: Dragged by touch
- **WHEN** the user long-presses the circle Business in the outline on the iPhone and drags it below Finances
- **THEN** Business stands after Finances, and a quick swipe over a circle scrolls the page instead

### Requirement: The order given on the Map is kept
The order SHALL be kept in the plugin's data file and SHALL apply wherever those items are listed on the Map. Items never moved SHALL follow in their own order: circles as the vision lists them, projects as found, groups by size. A command SHALL give the items back their own order. The vision note and the tool's listings SHALL NOT change.

#### Scenario: Circle moved to the top
- **WHEN** the user drags Spiritual life above Job on the mind map
- **THEN** the mind map, the outline and the Add task form list Spiritual life first, and the vision note is unchanged

#### Scenario: Person moved
- **WHEN** the user moves Ivo Marsh to the top of the Delegated view grouped by person, and later Nick Hale's count grows
- **THEN** Ivo Marsh stays first, and a person who appears later is listed after everyone already ordered

#### Scenario: Order reset
- **WHEN** the user runs the command that resets the order
- **THEN** the circles follow the vision note again, and the people and projects of the Delegated view their size

### Requirement: From an element to its source
Every element SHALL lead to its source: a task to its line in its note, a ticket to its page in the tracker, a year goal, commitment or rock to its line in the year note, and a project to its note.

#### Scenario: Ticket row
- **WHEN** the user opens the source of the ticket AI-666
- **THEN** its page in Linear opens in the browser

#### Scenario: Strategy row
- **WHEN** the user opens the source of a strategy
- **THEN** the year note opens with that line in view

### Requirement: Keyboard operation
Every action on the Map SHALL be available from the keyboard: moving between rows, stepping up and down the cascade, opening a source, checking a task, adding a task, pulling into the week, switching views, filtering, moving a circle, project or person among its siblings, and going back. The row or control that has focus SHALL be visibly marked.

#### Scenario: Week reviewed without a pointer
- **WHEN** the user opens the Map, switches to the Operational view, moves down three rows, checks that task and steps up to its project, all from the keyboard
- **THEN** each step works without a pointer and the focused row is marked at every step

### Requirement: Rows
Lists SHALL be drawn as single-line rows of one fixed height under group headers that carry a name and a count. On a narrow screen a row MAY take two lines, its title over its meta, with the title cut after two lines. A text too long for its row SHALL be cut with an ellipsis and SHALL be readable in full on demand. Dates and counts SHALL use tabular numerals.

#### Scenario: Long ticket title
- **WHEN** a ticket's title is 118 characters long
- **THEN** its row keeps the common height, the title is cut, and the full title can be read from the row

### Requirement: State is never shown by colour alone
The state of a task, ticket, strategy, milestone, rock or project, and every blind-spot mark, SHALL be shown by a glyph whose shape differs for each state and by a text label that assistive technology can read. Colour SHALL only repeat what the shape says.

#### Scenario: Screen seen without colour
- **WHEN** the Delegated view is viewed in greyscale
- **THEN** started, done and cancelled tickets can still be told apart

### Requirement: Colours and fonts follow the theme
Every colour and font of the Map SHALL come from the active Obsidian theme through one set of tokens. The Map SHALL follow a switch of theme or of light and dark mode without being reopened. The accent colour SHALL mark only the primary action, the selection and focus.

#### Scenario: Switch to light mode
- **WHEN** the user switches Obsidian to light mode with the Map open
- **THEN** the Map is drawn in the light theme's colours and its text keeps a contrast of at least 4.5 to 1

### Requirement: Four states for every region
Every region of the Map that shows data SHALL have a loading state shaped like its content (for the mind map, the layout it last showed, kept in the view state, so that no node moves when the data arrives), an empty state that says what belongs there and names the one action that fills it, an error state that stays inside the region, and its full state.

#### Scenario: No plan yet
- **WHEN** no note declares the vision
- **THEN** the Strategic view says that the plan is not set up and names the migration conversation that fills it, and the rest of the vault works as before

#### Scenario: Loading after a restart
- **WHEN** Obsidian restarts with the Map open on the Strategic view and the plan is still being read
- **THEN** the skeleton has the shape of the map last shown, and each node appears where its placeholder was

#### Scenario: Malformed line in the tracker log
- **WHEN** one line of a tracker log file is malformed
- **THEN** the Delegated view is drawn from the valid lines with a notice that names the skipped line, and the other views are unaffected

### Requirement: Motion only for a change of state
The Map SHALL NOT animate when it appears. A change of state or a step along the cascade MAY be animated for at most 150 milliseconds, and SHALL NOT be animated when the device asks for reduced motion.

#### Scenario: Reduced motion
- **WHEN** the device asks for reduced motion and the user steps from P1 to a project
- **THEN** the page changes with no transition

### Requirement: Refresh and age of data
The Map SHALL update when a plan note, a weekly note, an inbox, a daily note or a tracker log file changes, without being reopened. Regions that show ticket data SHALL state when each source was last read in full and SHALL flag a source that was not read for more than 24 hours.

#### Scenario: Task moved by the hourly refresh
- **WHEN** the refresh moves a tagged task into the week while the Operational view is open
- **THEN** the task appears in the week without the view being reopened

#### Scenario: Stale source
- **WHEN** the last full read of the source `orion` was 53 hours ago
- **THEN** the Delegated view says so and marks the source as stale

### Requirement: Phone layout
On a narrow screen the Map SHALL use one column, SHALL switch views through one control, SHALL give every row and control a touch target of at least 44 points, and SHALL NOT scroll sideways.

#### Scenario: Strategic view on the iPhone
- **WHEN** the Strategic view is shown on the iPhone
- **THEN** each row takes at most two lines, rows open and tasks check by touch, and the page does not scroll sideways

### Requirement: Safe start
The Map SHALL load its code path and its data only when the Map view is first shown, SHALL NOT need the SQL engine, and SHALL keep any failure inside its own view.

#### Scenario: Vault opened without the Map
- **WHEN** the iPhone opens the vault with no Map view open
- **THEN** nothing of the Map is loaded

#### Scenario: Plan data cannot be read
- **WHEN** reading the plan fails on a device
- **THEN** the view shows the failure and the rest of the vault keeps working

### Requirement: Same data as the command line
For the same files, each view SHALL show the records that the matching listing of the command-line tool returns.

#### Scenario: Delegated by person
- **WHEN** the Delegated view grouped by person and `exo plan delegated --by person --json` read the same vault state
- **THEN** they show the same groups, counts and order

#### Scenario: Inbox view
- **WHEN** the Inbox view with no filter and `exo plan tasks --place inbox --json` read the same vault state
- **THEN** the view shows exactly the tasks the listing returns, and each project's count equals the number of listed tasks of that project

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

### Requirement: Stepping between weeks
The week level of the Operational view SHALL let the user step to the previous and the next weekly note and back to the active week. Back SHALL reach every note of the weekly notes folder, those named by date range included. Forward SHALL stop at the active week, or at the next week's note when it exists. Quarter, month and today SHALL stay on the present while another week is shown.

#### Scenario: One week back
- **WHEN** the active week is W49 and the user steps back once
- **THEN** the week level shows W48 with its dates, and the quarter, month and today levels are unchanged

#### Scenario: Back to the active week
- **WHEN** the user has stepped back to W44 and chooses This week
- **THEN** the week level shows W49 again with its open tasks

#### Scenario: Nothing ahead
- **WHEN** the active week is W49 and no note for W50 exists
- **THEN** the control that steps forward is disabled while W49 is shown

#### Scenario: Next week planned ahead
- **WHEN** today is Thursday 2026-12-03, the active week is W49 and `2026-W50.md` exists
- **THEN** the user can step forward from W49 to W50, and no further

#### Scenario: Oldest note named by dates
- **WHEN** the user steps back past the earliest note named `YYYY-Www`
- **THEN** the older notes named by date range are shown in date order, and back is disabled on the oldest one

### Requirement: A past week as it ended
A week other than the active one SHALL show its Focus line, how many of its tasks were done, dropped, carried and left open, and all its task lines grouped by label as the active week groups them. Each line SHALL show its outcome by glyph and label, and a carried line SHALL name the week it was carried to. A week without a Focus line SHALL say so.

#### Scenario: Week 47 reviewed
- **WHEN** W47 holds under the label Northwind one done line and one carried line, and the next weekly note is W48
- **THEN** W47 shows the label Northwind with both lines, the first marked done and the second marked carried to W48, and the summary counts one done and one carried

#### Scenario: Dropped and left open
- **WHEN** a past week holds a line with box `-` and a line still `[ ]`
- **THEN** the first is marked dropped and the second left open, each told apart by shape as well as colour

### Requirement: A past week is read-only
A week other than the active one SHALL offer no task action: no check, no pull into the week and no add. Its rows SHALL still open their line in their note. Nothing SHALL be written to a past weekly note from the Map.

#### Scenario: Tick attempted on a past week
- **WHEN** the user presses Space on a done row of W47
- **THEN** nothing is written and the row is unchanged

#### Scenario: Source of a past line
- **WHEN** the user opens a row of W47
- **THEN** `Journal/Weeks/2026-W47.md` opens with that line in view

### Requirement: The Map opens on the active week
The week shown SHALL NOT be kept with the Map's state: opening the Map, reopening it after a restart, and the active week changing SHALL show the active week.

#### Scenario: Reopened after a restart
- **WHEN** Obsidian restarts with the Operational view left on W44
- **THEN** the Map reopens on the Operational view showing the active week

### Requirement: Stepping between weeks from the keyboard
On the Operational view, `[` SHALL step to the previous week and `]` to the next, within the same limits as the controls, and the control that returns to the active week SHALL be reachable by focus. Neither key SHALL act while the filter field has focus.

#### Scenario: Three weeks back without a pointer
- **WHEN** the Operational view shows W49 and the user presses `[` three times
- **THEN** W46 is shown and the focused control is visibly marked

#### Scenario: Typing in the filter
- **WHEN** the filter field has focus and the user types `[`
- **THEN** the character goes into the filter and the week does not change
