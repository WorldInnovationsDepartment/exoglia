# Design

## Context

See `proposal.md` for why. This section covers only the facts that shape the approach. The full research behind them is [[Projects/Exoglia/Tracking research]].

Topology. Every event enters through a git clone. The iPhone only views data.

```
 Relay (agent host)              GitHub              Mac (vault in iCloud Drive)          iPhone
+----------------------+  push   +--------+  pull   +---------------------------+ iCloud +----------+
| own clone, ~/know... |-------->| remote |-------->| working tree in iCloud    |------->| Obsidian |
| skill -> exo         |<--------|        |<--------| git dir moved outside     |        | (viewer) |
| hourly sync.sh       |  pull   +--------+  push   | Claude Code -> exo        |        +----------+
+----------------------+                            | Obsidian Git (pull)       |
                                                    +---------------------------+
```

Observed state on 2026-11-23:

1. **Scheduled sync is broken.**
   1. `sync.sh` runs hourly on the agent host, and its output is appended to the tracked file `.sync.log`.
   2. The log shows `git pull --rebase` refused for unstaged changes on all 4,141 runs. 309 pushes were rejected with "fetch first".
   3. Research reproduced the mechanism. The run's own output dirties the tree after the commit, so the pull is refused.
2. **The Mac pulls only at startup.** Obsidian Git pulls on startup, with an interval of 0. No scheduler runs `sync.sh` on the Mac.
3. **Wetware holds the training history.** It sits in a production Postgres that several people use:
   1. `exercises`: name, modality `reps` or `timed`, tags.
   2. `workout_entries`: one row per set or timed session, dated with UTC-pinned `entry_date`. The user's account holds 370.
   3. `goals`: weekly minutes, boxing 210 and basketball 90.
   4. `body_weight_entries` and `diary_entries`.

   The database has no public address, and the `WETWARE_DATABASE_URL` in the Wetware repository points at a local development database. The export therefore runs inside the database service, through `railway ssh`. Wetware's MCP tools are a fallback export path.
4. **The vault has rules.** `SCHEMA.md` protects `sync.sh`, `.obsidian/`, `Templates/` and `data/`, and requires frontmatter on every note.
5. **The agent workspace has a pattern.** Hermes skills live in Hive as `SKILL.md` folders that call deterministic scripts; the logger pack's `scripts/logger.py` is the model. The existing snus logger writes markdown tables and commits with an autostash fallback.
6. **The code lives outside this OpenSpec root.** Applying this change means editing `~/my/projects/exoglia`, Hive and the agent host's configuration. The apply session needs the user's go-ahead for those paths.

## Goals / Non-Goals

**Goals:**

1. One write path for every agent on every machine, conflict-free by construction rather than by merge luck.
2. A new metric or attribute never needs a schema migration.
3. The same SQL gives the same answer in Telegram, in a terminal and later in Obsidian.
4. The data outlives the tools: plain text in a documented format.

**Non-Goals:**

1. Dashboards in Obsidian, which belong to `add-metrics-dashboards`.
2. Exact-once semantics across machines. Deduplication covers redelivered messages, not two people typing the same thing.
3. Calories burned, TDEE, nutrition databases or meal plans.
4. Capture from iOS Shortcuts, Apple Health or the Obsidian capture action.

## Decisions

### 1. Storage: append-only JSONL, one file per writer per month

Files live at `Metrics/events/YYYY-MM/<writer>.jsonl`, where the month is the UTC month in which the line is appended. Writer ids are `relay`, `mac` and `import-wetware`.

A clone appends only to its own files. A correction of another writer's event therefore goes into the corrector's file. An import writes under its own id, whichever clone runs it.

Alternatives considered:

1. **One shared file with `merge=union`.** In tests, union merging collapsed identical lines and resurrected edited or deleted lines, all silently.
2. **One note per event.** That adds 2,000 to 10,000 notes a year, the range where iPhone slowness is reported.
3. **A SQLite file in the vault.** It is a binary that git cannot merge, rewritten in place inside iCloud.
4. **CSV.** Rigid columns and quoting problems.

