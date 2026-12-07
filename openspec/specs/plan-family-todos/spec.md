# plan-family-todos Specification

## Purpose

Defines how the family to-dos that the user and Nora keep in a Notion database enter the plan: the `notion` tracker source, what is read and recorded, whose each to-do is and where it appears, and what is written back to Notion. Every rule of the tracker sources applies to it unless a requirement here says otherwise.

## Requirements

### Requirement: Notion source
The trackers note SHALL accept a source of kind `notion` that names one database and, in it, the properties that hold each to-do's status, assignees, due date and key, together with the user's name in that workspace and the circle the to-dos serve. The tool SHALL read only the database the source names. A named property that is missing or has the wrong type SHALL fail the source and be named.

#### Scenario: Family source declared
- **WHEN** the trackers note declares the source `family` of kind `notion` with the To-dos database, the properties `Status`, `Assign`, `Due` and `ID`, the name Alex Morgan and the circle `Key relationships`
- **THEN** pulls, writes and listings name the to-dos of that database by the source `family`

#### Scenario: Other databases in the workspace
- **WHEN** the integration can also see the databases "Goals" and "People"
- **THEN** nothing from them is read or recorded

#### Scenario: Property renamed in Notion
- **WHEN** the property `Assign` was renamed to `Owner` in Notion and the trackers note still names `Assign`
- **THEN** the pull of `family` fails, names the property, records nothing, and the other sources are read

### Requirement: Notion token
The token of a `notion` source SHALL be read from the setting named by the source id followed by `_NOTION_TOKEN`, from the environment or the credentials file, under the rules for tracker credentials. The token SHALL never be printed, logged or written to the vault.

#### Scenario: Token in the credentials file
- **WHEN** `~/.config/exo/credentials` holds `FAMILY_NOTION_TOKEN`
- **THEN** the source `family` is read with it

#### Scenario: No token
- **WHEN** neither the environment nor the credentials file holds `FAMILY_NOTION_TOKEN`
- **THEN** the refresh skips `family`, says that `FAMILY_NOTION_TOKEN` is missing, and reads the other sources

### Requirement: Keys of to-dos
A to-do SHALL be named by the value of the database's ID property, made of its prefix and number, such as `FAM-12`, in the log, in task lines and in listings. A to-do SHALL never be named by its page id. A database without an ID property that has a prefix SHALL fail the source with a message that says to add one.

#### Scenario: Key from the ID property
- **WHEN** the to-do "Book the dentist" has the ID `FAM-12`
- **THEN** its log records and its task line name it `FAM-12`

#### Scenario: No ID property
- **WHEN** the database has no ID property
- **THEN** the pull of `family` records nothing and says to add an ID property with a prefix in Notion

### Requirement: The open list is followed
A pull of a `notion` source SHALL record every open to-do of the database, whoever holds it, and every to-do tied to a task line. A to-do that leaves the open list SHALL be looked up once and recorded as closed, or as unreachable when it was deleted or the database is no longer shared.

#### Scenario: First pull
- **WHEN** the database holds 27 open and 14 done to-dos and none is tied to a line
- **THEN** 27 snapshots and one pull record are appended for `family`

#### Scenario: Deleted in Notion
- **WHEN** the open to-do FAM-30 was deleted in Notion
- **THEN** it is recorded as unreachable and leaves every listing

### Requirement: Status types of to-dos
A to-do's state SHALL be the name of its status option, and its type SHALL follow the group the option belongs to: To-do is `todo`, In progress is `started`, Complete is `done`.

#### Scenario: Not started
- **WHEN** a to-do's status is "Not started", in the group To-do
- **THEN** its state is "Not started" and its type is `todo`

#### Scenario: Done
- **WHEN** a to-do's status becomes "Done", in the group Complete
- **THEN** it is closed and leaves the open list

### Requirement: Who holds a to-do
A to-do whose assignees include the user SHALL be his own, whoever else is assigned. A to-do assigned only to others SHALL be held by the first of them in alphabetical order. A to-do with no assignee SHALL be unassigned.

