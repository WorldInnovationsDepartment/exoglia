# Commands

<sub>[Docs](README.md) · [Development](development.md) · [Obsidian plugin](plugin.md) · [Data format](format.md) · [Commands](commands.md) · [Plan](plan.md) · [Operations](operations.md)</sub>

```
exo [--vault <path>] [--json] <command> [args]
```

| global option | meaning |
|---|---|
| `--vault <path>` | the vault root. Default: the git top level of the current directory. It must be inside a git work tree |
| `--json` | one JSON object on stdout with a `status` field, for every command and every error |
| `--help`, `-h` | without a command, the global usage; after a command, that command's usage (exit 0, nothing else is done) |
| `--version` | `exo <version>` |

Global options are recognised anywhere before a literal `--`. Exit codes: `0` done (including
"unresolved", "pending", "duplicate" and a reading command that found warnings), `1` invalid input, invalid
arguments or a failed check, `2` environment problem (no or invalid writer id, not a vault or not a
git work tree, bad `EXO_NOW`, lock timeout, git unusable, a repository state that a write refuses) and any internal error.

Errors that are not part of a command's own result are printed by the dispatcher. Text mode: one
line `exo: <message>` on stderr. With `--json`, one object on stdout:

```json
{"status":"error","error":"usage"|"environment"|"internal","message":"…","code":"…","details":{}}
```

`error` is `usage` for exit 1, `environment` for exit 2 and `internal` for a bug (exit 2, the
message holds the stack). `code` (a short kebab-case name such as `no-writer`, `not-a-vault`,
`lock-timeout`, `unknown-proposal`, `invalid-import`) and `details` appear when there is one.
The commands that have a result of their own for invalid input (`log`, `fix`, `query`, `check`)
print it as described below instead.

```sh example
exo --json --vault /nonexistent status # exit 2
```

```text
{"status":"error","error":"environment","message":"--vault /nonexistent: not a directory","code":"not-a-vault"}
```

Writing commands (`log`, `confirm`, `undo`, `fix`, `alias`, `entity`, `import`) need a writer id (except `import`),
take the clone's lock, and finish with commit and sync (see [Locking and sync](operations.md#locking-and-sync));
their JSON results carry `"sync":{"pushed":bool,"reason":null|"<reason>","detail":"…"}`. Commit
messages are `metrics: log 2 gym.set, 1 sport.boxing (capture <id>)`,
`metrics: confirm <proposal>, log … (capture <id>)`, `metrics: undo <capture> (N events)`,
`metrics: delete N events`, `metrics: fix <event>`, `metrics: alias "<alias>" = "<name>"`,
`metrics: withdraw alias "<alias>" of <metric>`, `metrics: merge "<from>" into "<into>" (<metric>)`,
`metrics: unmerge …`, `metrics: rename "<old>" to "<new>" (<metric>)`, `metrics: redeclare "<name>" (<metric>)`, `metrics: import wetware (16 events, 2 entities, 1 new metric)` and, for a
write that had nothing new to write, `metrics: commit records left uncommitted by an earlier write`. A
writing command run in a clone without a writer id exits 2 (`exo log` before it reads stdin):

```sh example writes
git -C /tmp/exo-demo config --local --unset exo.writer
exo --vault /tmp/exo-demo log < /dev/null 2>&1 # exit 2
```

```text
exo: No writer id configured for this clone; refusing to write. Set it once per clone with: git config --local exo.writer <id>  (lower case letters, digits and '-', 1-32 characters, e.g. mac or relay)
```

**Refused before writing.** Right after taking the lock, `log` (not `--dry-run`), `confirm`, `undo`,
`fix`, `alias`, `entity` and `import` (not `--dry-run`) check the repository and exit 2, writing nothing, when

| code | the problem |
|---|---|
| `vault-not-toplevel` | the vault root is not the top level of its git repository (`exo: the vault /tmp/outer/vault is not the top level of its git repository (/tmp/outer); refusing to write a second Metrics/ tree there. Nothing written. Run exo from the repository's top level, or pass --vault /tmp/outer`) |
| `detached-head` | `HEAD` is not on a branch |
| `operation-in-progress` | a rebase, merge, cherry-pick or revert is under way |
| `unmerged-index` | the index has unmerged entries |

Reading commands are unaffected, and work with `--vault` below the top level. Every command also
exits 2 with `not-a-vault` when `<vault>/Metrics` does not exist (an empty `Metrics/` is a valid
vault):
`exo: /tmp/nm has no Metrics/ folder, so it is not an exo vault (check the --vault path /tmp/nm). Run exo inside the vault or pass --vault <vault root>; in a new vault, create the folder first (mkdir Metrics)`.
A new metric note whose path `.gitignore` ignores is refused at `exo confirm` (`note-ignored`:
`exo: the metric note Metrics/sport.sparring.md is ignored by git (pattern "Metrics/sport.sparring.md" in .gitignore:1), so exo could never commit it. Nothing written. Change that rule, or add the line "!Metrics/sport.sparring.md" after it, then run the command again`),
and a file-system error during a write is one line with exit 2 and `write-failed`
(`exo: could not write Metrics/events/2026-11/demo.jsonl (EACCES: permission denied, open '…'). Nothing was committed; fix the cause and run the command again`).

```sh example writes
git -C /tmp/exo-demo checkout --detach
echo '{"text": "weight 82", "events": [{"name": "weight", "value": 82}]}' | exo --vault /tmp/exo-demo log 2>&1 # exit 2
```

```text
exo: HEAD is detached (not on a branch); a commit made now would be lost from the branch. Nothing written. Check out the branch first, e.g. git switch main, then run exo again
```

**Commits.** A write appends first and commits second. If another git process holds `index.lock`,
exo waits for it with backoff (`EXO_INDEX_LOCK_TIMEOUT` seconds, default 10). If the commit fails
for good (a pre-commit hook rejects it, or the lock stays), exo unstages exactly its own paths, the
lines stay on disk, and the outcome is `commit-rejected`: stdout and the exit code are those of a
success, with `Stored locally; push pending (commit-rejected).` as the last line, and stderr gets

```
exo: warning: the records are stored in the vault but NOT committed; they will go into a later commit.
git commit failed (pre-commit hook?): <the hook's output>
```

