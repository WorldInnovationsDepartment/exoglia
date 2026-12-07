# plan-agent-skill Specification

## Purpose

Defines how agents work with the plan: how they migrate what exists with the user, plan the week, review stale records, capture tasks, create tickets on his request, report on delegated work and write the Sunday accountability report, and which changes they make only on his word.

## Requirements

### Requirement: Agents change the plan only through the tool
An agent SHALL create and change plan records, tasks and tickets only through `exo` commands. It SHALL NOT edit the vision, year notes, weekly notes, project notes, inboxes or the tracker log by any other means, SHALL NOT change a ticket through a connector, and SHALL NOT touch `Templates/` or `.obsidian/`.

#### Scenario: Task dictated to an agent
- **WHEN** the user says "add a task to Studies: write the introduction"
- **THEN** the agent runs `exo task add` and edits no file itself

### Requirement: Evidence before questions
Before it asks anything, an agent SHALL read what the vault and the tracker log already say and SHALL put its question as a proposal to confirm or correct. It SHALL NOT ask for a fact that the tool can return.

#### Scenario: Status proposed from the notes
- **WHEN** the weekly notes show no task under Sidequest LLM for seven weeks
- **THEN** the agent asks whether to move Sidequest LLM to `someday` and says why, instead of asking what its status is

#### Scenario: Fact the tool knows
- **WHEN** the user asks what is delegated to Tom
- **THEN** the agent answers from `exo plan delegated` and asks nothing

### Requirement: One question at a time
In an interview an agent SHALL ask one question per message and SHALL say why it matters when that is not obvious. It SHALL accept "skip" and "later" as answers and SHALL NOT repeat the question in the same conversation.

#### Scenario: Question put off
- **WHEN** the user answers "later" to a question about a milestone's date
- **THEN** the agent moves on to the next item and does not ask about that date again in this conversation

### Requirement: Answers become records after a yes
An answer SHALL be written to the plan only after the user confirms the exact change, and each change SHALL be reported with the record and the property it touched. "I don't know" SHALL be recorded as a task to decide, with a date, and never as a guessed value.

#### Scenario: Confirmed status
- **WHEN** the user confirms that Sidequest LLM moves to `someday`
- **THEN** the agent runs `exo plan set "Sidequest LLM" status=someday` and reports the change

#### Scenario: Undecided
- **WHEN** the user says he does not know where the Orion handoff should end
- **THEN** the agent adds the task "Decide: the target state Orion" with a due date and leaves the project's properties unchanged

### Requirement: Migration interview, project by project
On request an agent SHALL migrate what exists into the plan with the user in this order: the vision, the year note, then one project at a time, then the notes the inventory still lists. For a project it SHALL show every open item found for it in every source, including the past weekly notes, and SHALL ask for each whether the project is in flight, someday or dropped, which items stay alive and where each goes. It SHALL create records, move lines and retire notes only after his yes.

#### Scenario: One project round
- **WHEN** the agent starts the round for Studies
- **THEN** it shows the Studies items of `Projects/Studies/ROADMAP.md`, `Projects/INBOX.md`, `Construct/Circles of life.md`, `Construct/PROJECTS.md` and the unchecked Studies lines of past weeks together, proposes milestones, inbox tasks and drops, and waits for his answer

#### Scenario: Commitment that is on no list
- **WHEN** `Projects/Initech/` holds a Microsoft partner plan that no weekly note mentions
- **THEN** the agent proposes it as a project in its circle and asks for its status

### Requirement: Every item gets a disposition
Every item of a migrated source SHALL end as exactly one of: a someday, five-year or year goal, a strategy, a project, a milestone, a task, a habit handed to the metrics skill, reference text kept in a record or in a note marked as not plan content, or a dropped item named in the migration report. An agent SHALL NOT retire a source while one of its items has none.

#### Scenario: Habit in the outline
- **WHEN** the outline says to book three gym visits a week
- **THEN** the agent offers to track it as a metric through the metrics skill, and creates no metric without the yes that skill requires