A `.gitattributes` line, `Metrics/**/*.jsonl merge=union`, stays as a safety net only.

### 2. Record kinds and shape

Every line has a `kind`:

1. `event`: the thing that happened.
2. `capture`: the user's text, verbatim.
3. `supersede`: names an event and carries its corrected version.
4. `delete`: names an event to drop.

```jsonl
{"kind":"capture","id":"01KAM8X…","recorded_at":"2026-11-19T16:50:02.000Z","src":"relay","text":"dumbbell press 16x56, 8x68; boxing yesterday 90 min","dedupe_key":"tg:<chat>:<msg>"}
{"kind":"event","id":"01KAM8Y…","ts":"2026-11-19T16:42:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-19","metric":"gym.set","attrs":{"exercise":"dumbbell bench press","set_index":1,"reps":16,"kg":56},"src":"relay","session":"01KAM8W…","capture":"01KAM8X…","dedupe_key":"tg:<chat>:<msg>:1"}
{"kind":"event","id":"01KAM8Z…","ts":"2026-11-18T10:00:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-18","metric":"sport.boxing","value":90,"attrs":{},"src":"relay","capture":"01KAM8X…","dedupe_key":"tg:<chat>:<msg>:3"}
{"kind":"supersede","id":"01KAN0A…","recorded_at":"…","src":"mac","target":"01KAM8Y…","event":{"…":"full corrected event, same id"}}
{"kind":"delete","id":"01KAN0B…","recorded_at":"…","src":"mac","target":"01KAM8Z…","capture":"01KAN09…"}
```

Field rules:

1. `ts` is when the event happened, in UTC. `recorded_at` is when it was logged. The tool writes every instant as `YYYY-MM-DDTHH:MM:SS.sssZ`, so text order is time order. Readers accept any ISO 8601 instant with `Z` or an offset.
2. `date` is the local day, computed by the tool from `ts` and `tz`. All bucketing uses `date`, never SQLite's `localtime`. A record whose `date` does not match is skipped and reported. A day given without a time is stored as noon local time.
3. Ids are ULIDs minted by the tool.
4. `src` is the writer id of the file the line is in.
5. For metrics of value type `set`, the tool assigns `session` and `attrs.set_index`. All sets of one metric on one local day share a session, and `set_index` counts the sets of one exercise within that day.
6. A batch's dedupe key is stored on its capture, and with `:<n>` appended on its n-th event. Keys of deleted events still count, so a message that was undone is not logged again when it is redelivered.
7. A `supersede` or `delete` carries a `capture` only when the request came with the user's message; that capture holds the message. The corrected event keeps the original's id, capture and dedupe key.
8. Readers ignore fields they do not know, so a later version can add a field without a migration.

**Resolved view.** Queries never see raw lines. For each event, the supersede with the greatest id applies. A delete is final, whatever supersedes exist. A record whose target is unknown is ignored and reported. The order is `ts`, then `id`.

Why this shape: it follows Logfire's records table (a fixed core plus a JSON attribute bag) and OpenTelemetry's split between when something happened and when it was observed.

### 3. Few metrics, many entities

Metrics are low-cardinality names: `gym.set`, `sport.boxing`, `sport.basketball`, `habit.read`, `body.weight`, `food.meal`. The things logged under them are entities in `attrs`: `exercise` for sets, `book` for reading, `item` for meals. A metric's note names that attribute in its `entity` property, and the registry stores it as the entity's kind.

`value` is the metric's primary quantity in its declared unit: minutes, kg or kcal. `gym.set` has no primary value; its default aggregation is `count`, and its attributes are `reps`, `kg` (null means bodyweight), `set_index`, and optionally `rpe`, `set_type`, `height_cm` and `distance_km`.

Alternative considered: one metric per exercise (`gym.dumbbell_bench_press`). It was rejected because every new exercise would need a metric note and a confirmation, and queries across exercises would need name patterns. This follows the observability rule of thumb: low-cardinality names, high-cardinality attributes.