Every commit also takes along log files that an earlier interrupted or rejected write left
uncommitted, but only clean leftovers: a file under `Metrics/events/` or `Metrics/registry/` that is
untracked, or a pure append to the committed version, with every added line valid (the checks the
hook applies). This holds for a write with nothing new to write too (a duplicate `exo log`, an
already applied `exo confirm`, an `exo import` with nothing to import). Any other dirty log file (a
changed committed line, an invalid uncommitted line, in any writer's file) is left exactly as it is,
not staged, and reported on stderr once per file and write; it does not block the commit of exo's own
records:

```
exo: warning: Metrics/events/2026-11/mac.jsonl was not committed and is left as it is (not staged): an uncommitted line is not valid (invalid-json at line 33). Look at it with git diff -- Metrics/events/2026-11/mac.jsonl; a changed committed line is restored with git checkout -- Metrics/events/2026-11/mac.jsonl; an invalid uncommitted line is removed by hand (docs/operations.md "When something goes wrong").
```

The one case that still ends in `commit-rejected` is an invalid uncommitted line in the very file the
current write appends to. An untracked metric note is committed with the records only when its file
name is exactly `<metric id>.md` for a metric the records reference and no tracked note already
defines that metric; a tracked note with uncommitted edits never is.

### `exo log [--dry-run] [--no-sync]`

Reads one JSON batch on stdin: The user's message and the events extracted from it.

```json
{
  "text": "dumbbell press 16x56, 8x68; boxing yesterday 90 min",
  "dedupe": "tg:42:1001",
  "tz": "Europe/Kyiv",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 16, "kg": 56}},
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 8, "kg": 68}},
    {"name": "boxing", "value": 90, "unit": "min", "at": "2026-11-22"}
  ]
}
```

| batch field | |
|---|---|
| `text` | required, non-empty: The user's message, verbatim |
| `events` | required, non-empty array |
| `dedupe` | optional: the capture gets `dedupe_key = <dedupe>`, event *i* (1-based, position in this batch) gets `<dedupe>:<i>` |
| `tz` | optional IANA zone for the events; default `git config exo.tz`, then the system zone. A name that differs from the zone database's only by case is stored with its capitalisation (`europe/kyiv` becomes `Europe/Kyiv`); one zone name is never replaced by another |

| event field | |
|---|---|
| `metric` | a metric id. Exactly one of `metric` and `name` is required. A declared id is used as is. Any other value is resolved like a `name` (exact id, title or alias; a close match such as `sport.boxin` is returned as unresolved, `sport.boxing` first among the candidates); if nothing is close it is a proposal for a new metric when it is a valid id |
| `name` | a free-form name, resolved against metric ids, titles and aliases |
| `value`, `unit` | the quantity and its unit. A value without a unit is taken in the metric's own unit |
| `attrs` | object. For a metric that declares `entity`, the value of that attribute is resolved like a name and replaced by the canonical entity name (merges followed); events without that attribute are stored as they are |
| `at` | an instant with `Z`/offset, a local `YYYY-MM-DDTHH:MM[:SS]` in `tz`, or a date `YYYY-MM-DD` (12:00 local). Omitted: the time of the `exo log` call (`EXO_NOW` or the clock). It must lie between 2000-01-01 and two days after now (`at-out-of-range`) |
| `same_as` | string: "the unresolved name in this event (the metric name, else the entity) means this existing metric or entity". Applied in the same write as the events: an `alias` record is appended and the name resolves exactly from then on. A `same_as` that names nothing existing is an error listing the closest entities (`unknown-same-as`); one that contradicts what the name already means is `same-as-mismatch`. A hint applies to every event of the batch that uses the same name |
| `create` | boolean. With `true`, a name in this event that does not resolve exactly is new. A new **entity** is created in the same write: an `entity` record (canonical name `suggest.name` or the name as written, `description`, `facets`, `tags` from `suggest`, the name as written as its alias) and a `created` record that names the capture. A new **metric** is proposed and confirmed with `exo confirm`. Nothing changes for a name that resolves exactly. A name that only looks like an existing one is refused (`look-alike-name`), and so is a `suggest.name` that already names an entity (`name-taken`). `create` together with `same_as` is an error (`create-and-same-as`) |
| `suggest` | object: the declaration of something new. For a metric: `metric`, `title`, `value_type`, `unit`, `agg`, `entity` (strings), `aliases` (list of strings). For an entity (with `create`): `name` (the canonical name), `description`, `facets` (object of facet name to one text value; only facets the metric note lists), `tags`, `aliases`. Without `suggest.metric` the id of a new metric is `misc.<slug of the name>`, so a name with no Latin letters or digits needs one. Value type and unit are inferred from the event's unit (`min` gives duration/min; no unit and no value gives a boolean). `suggest.name`, `description` or `facets` without `create` is an error (`suggest-without-create`) |

The batch is checked strictly: an unknown field, at the top level, in an event or in `suggest`, is an
error. `null` counts as absent for `dedupe`, `tz`, `metric`, `name`, `value`, `unit`, `at`, `same_as`,
`create` and `suggest`; `attrs` must be an object when present. Standard input must be valid UTF-8 (`invalid-utf8`); a name with no letter or digit is `bad-name`.
Every problem of the batch is collected and listed together, with the event number (1-based) and the field.

Outcomes, in this order of precedence: any error gives `error`; otherwise a name without an exact
match and without a hint gives `unresolved`; otherwise a new metric gives `pending`; otherwise a
batch whose events are all already in the log gives `duplicate`; otherwise `logged`.

| status | exit | written |
|---|---|---|
| `logged` | 0 | capture + all events in ONE append to the writer's event file, and the registry records the hints teach (aliases, new entities) in the same write, then commit and sync |
| `dry_run` | 0 | `--dry-run` of a batch that would be logged. Nothing |
| `unresolved` | 0 | nothing, and nothing is parked. Every name without an exact match and without a hint, once, with its candidates. The agent decides and sends the same batch again with a hint on its events; the user is not asked |
| `pending` | 0 | nothing in the vault. A new metric needs the user's yes. The batch is parked under `<git-dir>/exo/pending/<proposal-id>.json` for 24 h. With `--dry-run` nothing is parked and no proposal id exists |
| `duplicate` | 0 | nothing |
| `error` | 1 | nothing |

A dry run does every check, including the ones that need the vault, and prints what it would store.
`exo log` writes registry records only for what the batch's hints teach, in the same write as the
events (if the events cannot be appended, the registry lines of the write are taken back). It never
writes a metric note: only `exo confirm` creates a metric.

```sh example writes
exo --vault /tmp/exo-demo log --dry-run <<'EOF'
{
  "text": "dumbbell press 16x56, 8x68; boxing yesterday 90 min",
  "tz": "Europe/Kyiv",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 16, "kg": 56}},
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 8, "kg": 68}},
    {"name": "boxing", "value": 90, "unit": "min", "at": "2026-11-22"}
  ]
}
EOF
```

```text
Dry run: nothing was stored.
Would log 3 events
gym.set · 2026-11-23
  dumbbell bench press: 16×56 kg, 8×68 kg
sport.boxing · 2026-11-22
  90 min
```

"dumbbell press" resolves exactly because the sample vault has learned it as an alias of
`dumbbell bench press`. Units are converted to the metric's unit and the range is checked: 1.5
hours of boxing is stored as 90 minutes, 180 lb as 81.647 kg, 1,000 kg is rejected.

**Logged.** Text output (agents relay it as is). Sets are grouped by metric and day in order of
first appearance, then by canonical entity name; bodyweight sets print as `10×BW`. After the groups
comes one line per thing the hints taught (`Learned: "<alias>" = "<name>" (<metric> <kind>)`,
`Learned: "<alias>" = <metric>`, `Created <kind> "<name>" under <metric> (<facets>); "<words>" now
means it`, `Forgot: …` for a learned alias an ambiguous name's hint withdrew). The last line is
`Synced.`, `Nothing to commit.` or `Stored locally; push pending (<reason>).`

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{
  "text": "dumbbell press 16x56, 8x68; boxing yesterday 90 min",
  "tz": "Europe/Kyiv",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 16, "kg": 56}},
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 8, "kg": 68}},
    {"name": "boxing", "value": 90, "unit": "min", "at": "2026-11-22"}
  ]
}
EOF
exo --vault /tmp/exo-demo undo last
```

```text normalized
Logged 3 events · capture <id>
gym.set · 2026-11-23
  dumbbell bench press: 16×56 kg, 8×68 kg
sport.boxing · 2026-11-22
  90 min
Undo: exo undo <id>
Stored locally; push pending (no-sync).
Removed 3 events of capture <id>
sport.boxing · 2026-11-22
  90 min
gym.set · 2026-11-23
  dumbbell bench press: 16×56 kg, 8×68 kg
Stored locally; push pending (no-sync).
```

With `--json`:

```json
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"sport.boxing","date":"2026-11-22","ts":"2026-11-22T10:00:00.000Z","value":90,"attrs":{}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 1 event · …","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
```

`learned` lists `{"alias","metric","entity_kind"?,"name"?,"events":[…]}` per alias the hints taught,
`created` lists `{"metric","entity_kind","name","description","facets","aliases","events":[…]}` per
new entity, `forgotten` lists `{"alias","metric","entity_kind"?,"name"?}` per withdrawn learned alias.
`dry_run` has the same shape with `"capture":null`, `"id":null` in every event and no `sync`.
`duplicate` is `{"status":"duplicate","message":"…"}`.

**Redelivery.** An event whose key already exists anywhere in the log is not appended again. When
every event is a duplicate the result is `duplicate` and nothing is written; when only some are, the
rest is logged and the summary says how many were skipped:

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "weight 82", "dedupe": "tg:42:3001", "events": [{"name": "weight", "value": 82}]}
EOF
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "weight 82", "dedupe": "tg:42:3001", "events": [{"name": "weight", "value": 82}]}
EOF
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "weight 82; boxing 30 min", "dedupe": "tg:42:3001", "events": [{"name": "weight", "value": 82}, {"name": "boxing", "value": 30, "unit": "min"}]}
EOF
```

```text normalized
Logged 1 event · capture <id>
body.weight · 2026-11-23
  82 kg
Undo: exo undo <id>
Stored locally; push pending (no-sync).
Already logged: the entry of this message (dedupe tg:42:3001) is in the log. Nothing written.
Logged 1 event · capture <id>
sport.boxing · 2026-11-23
  30 min
Skipped 1 event already logged.
Undo: exo undo <id>
Stored locally; push pending (no-sync).
```

**Unresolved.** An entity name (or metric name) without an exact match stops the whole batch:
nothing is logged or parked, and the answer lists every such name once, with its candidates. The
agent decides what each name means and sends the same batch again with a hint on its events;
The user is not asked:

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "pull-ups 10; dips 8", "events": [{"metric": "gym.set", "attrs": {"exercise": "pull-ups", "reps": 10}}, {"metric": "gym.set", "attrs": {"exercise": "dips", "reps": 8}}]}
EOF
exo --vault /tmp/exo-demo log <<'EOF'
{
  "text": "pull-ups 10; dips 8",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "pull-ups", "reps": 10}, "same_as": "pull-up"},
    {"metric": "gym.set", "attrs": {"exercise": "dips", "reps": 8}, "create": true,
     "suggest": {"name": "dip", "description": "push-up between parallel bars", "tags": ["chest", "push"]}}
  ]
}
EOF
```

```text normalized
Nothing logged: 2 names do not resolve. Decide what each means from the candidates and send the same batch again with a hint on its events; do not ask the user.
1. exercise "pull-ups" (gym.set, event 1): no exact match, similar names exist. Candidates:
   - "pull-up"
   - "cable pull vertical"
   - "dumbbell bench press"; also "dumbbell press"
2. exercise "dips" (gym.set, event 2): no exact or close match. Candidates:
   - "cable pull vertical"
   - "dumbbell bench press"; also "dumbbell press"
   - "pull-up"
Hint for an existing one: "same_as": "<candidate name or metric id>". For a new entity: "create": true, "suggest": {"name": "<English canonical name>", "description": "...", "facets": {...}}. For a new metric: "create": true (it is proposed for confirmation).
Logged 2 events · capture <id>
gym.set · 2026-11-23
  pull-up: 10×BW
  dip: 8×BW
Learned: "pull-ups" = "pull-up" (gym.set exercise)
Created exercise "dip" under gym.set; "dips" now means it
Undo: exo undo <id>
Stored locally; push pending (no-sync).
```

The `reason` of an unresolved name is `close` (similar names exist), `ambiguous` (it names more
than one target exactly) or `unknown`. With `--json` (the shape the agent reads):

```json
{"status":"unresolved","unresolved":[{"kind":"entity","events":[1],"name":"bech press","metric":"gym.set","entity_kind":"exercise","reason":"unknown","candidates":[{"name":"dumbbell bench press","kind":"exercise","description":null,"facets":{},"aliases":["dumbbell press"],"score":0.6,"matched":"dumbbell bench press"},{"name":"pull-up","kind":"exercise","description":null,"facets":{},"aliases":[]}]}],"message":"…"}
```

A metric name is `{"kind":"metric","events":[…],"name":"…","reason":"close"|"ambiguous","candidates":[{"metric","title","value_type","unit","aliases","score"?,"matched"?}]}`.
`score` and `matched` are present for the candidates ranked by similarity. With `--dry-run` the
object also has `"dry_run":true`.

**Pending.** Only a new metric asks the user: the batch is parked and the output lists the
proposals:

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{
  "text": "pull-up 10; sparring 40 min",
  "dedupe": "tg:42:3002",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}},
    {"name": "sparring", "value": 40, "unit": "min", "suggest": {"metric": "sport.sparring", "title": "Sparring"}}
  ]
}
EOF
```

