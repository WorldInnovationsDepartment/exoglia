# Spec Delta

## Purpose

Defines the command-line tool through which every agent and script writes, corrects and queries metrics, so that writes are validated, conflict-free and synced, and queries return identical results on every machine.

## ADDED Requirements

### Requirement: Single atomic write path
All writes to `Metrics/events/` and `Metrics/registry/` SHALL go through the tool. A logging request SHALL be a batch of proposed events plus the capture text. The tool SHALL append the capture and every event of the batch in one append operation, or append nothing. A batch that carries a field the tool does not know SHALL be rejected.

#### Scenario: Batch with one invalid event
- **WHEN** a batch of 15 sets contains one set with negative reps
- **THEN** nothing is appended and the error names the invalid set and the allowed range

#### Scenario: Misspelt field
- **WHEN** an event in a batch carries a field named `atrs`
- **THEN** nothing is appended and the error names the field and lists the allowed ones

### Requirement: Dry run
The tool SHALL accept a dry-run flag on logging requests that performs every check and returns the would-be summary without writing anything.

#### Scenario: Dry-run of a gym session
- **WHEN** a batch is sent with the dry-run flag
- **THEN** the result shows exactly what would be stored and no file changes

### Requirement: Normalised and range-checked values
The tool SHALL convert proposed values to the metric's declared unit and SHALL reject values outside the plausible range for the declared value type.

#### Scenario: Duration in hours
- **WHEN** a boxing event is proposed as 1.5 hours
- **THEN** it is stored as 90 minutes

#### Scenario: Implausible weight
- **WHEN** a set is proposed with 1,000 kg
- **THEN** the batch is rejected with the allowed range

### Requirement: Logging summary with undo handle
A successful log SHALL return a summary of what was stored, grouped by metric and entity, together with the capture id that undoes it.

#### Scenario: Gym session logged
- **WHEN** a batch of 14 sets across 4 exercises is stored
- **THEN** the result lists the sets per exercise and returns the capture id for undo

### Requirement: Undo and correction
The tool SHALL undo a capture by appending delete records for all of its events and by withdrawing every alias that the capture taught, and SHALL correct an event by appending a supersede record. Metrics and entities that the capture created SHALL stay. An undo or correction MAY carry the user's message and a dedupe key, and a second request with the same key SHALL change nothing.

#### Scenario: Undo the last capture
- **WHEN** the user asks to undo the last logged message
- **THEN** delete records for all its events are appended and the result lists what was removed

#### Scenario: Undo request delivered twice
- **WHEN** the same "undo last" message is delivered twice with its dedupe key
- **THEN** the second request removes nothing and reports that it was already applied

#### Scenario: Undo of a wrongly learned alias
- **WHEN** a capture that taught a wrong alias is undone
- **THEN** the alias stops resolving, and the name asks again the next time it is used

### Requirement: Read-only SQL over named views
The tool SHALL run read-only SQLite queries over the views `events`, `captures`, `metrics`, `entities` and `goals`, and SHALL return results as a markdown table or as JSON. The `events` view SHALL expose `day`, `week` (ISO, `YYYY-Www`) and `month` (`YYYY-MM`) derived from the local `date`.

#### Scenario: Weekly boxing minutes
- **WHEN** an agent runs `select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week`
- **THEN** the tool returns one row per ISO week with the summed minutes

#### Scenario: Last days of 2026
- **WHEN** an event dated 2026-12-31 is queried
- **THEN** its `week` is `2026-W53`

#### Scenario: Write statement in a query
- **WHEN** a query contains an insert, update, delete, drop or attach statement
- **THEN** it is rejected and no file changes

### Requirement: Bounded queries
A query SHALL be a single SELECT or WITH statement. The tool SHALL return at most a row limit, 1,000 by default, and SHALL say when rows were left out. It SHALL stop a query that runs longer than its time limit, 10 seconds by default, or prints more than its output limit, and SHALL then return an error and no partial result.

#### Scenario: More rows than the limit
- **WHEN** a query matches 5,000 events and no limit is given
- **THEN** the first 1,000 rows are returned with a note that more exist

#### Scenario: Runaway query
- **WHEN** a query is still running when its time limit ends
- **THEN** it is stopped, nothing of a partial result is printed, and the error names the limit

#### Scenario: Two statements
- **WHEN** a query holds two statements separated by a semicolon
- **THEN** it is rejected

### Requirement: Same results on every machine
Queries SHALL return identical results on the Mac and on the agent host for the same files. The tool SHALL carry its own SQLite engine and SHALL refuse to query with an engine older than 3.46.

#### Scenario: Old engine detected
- **WHEN** the tool finds SQLite 3.45
- **THEN** it exits with an error naming the required version

### Requirement: Goal progress report
The tool SHALL report progress against every goal of one period, the current week by default or the current month: current value, target, remaining amount and the period's date range. Goals SHALL be listed largest target first, and a reached goal SHALL be shown as done.

#### Scenario: Weekly boxing goal
- **WHEN** 180 boxing minutes are logged in the current ISO week and the goal is 210 minutes a week
- **THEN** the report shows 180 of 210 minutes, 30 remaining, for that week's dates

#### Scenario: Goal reached
- **WHEN** 240 boxing minutes are logged in a week whose goal is 210
- **THEN** the report shows 240 of 210 minutes and marks the goal as done

