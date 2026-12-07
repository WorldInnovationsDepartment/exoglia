# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Only metrics files are committed`
- TO: `### Requirement: Only the tool's own files are committed`

## MODIFIED Requirements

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