```text normalized
Nothing logged yet. Confirmation needed (proposal <id>, valid 24 h):
1. Create metric sport.sparring: duration in min, sum, alias "sparring"
Ask the user once. If they agree: exo confirm <id>
If they say it is an existing metric, resend the batch with "same_as": "<metric id>" on its events.
```

JSON: `{"status":"pending","proposal":"<id>","expires_at":"<instant>","decisions":[…],"message":"…"}`;
each decision is `{"kind":"create_metric","events":[…],"name","metric","def","input","question"}`.
With `--dry-run` the text starts `Dry run: nothing was stored and nothing was parked.`, then
`Confirmation would be needed:`, and the JSON has `"proposal":null`, `"expires_at":null` and
`"dry_run":true`. Several events asking for the same metric are one question; two events that
want conflicting things (the same name mapped two ways) are an error (`conflicting-decision`,
`conflicting-hint`).

Sending the same message again with the same `dedupe` returns the unanswered proposal when the batch
and the questions are identical; sent corrected, it replaces the parked proposal (the old one is
deleted, a new id is returned). Without a `dedupe`, an identical batch is a new request: it gets a
fresh proposal id and the old proposal is removed (`exo confirm <old id>` is then an unknown
proposal), or, if its names now resolve, it is logged at the current time under a new capture.
`exo log` completes a parked proposal only when an `exo confirm` of it was under way and was
interrupted; it then does what `exo confirm` would do and prints the same output.

A name that two exercises share is unresolved with both as candidates. Here another clone has
declared the alias `press` for two exercises (the file is written by hand for the example); the
hint records the answer, and the next `press` resolves to `bench press` at once:

```sh example writes
cat >> /tmp/exo-demo/Metrics/registry/other.jsonl <<'EOF'
{"kind":"entity","id":"01M83XJ880AAAAAAAAAAAAAAA1","recorded_at":"2026-11-20T10:00:00.000Z","src":"other","metric":"gym.set","entity_kind":"exercise","name":"bench press","tags":["chest"],"aliases":["press"]}
{"kind":"entity","id":"01M83XJ880AAAAAAAAAAAAAAA2","recorded_at":"2026-11-20T10:00:00.000Z","src":"other","metric":"gym.set","entity_kind":"exercise","name":"overhead press","tags":["shoulders"],"aliases":["press"]}
EOF
exo --vault /tmp/exo-demo log 2>/dev/null <<'EOF' | head -4
{"text": "press 8x40", "events": [{"metric": "gym.set", "attrs": {"exercise": "press", "reps": 8, "kg": 40}}]}
EOF
exo --vault /tmp/exo-demo log 2>/dev/null <<'EOF' | head -4
{"text": "press 8x40", "events": [{"metric": "gym.set", "attrs": {"exercise": "press", "reps": 8, "kg": 40}, "same_as": "bench press"}]}
EOF
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "press 8x45", "events": [{"metric": "gym.set", "attrs": {"exercise": "press", "reps": 8, "kg": 45}}]}
EOF
```

```text normalized
Nothing logged: 1 name does not resolve. Decide what each means from the candidates and send the same batch again with a hint on its events; do not ask the user.
1. exercise "press" (gym.set, event 1): it names more than one. Candidates:
   - "bench press"; also "press"
   - "overhead press"; also "press"
Logged 1 event · capture <id>
gym.set · 2026-11-23
  bench press: 8×40 kg
Learned: "press" = "bench press" (gym.set exercise)
Logged 1 event · capture <id>
gym.set · 2026-11-23
  bench press: 8×45 kg
Undo: exo undo <id>
Stored locally; push pending (no-sync).
```

**Errors.** Every problem is listed at once, on stderr in text mode, exit 1, nothing written:

```sh example writes
exo --vault /tmp/exo-demo log 2>&1 <<'EOF' # exit 1
{
  "text": "boxing 2000 min; pull-ups -3",
  "colour": "blue",
  "events": [
    {"name": "boxing", "value": 2000, "unit": "min"},
    {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": -3}},
    {"metric": "gym.set", "name": "boxing", "extra": 1}
  ]
}
EOF
```

```text
Nothing logged: the batch has 5 problems.
- unknown batch field "colour" (allowed: text, dedupe, tz, events)
- event 1: value 2000 min is outside the allowed range 0 < min ≤ 1440 (metric sport.boxing)
- event 2: attrs.reps -3 is outside the allowed range 1..1000
- event 3: unknown field "extra" (allowed: metric, name, value, unit, attrs, at, same_as, create, suggest)
- event 3: give either "metric" or "name", not both
```

Other batch errors worth knowing: a name to create that only looks like an existing one
(`look-alike-name`: a Cyrillic letter in place of a Latin one, a hyphen instead of a space, trailing
punctuation), for example `"pull up"` with `"create": true` next to `pull-up`:

```
- event 1: cannot create exercise "pull up" under gym.set: "pull up" looks like the existing exercise "pull-up" but is not the same name; if it is the same thing, send "same_as": "pull-up"; if not, use a visibly different name
```

a word that mixes Latin letters with Cyrillic or Greek ones (`mixed-script-name`; words wholly in one
alphabet are fine in any combination): `event 1: cannot create exercise "rоw" under gym.set: the word "rоw" in "rоw" mixes Latin with Cyrillic or Greek letters (the letter "о" is Cyrillic); retype the word in one alphabet`;
a `suggest.name` that already names an entity (`name-taken`: `event 1: cannot create exercise "pull-up" under gym.set: the name already names the exercise "pull-up"; send "same_as" with it instead of "create"`);
and a `same_as` that contradicts what the name already means (`same-as-mismatch`); the message says
which learned alias gives the current meaning and how to withdraw it (`exo alias rm`, or
`exo undo <the capture that taught it>`).

With `--json` the object goes to stdout:
`{"status":"error","errors":[{"event":2,"field":"attrs.reps","code":"out-of-range","message":"…"}]}`
(`event` and `field` are `null` for a problem of the batch itself, such as `invalid-json`).

### `exo confirm <proposal-id> [--no-sync]`

Applies a parked batch: re-validates it against the vault as it is now, writes new metric notes,
appends registry records, then the capture and the events, in one locked section and one commit.
Nothing else can create a metric. It writes, in this order: the note `Metrics/<metric>.md` and a
`created` record (`what: metric`) for each new metric; then what the batch itself teaches, as
`exo log` would: an `entity` + `created` (`what: entity`) for each entity named under a new metric
(it has no other entity to mean) or marked `create`, and an `alias` for each `same_as`.

All of them, and the capture, carry the capture id of this confirmation, and every `created` record
carries the proposal id. A `same_as` for an ambiguous name also appends an `alias-removed` for every
learned alias of that name that points at another target. A file parked by an older version that
still holds questions about entities or aliases is rejected as stale; send the batch again.

The capture id is fixed when `exo log` parks the batch, so `exo confirm` is resumable: after an
interrupted run, a second confirm writes only what is missing and commits everything; after
`commit-rejected` the proposal is kept, and the next confirm commits what is on disk. A note at the
metric's path that is identical to the proposed one is accepted; a different one makes the proposal
stale. Events without `at` keep the time of the original `exo log` (`ts`); their `recorded_at`
is the time of the confirmation.

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{
  "text": "pull-up 10; sparring 40 min with Igor",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}},
    {"name": "sparring", "value": 40, "unit": "min", "suggest": {"metric": "sport.sparring", "title": "Sparring"}}
  ]
}
EOF
exo --vault /tmp/exo-demo confirm <proposal-id>
exo --vault /tmp/exo-demo confirm <proposal-id>
```

```text normalized
Nothing logged yet. Confirmation needed (proposal <id>, valid 24 h):
1. Create metric sport.sparring: duration in min, sum, alias "sparring"
Ask the user once. If they agree: exo confirm <id>
If they say it is an existing metric, resend the batch with "same_as": "<metric id>" on its events.
Logged 2 events · capture <id>
gym.set · 2026-11-23
  pull-up: 10×BW
sport.sparring · 2026-11-23
  40 min
