# Spec Delta

## MODIFIED Requirements

### Requirement: Validation before commit
Every clone SHALL validate what a commit adds to event, registry and tracker log files, and SHALL reject a commit that adds malformed lines, leaves such a file without its final newline, carries conflict markers or iCloud conflict copies, changes or removes a committed line, or removes such a file. A commit that touches none of these files SHALL pass unchecked.

#### Scenario: iCloud conflict copy staged
- **WHEN** a file named like `mac 2.jsonl` is staged
- **THEN** the commit is rejected and the message names the file

#### Scenario: Committed line edited
- **WHEN** a commit changes a line of an event file that was committed earlier
- **THEN** the commit is rejected

#### Scenario: Commit without metrics files
- **WHEN** a commit touches only ordinary notes, on a machine without bun
- **THEN** the commit passes

#### Scenario: Tracker log line edited
- **WHEN** a commit changes a committed line of `Plan/tracker/2026-12/mac.jsonl`
- **THEN** the commit is rejected
