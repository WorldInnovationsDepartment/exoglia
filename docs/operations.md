# Operations

Locking, sync, recovery, the vault's sync script, the Wetware export and the environment.

<sub>[Docs](README.md) · [Development](development.md) · [Obsidian plugin](plugin.md) · [Data format](format.md) · [Commands](commands.md) · [Plan](plan.md) · [Operations](operations.md)</sub>

## Locking and sync

One lock per clone, shared with the vault's `sync.sh` (which is the reference implementation of
this protocol in bash; keep the two identical). `log` (also with `--dry-run`), `confirm`, `undo`,
`fix` and `import` (also with `--dry-run`) take it, and so do the plan commands that edit notes;
`query`, `status`, `check`, `metrics`, `entities` and the reading plan commands do not.

- Directory `<git-dir>/exo.lock.d` (`git rev-parse --absolute-git-dir`; on the Mac the git dir is
  outside the working tree), created with a plain atomic `mkdir`. Right after, the owner writes
  `<lock>/owner` with one line: `<pid> <epoch-seconds-when-acquired> <name>` (`exo` or `sync.sh`).
- Release: remove `owner`, then `rmdir`; only by the owner (the owner line must still be its own).
- A lock is stale only when its age is at least `EXO_LOCK_STALE_SECONDS` (600) AND its owner pid is
  not running (`kill -0`). An owner pid equal to the waiter's own pid counts as not running
  (recycled pid). With no readable owner file the owner counts as not running and the age is the
  lock directory's mtime, with a floor of 60 s so a lock is never broken between its `mkdir` and its
  owner write.
- Breaking a stale lock: rename it to `<lock>.stale.<pid>` (atomic; if that fails, retry
  acquiring), re-read the owner line; if it is not the stale owner seen before, rename it back
  (only when `<lock>` does not exist) and retry; otherwise delete it and retry acquiring.
- `exo` waits up to `EXO_LOCK_TIMEOUT` seconds (default 60, polling every 100 to 250 ms), then
  exits 2 (`lock-timeout`) naming the holder. `sync.sh` waits up to 300 s and exits 75.

Under the lock a write does, in order: write new metric notes; repair a missing final newline;
append the whole batch to the registry file and to the event file, each with ONE `O_APPEND` write;
`git add` + `git commit --only -m "metrics: …" -- <its files>` (so the user's staged work is never
swept in; a pre-commit hook runs here); then, unless sync is off, `git fetch <remote>`; `git rebase`
onto the upstream when the tracked tree is clean, else `git merge --no-edit`; `git push <remote>
HEAD:<upstream branch>`. A push that is rejected because the remote moved is followed by a fetch,
integrate and push again, up to three retries (four pushes in all). Fetch and push time out after
`EXO_GIT_TIMEOUT` seconds (default 30; a timeout is reported as `offline`). Never `--autostash`,
never `stash`, never a force push. On a conflict it aborts the rebase or merge, keeps its commit
local and reports.

One case needs plumbing. `git merge` refuses every real merge while the index holds staged changes,
even for unrelated paths. When that happens exo merges without touching the user's index or files:
`git merge-tree --write-tree` computes the result (a conflict changes nothing), `git commit-tree`
records the merge commit, `git read-tree -m -u` moves index and work tree with checkout semantics
(local edits to paths the merge does not touch are kept; overlapping ones make it refuse before
changing anything), and `git update-ref` moves the branch. This needs git 2.38 or later; on an
older git the commit stays local (`integrate-failed`).

The outcome is one line, `Synced.`, `Nothing to commit.` or `Stored locally; push pending
(<reason>).`; in JSON, `sync.reason` is `null` for `Synced.`. The reason is one of:

| reason | meaning |
|---|---|
| `no-sync` | `--no-sync` or `EXO_NO_SYNC=1` (exactly `1`): committed only |
| `no-upstream` | the branch has no upstream (or tracks a local branch, or HEAD is detached): committed only |
| `offline` | fetch or push failed or timed out |
| `conflict` | the rebase or merge conflicted; aborted, the commit stays local, the conflicted paths are named |
| `dirty-overlap` | uncommitted local edits overlap the incoming changes; the integration was not started |
| `push-rejected` | the push was refused and the remote did not move, or it kept moving for more than three retries |
| `commit-rejected` | `git add` or `git commit` failed (the pre-commit hook, or `index.lock` held past `EXO_INDEX_LOCK_TIMEOUT`); exo's paths are unstaged again, the files stay on disk, and stderr carries a warning (see "Commits") |
| `operation-in-progress` | a rebase, merge, cherry-pick or revert was already under way, or the index has unmerged entries; nothing was committed |
| `integrate-failed` | the rebase or merge failed for another reason, or `git merge-tree` is unavailable; aborted, the commit stays local |
| `nothing-to-commit` | the files had no changes (printed as `Nothing to commit.`) |

## When something goes wrong

Only what the tool cannot recover by itself. Nothing below loses data.

**`Stored locally; push pending (commit-rejected)`.** The records are in the file but not committed.
Read the warning on stderr, which carries git's and the hook's own words. The usual cause is that the
pre-commit hook found a bad line among the uncommitted lines of the log file this write appends to,
for example a half-written line after a crash. (A bad uncommitted line in any other log file does not
reject the commit; exo leaves that file alone and warns, see "Commits".) Such a line was never committed, so removing it by hand does not break the
append-only rule: delete exactly the lines `exo check` reports in the UNCOMMITTED part of the file
(compare with `git diff`), run `exo check`, and the next exo write commits everything. Never edit or
remove a line that is already committed. When the message is `index.lock`, another git process holds
the index; wait for it, or remove `.git/index.lock` if no git is running.

**`older-problems` warnings** (from `check --staged`) are problems in the committed part of a file.
They do not block commits and `exo check` lists them. They cannot be edited away; a wrong event is
superseded or deleted with `exo fix` and `exo undo`.

**`Stored locally; push pending (<reason>)`.** The commit is safe on this clone; the next exo write or
the scheduled sync retries.

| reason | what clears it |
|---|---|
| `offline` | restore the network (or the remote); nothing else |
| `push-rejected` | the remote refused the push or kept moving; run `git pull --rebase` and `git push` by hand, or wait for the next sync. A remote hook's message is in the detail |
| `conflict` | the same lines changed on two clones, which the per-writer files should prevent: look for a hand-edited file. Resolve with `git pull --rebase`, fix the conflicted files, `git rebase --continue`, push |
| `dirty-overlap` | uncommitted local edits overlap the incoming change: commit or stash those files, then pull |

**A refused write** exits 2 and writes nothing:

| code | do |
|---|---|
| `detached-head` | `git switch <branch>` |
| `operation-in-progress` | finish or abort the rebase, merge, cherry-pick or revert (the message gives the command) |
| `unmerged-index` | resolve the files and `git add` them, or `git restore --staged` them |
| `vault-not-toplevel` | run exo from the repository's top level, or pass `--vault <top level>` |
| `not-a-vault` | the path has no `Metrics/` folder: check `--vault`, or `mkdir Metrics` for a new vault |

**A lock timeout** (exit 2, `lock-timeout`, "held by pid … since …") means another exo or `sync.sh` is
working; run the command again. A lock is broken automatically only when it is at least
`EXO_LOCK_STALE_SECONDS` (600) old and its owner process is gone; do not delete `exo.lock.d` by hand
while that process is alive.

## The vault's sync script