Created metric sport.sparring (Metrics/sport.sparring.md)
Undo: exo undo <id>
Stored locally; push pending (no-sync).
Already logged: all 2 entries of this message are in the log (capture <id>). Nothing written.
```

Output: the summary of `exo log`, then one line per metric created (`Created metric …`) and per
thing the batch taught (as in `exo log`), then `Undo:` and the sync line. With `--json`:
`{"status":"logged","proposal":"<id>","capture":"<id>","events":[…],"skipped_duplicates":0,"applied":["Created metric …"],"learned":[…],"created":[…],"forgotten":[…],"summary":"…","sync":{…}}`.
With `--json` and everything already logged the result is `{"status":"duplicate","message":"…"}`.

```sh example writes
exo --vault /tmp/exo-demo confirm 01KAN0A0000000000000000000 2>&1 # exit 1
```

```text
exo: no pending proposal 01KAN0A0000000000000000000 in this clone (it was never made here, was already confirmed, or expired); nothing written. Resend the batch with exo log
```

A completed proposal is remembered until its original expiry (`<id>.done.json` beside the pending
files), so a redelivered "yes" is harmless: `exo confirm <id>` exits 0 with `Already logged: … (capture
<id>). Nothing written.` (`{"status":"duplicate",…,"capture":"<id>"}` with `--json`).

Errors (exit 1, nothing written): an id that is not a ULID (`bad-proposal-id`); an id that is
never issued in this clone (`unknown-proposal`), or expired (`expired-proposal`; an
expired proposal is deleted); a **stale** proposal (`stale-proposal`), meaning the registry changed
since it was made (the metric or its note now exists, a name of the batch no longer resolves) —
it is rejected with the reasons listed and kept until it expires, so resend the batch with
`exo log`. Proposals live in the clone that made them; another clone cannot confirm them.

### `exo undo <capture-id|last> [--text "<user message>" [--dedupe <key>]] [--no-sync]`

Also: `exo undo --event <event-id>... [--text "<user message>" [--dedupe <key>]] [--no-sync]`.

Takes a capture back. Appends, in one locked section and one commit:

- one `delete` record for every event of the capture that is still live (to the event file);
- one `alias-removed` record for every alias the capture learned (to the registry file);
- with `--text`, first a `capture` record holding the text of the undo request, which the records
  above reference.

The records go to the running clone's files for the current month, whoever wrote the events.
`last` is this writer's most recent capture that still has live events. What undo does not remove:
entities and metric notes the capture created (a wrongly created entity is merged into the right
one with `exo entity merge`), and the capture's `dedupe` keys (see above). The aliases a capture
taught through `same_as` are withdrawn, so such a name is unresolved again the next time it is used. An
`alias-removed` only takes effect when its id is greater than the alias record's, so its ids are
minted from the millisecond after the aliases it removes, even when the clock has not moved.

`--dedupe <key>` (it requires `--text`) makes a redelivered request harmless: the key is stored as the
`dedupe_key` of the capture written for the request, and if a capture with that key was already
written by this command, nothing is written and the result is `Already done: this request was
applied earlier (capture <id>).`, exit 0 (`{"status":"duplicate","capture":"<id>","message":"…"}` with
`--json`). A key that belongs to a logged batch, to one of its events, or to the other command is a
usage error. Without `--dedupe` nothing changes.

Text: `Removed N events of capture <id>`, the removed events grouped like a log summary,
`Forgot alias "<alias>" = "<name>" (<metric> <kind>)` per alias, then the sync line. With `--json`:

```json
{"status":"undone","capture":"<id>","deleted":["<event id>"],"aliases_removed":[{"alias":"…","metric":"…","entity_kind":"…","name":"…"}],"events":[{"id":"…","metric":"…","date":"…","ts":"…","attrs":{}}],"sync":{…}}
```

```sh example writes
exo --vault /tmp/exo-demo log --json <<'EOF'
{"text": "boxing 30 min", "events": [{"name": "boxing", "value": 30, "unit": "min"}]}
EOF
exo --vault /tmp/exo-demo undo <capture-id> --text "undo" --dedupe tg:42:3003
exo --vault /tmp/exo-demo undo <capture-id> --text "undo" --dedupe tg:42:3003
```

```text normalized
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"sport.boxing","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","value":30,"attrs":{}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 1 event · capture <id>\nsport.boxing · 2026-11-23\n  30 min\nUndo: exo undo <id>\nStored locally; push pending (no-sync).","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
Removed 1 event of capture <id>
sport.boxing · 2026-11-23
  30 min
Stored locally; push pending (no-sync).
Already done: this request was applied earlier (capture <id>).
```

```sh example writes
exo --vault /tmp/exo-demo log --json <<'EOF'
{"text": "boxing 30 min", "events": [{"name": "boxing", "value": 30, "unit": "min"}]}
EOF
exo --vault /tmp/exo-demo undo <capture-id> --text "that was a mistake"
exo --vault /tmp/exo-demo undo <capture-id> # exit 1
exo --vault /tmp/exo-demo query "select text from captures where src = 'demo' order by text"
```

```text normalized
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"sport.boxing","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","value":30,"attrs":{}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 1 event · capture <id>\nsport.boxing · 2026-11-23\n  30 min\nUndo: exo undo <id>\nStored locally; push pending (no-sync).","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
Removed 1 event of capture <id>
sport.boxing · 2026-11-23
  30 min
Stored locally; push pending (no-sync).
| text |
| --- |
| boxing 30 min |
| that was a mistake |
```

Errors (exit 1): no argument; an argument that is neither a ULID nor `last`; a ULID that is not a
capture in the log (the message says so, and points to `exo fix` when it is an event id); a capture
whose events are all gone (`already undone`); `last` when this writer has nothing to undo.

**Single events.** `--event <id>...` deletes only the named events (ids from `exo query "select id,
… from events"`), one `delete` record each, and leaves the rest of their captures and every alias
alone; this is how one wrong set leaves a large import. `--text` and `--dedupe` work as above. An id
that names no live event (unknown, already deleted, a capture id) is an error naming it, and nothing
is written for the request (`unknown-event`, exit 1). Text: `Removed N events`, the events grouped
like a log summary, the sync line. JSON: as above with `"capture":null` and `"aliases_removed":[]`.

```sh example writes
exo --vault /tmp/exo-demo log --json <<'EOF'
{"text": "pull-up 10, 10, 8", "events": [{"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 8}}]}
EOF
exo --vault /tmp/exo-demo undo --event <event-id> --text "the second set of 10 was logged twice"
exo --vault /tmp/exo-demo undo --event <event-id> 2>&1 # exit 1
```

```text normalized
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":1,"reps":10}},{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":2,"reps":10}},{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":3,"reps":8}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 3 events · capture <id>\ngym.set · 2026-11-23\n  pull-up: 10×BW, 10×BW, 8×BW\nUndo: exo undo <id>\nStored locally; push pending (no-sync).","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
Removed 1 event
gym.set · 2026-11-23
  pull-up: 10×BW
Stored locally; push pending (no-sync).
exo: undo: nothing written: <id> was already deleted
```

### `exo fix <event-id> key=value… [--text "<user message>" [--dedupe <key>]] [--no-sync]`

Corrects one event by appending one `supersede` record that carries the full corrected event (the
live version of the event with the changes applied; same `id`, `recorded_at`, `src`, `capture` and
`dedupe_key`; `date` recomputed). With `--text`, a `capture` record for the correction
request is appended first and referenced. The record goes to the running clone's event file, whoever
wrote the event; the inner event keeps its original `src`.

| key | effect |
|---|---|
| `value=<number>` | new value, read in the metric's unit |
| `unit=<unit>` | how to read `value=`; only valid together with `value=` |
| `at=<when>` | new time: an instant, a local date-time in the event's own zone, or a date (12:00 local). `date` follows |
| `metric=<id>` | move the event to another declared metric |
| any other key | `attrs.<key>`. A number, `true`, `false` or `null` is stored as that JSON value, anything else as a string. `key=null` stores null, `key=` (nothing after the `=`) removes the attribute |

A key may be given once. The corrected event is validated like a new one. An entity attribute
(`exercise="<name>"`) is resolved by the rules of `exo log` and stored under its canonical name: a
canonical name, an alias or the name of a merged entity resolves; anything else (a close, ambiguous
or unknown name) is an error that lists the closest entities, since a correction carries no hint
(teach the name first with `exo alias add`). So a set moves to another exercise and gets twice the
weight in one command: `exo fix <event-id> exercise="dumbbell bench press" kg=64`, and a set stored
as `reps: 4, kg: 20` becomes 20 repetitions without a weight with `exo fix <event-id> reps=20 kg=`. A set that ends up on another date, metric or exercise joins that day's session and continues
its `set_index`, by the rules of `exo log`, unless the command sets `set_index=`; both are reported as
changes. The supersede with the greatest id wins, so when an event
was already corrected its new record is given an id from the millisecond after the newest earlier
correction, and the latest fix wins even within one millisecond.

Text: `Fixed event <id> · <metric>`, then one line per change, `  <field>: <old> → <new>` (`(unset)` for
an absent value; the fields are `metric`, `value`, `at`, `date`, `session` and attribute names), then the sync
line. With `--json`:
`{"status":"fixed","event":{…},"changes":[{"field":"kg","from":60,"to":62.5}],"sync":{…}}`.
An invalid result prints `exo: fix: the corrected event is invalid (N problems). Nothing written.` and
the problems on stderr (with `--json`: `{"status":"error","errors":[…]}` on stdout), exit 1.

```sh example writes
exo --vault /tmp/exo-demo log --json <<'EOF'
{"text": "pull-up 8, 6", "events": [{"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 8}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 6, "kg": 5}}]}
EOF
exo --vault /tmp/exo-demo fix <event-id> reps=9 kg=null --text "was 9"
exo --vault /tmp/exo-demo fix <event-id> reps=0 2>&1 # exit 1
exo --vault /tmp/exo-demo fix <event-id> reps=9 2>&1 # exit 1
```

```text normalized
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":1,"reps":8}},{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":2,"reps":6,"kg":5}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 2 events · capture <id>\ngym.set · 2026-11-23\n  pull-up: 8×BW, 6×5 kg\nUndo: exo undo <id>\nStored locally; push pending (no-sync).","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
Fixed event <id> · gym.set
  kg: (unset) → null
  reps: 8 → 9
Stored locally; push pending (no-sync).
exo: fix: the corrected event is invalid (1 problem). Nothing written.
- attrs.reps 0 is outside the allowed range 1..1000
exo: fix: nothing to change; event <id> already has these values
```

Other errors (exit 1): no id, no `key=value`, an argument that is not `key=value`, an id that is not
a ULID, `unit=` without `value=`; an event that was deleted (`was deleted (undone); nothing to
fix`), a capture id (`is a capture, not an event`), an unknown id (`no live event`), and a fix that
changes nothing.

### `exo alias add|rm <metric> "<alias>" ["<entity or metric>"] [--text "<user message>"] [--no-sync]`

`exo alias add <metric> "<alias>" "<entity or metric>"` teaches a name: from then on `"<alias>"`
resolves exactly to that entity of `<metric>`, or to `<metric>` itself when the target names the
metric (`exo alias add sport.boxing "sparring" sport.boxing`). It appends one `alias` record, minted
after every alias record of the same name and target, so it is in effect on every clone. When the
name named several targets exactly, the learned aliases of it to the others are withdrawn in the
same write (`Forgot: …`). `exo alias rm <metric> "<alias>" ["<target>"]` withdraws the learned
alias (only the one to the given target, when one is given) with one `alias-removed` record; the
name no longer resolves through it.

