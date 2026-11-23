# exoglia

`exo` is the single write and query path for the metrics event log kept in an Obsidian vault
(`Metrics/`). Agents and scripts log, correct and query through `exo`; nothing else writes
`Metrics/events/` or `Metrics/registry/`.

This README is the normative reference for the on-disk format and the command-line contract.
The behavioural requirements live in the vault's OpenSpec change `add-metrics-event-log`
(`openspec/changes/add-metrics-event-log/` in the vault: `design.md` and `specs/*/spec.md`).
When the two disagree, the OpenSpec specs win and this file gets fixed.

## Repository layout

```
packages/core/     @exoglia/core: format, reader, resolver, registry, sql.js views.
                   Pure TypeScript. No fs, no git, no process, no Bun or Node APIs, because the
                   Obsidian plugin (iOS web view) reuses it. Inputs are strings and bytes.
packages/cli/      @exoglia/cli: the `exo` program. Bun-only: files, git, lock, arguments.
skills/metrics/    The agent skill (SKILL.md) released into the vault and into Hive.
scripts/           Release and maintenance scripts.
fixtures/          A small sample vault used by tests and by the examples below.
```

Development: `bun install`, `bun test`, `bun run typecheck`. Run the CLI from source with
`bun packages/cli/src/main.ts <command>`. In a vault it runs as `bun Metrics/tools/exo.js <command>`.

## Vault layout

```
Metrics/
  AGENTS.md                       rules for agents
  <metric>.md                     one note per metric, e.g. sport.boxing.md  (user-owned)
  events/YYYY-MM/<writer>.jsonl   event log; YYYY-MM is the month the line was APPENDED
  registry/<writer>.jsonl         entities, learned aliases, creation records
  tools/exo.js                    released single-file bundle of this CLI
```

- A writer id matches `^[a-z0-9][a-z0-9-]{0,31}$` (`relay`, `mac`, `import-wetware`). It comes
  from `git config --local exo.writer`. A writer appends only to its own files.
- Files are UTF-8 JSON Lines: one JSON object per line, no blank lines, final newline.
- Lines are never edited or removed. Corrections and deletions are new records.
- `.gitkeep` files are allowed in `events/` and `registry/` and ignored by every reader.
- Only top-level `Metrics/*.md` files are considered metric notes; subfolders are ignored.

## Records

All instants are UTC in the fixed form `YYYY-MM-DDTHH:MM:SS.sssZ` (what `Date#toISOString` prints),
so string order equals time order. Readers accept any ISO-8601 instant with `Z` or an offset and
normalise it; the tool always writes the fixed form. Ids are ULIDs (26 characters, Crockford
base32, upper case), minted by the tool and monotonic within a process.

### Event files (`Metrics/events/…`)

| kind | required | optional |
|---|---|---|
| `event` | `id` `ts` `recorded_at` `tz` `date` `metric` `attrs` `src` | `value` `session` `capture` `dedupe_key` |
| `capture` | `id` `recorded_at` `src` `text` | `dedupe_key` |
| `supersede` | `id` `recorded_at` `src` `target` `event` | `capture` |
| `delete` | `id` `recorded_at` `src` `target` | `capture` |

- `ts`: when it happened. `recorded_at`: when it was logged.
- `tz`: IANA zone. `date`: the local calendar day of `ts` in `tz` (`YYYY-MM-DD`), always computed
  by the tool. Invariant: `date == localDate(ts, tz)`. All bucketing uses `date`.
- `metric`: a declared metric id. `value`: the primary quantity in the metric's unit (number).
- `attrs`: JSON object, free-form. `src`: the writer id of the file the line is in.
- `session`: groups the sets of one gym day (see "Sessions and set index").
- `capture`: id of the capture record holding the user's text for this action.
- `supersede.target` is the id of the ORIGINAL event; `supersede.event` is the full corrected event
  and keeps that same `id`. `delete.target` is an event id.