#### Scenario: List of friends
- **WHEN** the outline holds a list of 14 friends
- **THEN** the agent keeps the list as reference text in the note the user names and drops none of the names

### Requirement: Sources that disagree
When two sources disagree, an agent SHALL show both and ask which one holds. It SHALL NOT merge them or choose between them on its own. The values of the vision are those the user confirms.

#### Scenario: Two dates for one strategy
- **WHEN** `04-gps.md` dates a strategy 30 Sep 2026 and `05-411.md` dates it 31 Oct 2026
- **THEN** the agent shows both and asks which date the year note takes

### Requirement: Old places are retired only after approval
An agent SHALL retire, replace or shorten a source note only after showing the user what happens to it and receiving his yes for that note. It SHALL retire through the tool, which moves the note to `Archive/`, and SHALL NOT delete a note.

#### Scenario: Circles of life
- **WHEN** every line of `Construct/Circles of life.md` has a disposition in the vision, the year note or a project
- **THEN** the agent shows where each part went and retires the note only after his yes

#### Scenario: No answer for a note
- **WHEN** the user gives no answer about `Construct/PROJECTS.md`
- **THEN** the note stays as it is and remains on the list of sources to retire

### Requirement: Migration can be resumed
An agent that continues a migration SHALL start from what the plan and the migration report already hold and from the current inventory, and SHALL NOT ask again about an item that has a disposition.

#### Scenario: Continued the next day
- **WHEN** the migration stopped after four projects and another agent continues it the next day
- **THEN** it starts with the fifth project and with the inventory as it stands

### Requirement: Weekly planning brief
On request an agent SHALL plan the next week with the user from one brief: the tasks of the active week with their age, the current month's rocks and what moved for them, strategies and milestones due within 14 days, the delegated attention items, `focus` and `active` projects without a task, and the size of each project's inbox. It SHALL ask what to do with each task older than 21 days.

#### Scenario: Task carried for ten weeks
- **WHEN** the task `Submit CVP` is 10 weeks old
- **THEN** the agent asks whether to do it this week, send it to the inbox, drop it, or turn it into a decision with a date

### Requirement: The week is picked by the user
In weekly planning an agent SHALL let the user pick from the inboxes, SHALL create the next weekly note through the tool, and SHALL NOT pull a task into the week that he did not pick.

#### Scenario: Next week created
- **WHEN** the user has answered for the old tasks and picked from the inboxes
- **THEN** the agent runs `exo week new`, moves the picked tasks into it, and reports how many tasks were carried, picked, sent to an inbox and dropped

### Requirement: No task disappears without a word
An agent SHALL NOT drop, defer or leave out a task on its own judgment. A task leaves the week only because the user said so or because it is done.

#### Scenario: Task that looks obsolete
- **WHEN** a task has been open for 12 weeks and the user gave no answer about it
- **THEN** it is carried into the next week unchanged

### Requirement: Year, quarter and month are written by the user
An agent SHALL NOT write year goals, strategies, quarter commitments or monthly rocks on its own. It MAY scaffold an empty period through the tool, point out what the blind spots show, and propose wording when the user asks for it, and SHALL write proposed wording only after his yes.

#### Scenario: New month
- **WHEN** January starts and `2027.md` has no January section
- **THEN** the agent scaffolds the section on request and leaves the rocks for the user to write

### Requirement: Review of stale records
On request an agent SHALL go through the projects that are due for review, oldest first, and for each SHALL ask whether the status, the year goal it serves and the next milestone still hold, proposing an answer from the evidence. It SHALL set the `reviewed` date of every project the user has answered for, changed or not.

#### Scenario: Status confirmed
- **WHEN** the user confirms that an `active` project stays active
- **THEN** the agent sets its `reviewed` date to today and changes nothing else

### Requirement: Quick capture and completion
From a message that states a task, a completion or a delegation, an agent SHALL make the change with one command and without an interview, and SHALL reply with what changed. When the project or the task meant is ambiguous, it SHALL return the candidates and change nothing.