### 4. Registry: notes for definitions, JSONL for learned data

Each metric note sits at `Metrics/<metric>.md`, for example `Metrics/sport.boxing.md`. File names sort by area in the file explorer.

```yaml
---
title: "Boxing"
created: 2026-11-23
updated: 2026-11-23
type: metric
tags: [metric, sport]
ai_page: true
metric: sport.boxing
value_type: duration   # duration | mass | energy | count | set | boolean | number
unit: min
agg: sum               # default aggregation: sum | count | max | avg | last
aliases: [boxing, boxing]
goal_week: 210         # optional; goal_month likewise; aggregated with `agg`
---
```

1. **Aliases do double duty.** `aliases` is Obsidian's own property, so `[[boxing]]` links to the note.
2. **Flat goal keys.** Goals use flat keys rather than nested objects, so the Properties panel can edit them on the phone.
3. **`entity` names the attribute.** A metric that holds entities adds `entity: exercise` (or `book`, `item`) to its note. Besides `type: metric`, only `metric` and `value_type` are required; `agg` defaults by value type.
4. **Machine-written records go elsewhere.** Entities, learned aliases and creation records are appended to `Metrics/registry/<writer>.jsonl` as kinds `entity`, `alias`, `alias-removed` and `created`.
5. **One owner per file.** The user edits notes. `exo` appends to its own registry file and never edits an existing note. It writes a note only when it creates a metric: after a confirmation, or in an import. A change to a goal or a definition is an edit of the note, made by the user, or by an agent when the user explicitly asks, such as "set the boxing goal to 240". Git and iCloud therefore never see two writers on one note.
6. **Merge rule.** Entity declarations merge by metric, kind and folded name, and the record with the greatest id wins in full. A learned alias is in effect while its newest `alias` record has a greater id than every `alias-removed` record for the same alias and target. The tool mints the id of an overriding record to sort after the records it overrides, so a clone whose clock is behind still gets its answer applied. `exo check` reports declarations from different writers that disagree.

### 5. Name resolution in the tool, not in the model

Names are folded (NFC, lower case, accents stripped from Latin letters only, apostrophes and dashes normalised), then resolved in order:

1. An exact match on a canonical name or alias resolves. When several targets match equally well, the result is a question that names all of them; the answer is recorded and withdraws the competing learned aliases.
2. A close match returns a question. Close means a score of at least 0.8, where the score is the larger of edit-distance similarity and token overlap.
3. Otherwise the tool returns a creation proposal with a suggested declaration.

**Refused names.** A name proposed for creation is rejected, not parked, when it only looks like an existing name (a Cyrillic letter in place of a Latin one, a hyphen for a space, trailing punctuation), or when one of its words mixes alphabets. Such a name would split a history without anyone noticing.

**Hints.** An event in a batch may carry `same_as` (this name means that existing metric or entity), `create` (this name is new, so skip the close-match question) or `suggest` (how to declare a new metric or entity). A hint only changes the question or proposal that comes back. Nothing is created or remembered without `exo confirm`.

**Proposals.** Pending batches are stored machine-locally in the git directory, at `exo/pending/<id>.json`, for 24 hours. `exo confirm <proposal-id>` completes them:

1. It checks the batch again against the registry as it is now, and rejects a proposal that has gone stale.
2. Confirming a close match also appends an `alias` record.
3. A proposal is marked before its first write. A confirmation that was interrupted is then finished by the next attempt, instead of being logged twice.
4. A completed proposal leaves a short record until its expiry, so a second "yes" answers "already logged".

### 6. Engine: SQLite via sql.js on bun

The core loads all files into an in-memory sql.js database (SQLite 3.54) and defines five views:

1. `events`: resolved, with `day`, `week = strftime('%G-W%V', date)` and `month = substr(date,1,7)` as plain columns, and `value` cast to REAL.
2. `captures`.
3. `metrics`, from the notes' properties.
4. `entities`, from the registry.
5. `goals`.

