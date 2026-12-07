# Tasks

> Work outside this vault (`~/my/projects/exoglia`, Hive, the agent host) needs the user's go-ahead at the start of the apply session. Tasks marked **(user)** are done by the user. Tasks marked **(host)** run on the agent host, which the Mac reaches with `ssh cybervoid`. The agent that applies the change may run them, as may Relay or the user.

## 1. Prerequisites and sync hardening

- [x] 1.1 **(user)** Move git metadata outside iCloud and set the vault to Keep Downloaded. Verify that `git rev-parse --absolute-git-dir` prints a path outside `Mobile Documents` and that `git log -1` still works.
- [x] 1.2 **(host)** Point the scheduled sync's output at `~/.local/state/kb-sync.log` instead of the tracked `.sync.log`, and commit any pending `.sync.log` change. Verify that the next hourly run leaves `git status` clean on the host.
- [x] 1.3 On the Mac, only after 1.2, `git rm --cached` `.sync.log`, `.obsidian/workspace.json` and `.obsidian/workspace-mobile.json`, add them to `.gitignore`, and push. Verify that rearranging panes in Obsidian leaves `git status` clean, and that the host pulls without a conflict.
- [x] 1.4 Rewrite `sync.sh`, which is protected in `SCHEMA.md` and approved by this change, as a tested copy in the exoglia repository (`test/sync-sh/sync.sh`). It takes the `mkdir` lock at `<git-dir>/exo.lock.d`, leaves new iCloud conflict copies out of the commit, runs `git pull --rebase` explicitly without autostash, aborts and reports on conflict, retries the push once, and buffers its output. Verify each path in a throwaway bare remote with two clones: rejected push, rebase conflict and lock held.
- [x] 1.5 Add `Metrics/**/*.jsonl merge=union` to `.gitattributes`. Verify that `git check-attr merge -- Metrics/events/2026-11/mac.jsonl` prints `union`.
- [x] 1.6 **(user)** Set Obsidian Git's auto-pull interval to a few minutes. Verify that a test commit pushed from the host appears on the Mac within the interval while Obsidian is open.
- [x] 1.7 Copy the tested `sync.sh` into the vault and push it. This is safe before or after 1.2. Verify that the vault's copy is identical to `test/sync-sh/sync.sh` in the exoglia repository and that `bash -n sync.sh` passes.
- [x] 1.8 **(host)** After pulling 1.7, run `./sync.sh` once by hand. Verify that it prints `sync: ok` and exits 0 on the host's Linux, and that the next hourly run does the same.
- [x] 1.9 **(host)** Remove the `~/knowledge_base` step from the daily `agent-sync.sh` in Hive (`packs/ops/skills/agent-sync/`), so that the vault's `sync.sh` is the only scheduled job that commits and pushes the vault. Verify that the script on the host no longer names `knowledge_base` as a repository to sync, and that no `sync: knowledge_base` commit appears after the next morning's run.

## 2. Repository and core

- [x] 2.1 Create `~/my/projects/exoglia` as a bun workspace with `packages/core`, `packages/cli` and `skills/metrics`, TypeScript strict, `bun test`, and a README. Verify that `bun install && bun test` passes on an empty suite.
- [x] 2.2 Implement the record kinds and validation in core: required fields, ULID ids, and `date` derived from `ts` and `tz`. Verify with unit tests for the late-night event (00:30 Kyiv lands on that day) and for identical sets keeping distinct ids.
- [x] 2.3 Implement the JSONL reader and resolver. The reader skips and reports malformed lines with file and line; the resolver applies supersede and delete and orders by `ts`, then `id`. Verify with tests for the torn-line, correction, deletion and interleaved-writers scenarios.
- [x] 2.4 Load records into sql.js and create the views `events` (with `day`, `week`, `month`, `value`), `captures`, `metrics`, `entities` and `goals`. Verify with tests for the weekly boxing query, 2026-12-31 landing in `2026-W53`, a longest-streak window query, and an engine version guard that rejects anything below 3.46.
- [x] 2.5 Implement the registry: read the metric notes' properties and the registry JSONL, fold names, resolve exact, close and none, and detect conflicts. Verify with tests for "Boxing" → `sport.boxing`, "bech press" → question, and two writers declaring different tags → reported.

## 3. CLI