```jsonl
{"kind":"capture","id":"01KAM8X0000000000000000000","recorded_at":"2026-11-19T16:50:02.000Z","src":"relay","text":"dumbbell press 16x56, 8x68; boxing yesterday 90 min","dedupe_key":"tg:42:1001"}
{"kind":"event","id":"01KAM8X0000000000000000001","ts":"2026-11-19T16:42:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-19","metric":"gym.set","attrs":{"exercise":"dumbbell bench press","set_index":1,"reps":16,"kg":56},"src":"relay","session":"01KAM8X0000000000000000009","capture":"01KAM8X0000000000000000000","dedupe_key":"tg:42:1001:1"}
{"kind":"event","id":"01KAM8X0000000000000000003","ts":"2026-11-18T10:00:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-18","metric":"sport.boxing","value":90,"attrs":{},"src":"relay","capture":"01KAM8X0000000000000000000","dedupe_key":"tg:42:1001:3"}
```

### Resolved view

Queries never see raw lines. The resolver:

1. Collects `event` records by `id` (a duplicate id keeps the first seen and is reported).
2. Applies `supersede`: for each target the supersede with the greatest `id` wins.
3. Applies `delete`: a deleted event is dropped for good, whatever supersedes exist.
4. Ignores supersede and delete records whose target is unknown (reported as warnings).
5. Orders by `ts`, then `id`. File names and line positions never matter.

### Sessions and set index

For metrics of value type `set`, the tool assigns:

- `session`: the session id of an existing resolved event with the same `metric` and `date` (the
  most recent one), otherwise a new ULID. All sets of one local day share one session.
- `attrs.set_index` when the batch does not give it: 1 + the number of resolved events with the
  same `metric`, `date` and entity, counting earlier events of the same batch.

### Registry files (`Metrics/registry/…`)

| kind | required | optional |
|---|---|---|
| `entity` | `id` `recorded_at` `src` `metric` `entity_kind` `name` `tags` `aliases` | `capture` |
| `alias` | `id` `recorded_at` `src` `alias` `metric` | `entity_kind` `name` `capture` |
| `alias-removed` | `id` `recorded_at` `src` `alias` `metric` | `entity_kind` `name` `capture` |
| `created` | `id` `recorded_at` `src` `what` `metric` `proposal` `capture` | `entity_kind` `name` |

- An entity is a thing logged repeatedly under one metric: an exercise under `gym.set`, a book
  under `habit.read`, a food item under `food.meal`. `entity_kind` is the attribute key that holds
  it in `attrs` (`exercise`, `book`, `item`); `name` is the canonical name.
- Canonical entity names are stored NFC, lower case, single spaces (`dumbbell bench press`,
  `cable pull vertical`).
- `alias` with `entity_kind` + `name` targets that entity; without them it targets the metric.
- `created.what` is `metric` or `entity`. `proposal` is the confirmed proposal id.
- Merge rule: entity declarations merge by (`metric`, `entity_kind`, folded `name`); the record with
  the greatest `id` wins. Learned aliases are added to the winner; an `alias-removed` with a greater
  `id` than the matching `alias` removes it.
- Conflicts are reported, never fatal: an alias that resolves to two different targets, and the
  same entity or metric declared by different writers with different tags, units or kinds.

## Metric notes