Panels and agents then group by `week` without helper functions, so any SQLite 3.46 or later gives the same answer.

**Bounded queries.** `exo query` runs each statement in a supervised child process, on a database opened read-only, with a 10-second time limit and an output limit. A heavy query written by an agent therefore cannot hang its caller.

Alternatives considered:

1. **System SQLite on the host.** Debian 12 and Ubuntu 22.04/24.04 ship versions older than 3.46, which lack ISO weeks.
2. **DuckDB.** A different dialect. Its browser build is 34 MB, which would block the iPhone plugin.
3. **A Python CLI.** The fallback if bun is impossible. It would duplicate the core that the plugin reuses.

### 7. Code and distribution

The source repository `~/my/projects/exoglia` is a bun workspace:

1. `packages/core`: schema, reader, resolver, registry, sql.js views.
2. `packages/cli`.
3. `packages/plugin`, added in the next change.
4. `skills/metrics`.

`bun run release` builds one file, `exo.js` (about 1.5 MB), with the sql.js wasm inlined, and smoke-tests it. It copies that file to `Metrics/tools/exo.js` and copies the skill into:

1. The vault's `.claude/skills/metrics/` for Claude Code.
2. The vault's `.agents/skills/metrics/` for Codex.

Relay does not get a copy. Hive holds the exoglia repository as the submodule `vendor/exoglia`, and Relay reads `skills/metrics/SKILL.md` from it. The host's daily `agent-sync.sh` moves the submodule to the tip of `main`, so an edit pushed to exoglia reaches Relay on the next run.

Agents run `bun Metrics/tools/exo.js …`.

Why ship the bundle in the vault: every clone runs the parser version that matches the data it writes, and the host needs only bun. Copies are used instead of symlinks, because iCloud does not sync symlinks reliably.

The repository's `README.md` is the normative reference for the record format, every command and error code, and the sync script. This document keeps the decisions and their reasons.

### 8. Commands

| Command | Behaviour |
|---|---|
| `exo log [--dry-run] [--no-sync]` | Reads a JSON batch on stdin: `{text, dedupe?, tz?, events:[{metric\|name, value?, unit?, attrs?, at?, same_as?, create?, suggest?}]}`. An unknown field is an error. Normalises and range-checks, resolves names, then ends in one of four outcomes: logged (capture plus events appended in one write), already logged, pending (questions and proposals, nothing written) or error. Prints a summary with the capture id |
| `exo confirm <proposal-id> [--no-sync]` | Applies a pending batch after the user agrees |
| `exo undo <capture-id\|last> [--text "…" [--dedupe <key>]] [--no-sync]` | Appends `delete` records for the capture's events, and `alias-removed` records for the aliases it taught |
| `exo fix <event-id> k=v… [--text "…" [--dedupe <key>]] [--no-sync]` | Appends a `supersede` record |
| `exo query "<sql>" [--limit N] [--timeout S]` | Read-only: only a single SELECT or WITH statement; row limit 1,000 and time limit 10 seconds by default |
| `exo status [--period week\|month]` | Goal progress, as below |
| `exo check [--staged] [--strict]` | Validation for the pre-commit hook and for manual runs. `--staged` checks what the commit adds and rejects edits to committed lines. `--strict` makes warnings fail |
| `exo hooks install [--force]` | Writes a small pre-commit hook into the clone's hooks folder (outside iCloud on the Mac) that runs `exo check --staged` when event or registry files are staged. A hook that `exo` did not write is kept unless `--force` is given |
| `exo import wetware <export.json> [--dry-run] [--no-sync] [--map "<name>=<metric>"]…` | Imports Wetware history (see Migration Plan) |
| `exo metrics` / `exo entities [--metric …]` | Lists the registry |

Every command also takes `--vault <path>` and `--json`. The exit code is 0 when the request was handled, 1 for rejected input or a failed check, and 2 when the environment stopped the command.

`exo status` prints Telegram-ready text, largest target first. A reached goal shows `done`.

