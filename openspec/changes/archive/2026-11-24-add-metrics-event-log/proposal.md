# Proposal

## Why

Exoglia part 5 (Tracking) needs one place to record any metric the user defines on the fly: gym sets, boxing minutes, reading, meals, body weight, habits. Querying it with SQL should be as open as Logfire. Today training lives in Wetware, a hosted, multi-user, sport-only MCP server with a fixed schema and a Postgres database that the vault and its agents cannot see. Wetware is being paused, so the logging habit that works must move to local files before Wetware is shut down. That habit is one dictated sentence to Relay, which produced 142 entries in the last 31 days.

## What Changes

- **Event log in the vault.** Append-only JSON Lines under `Metrics/events/YYYY-MM/<writer>.jsonl`, one file per writer per month, so the two git clones never conflict.
  - Any metric, with free-form attributes.
  - The dictated sentence is kept as a capture record.
  - Corrections and deletions are appended as new records, never edits.
- **Metric registry.**
  - One note per metric in `Metrics/` holds its unit, default aggregation, aliases, tags and goals.
  - Exercises, books and foods are entities logged under a few metrics. Entities and learned aliases are appended to `Metrics/registry/<writer>.jsonl`.
  - A new metric or entity is created only after one confirmation. The Wetware import is the exception: it declares the exercises it finds.
- **`exo` command-line tool.** TypeScript on bun, with SQLite 3.46 or later via sql.js.
  - Commands: log, confirm, undo, fix, query, status, check, hooks, import, metrics, entities.
  - It commits and pushes under a lock shared with the scheduled sync.
  - Source lives in a new repository, `~/my/projects/exoglia`. A built single-file bundle ships in `Metrics/tools/`.
- **One agent skill** for Relay and for Claude Code and Codex on the Mac.
  - It turns a dictated sentence into one `exo log` batch.
  - It asks once before creating a metric, then replies with a summary and an undo handle.
  - It answers questions with `exo status` and `exo query`.
- **Wetware history imported:** workouts, exercises with their tags, goals, body weight and the food diary.
- **BREAKING:** Relay stops using the Wetware MCP tools. Logging and questions move to the skill, and Wetware is paused once the import is verified.
- **Sync hardening.**
  - A lock shared between `exo` and the scheduled sync.
  - An explicit `--rebase` with push retry, and no `--autostash`.
  - The sync log moves outside the repository, and `.obsidian/workspace*.json` stops being tracked.
  - New iCloud conflict copies are left out of commits, and a pre-commit validation hook runs on both clones. The hook also rejects edits to committed event lines.
  - `sync.sh` is protected in `SCHEMA.md`; this change modifies it with the user's explicit approval.
- **Vault documentation.** `SCHEMA.md` and `AGENTS.md` document the new `Metrics/` folder and the rule that agents write to it only through `exo`.

## Capabilities

### New Capabilities

- `metrics-event-log`: the on-disk event log, covering file layout, record kinds and fields, append-only corrections, time fields, identifiers, deduplication, well-formedness and the resolved view that queries see.
- `metrics-registry`: metric notes, entities and aliases, deterministic name resolution, confirmation before creating a metric or entity, and conflict detection.
- `metrics-cli`: the single write and query path, covering batch logging, unit normalisation and range checks, summaries, undo and corrections, read-only SQL views, goal progress, locked write and sync, writer identity, validation and imports.
- `metrics-agent-skill`: how agents turn the user's words into log batches and answers, through the tool only.
- `vault-sync`: how the vault's git clones synchronise without refused pulls, lost writes or committed conflicts.

### Modified Capabilities

None. The project has no existing specs.

## Impact

- **Vault:**
  - New `Metrics/` folder.
  - Updates to `SCHEMA.md`, `AGENTS.md`, `index.md` and `log.md`.
  - New `.gitattributes`, and new entries in `.gitignore`.
  - `sync.sh` changes; it is a protected file, approved here.
- **New repository `~/my/projects/exoglia`:** it sits outside this OpenSpec root. Applying this change means editing outside the vault, which needs the user's go-ahead at apply time.
- **Agent workspace:**
  - The new skill in Hive.
  - Relay's skill and MCP configuration on the agent host.
  - Claude Code's skills on the Mac.
- **Agent host:**
  - Install bun, and have git 2.38 or later.
  - Change the scheduled sync.
  - Set the local git configuration (writer id and time zone) and install the pre-commit hook.
- **Wetware:**
  - A read-only export of the user's own account.
  - The MCP connection removed from Relay.
  - The user pauses the deployment after verification.
- **Prerequisite handled by the user:** git metadata moved outside iCloud with `git init --separate-git-dir`, and the vault set to Keep Downloaded.
- **Out of scope:**
  - Dashboards and the Obsidian plugin, which are change `add-metrics-dashboards`.
  - Apple Health import.
  - A food database or macro calculation, and meal planning.
  - Phone capture paths other than Telegram.
