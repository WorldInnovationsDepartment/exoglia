# vault-sync Specification

## Purpose
Defines how the vault's git clones synchronise, so that every agent's writes reach every machine without refused pulls, lost writes or committed conflict markers.

## Requirements

### Requirement: Shared lock
In each clone, the scheduled sync and the metrics tool SHALL take the same lock before any git operation that writes the index, commits, rebases or pushes. A waiter SHALL give up after its time limit, name the holder and change nothing. A lock SHALL be broken only when it is at least 10 minutes old and its owner is no longer running.

#### Scenario: Sync starts while the tool commits
- **WHEN** the hourly sync starts while the metrics tool is committing
- **THEN** the sync waits for the lock and both finish without an index-lock error

#### Scenario: Owner crashed
- **WHEN** a process died while it held the lock, more than 10 minutes ago
- **THEN** the next run breaks the lock and proceeds

#### Scenario: Owner still working
- **WHEN** the lock is 20 minutes old and its owner is still running
- **THEN** the lock is not broken, and the waiter gives up after its time limit and names the owner

### Requirement: Sync output outside the repository
The scheduled sync SHALL write its log to a file outside the repository, and the repository SHALL NOT track any sync log.

#### Scenario: Hourly run
- **WHEN** the hourly sync runs
- **THEN** its output changes no tracked file and its pull is not refused for unstaged changes

### Requirement: Explicit rebase without autostash
The scheduled sync SHALL pull with an explicit rebase and without autostash. After a failed push it SHALL pull again and retry once. When the rebase conflicts, it SHALL abort the rebase, keep its local commits, name the conflicted files and push nothing.

#### Scenario: Push rejected because the remote moved
- **WHEN** the push is rejected with "fetch first"
- **THEN** the sync rebases onto the remote and pushes again

#### Scenario: Rebase conflict
- **WHEN** the rebase hits a conflict
- **THEN** the sync aborts the rebase, reports the conflicted files, and no conflict markers are committed

#### Scenario: Push rejected twice
- **WHEN** the push is rejected again after the second pull
- **THEN** the sync reports the failure and keeps its commits local, and the next run pushes them

### Requirement: No sync into a half-finished repository
Before it stages anything, the scheduled sync SHALL refuse to run in a clone that has a rebase, merge, cherry-pick or revert in progress, unmerged entries in the index, or a detached HEAD, and SHALL report which.

#### Scenario: Merge left half-done
- **WHEN** the hourly sync starts in a clone where a merge is in progress
- **THEN** it changes nothing and reports the merge

### Requirement: iCloud artefacts are not committed
The scheduled sync SHALL leave out of its commit, and report, every newly added file that is an iCloud conflict copy or placeholder, and SHALL NOT commit the deletion of a file that iCloud has evicted. A file that is already tracked SHALL sync as usual, whatever its name.

#### Scenario: Conflict copy appears
- **WHEN** iCloud creates `Note 2.md` beside the tracked `Note.md`
- **THEN** the sync commits everything else, leaves `Note 2.md` untracked and reports it

#### Scenario: Tracked note with a numbered name
- **WHEN** the tracked note `Main 2.md` is edited
- **THEN** the sync commits the edit

#### Scenario: Evicted file
- **WHEN** iCloud has replaced a tracked file with a placeholder
- **THEN** the sync does not commit the file's deletion, reports the file, and neither pulls nor pushes until the file is back

### Requirement: Volatile files untracked
Obsidian's workspace state files SHALL NOT be tracked by git.

#### Scenario: Obsidian rearranges panes
- **WHEN** Obsidian rewrites its workspace file
- **THEN** `git status` reports no change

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

### Requirement: Regular pull on the Mac
While Obsidian is open, the Mac SHALL pull from the remote at a regular interval of a few minutes, not only at startup.

#### Scenario: Entry logged through Telegram
- **WHEN** the agent host pushes new events while Obsidian is open on the Mac
- **THEN** the Mac's vault contains them within one pull interval