`Metrics/<metric>.md`, owned by the user. The properties are the only definition of a metric.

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
agg: sum               # sum | count | max | avg | last
aliases: [boxing, boxing]
goal_week: 210         # optional
goal_month: 900        # optional
entity: exercise       # optional: the attrs key that names an entity (gym.set → exercise)
---
```

- A note is a metric note when `type: metric` and `metric:` are present. The file name should be
  `<metric>.md`.
- Metric ids match `^[a-z][a-z0-9]*(\.[a-z0-9][a-z0-9_-]*)+$`.
- Tools never edit an existing note. `exo confirm` may create a new note for a new metric.

| value_type | unit | `value` | accepted input units | allowed range |
|---|---|---|---|---|
| `duration` | `min` | required | `min` `h` `s` (also `хв` `год` `с`) | 0 < v ≤ 1440 |
| `mass` | `kg` | required | `kg` `g` `lb` (also `кг` `г`) | 0 < v ≤ 500 |
| `energy` | `kcal` | required | `kcal` `kj` (also `ккал`) | 0 ≤ v ≤ 20000 |
| `count` | free | required, integer | none, or the metric's unit | 0 ≤ v ≤ 100000 |
| `number` | free | required | none, or the metric's unit | finite |
| `boolean` | free | optional, defaults to 1 | none | 0 or 1 |
| `set` | free (e.g. `sets`) | must be absent | — | see below |

For `duration`, `mass` and `energy` the note's `unit` must be the canonical one shown. For the other
types `unit` is a free label (or absent) used only for display.

`set` attributes: `reps` integer 1..1000 (required); `kg` number 0 < kg ≤ 500, or null/absent for
bodyweight; `lb` is accepted on input and converted to `kg`; `set_index` integer ≥ 1 (assigned when
absent); optional `rpe` 1..10, `set_type` string, `height_cm` 0 < v ≤ 500, `distance_km`
0 < v ≤ 1000. Converted numbers are rounded to at most 3 decimals. An out-of-range value rejects
the whole batch and the error names the event, the field and the allowed range.

## Name resolution

Deterministic, never done by a language model.

- `fold(s)`: NFC, lower case, diacritics stripped from Latin letters only (Cyrillic `й`, `ї`, `ё`
  are kept), typographic apostrophes and dashes normalised, whitespace collapsed and trimmed.
- Scope for a metric name: every metric id, `title` and alias (from notes and learned aliases).
  Scope for an entity name under a metric: every entity `name` and alias of that metric.
- **exact**: the folded name equals a folded candidate. Resolves at once.
- **close**: best score ≥ 0.8, where score = max(1 − levenshtein/maxLength, token Jaccard) on folded
  strings. Returns a question naming the best candidate (ties: canonical name order).
- **none**: returns a creation proposal with a suggested declaration.

## Commands

Global: `--vault <path>` (default: the git top level of the current directory), `--json`,
`--help`, `--version`. Exit codes: `0` done (including "pending" and "duplicate"), `1` invalid
input or failed check, `2` environment problem (no writer id, not a vault, lock timeout).
With `--json` every command prints one JSON object with a `status` field.

### `exo log [--dry-run] [--no-sync]`

Reads one JSON batch on stdin:

```json
{
  "text": "dumbbell press 16x56, 8x68; boxing yesterday 90 min",
  "dedupe": "tg:42:1001",
  "tz": "Europe/Kyiv",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 16, "kg": 56}},
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 8, "kg": 68}},
    {"name": "boxing", "value": 90, "unit": "min", "at": "2026-11-18"}
  ]
}
```

- `text` (required): the user's message, verbatim. `events` (required, non-empty).
- `dedupe` (optional): the capture gets `dedupe_key = <dedupe>`, event *i* (1-based) gets
  `<dedupe>:<i>`. An event whose key already exists anywhere in the log is not appended again; when
  every event is a duplicate the result is `duplicate` and nothing is written.
- `tz` (optional): defaults to `git config exo.tz`, then the system zone.
- Per event: `metric` (a metric id) or `name` (free-form, resolved); `value`, `unit`; `attrs`;
  `at`: an instant with `Z`/offset, a local `YYYY-MM-DDTHH:MM[:SS]` in `tz`, or a date
  `YYYY-MM-DD` (taken as 12:00 local); omitted means now.
- Optional hints per event: `same_as` (string: "the unresolved name in this event means this
  existing metric or entity", turns it into a question instead of a creation) and `suggest`
  (object: the declaration to propose if something must be created, e.g.
  `{"metric":"sport.sparring","title":"Sparring","value_type":"duration","unit":"min","agg":"sum"}`
  for a metric or `{"tags":["chest","push"]}` for an entity).
- If the metric declares `entity`, the value of that attribute is resolved like a name and replaced
  by the canonical entity name. Events without that attribute are stored as they are.

Outcomes:

| status | meaning | written |
|---|---|---|
| `logged` | everything resolved and valid | capture + all events in ONE append, then commit and sync |
| `dry_run` | `--dry-run`: every check ran | nothing |
| `pending` | a close match or something new needs the user's yes | nothing in the vault; the batch is parked under `<git-dir>/exo/pending/<proposal-id>.json` for 24 h |
| `duplicate` | all events already logged | nothing |
| `error` | invalid batch | nothing |

Text output of a successful log (agents relay it as is):

```
Logged 3 events · capture 01KAM8X0000000000000000000
gym.set · 2026-11-19
  dumbbell bench press: 16×56 kg, 8×68 kg