### Requirement: Locked write and sync
The tool SHALL hold one lock, shared with the scheduled sync, across appending, committing, integrating remote changes and pushing. It SHALL integrate by rebase when no tracked file has uncommitted changes and by merge otherwise, never with autostash, and SHALL retry a push that was rejected because the remote moved. On a conflict it SHALL abort, keep its commit local and report.

#### Scenario: Remote moved since the last pull
- **WHEN** a push is rejected because the remote has new commits and the working tree is clean
- **THEN** the tool rebases onto them and pushes again

#### Scenario: Unrelated edits in progress on the Mac
- **WHEN** the user has uncommitted edits to other notes while the tool logs an entry
- **THEN** the tool commits only its own files, merges the remote changes without touching the user's edits, and pushes

#### Scenario: Scheduled sync holds the lock
- **WHEN** the scheduled sync is running
- **THEN** the tool waits for the lock instead of failing on git's index lock

#### Scenario: Lock held for too long
- **WHEN** the lock is still held after the tool has waited one minute
- **THEN** the tool writes nothing and exits with an error that names the holder, so the request can be sent again

### Requirement: Only metrics files are committed
The tool SHALL commit only metrics files: the lines and notes it just wrote, and valid lines that an earlier interrupted write left uncommitted in event and registry files. It SHALL NOT commit, stage, unstage or change any other file, whether the user has staged it or not.

#### Scenario: Staged changes in progress on the Mac
- **WHEN** the user has staged changes to other notes while the tool logs an entry and the remote has moved
- **THEN** the tool's commit holds only metrics files, the remote changes are merged and pushed, and the user's changes are still staged and unchanged

#### Scenario: Lines left by an interrupted write
- **WHEN** an earlier write appended valid lines and was interrupted before its commit
- **THEN** the next write commits those lines together with its own

### Requirement: Stored first, synced when possible
Once its records are appended, a write SHALL report them as stored even when it could not commit them or reach the remote, and SHALL say what is pending and why. A commit that stayed local SHALL be pushed by the next write that commits, or by the scheduled sync.

#### Scenario: Offline
- **WHEN** an entry is logged while the remote cannot be reached
- **THEN** the entry is stored and committed in the clone, the result says the push is pending, and the next write pushes both commits

#### Scenario: Commit rejected by the hook
- **WHEN** the pre-commit hook rejects the tool's commit
- **THEN** the records stay in the file uncommitted, the result carries the hook's message, and a later write commits them once the cause is fixed

### Requirement: No writes into an unsafe repository
Before writing, the tool SHALL refuse, and write nothing, when the vault is not the top level of its repository, when HEAD is detached, when a rebase, merge, cherry-pick or revert is in progress, or when the index has unmerged entries. The error SHALL say how to clear the state.

#### Scenario: Rebase left half-done
- **WHEN** an entry is logged while a rebase is in progress in the clone
- **THEN** nothing is written and the error says to finish or abort the rebase

### Requirement: Writer identity
The tool SHALL read its writer id from the clone's local git configuration and SHALL refuse to write when none is set. An import SHALL write under its own dedicated writer id instead.

#### Scenario: Unconfigured clone
- **WHEN** the tool runs in a clone without a writer id
- **THEN** it refuses to write and explains how to set one

### Requirement: Default time zone
Events that state no time zone, and the current day of the goal report, SHALL use the time zone set in the clone's git configuration, or the system's time zone when none is set.

#### Scenario: Agent host that runs in UTC
- **WHEN** the host's system time zone is UTC, its configured zone is `Europe/Kyiv`, and an event without a time zone is logged at 00:30 Kyiv time
- **THEN** the event's `tz` is `Europe/Kyiv` and its `date` is the Kyiv day

### Requirement: Validation check
The tool SHALL validate event and registry files and metric notes, either all of them or only what a commit is about to add. It SHALL check that every line parses, each file ends with a newline, no conflict markers are present, record kinds are known, metrics are declared and no iCloud conflict copies exist.

#### Scenario: Conflict markers staged
- **WHEN** a staged event file contains git conflict markers
- **THEN** the check fails and names the file and line

### Requirement: Staged check guards the append-only rule
When it checks a commit, the tool SHALL reject a staged event or registry file that changes or removes a committed line, and the removal of such a file. It SHALL check only the lines that the commit adds. A problem in a line committed earlier SHALL be a warning and SHALL NOT block the commit.

#### Scenario: Committed line edited by hand
- **WHEN** a commit changes one committed line of an event file
- **THEN** the check fails and names the file

#### Scenario: Old problem in the same file
- **WHEN** a commit appends valid lines to a file that already holds a malformed committed line
- **THEN** the check passes and warns about the older line

### Requirement: Idempotent imports
The tool SHALL import records from an external export under a dedicated import writer id, with dedupe keys derived from the source's own ids, so that re-running an import appends nothing new. One capture SHALL describe each run and be referenced by every imported event. An import SHALL NOT change an existing metric note.

#### Scenario: Re-running the Wetware import
- **WHEN** the Wetware import runs a second time on the same export
- **THEN** no new lines are appended

#### Scenario: Later export with new rows
- **WHEN** a later export holds the rows already imported and 12 new ones
- **THEN** only the 12 new rows are appended

#### Scenario: Goal that differs from the note
- **WHEN** the export holds a weekly goal that differs from the goal in the metric's note
- **THEN** the difference is reported and the note is unchanged