```
Week 2026-W48 (Nov 23-29)
sport.boxing       90 / 210 min   120 left
sport.basketball    0 /  90 min    90 left
```

### 9. Concurrency and sync inside `exo`

**The lock.** The lock is a directory, `<git-dir>/exo.lock.d`, created atomically with `mkdir`. It holds the owner's pid, start time and name, and becomes stale after 10 minutes once the pid is gone. `exo` waits up to 60 seconds for it, then exits without writing and names the holder. `mkdir` works the same in bun and in bash; macOS has no `flock` command.

**Before it writes, `exo` refuses** when the vault is not the top level of its repository, when HEAD is detached, when a rebase, merge, cherry-pick or revert is in progress, or when the index has unmerged entries. A commit made in such a state could be lost or could end up inside someone else's half-finished operation.

**Under the lock, `exo`:**

1. Writes the note of a newly confirmed metric, never overwriting an existing file.
2. Appends registry records, then the capture and events, each with one `O_APPEND` write that also restores a missing final newline.
3. Commits with `git commit --only -m "metrics: <summary>" -- <its files>`, so the user's staged work is never swept in. Valid lines that an earlier interrupted write left uncommitted in event and registry files go into the same commit. Any other dirty metrics file is left alone, with a warning.
4. Fetches. When no tracked file has uncommitted changes it runs `git rebase`; otherwise it runs `git merge --no-edit`, which leaves unrelated edits alone and aborts safely if they overlap.
5. Pushes. When the push is rejected because the remote moved, it fetches, integrates and pushes again, up to three retries.

**Staged changes.** `git merge` refuses every real merge while the index holds staged changes, even for unrelated paths. `exo` then merges with plumbing commands (`merge-tree --write-tree`, `commit-tree`, `read-tree -m -u`, `update-ref`), which leave the user's index and files as they were. This needs git 2.38 or later. On an older git the commit stays local.

**On any conflict,** it aborts the rebase or merge, keeps its commit local and reports. Never using `--autostash` follows the tested traps: it committed conflict markers and dropped log output.

**Outcome.** A write ends with one line: `Synced.`, or `Stored locally; push pending (<reason>)`.

1. A commit that stayed local is pushed by the next `exo` write that commits, or by the scheduled sync.
2. If the commit itself is rejected, by the hook or by a held index lock, the lines stay in the file uncommitted and a later write commits them.

### 10. Scheduled sync on the agent host

`sync.sh` (approved here) changes as follows:

1. It finds its repository from its own location and takes the same `mkdir` lock, waiting up to 300 seconds.
2. It refuses to run in a clone with a rebase, merge, cherry-pick or revert in progress, unmerged entries, or a detached HEAD.
3. It stages everything, takes iCloud artefacts back out of the index and reports each, then commits.
   1. A newly added conflict copy or `.icloud` placeholder is left untracked, and the run continues. A conflict copy is a new `<name> 2.md` beside an existing `<name>.md`, or any new file under `Metrics/` with a space in its name.
   2. The deletion of a file that iCloud evicted is not committed. The run then stops before pulling, because that file still differs.
   3. Files that are already tracked sync as usual, whatever their names. Five tracked notes are named like conflict copies.
4. It runs `git pull --rebase`, explicitly and without autostash. On a conflict it aborts the rebase, names the files and keeps its commits local.
5. It pushes. After a failed push it pulls again and retries once.
6. It buffers all its output and prints it once at the end, after its last git operation. A log that is still redirected into the working tree therefore cannot make the run's own pull fail.
7. It bounds network waits: ssh gets fail-fast options and a stalled http transfer is cut, so a dead connection cannot hold the shared lock.

Each run ends with one status line (`sync: ok`, `CONFLICT`, `FAILED <stage>` or `LOCKED`) and exit code 0, 1 or 75.

The tested copy of the script lives in the exoglia repository at `test/sync-sh/sync.sh`, next to a harness that runs it against a throwaway remote and two clones. The vault's `sync.sh` is a copy of that file.