`test/sync-sh/sync.sh` is the tested copy of the vault's `sync.sh`: the vault's copy is this file.
It is the scheduled (hourly) sync for an unattended clone. It finds its repository from its own
location, takes the shared lock, refuses to touch a clone with a rebase, merge or cherry-pick in
progress, an unmerged index or a detached HEAD, stages everything (`git add -A`), takes iCloud
artefacts (conflict copies such as `mac 2.md`, `.<name>.icloud` placeholders, deletions of evicted
files) back out of the index and reports each, commits the rest with the message `update`, pulls with
an explicit `git pull --rebase --no-autostash`, aborts the rebase and reports on a conflict, pushes,
and after a rejected push pulls again and retries once. A lock owned by another user's live process
counts as held (`kill -0` fails for it, so `ps` is asked too). Network waits are bounded: ssh gets
fail-fast options (`BatchMode`, `ConnectTimeout`, `ServerAlive*`) unless the user configured an ssh
command, and pull and push give up when an http(s) transfer stays below 1000 B/s for 30 s
(`http.lowSpeedLimit`, `http.lowSpeedTime`), so a stalled connection cannot hold the shared lock
forever. Its output (all of it, git's included) is
buffered and printed once at the end, so a log redirected into the work tree cannot dirty it; point
the cron entry's output outside the repository.

| line | meaning | exit |
|---|---|---|
| `sync: ok <time> (<notes>)` | success; notes say whether it committed, refused iCloud paths or retried the push | 0 |
| `sync: REFUSED iCloud copy: <path>` | one per new iCloud artefact left out of the commit; the run continues | |
| `sync: CONFLICT in N file(s): …` | rebase conflict, aborted, local commits kept | 1 |
| `sync: FAILED <stage>: <reason>` | any other failure (`locate`, `preflight`, `stage`, `commit`, `pull`, `push`) | 1 |
| `sync: LOCKED by pid <pid> (<name>) since <time>` | the lock was not free within `EXO_LOCK_TIMEOUT` (default 300 s) | 75 |

The harness runs a script against a throwaway bare remote and clones, prints `PASS` or `FAIL` for
each check and a `TOTAL:` line, and exits non-zero if any check fails (2 for a missing argument):

```sh
bun run test:sync                                           # the copy in this repository
bash test/sync-sh/test-sync.sh ~/knowledge_base/sync.sh    # any other copy
```

It takes about a minute (245 checks at the time of writing) and keeps its scratch clones under
`test/sync-sh/runs/` (git-ignored). When the two copies differ, the one under `test/sync-sh/` is the
reference.

## The Wetware export file

`exo import wetware` reads a JSON file produced by the query in `scripts/wetware-export.sql`. Run it
against the Wetware database with a read-only role and a read-only transaction, and save its single
result row (one JSON object) as the file. The query is scoped to one user, the one with the most
workout entries; check that this is the person whose history you mean before importing. Take the
connection details from the Wetware deployment; they are not kept in this repository. The file has
a `user_hash` field (the first 8 characters of an md5 of the user id) and no credentials. The
synthetic export `packages/cli/test/fixtures/wetware-export.json` shows the shape.

## Environment

| setting | meaning |
|---|---|
| `git config --local exo.writer` | writer id of this clone; required for every write except `import wetware` |
| `git config --local exo.tz` | default IANA zone for this clone (optional); otherwise the system zone |
| `EXO_NOW` | ISO-8601 instant with `Z` or an offset used instead of the clock (tests and examples); anything else exits 2 |
| `EXO_NO_SYNC=1` | commit but do not fetch, integrate or push |
| `EXO_LOCK_TIMEOUT` | seconds to wait for the lock (default 60; `sync.sh`: 300) |
| `EXO_LOCK_STALE_SECONDS` | stale age threshold (default 600) |
| `EXO_GIT_TIMEOUT` | seconds before a fetch or push is given up (default 30) |
| `EXO_INDEX_LOCK_TIMEOUT` | seconds to wait for another git process's `index.lock` before a commit fails (default 10) |
| `EXO_QUERY_TIMEOUT` | default of `exo query --timeout`, in seconds (default 10) |
| `EXO_QUERY_MAX_BYTES` | output limit of `exo query` (default 10,000,000) |
| `EXO_BIN` | for the pre-commit hook: the script to run instead of `Metrics/tools/exo.js` |
| `EXO_VAULT` | default for `bun run release --vault` |