The target resolves exactly (a canonical name, an alias, the name of a merged entity). An unknown
target writes nothing and lists the closest entities; an alias that already means another target
is refused (`alias-taken`, with the command that withdraws it when it is a learned alias); one that
already means the target writes nothing and says so (exit 0, `"status":"unchanged"` with `--json`).
`rm` of a name that is not a learned alias (a declared alias, a canonical name, a merged name) is
`no-learned-alias`: declared names are changed with `exo entity`, merges with `exo entity unmerge`.
`--text` stores the user's message as a capture that the record references. Registry records only,
one write, one commit (`metrics: alias "<alias>" = "<name>"`). With `--json`:
`{"status":"ok","alias":"…","metric":"…","entity_kind":"…","name":"…","forgotten":[…],"capture":"<id>"|null,"sync":{…}}`
for `add`, `{"status":"ok","removed":[{"alias","metric","entity_kind"?,"name"?}],"capture":…,"sync":{…}}` for `rm`.

```sh example writes
exo --vault /tmp/exo-demo alias add gym.set "upper cable pull" "cable pull vertical" --text "upper cable pull is cable pull vertical"
exo --vault /tmp/exo-demo alias add gym.set "pull" "cable pull vertica" 2>&1 # exit 1
exo --vault /tmp/exo-demo alias rm gym.set "upper cable pull"
```

```text
Learned: "upper cable pull" = "cable pull vertical" (gym.set exercise)
Stored locally; push pending (no-sync).
exo: alias: "cable pull vertica" is neither a known exercise of gym.set nor the metric itself; closest: "cable pull vertical". Nothing written.
Forgot: "upper cable pull" = "cable pull vertical" (gym.set exercise)
Stored locally; push pending (no-sync).
```

### `exo entity merge|unmerge|rename|set <metric> … [--text "<user message>"] [--no-sync]`

Maintains the entities of a metric that declares `entity`. Each subcommand appends registry
records only (plus the capture of `--text`, which they reference), in one write and one commit;
no event line ever changes, and the views show the events under the canonical name.

| subcommand | writes | effect |
|---|---|---|
| `merge <metric> "<from>" "<into>"` | one `merge` | `<from>`, its aliases and its events show under `<into>`; prints how many events moved and how many now show under `<into>` |
| `unmerge <metric> "<from>"` | one `merge-removed` | `<from>` (a declared name) is an entity of its own again |
| `rename <metric> "<old>" "<new>"` | `entity` `<new>` (with the description and facets of `<old>`) + `merge` of `<old>` into it | both names resolve to `<new>`; aliases and events of `<old>` follow |
| `set <metric> "<name>" [description="…"] [<facet>=<value>…]` | one `entity` (a new declaration of the same entity) | new description and facets; `<key>=` with nothing after `=` clears it; facets must be listed in the metric note's `facets` |

Names resolve exactly (canonical names, aliases, names of merged entities); a name that does not
resolve writes nothing and lists the closest entities (`unknown-entity`). A merge across kinds
(`kind-mismatch`), a merge that would close a cycle (`merge-cycle`), a rename to a name that
already names an entity (`name-taken`; merge into it instead) and a facet the note does not list
(`unknown-facet`, naming the allowed facets) are refused, exit 1, nothing written. Merging an entity
that is already merged into the same target writes nothing (exit 0). Records whose effect depends on
being the newest of their kind (`merge`, `merge-removed`, `entity`) get ids minted after the
existing ones. With `--json`: `{"status":"merged"|"unchanged","metric","entity_kind","from","into","end","moved","events",…}`,
`{"status":"unmerged","from","into","moved","events",…}`, `{"status":"renamed","from","to","events",…}`
and `{"status":"set","name","description","facets",…}`, each with `"capture"` and `"sync"`.

```sh example writes
exo --vault /tmp/exo-demo entity rename gym.set "cable pull vertical" "lat pulldown"
exo --vault /tmp/exo-demo entity set gym.set "lat pulldown" description="cable bar pulled down to the chest"
exo --vault /tmp/exo-demo entity merge gym.set "pull-up" "lat pulldown" --text "it is one exercise"
exo --vault /tmp/exo-demo entity unmerge gym.set "pull-up"
exo --vault /tmp/exo-demo entity merge gym.set "pull-up" "dune" 2>&1 # exit 1
exo --vault /tmp/exo-demo entities --metric gym.set
```

```text
Renamed "cable pull vertical" to "lat pulldown" (gym.set exercise): both names resolve to "lat pulldown"; 3 events show under it.
Stored locally; push pending (no-sync).
Redeclared "lat pulldown" (gym.set exercise): description "cable bar pulled down to the chest"; facets none.
Stored locally; push pending (no-sync).
Merged "pull-up" into "lat pulldown" (gym.set exercise): 6 events moved; 9 events now show under "lat pulldown".
Stored locally; push pending (no-sync).
Unmerged "pull-up" from "lat pulldown" (gym.set exercise): 6 events show under "pull-up" again.
Stored locally; push pending (no-sync).
exo: entity merge: target "dune" is not a known exercise of gym.set; closest: "dumbbell bench press", "lat pulldown", "pull-up". Nothing written.
| metric | kind | name | description | facets | tags | aliases |
| --- | --- | --- | --- | --- | --- | --- |
| gym.set | exercise | dumbbell bench press |  |  | chest, push | dumbbell press |
| gym.set | exercise | lat pulldown | cable bar pulled down to the chest |  | back, pull | cable pull vertical |
| gym.set | exercise | pull-up |  |  | back, pull |  |
```

### `exo query "<sql>" [--json] [--limit N] [--timeout <seconds>]`

Read-only SQLite over five views. Exactly one statement, which must be `SELECT` or `WITH … SELECT`.
It takes no lock and needs no writer id.

| view | columns |
|---|---|
| `events` | `id` `ts` `recorded_at` `tz` `date` `day` `week` `month` `metric` `entity` `value` `attrs` `src` `session` `capture` `dedupe_key` |
| `captures` | `id` `recorded_at` `src` `text` `dedupe_key` |
| `metrics` | `metric` `title` `value_type` `unit` `agg` `entity` `aliases` `tags` `goal_week` `goal_month` `path` |
| `entities` | `metric` `kind` `name` `description` `facets` `tags` `aliases` `src` `recorded_at` |
| `goals` | `metric` `period` `target` `agg` `unit` |

`events` is the resolved view. `day` equals `date`; `week` is `strftime('%G-W%V', date)`
(`2026-W48`); `month` is `substr(date, 1, 7)`; `value` is REAL. `attrs`, `aliases` and `tags` are
JSON text (`attrs->>'$.kg'`). For a metric whose note names an `entity`, `entity` holds the
canonical name of the event's entity with merges applied, and the entity attribute inside `attrs`
holds the same name (the file keeps the name as written; a name that resolves to no entity is shown
as written); for other metrics `entity` is NULL and `attrs` is as written. `entities` lists only
entities that are not merged into another; `facets` is JSON, `tags` holds the facet values (the
declared tags for an entity without facets), and `aliases` every other name that resolves to the
entity, the names of merged entities included. `metrics.aliases` includes learned aliases. `goals` has one row per
goal of a metric: `period` is `week` or `month`. The engine is sql.js (SQLite 3.54); the tool
refuses to run on one older than 3.46.

```sh example
exo --vault fixtures/vault query "select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week order by week"
```

```text
| week | minutes |
| --- | --- |
| 2026-W44 | 60 |
| 2026-W45 | 90 |
| 2026-W46 | 165 |
| 2026-W47 | 180 |
| 2026-W48 | 90 |
```

Output is a markdown table: NULL is an empty cell, `|` in a value is written `\|`, a newline
`<br>`. An empty result adds `(no rows)` after the table; a result cut by `--limit N` (a positive
integer, default 1000) adds `(showing the first N rows; more exist)`. With `--json` the output is
one object, not an array: `{"status":"ok","columns":[…],"rows":[{…}],"truncated":bool}`. Rows are
objects keyed by column name (a repeated name gets `_2`, `_3`, …; `attrs` stays a JSON string).

```sh example
exo --vault fixtures/vault --json query "select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week order by week" --limit 2
exo --vault fixtures/vault query "select id from events where metric = 'nothing'"
exo --vault fixtures/vault query "select attrs->>'\$.exercise' as exercise, count(*) as sets from events where metric = 'gym.set' group by 1 order by 1"
```

```text
{"status":"ok","columns":["week","minutes"],"rows":[{"week":"2026-W44","minutes":60},{"week":"2026-W45","minutes":90}],"truncated":true}
| id |
| --- |

(no rows)
| exercise | sets |
| --- | --- |
| cable pull vertical | 3 |
| dumbbell bench press | 5 |
| pull-up | 6 |
```

The validator is a tokenizer, not a pattern match. It refuses a second statement, any statement
that does not start with `SELECT` or `WITH`, and the keywords `INSERT UPDATE DELETE DROP CREATE
ALTER ATTACH DETACH PRAGMA VACUUM REINDEX ANALYZE BEGIN COMMIT ROLLBACK SAVEPOINT RELEASE` and a
bare `REPLACE` anywhere outside a string, comment or quoted identifier (the function
`replace(…)` is fine). It follows that an unquoted identifier spelled like one of those keywords is
refused too: write `"release"` or `[release]` to use it as a name. The database is also opened with
`PRAGMA query_only = ON`. An error exits 1 with a message on stderr (text mode) or
`{"status":"error","code":"…","message":"…"}` on stdout (`--json`); the codes are `bad-sql`,
`empty-query`, `multiple-statements`, `not-select`, `forbidden-keyword`, `sql-error`.