The cron entry's output goes to `~/.local/state/kb-sync.log`, outside the repository.

**Untracking files.** `.sync.log` and `.obsidian/workspace*.json` are untracked from the Mac's side. The Mac keeps its Obsidian layout, and the host's copies are deleted harmlessly on its next pull. This runs only after the host stops writing `.sync.log`, because a dirty copy would turn that pull into a conflict.

**Order.** Because of the buffering, the new `sync.sh` is safe to install before or after the host's cron change. The one unsafe order is untracking `.sync.log` before the host stops writing it.

### 11. Agent skill

One `SKILL.md` in the Agent Skills format, with worked Ukrainian and English examples, tells the agent to:

1. Never read or edit `Metrics/events` or `Metrics/registry`.
2. Build one batch per message, with the verbatim text, the user's time zone and, for Telegram, one dedupe key `tg:<chat>:<message>`.
3. Pass `at` for "yesterday", "on Saturday" and similar. Otherwise leave it out, and never invent a time.
4. On a proposal or question, ask once and then call `exo confirm`. If the user says the suggested match is wrong, send the batch again with `same_as` or `create`, and ask about the new proposal.
5. Reply with the summary and the undo id. Treat "already logged" and "already done" as success.
6. For an undo or a fix from Telegram, pass the message text and its dedupe key, so a redelivered message is applied once.
7. Answer questions only via `exo status` or `exo query`.
8. Never repair the vault or git. Relay the tool's error instead.

The skill replaces the Wetware section of Relay's tool list.

**One scheduled job per clone.** The host also ran a daily `agent-sync.sh` from Hive, which committed, rebased with `--autostash` and pushed the vault without the lock. Its vault step is removed. The hourly `sync.sh` is the only scheduled job that commits and pushes the vault on the host; `agent-sync.sh` still syncs Hive, `.hermes` and `utils`.

## Risks / Trade-offs

