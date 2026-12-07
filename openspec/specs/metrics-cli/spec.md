# metrics-cli Specification

## Purpose
Defines the command-line tool through which every agent and script writes, corrects and queries metrics, so that writes are validated, conflict-free and synced, and queries return identical results on every machine.

## Requirements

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
A successful log SHALL return a summary of what was stored, grouped by metric and by the canonical name of the entity, together with the capture id that undoes it. The summary SHALL state every alias the request taught and every entity it created, naming the dictated words and the canonical name.

#### Scenario: Gym session logged
- **WHEN** a batch of 14 sets across 4 exercises is stored
- **THEN** the result lists the sets per exercise and returns the capture id for undo

#### Scenario: Alias learned while logging
- **WHEN** a batch stores two sets dictated as "pressed dumbbells" with a hint that it means `dumbbell bench press`
- **THEN** the summary lists the sets under `dumbbell bench press` and says that "pressed dumbbells" was learned as its alias

#### Scenario: Exercise created while logging
- **WHEN** a batch creates the exercise `barbell squat` for sets dictated as "barbell squats"
- **THEN** the summary says that the exercise was created and which words now mean it

### Requirement: Undo and correction
The tool SHALL undo a capture by appending delete records for all of its events and by withdrawing every alias that the capture taught, and SHALL correct an event by appending a supersede record. Metrics and entities that the capture created SHALL stay. A correction that changes an event's entity SHALL resolve the new name by the same rules as logging and SHALL reject a name that does not resolve. An undo or correction MAY carry the user's message and a dedupe key, and a second request with the same key SHALL change nothing.

#### Scenario: Undo the last capture
- **WHEN** the user asks to undo the last logged message
- **THEN** delete records for all its events are appended and the result lists what was removed

#### Scenario: Undo request delivered twice
- **WHEN** the same "undo last" message is delivered twice with its dedupe key
- **THEN** the second request removes nothing and reports that it was already applied

#### Scenario: Undo of a wrongly learned alias
- **WHEN** a capture that taught a wrong alias is undone
- **THEN** the alias stops resolving, and the name is returned as unresolved the next time it is used

#### Scenario: Set moved to another exercise
- **WHEN** a set stored under `barbell bench press` is corrected to the exercise `dumbbell bench press` with twice the weight
- **THEN** a supersede record is appended and queries show the set under `dumbbell bench press` with the new weight

### Requirement: Read-only SQL over named views
The tool SHALL run read-only SQLite queries over the views `events`, `captures`, `metrics`, `entities` and `goals`, and SHALL return results as a markdown table or as JSON. The `events` view SHALL expose `day`, `week` (ISO, `YYYY-Www`) and `month` (`YYYY-MM`) derived from the local `date`. For a metric that declares an entity, the `events` view SHALL expose the entity's canonical name, with merges applied, both in a column `entity` and in the entity attribute of `attrs`. The `entities` view SHALL list only entities that are not merged into another, each with its description, facets and every name that resolves to it.

#### Scenario: Weekly boxing minutes
- **WHEN** an agent runs `select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week`
- **THEN** the tool returns one row per ISO week with the summed minutes

#### Scenario: Last days of 2026
- **WHEN** an event dated 2026-12-31 is queried
- **THEN** its `week` is `2026-W53`

#### Scenario: Write statement in a query
- **WHEN** a query contains an insert, update, delete, drop or attach statement
- **THEN** it is rejected and no file changes

#### Scenario: Sets per exercise after a merge
- **WHEN** an agent runs `select entity, count(*) from events where metric = 'gym.set' group by entity` after two exercises were merged into a third
- **THEN** the three appear as one row under the canonical name

#### Scenario: Existing panel that reads the attribute
- **WHEN** a panel groups by `json_extract(attrs, '$.exercise')` after a merge
- **THEN** it returns the same canonical names as the `entity` column

#### Scenario: Exercises with dumbbells
- **WHEN** an agent asks the `entities` view for the exercises whose equipment is `dumbbell`
- **THEN** it gets each such exercise once, with its aliases, and no merged-away name as a row of its own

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

### Requirement: Only the tool's own files are committed
The tool SHALL commit only its own machine-written files: the lines and metric notes it just wrote, tracker log lines it just appended, and valid lines that an earlier interrupted write left uncommitted in event, registry and tracker log files. While committing, it SHALL NOT commit, stage, unstage or change any other file, whether the user has staged it or not. Edits that plan commands make to notes SHALL stay uncommitted, like the user's own edits.