sport.boxing · 2026-11-18
  90 min
Undo: exo undo 01KAM8X0000000000000000000
Synced.
```

Bodyweight sets print as `10×BW`. The last line is `Synced.` or
`Stored locally; push pending (<reason>).`

Text output when confirmation is needed:

```
Nothing logged yet. Confirmation needed (proposal 01KAN0A0000000000000000000, valid 24 h):
1. "bech press" → did you mean "bench press"? (gym.set exercise)
2. Create metric sport.sparring: duration in min, sum, alias "sparring"
Ask the user once. If they agree: exo confirm 01KAN0A0000000000000000000
Otherwise resend the batch with corrections.
```

### `exo confirm <proposal-id> [--no-sync]`

Applies a parked batch: re-validates it, writes new metric notes, appends registry records
(`entity`, `alias`, `created`), then the capture and events, in one locked section and one commit.
A confirmed close match or `same_as` appends an `alias` record naming the capture. An unknown or
expired proposal id is rejected and nothing is written. Nothing else can create a metric or entity.

### `exo undo <capture-id|last> [--text "<user message>"] [--no-sync]`

Appends a `delete` record for every live event of that capture, and an `alias-removed` record for
every alias learned by it. `last` is this writer's most recent capture that still has live events.
Prints what was removed. With `--text`, a capture record for the undo request is appended and
referenced.

### `exo fix <event-id> key=value… [--text "<user message>"] [--no-sync]`

Appends one `supersede` record carrying the full corrected event. Keys `value`, `unit`, `at` and
`metric` change those fields; any other key changes `attrs.<key>` (`kg=90`, `reps=8`; `key=null`
stores null; `key=` removes the attribute). The corrected event is validated like a new one and its
`date` is recomputed.

### `exo query "<sql>" [--json] [--limit N]`

Read-only SQLite over five views. Exactly one statement, which must be `SELECT` or `WITH … SELECT`;
anything that writes, attaches or changes settings is rejected. Default row limit 1000; a truncated
result says so. Output is a markdown table, or a JSON array of objects with `--json`.

| view | columns |
|---|---|
| `events` | `id` `ts` `recorded_at` `tz` `date` `day` `week` `month` `metric` `value` `attrs` `src` `session` `capture` `dedupe_key` |
| `captures` | `id` `recorded_at` `src` `text` `dedupe_key` |
| `metrics` | `metric` `title` `value_type` `unit` `agg` `entity` `aliases` `tags` `goal_week` `goal_month` `path` |
| `entities` | `metric` `kind` `name` `tags` `aliases` `src` `recorded_at` |
| `goals` | `metric` `period` `target` `agg` `unit` |

`events` is the resolved view. `day` equals `date`; `week` is `strftime('%G-W%V', date)`
(`2026-W48`); `month` is `substr(date, 1, 7)`; `value` is REAL. `attrs`, `aliases` and `tags` are
JSON text (`attrs->>'$.kg'`). The engine is sql.js (SQLite 3.54); anything below 3.46 is refused.

```sh
exo query "select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week order by week"
```

### `exo status [--period week|month] [--json]`

Progress against every goal of the period (default `week`), for the current local day:

```
Week 2026-W48 (Nov 23-29)
sport.boxing       90 / 210 min   120 left
sport.basketball    0 /  90 min    90 left
```

The current value uses the metric's `agg` over the period's events. A reached goal prints `done`.
Goals are listed largest target first, then by metric id. "Today" is the current local day in the
clone's default zone (`exo.tz`, else the system zone).

### `exo check [--staged] [--strict]`

Validates event and registry files: every line parses, files end with a newline, no blank lines,
no conflict markers, record kinds are known, required fields are present, `src` matches the file's
writer, `date` matches `ts` and `tz`, metrics are declared, file names are valid writer ids, and no
iCloud conflict copies (`mac 2.jsonl`: under `Metrics/`, any file name containing a space) or
`.icloud` placeholders exist under `Metrics/`. Every problem names the file and line. Registry
conflicts and dangling targets are warnings; `--strict` turns warnings into failures. `--staged`
validates the staged content of staged files only (read from the index, not the working tree).
`check` takes no lock and never writes.

### `exo hooks install [--force]`

Writes a `pre-commit` hook into the clone's hooks directory (`git rev-parse --git-path hooks`).
The hook runs `exo check --staged` only when files under `Metrics/events/` or `Metrics/registry/`
are staged; every other commit, including edits to metric notes, passes untouched and needs no bun.
It finds bun on `PATH`, then in `~/.bun/bin`, `/opt/homebrew/bin`, `/usr/local/bin` (commits made
from Obsidian do not inherit the shell's `PATH`), and blocks with an install hint when such files
are staged and bun or `Metrics/tools/exo.js` is missing. An existing hook that exo did not write is
left alone unless `--force`.

### `exo metrics [--json]` and `exo entities [--metric <id>] [--json]`

List the registry: metrics with unit, aggregation, aliases and goals; entities with kind, tags and
aliases.

### `exo import wetware <export.json> [--dry-run] [--no-sync]`

Imports a Wetware export (the JSON produced by `scripts/wetware-export.sql`) under writer
`import-wetware`: it writes `Metrics/events/<month of the run>/import-wetware.jsonl` and
`Metrics/registry/import-wetware.jsonl` with `src: "import-wetware"`, whatever `exo.writer` is.
Every event carries the dedupe key `wetware:<table>:<id>`, so a second run appends nothing.

| Wetware | Becomes |
|---|---|
| `exercises`, modality `reps` | `entity` records under `gym.set` (`entity_kind: exercise`), canonical name = `name_key`, with tags. Skipped when an identical declaration already exists |
| `exercises`, modality `timed`, with entries | a metric: the exercise name resolved against metric ids, titles and aliases (`boxing` → `sport.boxing`). When nothing resolves, a new note `sport.<slug>` (duration, min, sum, alias = the name). A non-ASCII name needs `--map "<name>=<metric id>"` |
| reps entries | `gym.set` events: `attrs.exercise`, `reps`, `kg` (omitted when null), `height_cm` when present, `set_index` by id order within (date, exercise), one `session` per date |
| timed entries | events of the mapped metric: `value` = `duration_min`, `attrs.distance_km` when present |
| `goals` of kind `maintain` / `total_duration_min` on a timed exercise | compared with the note's `goal_week`; a mismatch is reported, an existing note is never edited; a note created by the import gets the goal |
| other goals | listed in the summary as not imported |
| `body_weight_entries` | `body.weight` events, `value` = `weight_kg` |
| `diary_entries` | `food.meal` events: `value` = `kcal`; `attrs`: `description`, `meal` (the label, when present), `quantity_g` (when present), `protein_g`, `fat_g`, `carbs_g`, `source_type` |

Time fields. Wetware pinned `entry_date` to the UTC day, so imported events carry `tz: "UTC"` and
`date` = `entry_date`, which keeps the invariant `date == localDate(ts, tz)` true for every row.
`ts` = `created_at` when its UTC date equals `entry_date`, otherwise 12:00 Europe/Kyiv on
`entry_date`. `recorded_at` = `created_at`. Body weights use their `recorded_at` for both.

Ids are minted in Wetware id order, so events that share a `ts` keep their original order. One
`capture` record describes the run (`text`: the export's file name, export time and row counts) and
every imported event references it, so `exo undo <capture>` can take a whole import back. A run that
appends nothing writes no capture. `--dry-run` prints the counts per metric, the entities and notes
it would create, the goal comparison and everything it would skip, and writes nothing.

## Locking and sync

One lock per clone, shared with the vault's `sync.sh` (which is the reference implementation of
this protocol in bash; keep the two identical):

- Directory `<git-dir>/exo.lock.d` (`git rev-parse --absolute-git-dir`; on the Mac the git dir is
  outside the working tree), created with a plain atomic `mkdir`. Right after, the owner writes
  `<lock>/owner` with one line: `<pid> <epoch-seconds-when-acquired> <name>` (`exo` or `sync.sh`).
- Release: remove `owner`, then `rmdir`; only by the owner (the owner line must still be its own).
- A lock is stale only when its age is at least 600 s AND its owner pid is not running
  (`kill -0`). An owner pid equal to the waiter's own pid counts as not running (recycled pid).
  With no readable owner file the owner counts as not running and the age is the lock directory's
  mtime, with a floor of 60 s so a lock is never broken between its `mkdir` and its owner write.
- Breaking a stale lock: rename it to `<lock>.stale.<pid>` (atomic; if that fails, retry
  acquiring), re-read the owner line; if it is not the stale owner seen before, rename it back
  (only when `<lock>` does not exist) and retry; otherwise delete it and retry acquiring.
- `exo` waits up to `EXO_LOCK_TIMEOUT` seconds (default 60, polling every 100 to 250 ms), then
  exits 2 naming the holder. `sync.sh` waits up to 300 s and exits 75.

Under the lock a write does, in order: repair a missing final newline; append the whole batch with
ONE `O_APPEND` write; `git add` + `git commit --only -m "metrics: …" -- <its files>`; fetch;
`git rebase` when the tracked tree is clean, else `git merge --no-edit`; push, retrying up to three
times when the remote moved. Never `--autostash`, never `stash`. On a conflict it aborts the rebase
or merge, keeps its commit local and reports. No upstream, no network or `--no-sync` /
`EXO_NO_SYNC=1` means "commit only".

One case needs plumbing. `git merge` refuses every real merge while the index holds staged changes,
even for unrelated paths. When that happens exo merges without touching the user's index or files:
`git merge-tree --write-tree` computes the result (a conflict changes nothing), `git commit-tree`
records the merge commit, `git read-tree -m -u` moves index and work tree with checkout semantics
(local edits to paths the merge does not touch are kept; overlapping ones make it refuse before
changing anything), and `git update-ref` moves the branch. This needs git 2.38 or later; on an
older git the commit simply stays local.

Outcomes are reported as one line: `Synced.`, `Nothing to commit.`, or
`Stored locally; push pending (<reason>).` with reason one of `no-sync`, `no-upstream`, `offline`,
`conflict`, `dirty-overlap`, `push-rejected`, `commit-rejected`, `operation-in-progress`,
`integrate-failed`.

## Environment

| setting | meaning |
|---|---|
| `git config --local exo.writer` | writer id of this clone; required for every write |
| `git config --local exo.tz` | default IANA zone for this clone (optional) |
| `EXO_NOW` | ISO instant used instead of the clock (tests and examples) |
| `EXO_NO_SYNC=1` | commit but do not fetch, integrate or push |
| `EXO_LOCK_TIMEOUT` | seconds to wait for the lock (default 60) |
| `EXO_LOCK_STALE_SECONDS` | stale age threshold (default 600) |