The query runs in a supervised child process (about 0.1 s per query), so a runaway query cannot hang
the caller. `--timeout <seconds>` (default `EXO_QUERY_TIMEOUT`, else 10) stops it with
`exo: query exceeded the time limit of <n> s and was stopped`; output beyond `EXO_QUERY_MAX_BYTES`
(default 10,000,000) stops it with `exo: query output exceeded <n> bytes and was stopped`. Both exit 1,
print nothing of a partial result, and with `--json` give the codes `query-timeout` and
`query-output-limit`. The engine has a 128 MiB heap limit, so one enormous value fails with
`out of memory`. The worker also runs a small `sh` watchdog that stops it about two seconds after the
time limit, or within a second or two of its supervising parent disappearing, so a query whose parent
was killed does not keep running.

```sh example
exo --vault fixtures/vault query "delete from events" 2>&1 # exit 1
exo --vault fixtures/vault --json query "select release from events" # exit 1
exo --vault fixtures/vault query "with recursive c(n) as (select 1 union all select n+1 from c) select count(*) from c" --timeout 1 2>&1 # exit 1
```

```text
exo: only SELECT or WITH … SELECT is allowed, found "delete"
{"status":"error","code":"forbidden-keyword","message":"keyword RELEASE is not allowed in a read-only query"}
exo: query exceeded the time limit of 1 s and was stopped
```

### `exo status [--period week|month] [--json]`

Progress against every goal of the period (default `week`) containing the current local day. "Today"
is the local day of the clock (`EXO_NOW`) in the clone's default zone (`exo.tz`, else the system
zone). It takes no lock and needs no writer id.

```sh example
exo --vault fixtures/vault status
```

```text
Week 2026-W48 (Nov 23-29)
sport.boxing       90 / 210 min   120 left
sport.basketball    0 /  90 min    90 left
```

The current value is the metric's `agg` over the period's events: `sum`, `count`, `max`, `avg` or
`last` (the latest by `ts`, then `id`); a period without events counts as 0. A reached goal prints
`done` instead of `N left`. Goals are listed largest target first, then by metric id. Only metrics
with a `goal_week` (or `goal_month` for `--period month`) are listed; when there are none the output
is the header and `No goals for this week.` (or `month`). The unit column is left out when no goal
has a unit. Whole numbers print as integers, others with one decimal.

```sh example
exo --vault fixtures/vault status --period month
exo --vault fixtures/vault --json status
```

```text
Month 2026-11 (Nov 1-30)
No goals for this month.
{"status":"ok","period":"week","label":"2026-W48","start":"2026-11-23","end":"2026-11-29","goals":[{"metric":"sport.boxing","unit":"min","agg":"sum","current":90,"target":210,"remaining":120,"done":false},{"metric":"sport.basketball","unit":"min","agg":"sum","current":0,"target":90,"remaining":90,"done":false}]}
```

In JSON, `current` is `null` when the period has no events and `agg` is not `sum` or `count`
(the text prints 0), and `unit` is `null` for a metric without one. `--period` other than `week` or
`month`, and any argument, exit 1.

### `exo check [--staged] [--strict]`

Validates the event and registry files and the metric notes. It takes no lock, needs no writer id
and never writes. Exit 0 when there are no errors, 1 when there are (or, with `--strict`, any
warning), 2 for an environment problem.

```sh example
exo --vault fixtures/vault check
exo --vault fixtures/vault --json check
```

```text
ok: 0 errors, 0 warnings, 5 files checked
{"status":"ok","files":5,"errors":[],"warnings":[]}
```

**Errors** (they fail the check; "reader" problems are also what makes the other commands skip a line):

| code | meaning |
|---|---|
| `invalid-json`, `not-object`, `blank-line`, `conflict-marker`, `missing-final-newline`, `invalid-utf8` | the file is not well-formed JSON Lines |
| `unknown-kind` | a `kind` that does not exist, or belongs to the other kind of file |
| `missing-field`, `bad-type`, `bad-value`, `bad-id`, `bad-instant`, `bad-timezone`, `bad-date`, `bad-metric`, `bad-src`, `bad-field`, `target-mismatch` | a required field is missing or malformed (`target-mismatch`: a supersede whose inner event id is not its target) |
| `date-mismatch` | `date` is not the local day of `ts` in `tz` |
| `src-mismatch` | `src` differs from the writer id in the file name (for a supersede, the outer record; the inner event keeps its original `src`) |
| `undeclared-metric` | an event, supersede or registry record names a metric that no valid note declares |
| `icloud-conflict-copy` | a file or folder name under `events/` or `registry/` contains a space (`mac 2.jsonl`) |
| `icloud-placeholder` | a `.<name>.icloud` placeholder under `events/` or `registry/` |
| `unexpected-file` | anything else under `events/` and `registry/` that is not `<YYYY-MM>/<writer>.jsonl` or `<writer>.jsonl` (a stray file or folder, a bad month or writer name, nesting too deep); `.gitkeep` is allowed, and Finder's `.DS_Store` is skipped in the working tree (a staged one is still refused, so ignore `.DS_Store` in git) |
| `bad-front-matter`, `unclosed-front-matter`, `bad-value-type`, `bad-agg`, `bad-unit`, `bad-type`, `bad-goal`, `bad-entity`, `bad-metric` | an invalid metric note (a top-level `Metrics/*.md` whose front matter cannot be read is an error even when it is not a metric note) |
| `crlf-line-ending` | a line ends with a carriage return (both modes) |
| `file-deleted` | `--staged` only: the commit deletes a valid event or registry file. Deleting an invalid path such as a conflict copy is allowed |
| `not-append-only` | `--staged` only: a committed line was changed or removed; names the first changed line |
| `unreadable` | a staged file whose content cannot be read from git |

**Warnings** (they never fail the check, except with `--strict`): `duplicate-id`, `dangling-target`
(see "Resolved view"), `older-problems` (`--staged` only), the registry conflicts `alias-conflict`, `entity-conflict`,
`entity-kind-mismatch`, `unknown-entity`, `duplicate-metric`, `file-name-mismatch`, `unknown-facet`,
`merge-undeclared`, `merge-cycle` (see "Registry files"), and `unresolved-entity`: a live event of a
metric that declares an entity names one that no canonical name, alias or merged name resolves to
exactly, or that names several (`event <id> of gym.set names exercise "cable fly", which matches no
exercise or alias; declare it, add an alias (exo alias add) or correct the event (exo fix)`; located
at the line that holds the event's live version).

Text output is one line per finding, sorted by file and line, then a summary:

```
<severity padded to 7> <file>[:<line>] <code> <message>
ok|failed: N error(s), N warning(s), N file(s) checked
```

`files` counts the event and registry files read (and stray paths, but not folders); metric notes are
not counted. With `--json`: `{"status":"ok"|"failed","files":N,"errors":[{"file":"…","line":N,"code":"…","message":"…"}],"warnings":[…]}`;
`file` and `line` are left out when a finding has none.

`--staged` validates what the commit adds, and requires that it only appends. It compares the
staged event and registry files (`.gitkeep` excluded) in the git index with `HEAD`: a new file is
checked line by line; when the `HEAD` version is a byte prefix of the staged one only the appended
lines are checked, with their real line numbers (a `HEAD` file without a final newline followed by
`\n` and new lines is accepted); anything else is `not-append-only`, and a deleted file is
`file-deleted`. Problems in the already committed part are one `older-problems` warning per file.
Metric notes and the whole-log warnings come from the working tree, and a problem in a metric note
is only a warning here, so a commit that stages events is not blocked by a note. When nothing is
staged it prints `Nothing to check: no event or registry files are staged.` (JSON: `"files":0`).
This is what the pre-commit hook runs. It works when the vault is below the top level of its
repository; the hook itself assumes the vault is the top level.

```sh example writes
printf '<<<<<<< HEAD\n' > /tmp/exo-demo/Metrics/events/2026-11/demo.jsonl
git -C /tmp/exo-demo add Metrics
exo --vault /tmp/exo-demo check --staged # exit 1
exo --vault /tmp/exo-demo check --strict # exit 1
```

```text
error   Metrics/events/2026-11/demo.jsonl:1 conflict-marker git conflict marker
failed: 1 error, 0 warnings, 1 file checked
error   Metrics/events/2026-11/demo.jsonl:1 conflict-marker git conflict marker
failed: 1 error, 0 warnings, 6 files checked
```

### `exo hooks install [--force]`

Writes a `pre-commit` hook into the clone's hooks directory (`git rev-parse --git-path hooks`, so
`core.hooksPath` is honoured). It does not need a released bundle to run, but the hook it writes does.
The hook, a POSIX `sh` script marked `# exo-hook: pre-commit`:

1. lists the staged files (added, copied, deleted, modified, renamed) under `Metrics/events/` and
   `Metrics/registry/`, ignoring `.gitkeep`; if there are none it exits 0 at once, so every other
   commit, including edits to metric notes, passes untouched and needs no bun;
