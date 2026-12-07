# plan-schedule Specification

## Purpose

Defines the two jobs that keep the plan current without the user running anything: the hourly refresh that syncs trackers, applies tags and keeps the generated parts of notes current, and the Sunday 22:00 accountability report; how both are installed and checked on the Mac; and the facts and the form of the report.

## Requirements

### Requirement: Hourly refresh
`exo plan refresh` SHALL, in this order: pull every tracker source, send the status writes that task lines ask for, bring task lines in line with their tickets, add lines for new own tickets, apply the tags with the sweep, rewrite the delegated blocks of the active weekly note, and update the links on `Home.md`. A step that fails SHALL be named and SHALL NOT stop the steps that do not depend on it. The refresh SHALL commit only tracker log lines and SHALL leave every note edit uncommitted.

#### Scenario: Normal hour
- **WHEN** the refresh runs with two sources reachable, one ticked own ticket and one line tagged `#w`
- **THEN** the ticket is moved in its tracker, the tagged line is moved into the week, the delegated blocks are rewritten, and the output lists each change

#### Scenario: Tracker down
- **WHEN** `initech` times out during a refresh
- **THEN** the sweep, the `orion` steps and the Home links still run, and the output names `initech`

#### Scenario: Nothing to do
- **WHEN** nothing changed since the last refresh
- **THEN** no note is written and no log line is appended

### Requirement: Home links
`Home.md` SHALL hold, between the markers the tool owns, links to the current year note, its current quarter section and its current month section. The refresh SHALL rewrite the lines between the markers when the period changes, or when a section they point to is missing, and SHALL change nothing outside them.

#### Scenario: First day of a month
- **WHEN** the first refresh of 2027-01-01 runs and `2027.md` holds `Q1` and `January` sections
- **THEN** Home links to `[[2027]]`, `[[2027#Q1 · Jan–Mar]]` and `[[2027#January]]`

#### Scenario: Month not planned yet
- **WHEN** the current month has no section
- **THEN** the month line says that the month has no plan and names the command that scaffolds it

### Requirement: Scheduled jobs on the Mac
`exo schedule install` SHALL install two launchd jobs for the current user on the Mac: the hourly refresh, and the Sunday report at 22:00 local time. It SHALL write their definitions itself, load them with `launchctl`, and log each run's output and exit status to a file outside the vault. `exo schedule remove` SHALL unload and delete both. `exo schedule status` SHALL say whether each job is loaded, when it last ran and with what result. The commands SHALL run only on a note-editing clone.

#### Scenario: Installed
- **WHEN** the agent runs `exo schedule install` on the Mac
- **THEN** both jobs are loaded and `exo schedule status` names them with their next run

#### Scenario: Mac asleep at 22:00
- **WHEN** the Mac sleeps through Sunday 22:00 and wakes on Monday at 08:10
- **THEN** the report job runs on wake and reports on the week that ended on that Sunday

#### Scenario: Agent host
- **WHEN** `exo schedule install` runs on the agent host
- **THEN** nothing is installed and the message says that the jobs run on the Mac

### Requirement: Facts for the report
`exo week report --facts` SHALL return, for one week: tasks done and open, the Focus line and whether it was done, tasks whose scheduled day passed undone, tasks carried four weeks or more, the blind spots of the plan, delegated attention items, tracker conflicts and refused writes, delegated lines ticked while their ticket is open, and the text of the user's answers in the review section of that week's note.

#### Scenario: Week 49
- **WHEN** the report runs for 2026-W49, with 14 of 22 tasks done and P3 with nothing in Q4
- **THEN** the facts hold 14 and 22 and name P3 as having nothing planned this quarter

#### Scenario: Review left empty
- **WHEN** the six answers of the week's review section are empty
- **THEN** the facts say that the review was not done

### Requirement: The week of the report
The report's week SHALL be the one whose Sunday the run was scheduled for, whenever the run actually starts.

#### Scenario: Late run
- **WHEN** the report job scheduled for Sunday 2026-12-06 runs on Monday 2026-12-07
- **THEN** the facts and the report are for 2026-W49

### Requirement: The report in the note
`exo week report --write` SHALL put the given text into a section headed `Accountability · <week>` at the end of that week's note, replacing an earlier section with the same heading, and SHALL change nothing else. It SHALL refuse text of more than six non-empty lines, and SHALL refuse to write a second report for a week unless asked to replace it.

#### Scenario: Report written
- **WHEN** the agent passes five lines for 2026-W49
- **THEN** `2026-W49.md` ends with `## Accountability · W49` and those five lines

#### Scenario: Too long
- **WHEN** the agent passes nine lines
- **THEN** nothing is written and the error gives the limit of six

#### Scenario: Run twice
- **WHEN** the job runs again for a week that already holds its report
- **THEN** nothing is written and the status names the existing report