- [x] 3.1 Add the writer id from `git config --local exo.writer`, refusing to write without it, plus the `mkdir` lock with stale detection and a single `O_APPEND` write per batch with newline repair. Verify with a test where 8 parallel processes append 2,000 records each with no torn, lost or duplicated lines, and with the missing-final-newline scenario.
- [x] 3.2 Implement `exo log` (stdin batch, `--dry-run`): unit normalisation, range checks, resolution, dedupe and the summary with a capture id. Also implement `exo confirm <proposal-id>` with pending batches in `<git-dir>/exo/pending/`. Verify with tests for the invalid-batch, 1.5 h → 90 min, 1,000 kg rejected, Telegram redelivery, new sport with confirmation and creation-without-proposal scenarios.
- [x] 3.3 Implement `exo undo <capture-id|last>` and `exo fix <event-id> k=v…`. Verify that the resolved view drops the undone events and shows the corrected value, and that the original lines are unchanged byte-for-byte.
- [x] 3.4 Implement `exo query "<sql>" [--json] [--limit]`, which accepts only SELECT or WITH and rejects writes and attach, and `exo status [--period]`. Verify with tests for weekly boxing minutes, the write-statement rejection, and the 180 of 210 minutes, 30 left report.
- [x] 3.5 Implement `exo check [--staged]` and `exo hooks install`. Verify that a staged file with conflict markers, a missing final newline or a name like `mac 2.jsonl` makes the hook reject the commit, and that commits without metrics files pass.
- [x] 3.6 Add commit, integrate and push under the lock: `git commit --only`, rebase on a clean tree, merge otherwise, abort on conflict, push retry. Verify in a throwaway bare remote with two clones, including a clone with unrelated uncommitted edits, which must survive untouched.
- [x] 3.7 Implement `exo metrics` and `exo entities`, and document every command in the repository README. Verify that each documented example runs as written against the fixtures.
- [x] 3.8 Add `bun run release`: build `exo.js` with the inlined wasm and copy it into the vault's `Metrics/tools/`. Verify that `bun Metrics/tools/exo.js --version` runs from the vault on the Mac.

## 4. Vault setup

- [x] 4.1 Create `Metrics/` with `AGENTS.md` (layout, the rule that agents write only through `exo`, and command examples), `events/`, `registry/` and `tools/`. Verify that `exo check` passes on the empty layout.
- [x] 4.2 Run `exo hooks install` and set `exo.writer` (`mac`) and `exo.tz` (`Europe/Kyiv`) on the Mac. Verify that `bun Metrics/tools/exo.js check` passes on the Mac.
- [x] 4.3 Seed the metric notes `gym.set`, `sport.boxing` (goal_week 210), `sport.basketball` (goal_week 90), `habit.read`, `body.weight` and `food.meal`, with the frontmatter from the design. Verify that `exo metrics` lists all six and `exo status` shows both goals.
- [x] 4.4 Update `SCHEMA.md` (the `Metrics/` folder, metric type, and writes through `exo` only), `AGENTS.md`, `index.md` and `log.md`. Verify that every new wikilink resolves.
- [x] 4.5 **(host)** Install bun and check that git is 2.38 or later. Set `exo.writer` (`relay`) and `exo.tz` (`Europe/Kyiv`), and run `exo hooks install`. Verify that `bun Metrics/tools/exo.js check` passes on the host.

## 5. Wetware import

- [x] 5.1 Export Wetware data read-only (exercises, workout entries, goals, body weight, diary) from its Postgres to a JSON file outside the vault. Fall back to the MCP tools if the database is unreachable. Verify that the exported row counts are recorded in the import notes.
- [x] 5.2 Implement `exo import wetware <export> [--dry-run]` with the mapping from the design, writer `import-wetware` and dedupe keys `wetware:<table>:<id>`. Verify with a dry run that prints the counts per metric, then a real run, then a second run that appends nothing.
- [x] 5.3 Compare the totals with Wetware for the last 8 weeks: sets per exercise per week and boxing minutes per week via `exo query`, against `get_training_log`, or against its logic reproduced from Wetware's source when the tool cannot be called. Verify that all totals match, or that each difference is explained by UTC dates.

## 6. Skill and cutover

- [x] 6.1 Write `skills/metrics/SKILL.md` with Ukrainian and English examples covering a gym session, sport minutes, reading, a meal, weight, a backfill, an unknown activity, undo and a weekly question. Release it into the vault's `.claude/skills/metrics/` and `.agents/skills/metrics/` and make it available to Hive (see 6.3). Verify that Claude Code in the vault lists the skill.
- [x] 6.2 Dry-run the skill on 10 real past gym dictations reconstructed from the Wetware history with `exo log --dry-run`. Verify that every dry-run summary matches the imported entries for that day.
- [x] 6.3 **(host)** Add the exoglia repository to Hive as the submodule `vendor/exoglia`, so that Relay reads `skills/metrics/SKILL.md` from it and the daily `agent-sync.sh` moves it to the tip of `main`. Add its routing entry to the personal pack, and enable the skill for Relay while the Wetware MCP stays connected for a one-week overlap. During the overlap, entries are logged through the skill only. Verify that a real session logged through Telegram lands in `Metrics/events/<month>/relay.jsonl` and appears on the Mac after a pull.
- [x] 6.4 At the end of the overlap, export from Wetware again with the same query and run `exo import wetware` on the Mac after a pull, dry run first. Verify that only rows added since the first export are appended, and that none of them repeats an entry already logged through the skill.
- [x] 6.5 **(host)** After the overlap, remove the Wetware MCP from Relay's configuration. Verify that Relay answers "how much boxing this week?" from `exo status`.
- [x] 6.6 **(user)** Pause the Wetware deployment and remove its claude.ai connector. Verify that Wetware no longer receives requests.  [completion:: 2026-11-24]

## 7. Integration check

- [x] 7.1 For three days, Relay logs through Telegram and Claude Code logs on the Mac. Verify zero git conflicts, `exo check` clean on both clones, no refused pull in `~/.local/state/kb-sync.log`, and matching `exo status` output on both machines after a sync.

## Workflow follow-up

- Archive the change with `/opsx:archive` once the integration check passes.
- Start `add-metrics-dashboards`, which builds on the event files, views and CLI from this change.