2. otherwise finds bun on `PATH`, then in `~/.bun/bin`, `/opt/homebrew/bin`, `/usr/local/bin` (commits
   made from Obsidian do not inherit the shell's `PATH`); without bun it rejects the commit (exit 1)
   with an install hint;
3. runs `bun <exo> --vault <top level> check --staged` and exits with its status. `<exo>` is
   `$EXO_BIN` when that variable is set, else `<top level>/Metrics/tools/exo.js`; when that file is
   missing the commit is rejected with a message to pull it.

A commit is therefore rejected when a staged metrics file has an error (a malformed line, a missing
final newline, conflict markers, an edited or deleted committed line, an iCloud conflict copy such as `mac 2.jsonl`, …); warnings do not
reject it. Running `install` again replaces a hook that carries the marker (`Updated pre-commit
hook`). A pre-commit hook that exo did not write is left alone (exit 1, code `foreign-hook`) unless
`--force`, which first renames it to `pre-commit.before-exo` (`.2`, `.3`, … when that name is taken).
Output: `Installed pre-commit hook: <path>` or `Updated …`, and `Saved the previous hook as <path>`.
With `--json`: `{"status":"installed","path":"…","replaced":"none"|"exo"|"foreign","backup":"…"}`
(`backup` only after `--force` replaced a foreign hook). A vault that is not the top level of its repository is refused (exit 2, `vault-not-toplevel`): the
hook looks for staged files relative to the top level. A missing or unknown subcommand exits 1.

```sh example writes
exo --vault /tmp/exo-demo hooks install
exo --vault /tmp/exo-demo hooks install
printf '#!/bin/sh\necho mine\n' > /tmp/exo-demo/.git/hooks/pre-commit
exo --vault /tmp/exo-demo hooks install 2>&1 # exit 1
exo --vault /tmp/exo-demo --json hooks install --force
```

```text
Installed pre-commit hook: /tmp/exo-demo/.git/hooks/pre-commit
Updated pre-commit hook: /tmp/exo-demo/.git/hooks/pre-commit
exo: /tmp/exo-demo/.git/hooks/pre-commit already exists and was not written by exo; leaving it alone. Run "exo hooks install --force" to replace it (the old hook is saved as pre-commit.before-exo), or add a call to "exo check --staged" to it yourself.
{"status":"installed","path":"/tmp/exo-demo/.git/hooks/pre-commit","replaced":"foreign","backup":"/tmp/exo-demo/.git/hooks/pre-commit.before-exo"}
```

### `exo metrics [--json]` and `exo entities [--metric <id>] [--json]`

List the registry: every declared metric, and every declared entity. Read-only; no lock, no writer
id. Registry conflicts are printed as `warning: …` lines on stderr.

```sh example
exo --vault fixtures/vault metrics
exo --vault fixtures/vault entities --metric gym.set
exo --vault fixtures/vault --json entities --metric habit.read
```

```text
| metric | title | type | unit | agg | entity | aliases | goal_week | goal_month |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| body.weight | Body weight | mass | kg | last |  | weight, body weight, peso |  |  |
| food.meal | Meal | energy | kcal | sum | item | meal, food, comida |  |  |
| gym.set | Gym set | set | sets | count | exercise | set, sets, serie, series |  |  |
| habit.read | Reading | duration | min | sum | book | reading, lectura |  |  |
| sport.basketball | Basketball | duration | min | sum |  | basketball, baloncesto | 90 |  |
| sport.boxing | Boxing | duration | min | sum |  | boxing, boxeo | 210 |  |
| metric | kind | name | description | facets | tags | aliases |
| --- | --- | --- | --- | --- | --- | --- |
| gym.set | exercise | cable pull vertical |  |  | back, pull |  |
| gym.set | exercise | dumbbell bench press |  |  | chest, push | dumbbell press |
| gym.set | exercise | pull-up |  |  | back, pull |  |
{"status":"ok","entities":[{"metric":"habit.read","kind":"book","name":"thinking in systems","description":null,"facets":{},"tags":["nonfiction"],"aliases":[],"src":"relay","recorded_at":"2026-11-03T20:15:00.000Z"}]}
```

Metrics are sorted by id; the `aliases` column holds the aliases of the note and the learned ones.
Entities are sorted by metric, kind and name; an entity merged into another is not listed on its
own. Their aliases are every other name that resolves to them: declared and learned aliases, and
the names and aliases of the entities merged into them. Facets are printed as `name=value`.
`--json` prints `{"status":"ok","metrics":[{"metric","title","value_type","unit","agg","entity","aliases","tags","goal_week","goal_month","path"}]}`
or `{"status":"ok","entities":[{"metric","kind","name","description","facets","tags","aliases","src","recorded_at"}]}`
(the same fields as the `metrics` and `entities` views). `--metric` names a declared metric; an
unknown one exits 1.

### `exo import wetware <export.json> [--dry-run] [--no-sync] [--map "<name>=<metric id>"]…`

Imports a Wetware export (the JSON produced by the query in `scripts/wetware-export.sql`; see
[The Wetware export file](operations.md#the-wetware-export-file)) under writer `import-wetware`: it writes
`Metrics/events/<month of the run>/import-wetware.jsonl` and `Metrics/registry/import-wetware.jsonl`
with `src: "import-wetware"`, whatever `exo.writer` is (none is needed). Every event carries the
dedupe key `wetware:<table>:<id>` (`table` is `workout_entries`, `body_weight_entries` or
`diary_entries`), so a second run appends nothing.

| option | |
|---|---|
| `--dry-run` | print the report, write nothing. It still takes the clone's lock, so use a demo vault for examples |
| `--map "<name>=<metric id>"` | repeatable. Maps a timed exercise (matched by folded name) to a metric id; split at the last `=`. Needed when the name has no ASCII letters or matches more than one metric. It is an error to map a name that is not a timed exercise with entries in this export, or to give two metrics for one name |
| `--no-sync` | commit only |

| Wetware | Becomes |
|---|---|
| `exercises`, modality `reps` | `entity` records under `gym.set` (`entity_kind: exercise`) for EVERY such exercise, used or not; canonical name = `name_key` (else `name`), with tags. Skipped when an identical declaration already exists |
| `exercises`, modality `timed`, with entries | a metric: the exercise name resolved against metric ids, titles and aliases (`boxing` → `sport.boxing`). When nothing resolves, a new note `sport.<slug>` (duration, min, sum, alias = the name). A timed exercise without entries is skipped |
| reps entries | `gym.set` events: `attrs.exercise`, `set_index`, `reps`, and `kg`, `height_cm`, `distance_km` when not null; one `session` per date (an existing session of that date is reused) |
| timed entries | events of the mapped metric: `value` = `duration_min`, `attrs.distance_km` when present |
| `goals` of kind `maintain` / `total_duration_min` on a timed exercise | compared with the note's `goal_week`; a mismatch is reported, an existing note is never edited; a note created by the import gets the goal |
| other goals | listed in the report as not imported |
| `body_weight_entries` | `body.weight` events, `value` = `weight_kg` |
| `diary_entries` | `food.meal` events: `value` = `kcal`; `attrs`: `description`, `meal` (the label, when present), `quantity_g` (when present), `protein_g`, `fat_g`, `carbs_g`, `source_type` |

`set_index` is the position by id within (`entry_date`, exercise) over the whole export, not only
the rows imported by this run, so a partial re-import keeps the original numbering.

Time fields. Wetware pinned `entry_date` to the UTC day, so imported events carry `tz: "UTC"` and
`date` = `entry_date`, which keeps the invariant `date == localDate(ts, tz)` true for every row.
`ts` = `created_at` when its UTC date equals `entry_date`, otherwise 12:00 Europe/Kyiv on
`entry_date`. `recorded_at` = `created_at`. Body weights use their `recorded_at` for both.

Ids are minted in Wetware id order, so events that share a `ts` keep their original order. One
`capture` record describes the run (`text`: `import wetware <file name> (exported <time>): N workout
entries, N body weights, N diary entries`, `dedupe_key` `wetware:import:<exported_at>`) and every
imported event references it, so `exo undo <capture>` takes a whole import back (the entities and new
notes stay). A run that appends nothing writes no capture and no commit.

Input is validated before anything is written, and any problem exits 1 (code `invalid-import`; the
first 50 are listed, each naming the table and row id): a file that is not a Wetware export (`source`,
`exported_at` and the five arrays `exercises`, `workout_entries`, `goals`, `body_weight_entries`,
`diary_entries` are required); a malformed row; a duplicate row id; an entry that refers to an
unknown exercise; and a field that the mapping has no place for, that is `duration_min` on a reps
exercise, a missing `reps` on a reps entry, a missing `duration_min` on a timed entry, or `reps`,
`weight_kg` or `height_cm` on a timed entry. It also fails when `gym.set`, `body.weight` or
`food.meal` is needed and not declared in the vault, or when a timed exercise needs `--map`.

Outcome statuses (all exit 0): `dry_run`, `imported`, `nothing_to_import` (everything was already
imported). Text starts `Dry run: nothing written. Wetware export …`, `Imported N events, N entities,
N notes from … · capture <id>` or `Nothing to import from …`, then the sections `Events per metric`,
`Entities`, `Notes`, `Timed exercises`, `Goals`, `Skipped`, and for an import `Undo:` and the sync
line.

```sh example writes
exo --vault /tmp/exo-demo import wetware packages/cli/test/fixtures/wetware-export.json --dry-run
```

```text
Dry run: nothing written. Wetware export wetware-export.json (exported 2026-11-20T03:00:00Z)
Events per metric:
  metric            to import  already imported
  body.weight               2                 0
  food.meal                 3                 0
  gym.set                   8                 0
  sport.basketball          1                 0
  sport.boxing              1                 0
  sport.jump-rope           1                 0
  total                    16                 0
Entities (gym.set exercise): 2 to declare, 1 already declared
  + bench press [chest, push]
  + calf raise [legs]
Notes to create:
  + Metrics/sport.jump-rope.md (duration, min, sum, goal_week 100)
Timed exercises:
  boxing → sport.boxing (existing metric, 1 entry)
  basketball → sport.basketball (existing metric, 1 entry)
  Jump Rope → sport.jump-rope (new note, 1 entry)
Goals:
  #1 maintain total_duration_min on boxing = 210: matches sport.boxing goal_week 210
  #2 maintain total_duration_min on basketball = 120: MISMATCH, sport.basketball has goal_week 90, Wetware 120 (note not changed)
  #3 maintain total_duration_min on Jump Rope = 100: goal_week 100 on the new note sport.jump-rope
  #4 achieve max_weight_kg on Bench Press = 100: not imported (kind achieve / max_weight_kg is not a weekly minutes goal)
Skipped:
  exercise Plank Hold: timed exercise without entries
```

A real run, and a second run that finds everything imported:

```sh example writes
exo --vault /tmp/exo-demo --json import wetware packages/cli/test/fixtures/wetware-export.json --map "Jump Rope=sport.skipping" | cut -c1-20
exo --vault /tmp/exo-demo import wetware packages/cli/test/fixtures/wetware-export.json | head -1
```

```text normalized
{"status":"imported"
Nothing to import from wetware-export.json (exported 2026-11-20T03:00:00Z): everything is already imported.
```

`--json` prints one object with the keys `status`, `file`, `exported_at`, `rows` (rows per table),
`metrics` (`[{metric,to_import,already_imported}]`), `totals`, `entities` (`to_declare`,
`already_declared`), `notes`, `timed` (`how` is `resolved`, `mapped`, `created` or `mapped-created`),
`goals` (`outcome` is `matches`, `mismatch`, `set-on-new-note` or `not-imported`) and `skipped`; an
import adds `capture`, `undo` (the command), `paths`, `commit`, `sync` (the sync line) and
`sync_reason`.

### `exo panel <note-path>#<index|title> [--json] [--timeout <seconds>]`

Runs one dashboard panel the way the Obsidian plugin renders it and prints its rows, or the error the
panel would show. Agents run it on every panel before saving a note. Read-only: no lock, no writer id,
no writes. The plugin and this command both call `runPanel` in `@exoglia/core`, so for the same files
and the same day they give the same rows.

A panel is a fenced code block with the info string `exo` in any note. Its body is YAML:

````
```exo
type: bar                      # timeseries | bar | table | values | pie | heatmap
title: Boxing minutes per week # optional
range: 12w                     # optional, default 12w: Nd, Nw, Nm or Ny
goal: 210                      # optional: a number, or a note property such as goal_week
unit: min                      # optional, a display label
sql: |
  select week, sum(value) as minutes
  from events
  where metric = 'sport.boxing' and date between :from and :to
  group by week order by week
```
````

- `type` and `sql` are required; any other field name is an error (`unknown panel field "tittle"`).
  The SQL is one read query over the views of [`exo query`](#exo-query-sql---json---limit-n---timeout-seconds).
  Anything else fails with `only read queries are allowed: …`.
- Parameters are bound as values, never pasted into the SQL: `:today` (the local day, by the same rule
  as `exo status`), `:from` and `:to`, and `:<name>` for every property of the note whose name is a
  plain identifier (lists and mappings are bound as JSON text, booleans as 1 and 0). `:from` and `:to`
  come from the note's `from` and `to` properties (`YYYY-MM-DD`) when it has them, else from the
  panel's `range` ending today: `Nd` is today and the N-1 days before, `Nw` starts on the Monday N-1
  ISO weeks before the current one, `Nm` on the 1st of the month N-1 months back, `Ny` is 12×N
  months. A parameter that is not bound is an error that lists the available ones.
- Results map onto charts like this: the first column is the x axis or label and every other numeric
  column is a series. A column named `series` turns long rows into one series per distinct value.
  `values` shows the first row's numeric columns, with `<current> of <goal>, <n> remaining` when the
  panel has a goal. `heatmap` takes a column of dates and one numeric column. `pie` uses the first
  numeric column. `table` shows the rows as they are.
- At most 5,000 rows; a longer result is cut and says so. Malformed lines in the event files are
  skipped and named (on stderr here, as a notice on the panel in Obsidian). The stamp `data as of` is
  the newest `recorded_at` of any record read.
- The panel is chosen by its number in the note (1 = the first `exo` block) or by its title (exact,
  else ignoring case). A note with one panel needs no `#`. The note path is taken relative to the vault
  root, else to the current directory. `--timeout` and the output limit work as in `exo query`.

Text output: the title and type, a line with the bound dates, the goal and the data-as-of time, then
the rows as a markdown table (plus the goal progress for a `values` panel). An error exits 1 with
`exo: panel <n> ("<title>"): <message>` on stderr; argument and note errors (no such panel, no such
note) exit 1 like any usage error.

```sh example
exo --vault fixtures/vault panel "Metrics/dashboards/Sport.md#1"
exo --vault fixtures/vault panel "Metrics/dashboards/Sport.md#Top kg per exercise"
```

```text
Boxing and basketball per week (bar)
from 2026-10-19 to 2026-11-23, today 2026-11-23; data as of 2026-11-23T08:30:00.000Z
| week | boxing | basketball |
| --- | --- | --- |
| 2026-W44 | 60 | 90 |
| 2026-W45 | 90 | 0 |
| 2026-W46 | 165 | 60 |
| 2026-W47 | 180 | 45 |
| 2026-W48 | 90 | 0 |
Top kg per exercise (timeseries)
from 2026-09-07 to 2026-11-23, today 2026-11-23; data as of 2026-11-23T08:30:00.000Z
| week | series | top_kg |
| --- | --- | --- |
| 2026-W45 | cable pull vertical | 50 |
| 2026-W45 | dumbbell bench press | 68 |
| 2026-W47 | dumbbell bench press | 62.5 |
```

`fixtures/vault/Metrics/dashboards/November.md` sets `from` and `to` in its properties and holds two
broken panels. With `--json` the output is one object: `status`, `note`, `panel` (`index`, `line`,
`title`, `type`, `range`, `goal`, `unit`), `params` (`from`, `to`, `today`, `goal`), `columns`, `rows`
(objects, as in `exo query --json`), `truncated`, `data_as_of`, `notices` and `chart`, the structure
a chart adapter draws (`kind` is `series`, `table`, `values` or `heatmap`). An error is
`{"status":"error","code","message","note","panel","data_as_of","notices"}`.

```sh example
exo --vault fixtures/vault panel "Metrics/dashboards/November.md#2" 2>&1 # exit 1
exo --vault fixtures/vault --json panel "Metrics/dashboards/November.md#Syntax error" # exit 1
exo --vault fixtures/vault --json panel "Metrics/dashboards/Sport.md#3"
```

```text
exo: panel 2 ("Broken"): unknown panel type "bad-type"; use one of timeseries, bar, table, values, pie, heatmap
{"status":"error","code":"sql-error","message":"near \"as\": syntax error","note":"Metrics/dashboards/November.md","panel":{"index":3,"line":29,"title":"Syntax error"},"data_as_of":"2026-11-23T08:30:00.000Z","notices":[]}
{"status":"ok","note":"Metrics/dashboards/Sport.md","panel":{"index":3,"line":37,"title":"Boxing this week","type":"values","range":"12w","goal":210,"unit":"min"},"params":{"from":"2026-09-07","to":"2026-11-23","today":"2026-11-23","goal":210},"columns":["minutes"],"rows":[{"minutes":90}],"truncated":false,"data_as_of":"2026-11-23T08:30:00.000Z","notices":[],"chart":{"kind":"values","items":[{"label":"minutes","value":90}],"goal":{"target":210,"current":90,"remaining":120,"reached":false,"text":"90 of 210, 120 remaining"},"unit":"min"}}
```

### `exo panels fill [--dry-run] [--json]`

A one-off that adds the default panels to every metric note that has no `exo` block yet. A note with
any `exo` block, and a file under `Metrics/` that is not a valid metric note, is left alone, so a
second run changes nothing. The panels go under a `## Panels` heading before the note's closing
`---` / `**See also:**` footer (at the end when there is none); nothing else in the note changes. It
takes the clone lock while writing, needs no writer id and commits nothing: review the notes and
commit them yourself. `--dry-run` writes nothing. `exo confirm` and `exo import wetware` put the same
panels into every note they create. The panels use the note's own properties (`:metric`, `:entity`,
`goal: goal_week`), so they follow later edits to the note.

| value type | default panels |
|---|---|
| `duration`, `energy`, `number` | a 12-week bar of the metric's `agg` per week with the `goal_week` line; a values panel for the current week |
| `mass` | a 90-day line of the last value per day |
| `set` | sets per week (bar); when the metric has an `entity`: the estimated one-repetition maximum per entity per week, Epley `kg × (1 + reps / 30)`, the greatest over the sets of 1 to 12 reps that carry a weight, for the five entities with the most such sets (timeseries pivoted by the `entity` column); and the top reps per entity per week over the sets without a weight |
| `boolean`, `count` | a 26-week calendar heatmap; the current streak in days (values) |

```sh example
exo --vault fixtures/vault panels fill --dry-run
```

```text
Metrics/body.weight.md: would add 1 panel (Body weight, last 90 days)
Metrics/food.meal.md: would add 2 panels (Meal per week; Meal this week)
Metrics/gym.set.md: would add 3 panels (Sets per week; Estimated 1RM per exercise per week; Top reps per exercise per week, no weight)
Metrics/habit.read.md: would add 2 panels (Reading per week; Reading this week)
Metrics/sport.basketball.md: would add 2 panels (Basketball per week; Basketball this week)
Metrics/sport.boxing.md: would add 2 panels (Boxing per week; Boxing this week)
Dry run: 6 notes would change; nothing written.
```

```sh example writes
exo --vault /tmp/exo-demo panels fill
exo --vault /tmp/exo-demo panel "Metrics/body.weight.md"
```

```text
Metrics/body.weight.md: added 1 panel (Body weight, last 90 days)
Metrics/food.meal.md: added 2 panels (Meal per week; Meal this week)
Metrics/gym.set.md: added 3 panels (Sets per week; Estimated 1RM per exercise per week; Top reps per exercise per week, no weight)
Metrics/habit.read.md: added 2 panels (Reading per week; Reading this week)
Metrics/sport.basketball.md: added 2 panels (Basketball per week; Basketball this week)
Metrics/sport.boxing.md: added 2 panels (Boxing per week; Boxing this week)
6 notes changed; nothing committed.
Body weight, last 90 days (timeseries)
from 2026-08-26 to 2026-11-23, today 2026-11-23; data as of 2026-11-23T08:30:00.000Z
| date | kg |
| --- | --- |
| 2026-10-30 | 83.1 |
| 2026-11-06 | 82.8 |
| 2026-11-13 | 82.5 |
| 2026-11-20 | 82.2 |
| 2026-11-23 | 82 |
```

With `--json`: `{"status":"ok","dry_run":bool,"notes":[{"path","action","panels","reason"}]}`, where
`action` is `added`, `would-add`, `unchanged` or `skipped`.