#### Scenario: Assigned to both
- **WHEN** a to-do is assigned to Alex Morgan and Nora Vale
- **THEN** it is the user's own

#### Scenario: Nora's
- **WHEN** a to-do is assigned to Nora Vale alone
- **THEN** it is held by Nora Vale

#### Scenario: Nobody's
- **WHEN** a to-do has no assignee
- **THEN** it is unassigned

### Requirement: the user's to-dos become task lines
An open to-do of the user's that no task line carries SHALL be appended once as a task line with a `ticket` field: to the inbox of the project that holds the source, or, when no project holds it, to `Plan/INBOX.md` with the source's circle. The tool SHALL NOT put it into the week.

#### Scenario: New to-do for the user
- **WHEN** the to-do FAM-12 "Book the dentist" is assigned to the user, no line carries it, and the source's circle is `Key relationships`
- **THEN** `Plan/INBOX.md` gains `- [ ] Book the dentist [ticket:: FAM-12] [circle:: Key relationships] [created:: …]`

#### Scenario: Already in the week
- **WHEN** the active week holds a line with `[ticket:: FAM-12]`
- **THEN** no line is added to `Plan/INBOX.md`

#### Scenario: Project holds the source
- **WHEN** the project Family links the To-dos database and the to-do FAM-12 "Book the dentist" is assigned to the user with no line carrying it
- **THEN** `Projects/Personal/Family/INBOX.md` gains `- [ ] Book the dentist [ticket:: FAM-12] [created:: …]` and `Plan/INBOX.md` is unchanged

### Requirement: Status written to Notion
A done or started line tied to a to-do of the user's SHALL set the to-do's status, under the rules of status sync from the line, to the one option of the group Complete or In progress. When the group has several options, nothing SHALL be sent for the to-do, and the to-do and the reason SHALL be named.

#### Scenario: Ticked in the week
- **WHEN** the user ticks `- [x] Book the dentist [ticket:: FAM-12] [completion:: 2026-12-05]` and FAM-12 is "Not started"
- **THEN** the refresh sets FAM-12 to "Done" in Notion and records the write

#### Scenario: Two done options
- **WHEN** the group Complete holds the options "Done" and "Won't do"
- **THEN** nothing is sent for FAM-12, and the refresh names FAM-12 and the two options

#### Scenario: Reopened in Notion
- **WHEN** Nora sets the done to-do FAM-12 back to "Not started" and its line did not change since the last sync
- **THEN** the line becomes `- [ ]` and its `completion` field is removed

### Requirement: A project can hold a Notion source
A project's `tracker` property MAY hold the link of a `notion` source's database, with or without dashes in its id and with or without a workspace or title in the path. Every to-do of that source SHALL then belong to the project, ranked as the loosest link, so that a closer link of another project wins. A Notion link that names no declared source SHALL be reported as a tracker link that belongs to no declared source.

#### Scenario: Family project
- **WHEN** the project Family has `tracker: ["https://www.notion.so/abcdefabcdefabcdefabcdefabcdef12"]` and the source `family` names that database
- **THEN** every family to-do has the project Family, `exo plan delegated --by project` lists Nora's under Family, and the project's page lists them under "Held by others"

#### Scenario: Link with a title and dashes
- **WHEN** the link is `https://www.notion.so/family/To-dos-abcdefab-cdef-abcd-efab-cdefabcdef12?v=1`
- **THEN** it holds the source `family` as the plain link does

#### Scenario: Unknown database
- **WHEN** a project links a Notion database that no source declares
- **THEN** `exo plan check` names the project and the link, and no to-do belongs to it

### Requirement: Others' to-dos are listed, never sent
To-dos held by Nora or unassigned SHALL be listed with the delegated work, under their holder or under Unassigned, in the Map's Delegated view and in `exo plan delegated`. A tick on a line tied to one of them SHALL NOT be sent to Notion.

#### Scenario: Grouped by person
- **WHEN** Nora holds 13 open to-dos and 3 are unassigned
- **THEN** the Delegated view by person has the group Nora Vale with 13 and the group Unassigned with 3