#### Scenario: Completion by voice
- **WHEN** the user dictates "done the theses for Brandt"
- **THEN** the agent completes the matching task and replies with its text and project

#### Scenario: Delegation without a ticket
- **WHEN** the user dictates "gave Tom the indexes, due Friday"
- **THEN** the agent adds a task owned by Tom with Friday's date as its due date, creates no ticket, and says so

#### Scenario: Two tasks match
- **WHEN** the words of a completion match two open tasks
- **THEN** the agent names both and completes neither

### Requirement: Tickets created and updated on request
When the user asks for a ticket to be created for someone, or for a ticket to be changed, an agent SHALL draft the title, the description, the assignee, the due date and the source, SHALL show the draft, and SHALL run `exo tracker create` or `exo tracker update` after his yes. It SHALL NOT create, update, assign, comment on or close a ticket on its own inference, and SHALL NOT change a ticket's status except through the lines the user ticks.

#### Scenario: Ticket for Andrew
- **WHEN** the user says "create a ticket for Andrew in Orion: retry queue for Exoglia, by Friday"
- **THEN** the agent shows the drafted ticket, creates it after his yes, and replies with the key and the trace line added to the week

#### Scenario: Ticket that looks finished
- **WHEN** an agent notices that a delegated ticket's work seems done
- **THEN** it tells the user and changes nothing in the tracker

### Requirement: Delegated digest
When asked about delegated work, and at the start of weekly planning, an agent SHALL report the attention items first, each with its owner, state and date, then the counts per person, and SHALL state how old the tracker data is. It SHALL NOT read out the full list unless asked.

#### Scenario: Digest on a Monday
- **WHEN** 29 delegated tickets are open, two are overdue, two are due in four days, and the trackers were read an hour ago
- **THEN** the reply names those four tickets, gives the counts per person and says that the data is an hour old

### Requirement: Sunday accountability report
When the Sunday job starts it, an agent SHALL act as the user's accountability partner: it SHALL read `exo week report --facts`, compare his answers in the review section with the facts, and write through `exo week report --write` at most six lines: the week in numbers with the Focus result, what he said against what happened, what is not moving, and one question back to him.

#### Scenario: Report for week 49
- **WHEN** 14 of 22 tasks are done, the user wrote "stuck on pilot client choice", and P3 has nothing planned in Q4
- **THEN** the report gives 14/22, ties his blocker to P1 S3 and its date, names P3 among what is not moving, and ends with one question about who decides the pilot client and by when

### Requirement: Tone of the report
The report SHALL give no advice unless the user asked for it, SHALL NOT use the name "ONE Thing", and SHALL be written in the language of his answers. When the review section is empty, it SHALL give the facts and one line saying that the review was not done.

#### Scenario: Review not done
- **WHEN** the review section of the week is empty
- **THEN** the report gives the facts and says in one line that the review was not done

### Requirement: Goals, statuses and owners change only on instruction
An agent SHALL NOT create, close or change a year goal or a strategy, change a project's status, year goal, circle or owner, or check a milestone or a strategy on its own inference. Such a change SHALL follow a direct instruction or a confirmed answer in an interview.

#### Scenario: Project that looks finished
- **WHEN** an agent notices that every task of a project is done
- **THEN** it tells the user and asks, and does not set the project to `done`

### Requirement: Read-only where notes cannot be edited
On a clone that is not a note editor, an agent SHALL answer questions and give digests from the plan, and SHALL decline to add or change tasks, records and tickets, saying where that can be done.

#### Scenario: Task dictated on Telegram
- **WHEN** the user asks the agent on the agent host to add a task
- **THEN** it adds nothing and says that tasks are added on the Mac for now

### Requirement: Replies in the user's language
An agent SHALL reply in the language the user writes in and SHALL keep task texts, names and labels exactly as he wrote or said them.

#### Scenario: Task dictated in Ukrainian
- **WHEN** the user dictates a task in Ukrainian
- **THEN** the task is stored in Ukrainian and the reply is in Ukrainian