#### Scenario: Staged changes in progress on the Mac
- **WHEN** the user has staged changes to other notes while the tool logs an entry and the remote has moved
- **THEN** the tool's commit holds only metrics files, the remote changes are merged and pushed, and the user's changes are still staged and unchanged

#### Scenario: Lines left by an interrupted write
- **WHEN** an earlier write appended valid lines and was interrupted before its commit
- **THEN** the next write commits those lines together with its own

#### Scenario: Tracker pull beside an edited weekly note
- **WHEN** a tracker pull appends three snapshot lines while the user has uncommitted edits to a weekly note
- **THEN** the tool's commit holds only the tracker log file, and the weekly note is still uncommitted and unchanged

#### Scenario: Task completed through the tool
- **WHEN** `exo task done` checks a task in the weekly note
- **THEN** the note is changed in the working tree and the tool makes no commit

#### Scenario: Hourly refresh
- **WHEN** a refresh appends tracker log lines, moves two tagged lines and rewrites a delegated block in the weekly note
- **THEN** the tool's commit holds only the tracker log file, and the weekly note and the inbox are changed in the working tree and uncommitted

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
The tool SHALL validate event and registry files and metric notes, either all of them or only what a commit is about to add. It SHALL check that every line parses, each file ends with a newline, no conflict markers are present, record kinds are known, metrics are declared and no iCloud conflict copies exist. It SHALL warn about an event whose entity name resolves to no declared entity, and about a merge whose source or target is not declared or that is part of a cycle.

#### Scenario: Conflict markers staged
- **WHEN** a staged event file contains git conflict markers
- **THEN** the check fails and names the file and line

#### Scenario: Event names an exercise nobody declared
- **WHEN** an event of `gym.set` names an exercise that matches no entity or alias
- **THEN** the check warns and names the event and the exercise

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

### Requirement: Registry maintenance commands
The tool SHALL provide commands that add an alias to an entity or metric, withdraw an alias, merge one entity into another, withdraw a merge, rename an entity, and redeclare an entity's description and facets. Each SHALL append registry records only, under the same lock, sync and writer rules as logging. A command that names an entity which does not resolve SHALL write nothing and list the closest entities.

#### Scenario: Alias added from a terminal
- **WHEN** the alias "bench press" is added to `barbell bench press`
- **THEN** one alias record is appended and a set dictated as "bench press" resolves to that exercise

#### Scenario: Merge of two exercises
- **WHEN** `horizontal pull` is merged into `seated cable row`
- **THEN** one merge record is appended, no event file changes, and the result says how many events now show under `seated cable row`

#### Scenario: Rename
- **WHEN** `squats` is renamed to `squat`
- **THEN** `squat` is declared with the description and facets of `squats`, `squats` is merged into it, and both names resolve to `squat`

#### Scenario: Merge of an unknown name
- **WHEN** a merge names "horizontal pul" as its source
- **THEN** nothing is written and the error lists `horizontal pull` as the closest entity

#### Scenario: Command that carries the user's message
- **WHEN** a merge is run with the text of the user's message
- **THEN** a capture holding that text is appended with the merge record, and the record references it

#### Scenario: Merge across kinds
- **WHEN** a merge names an exercise as its source and a book as its target
- **THEN** it is rejected and nothing is written

### Requirement: Deleting single events
The tool SHALL delete named events by appending one delete record for each, leaving every other event of their capture in place. The request MAY carry the user's message and a dedupe key, and a second request with the same key SHALL change nothing. An id that names no live event SHALL be reported, and nothing SHALL be written for the request.

#### Scenario: Duplicated sets inside an import
- **WHEN** five events of an import that holds 660 events are deleted by id
- **THEN** five delete records are appended to this writer's file, the five sets no longer appear in queries, and the other events of the import are unchanged

#### Scenario: Unknown event id
- **WHEN** a delete request names an id that no live event has
- **THEN** nothing is written and the error names that id

### Requirement: Unresolved names in a logging result
A logging request with an entity name that cannot be resolved SHALL return the outcome `unresolved`, write nothing, park nothing, and list each such name once with its candidates. The same batch, sent again with a hint for every listed name, SHALL be logged in full.

#### Scenario: Two unknown names in one batch
- **WHEN** a batch names two exercises that the registry does not know
- **THEN** the result is `unresolved`, lists both names with candidates, and no event of the batch is stored

#### Scenario: Batch sent again with hints
- **WHEN** that batch is sent again with a hint for both names
- **THEN** every event is stored and the aliases or entities are written in the same write