1. [The model misparses a 15-30 set dictation] → The capture keeps the raw text, the summary lists every set for the user to scan, and undo and fix are one command each. The skill is dry-run against real past messages before cutover.
2. [A wrong alias is learned] → Each alias record names its capture. Undoing that capture appends `alias-removed`, and `exo check` flags aliases with two targets.
3. [Rebase or merge conflicts in unrelated notes block a push] → Event files cannot conflict by construction. `exo` keeps its commit local, and the next `exo` write that commits, or the scheduled sync, pushes it. The Telegram answer is already correct from the host's clone.
4. [bun is missing on a clone, so the hook blocks commits of metrics files] → The hook blocks only when metrics files are staged and prints the install hint. Other commits pass.
5. [The bundle grows git history by about 1.5 MB per release] → Releases are made by hand and deliberately, not on every build. Nothing enforces this.
6. [Wetware's UTC-pinned dates differ from the Kyiv calendar for late-night entries] → They are imported as-is, keeping Wetware's `entry_date` as `date`, with `tz` set to `UTC`. 41 of the 370 workout entries were logged after local midnight, and five entries would fall in another ISO week if Kyiv days were used. This is documented here, not corrected.
7. [Protected files are touched] → `sync.sh` and `.gitignore` change only with this approval. Obsidian settings, such as the pull interval, are changed by the user in the app, never by agents.
8. [Implementation edits outside the OpenSpec root] → The apply session asks once for the go-ahead on `~/my/projects/exoglia`, Hive and the agent host before touching them.
9. [An import run on two clones before they sync appends the same rows twice, under different ids] → Imports run on the Mac only, after a pull. The tool has no guard for this.
10. [Entries logged in both Wetware and the vault during the overlap would be imported twice at cutover] → During the overlap, entries are logged through the skill only. The final import is dry-run first and its counts are checked.
11. [The hook rejects the commit of the hourly sync] → The run stops before pulling and pushing, and fails the same way every hour until the reported line is fixed. `exo` appends only valid lines, so this takes a hand edit or a torn write, and `exo check` names the line.
12. [`exo` gives up while the sync holds the lock] → `exo` waits 60 seconds and the sync up to 300. The entry is not written, and the command is run again. The sync's network waits are bounded, so it cannot hold the lock forever.
13. [A new note is really named like a conflict copy, such as `Idea 2.md` beside `Idea.md`] → The sync leaves it untracked and reports it on every run, until the user commits it once by hand or renames it.
14. [iCloud evicts a tracked file on the Mac] → A sync run there commits the rest and stops before pulling. Keep Downloaded prevents eviction, and the sync is scheduled only on the host, which has no iCloud.
15. [The new `sync.sh` and the hook have only run on macOS] → The script is run once by hand on the host before its hourly run is trusted. Reverting it is one commit.

## Migration Plan

1. **Prerequisite (user).** The git directory is outside iCloud and the vault is set to Keep Downloaded.
2. **Sync hardening.** Host log path first, then untrack from the Mac. The new `sync.sh` can be installed at any point, before or after the cron change. Last comes the Obsidian Git pull interval.
3. **Build and seed.**
   1. Build `exo`, release it into the vault, and install the hooks on both clones. Each clone needs bun and git 2.38 or later.
   2. Set writer ids and the time zone: `git config --local exo.writer relay` on the host and `mac` on the Mac, and `exo.tz Europe/Kyiv` on both.
   3. Seed six metric notes, with the boxing and basketball goals carried over from Wetware.
4. **Import.**
   1. Export read-only from Wetware's production Postgres with `scripts/wetware-export.sql`. The query covers one account, the one with the most workout entries, and the export file is kept outside the vault. The fallback is the MCP tools: `get_training_log` in 31-day windows, `list_goals` and `get_diary`.
   2. Run `exo import wetware` on the Mac, with writer `import-wetware` and dedupe keys `wetware:<table>:<id>`. One capture describes the run, so `exo undo` takes a whole import back.
   3. Map the rows as follows.

   | Wetware | Becomes |
   |---|---|
   | `exercises` with modality `reps` | `entity` records under `gym.set`, with tags, for every such exercise and without a proposal |
   | `exercises` with modality `timed` that have entries | The existing metric that the name resolves to (`boxing` → `sport.boxing`). A new `sport.<slug>` metric note only when nothing resolves. `--map` overrides |
   | Reps entries | `gym.set` events, `set_index` by id order within day and exercise |
   | Timed entries | Events of the mapped metric, `value` = minutes, plus `distance_km` |
   | Weekly minute goals | Compared with `goal_week` in the metric notes. A difference is reported, and an existing note is never edited |
   | Body weight | `body.weight` events |
   | Diary entries | `food.meal` events, `value` = kcal, macros in `attrs` |

   4. Timestamps: `ts` = `created_at` when it falls on the entry's date, otherwise noon Kyiv time on that date. `recorded_at` = `created_at`. `tz` is `UTC` and `date` is Wetware's `entry_date`, so `date` stays the local day of `ts` in `tz`.
   5. Verify the weekly totals against `get_training_log` for the last eight weeks. When that tool cannot be called, its logic is reproduced from Wetware's source.
5. **Cutover.**
   1. Install the skill for Relay and keep Wetware connected for a one-week overlap. During the overlap, entries are logged through the skill only.
   2. Export and import once more on the Mac. Only rows added since the first export are appended.
   3. Remove the Wetware MCP from Relay's configuration.
   4. The user pauses the Wetware deployment and removes its claude.ai connector.
6. **Rollback.**
   1. Until step 5 completes, Wetware is untouched and remains the source of truth.
   2. The event files and metric notes can be deleted, in a commit made with `--no-verify`, because the hook rejects the removal of event files. `exo undo` hides an import's events but keeps its dedupe keys, so it is not a way to import the same rows again.
   3. The sync changes revert by restoring `sync.sh` and the cron line from git history.

## Open Questions

1. **The agent host's OS and how bun is installed there.** Neither changes the design.
2. **Example phrasings in the skill.** These get tuned during the overlap week using real messages.