#### Scenario: Line of Nora's to-do ticked
- **WHEN** a line carries `[ticket:: FAM-7]`, which Nora holds, and the user ticks it
- **THEN** nothing is sent and the line is named in the Sunday report while FAM-7 stays open

### Requirement: Family to-dos do not nag
To-dos of a `notion` source SHALL NOT be marked stalled and SHALL NOT be listed in the delegated blocks of the weekly note. Their overdue and due-soon signals SHALL be computed as for tickets.

#### Scenario: Untouched for a month
- **WHEN** a to-do of Nora's has stood "In progress" for 30 days
- **THEN** it is not stalled

#### Scenario: Weekly note
- **WHEN** the refresh rewrites the delegated blocks of the active week and Nora holds 13 open to-dos
- **THEN** none of them is listed in a delegated block

#### Scenario: Due tomorrow
- **WHEN** today is 2026-12-04 and an open to-do of Nora's is due 2026-12-05
- **THEN** it is due soon and leads Nora's group

### Requirement: To-dos created on request
`exo tracker create` SHALL create a to-do in a `notion` source with a title, an assignee resolved among the workspace's users by name, and optionally a due date and a description read from a file, and SHALL return its key. A to-do created for the user SHALL get its line in `Plan/INBOX.md` at once; one created for someone else SHALL get no line.

#### Scenario: To-do for Nora
- **WHEN** the user asks "add a task for Nora: buy a present for mum by Friday" and the agent runs `exo tracker create --source family --assignee Nora --title "Buy a present for mum" --due 2026-12-11`
- **THEN** the to-do is created in Notion assigned to Nora Vale, the write is recorded with its key, and no note changes

#### Scenario: To-do for the user
- **WHEN** the agent creates "Pay the kindergarten" for the user in `family`
- **THEN** the to-do is created in Notion and `Plan/INBOX.md` gains its line with its key and the source's circle

#### Scenario: Name that matches nobody
- **WHEN** the assignee is given as "Mira" and no user of the workspace has that name
- **THEN** nothing is created and the error lists the workspace's users by name

### Requirement: A person's account can be pinned
A person under `people:` in the trackers note MAY name their `account`: the user id in their source, never an e-mail address. When a person has an account, `exo tracker create` and `exo tracker update --assignee` SHALL use that account among the users called by the person's name. When several users share a name and nothing pins one, the error SHALL list their ids, so one can be pinned.

#### Scenario: Two accounts with one name
- **WHEN** the workspace has two users called "Nora Vale", no account is pinned, and the agent creates a to-do for Nora
- **THEN** nothing is created and the error lists both users with their ids and names the `account` field

#### Scenario: Account pinned
- **WHEN** Nora Vale's entry under `people:` has `account: 371d872b-594c-81ba-a08a-00029d0ea977` and the agent creates a to-do for Nora
- **THEN** the to-do is assigned to that account, and the write and the snapshot are recorded

#### Scenario: Pinned account gone
- **WHEN** the pinned account is none of the users called by the person's name
- **THEN** nothing is created and the error names the pinned account and the ids of the users with that name

#### Scenario: Address as an account
- **WHEN** a person's `account` holds an e-mail address
- **THEN** `exo check` reports the person and the field

### Requirement: Only what the plan needs is stored from Notion
A snapshot of a to-do SHALL hold its key, link, title, status, type, assignee and author by name, due date and its created, edited and closed times. It SHALL NOT hold the page's content, comments, attachments, other properties or any e-mail address, even though Notion returns addresses with its users.

#### Scenario: User with an address
- **WHEN** Notion returns the assignee Nora Vale together with her e-mail address
- **THEN** the snapshot names Nora Vale and holds no address

### Requirement: Notion's rate limit is respected
When Notion answers that requests come too fast, the tool SHALL wait as long as Notion asks and try again, at most three times for one request. When the limit persists, the pull or write of that source SHALL fail, be named, and stop no other source.

#### Scenario: Slowed down once
- **WHEN** Notion answers one query with "rate limited" and a wait of 1 second
- **THEN** the query is sent again after 1 second and the pull completes
