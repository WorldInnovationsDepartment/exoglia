# Data format

How the metrics log is kept on disk: files, records, metric notes and how names resolve.

<sub>[Docs](README.md) · [Development](development.md) · [Obsidian plugin](plugin.md) · [Data format](format.md) · [Commands](commands.md) · [Plan](plan.md) · [Operations](operations.md)</sub>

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
  from `git config --local exo.writer`. A writer appends only to its own files, with two
  exceptions: `exo undo` and `exo fix` append to the running clone's files even when the records
  they refer to were written by another writer, and `exo import wetware` always writes as
  `import-wetware`.
- `YYYY-MM` is the UTC month of the clock (`EXO_NOW`) at the time of the append, not the month of
  the event.
- Files are UTF-8 JSON Lines: one JSON object per line, no blank lines, final newline.
  Readers also accept a leading byte-order mark; `exo check` reports CRLF line ends (`crlf-line-ending`). The tool writes U+2028, U+2029 and U+0085 inside strings as `\u2028`, `\u2029` and `\u0085` so no line splitter tears a record; readers accept both forms.
- Lines are never edited or removed. Corrections and deletions are new records.
- `.gitkeep` files are allowed in `events/` and `registry/` and ignored by every reader.
- Only top-level `Metrics/*.md` files are considered metric notes; subfolders are ignored.
  `exo check` scans `events/` and `registry/` for stray files; `tools/` and everything else under
  `Metrics/` is not scanned.

## Records

All instants are UTC in the fixed form `YYYY-MM-DDTHH:MM:SS.sssZ` (what `Date#toISOString` prints),
so string order equals time order. Readers accept any ISO-8601 instant with `Z` or an offset and
normalise it; the tool always writes the fixed form. Ids are ULIDs (26 characters, Crockford
base32, upper case), minted by the tool and monotonic within a process. Readers ignore fields
they do not know.

### Event files (`Metrics/events/…`)

| kind | required | optional |
|---|---|---|
| `event` | `id` `ts` `recorded_at` `tz` `date` `metric` `attrs` `src` | `value` `session` `capture` `dedupe_key` |
| `capture` | `id` `recorded_at` `src` `text` | `dedupe_key` |
| `supersede` | `id` `recorded_at` `src` `target` `event` | `capture` |
| `delete` | `id` `recorded_at` `src` `target` | `capture` |

- `ts`: when it happened. `recorded_at`: when it was logged.
- `tz`: IANA zone. `date`: the local calendar day of `ts` in `tz` (`YYYY-MM-DD`), always computed
  by the tool. Invariant: `date == localDate(ts, tz)`; a record that breaks it is skipped by readers
  and reported (`date-mismatch`). All bucketing uses `date`.
- `metric`: a declared metric id. `value`: the primary quantity in the metric's unit (number).
- `attrs`: JSON object, free-form. `src`: the writer id of the file the line is in.
- `session`: groups the sets of one gym day (see "Sessions and set index").
- `capture`: id of the capture record holding the user's text for this action.
- `dedupe_key`: see `exo log`.
- `supersede.target` is the id of the ORIGINAL event; `supersede.event` is the full corrected event
  and keeps that same `id`. Its `kind` may be omitted on input (readers fill it in); `exo fix`
  always writes it. `delete.target` is an event id.

```jsonl
{"kind":"capture","id":"01KAM8X0000000000000000000","recorded_at":"2026-11-19T16:50:02.000Z","src":"relay","text":"dumbbell press 16x56, 8x68; boxing yesterday 90 min","dedupe_key":"tg:42:1001"}
{"kind":"event","id":"01KAM8X0000000000000000001","ts":"2026-11-19T16:42:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-19","metric":"gym.set","attrs":{"exercise":"dumbbell bench press","set_index":1,"reps":16,"kg":56},"src":"relay","session":"01KAM8X0000000000000000009","capture":"01KAM8X0000000000000000000","dedupe_key":"tg:42:1001:1"}
{"kind":"event","id":"01KAM8X0000000000000000003","ts":"2026-11-18T10:00:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-18","metric":"sport.boxing","value":90,"attrs":{},"src":"relay","capture":"01KAM8X0000000000000000000","dedupe_key":"tg:42:1001:3"}
```

### Resolved view

Queries never see raw lines. The resolver:

1. Collects `event` records by `id` (a duplicate id keeps the first seen, in file path order, and is
   reported as the warning `duplicate-id`).
2. Applies `supersede`: for each target the supersede with the greatest `id` wins.
3. Applies `delete`: a deleted event is dropped for good, whatever supersedes exist.
4. Ignores supersede and delete records whose target is unknown (warning `dangling-target`).
5. Orders by `ts`, then `id`. File names and line positions never matter.

Dedupe keys of every `event`, `capture` and `supersede` record count, including those of deleted
events: undoing a capture does not free its `dedupe` key.

A reader skips a line that is blank, is a git conflict marker, is not valid JSON or not an object,
has an unknown `kind` (or one that belongs to the other kind of file), or fails validation. A file
without a final newline is reported but its last line is still read. `query`, `status`,
`metrics` and `entities` print one line per problem on stderr before their result and carry on, so
stdout stays parseable: `warning: <file>:<line>: <message> (skipped; run `exo check` for details)`
when a line was left out, and `warning: <message> (run `exo check` for details)` for a missing final
newline or invalid UTF-8, where nothing is left out. `check` lists the same problems among its
findings instead.

### Sessions and set index

For metrics of value type `set`, the tool assigns:

- `session`: the session id of an existing resolved event with the same `metric` and `date` (the
  latest by `ts`, then `id`), otherwise a new ULID. All sets of one local day share one session,
  whichever exercise and writer.
- `attrs.set_index` when the batch does not give it: 1 + the number of resolved events with the
  same `metric`, `date` and entity, counting earlier events of the same batch. It is stored right
  after the entity attribute.

`exo fix` derives both again when it moves a set to another day, metric or exercise.

### Registry files (`Metrics/registry/…`)

| kind | required | optional |
|---|---|---|
| `entity` | `id` `recorded_at` `src` `metric` `entity_kind` `name` `tags` `aliases` | `description` `facets` `replaces` `capture` |
| `alias` | `id` `recorded_at` `src` `alias` `metric` | `entity_kind` `name` `capture` |
| `alias-removed` | `id` `recorded_at` `src` `alias` `metric` | `entity_kind` `name` `capture` |
| `created` | `id` `recorded_at` `src` `what` `metric` `capture` | `proposal` (required for a metric) `entity_kind` `name` |
| `merge` | `id` `recorded_at` `src` `metric` `entity_kind` `from` `into` | `capture` |
| `merge-removed` | `id` `recorded_at` `src` `metric` `entity_kind` `from` | `into` `capture` |

- An entity is a thing logged repeatedly under one metric: an exercise under `gym.set`, a book
  under `habit.read`, a food item under `food.meal`. `entity_kind` is the attribute key that holds
  it in `attrs` (`exercise`, `book`, `item`); `name` is the canonical name.
- Canonical entity names are stored NFC, lower case, single spaces (`dumbbell bench press`,
  `cable pull vertical`).
- `alias` with `entity_kind` + `name` targets that entity; without them it targets the metric.
  `entity_kind` and `name` must appear together in `alias`, `alias-removed` and `created`
  records; one without the other is invalid.
- `description` is a short text that tells an entity apart from its neighbours. `facets` is an
  object of facet name to one text value (`{"equipment":"dumbbell","muscle":"chest","movement":"push"}`);
  the facet names an entity may carry are listed by its metric note (`facets: [equipment, muscle,
  movement]`). A facet the note does not list is ignored and reported (`unknown-facet`). `tags` is
  still written (the facet values, or `[]`) so that older readers keep the line.
- `merge` says that entity `from` now is entity `into` (same metric and kind; names folded). From
  then on every name of `from` resolves to `into`, and the views show its events under `into`'s
  canonical name; no event line changes. Merges chain (A into B into C ends at C). `merge-removed`
  withdraws the merge of `from`. A rename is a new declaration plus a merge of the old name into it.
- `entity.replaces` is the id of the declaration the new one redeclares on purpose; `exo entity set` and `exo entity rename` fill it with the declaration in effect. The registry reports no `entity-conflict` between a declaration and what it replaces, directly or through a chain. Old lines without it stay valid.
- `created.what` is `metric` or `entity` (an entity creation carries `entity_kind` and `name`).
  `created.capture` is the capture of the write that made it. `created.proposal` is the ULID of the
  confirmed proposal: always present for a metric; for an entity only when it was created together
  with a new metric by `exo confirm` (an entity created by a batch hint names only its capture).
- Merge rule: entity declarations merge by (`metric`, `entity_kind`, folded `name`); the record with
  the greatest `id` wins. Learned aliases are added to the winner: the registry takes the greatest
  `alias` id and the greatest `alias-removed` id for each alias and target, whatever the order of the
  records, and the alias is in effect when the `alias` id is the greater. The tool mints the ids of
  new `alias`, `alias-removed` and `entity` records to sort after the records they must override, so
  a clone whose clock is behind still gets its answer applied. A merge is in effect while the
  greatest `merge` id of its `from` is greater than the greatest `merge-removed` id of that `from`.
- Conflicts are reported by `exo check` (and on stderr by `metrics` and `entities`), never fatal,
  and never block logging of unrelated names. All are warnings:

  | code | meaning |
  |---|---|
  | `alias-conflict` | a folded name (id, title, alias or learned alias) names two different metrics, or two different entities of one metric; the name then asks instead of resolving |
  | `entity-conflict` | the same entity declared by different writers with different tags or facets (unless the later declaration `replaces` the earlier one), or under different kinds; the later declaration wins |
  | `entity-kind-mismatch` | an entity whose kind differs from the `entity:` key of its metric |
  | `unknown-entity` | a learned alias that targets an entity nobody declared |
  | `duplicate-metric` | two notes declare the same metric id; the note named `<metric>.md` (else the first by path) is used |
  | `file-name-mismatch` | a metric note whose file name is not `<metric>.md` |
  | `unknown-facet` | an entity declaration carries a facet its metric note does not list; the facet is ignored |
  | `merge-undeclared` | a merge whose source or target is not declared; the merge is ignored |
  | `merge-cycle` | merges in effect that form a cycle; the one with the greatest id is ignored on every clone |

  A metric's unit cannot conflict between writers, because the unit lives only in the note: two
  different units can only meet through two notes declaring the same id (`duplicate-metric`).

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
facets: [equipment, muscle, movement]  # optional: the facet names its entities may carry
---
```

- A note is a metric note when `type: metric` and `metric:` are present. The file name should be
  `<metric>.md` (`file-name-mismatch` otherwise).
- `metric` and `value_type` are required. `title` defaults to the metric id. `agg` defaults by value
  type: `sum` for `duration`, `energy`, `count` and `number`; `last` for `mass`; `count` for
  `boolean` and `set`. `aliases` and `tags` take a list or one string. `goal_week` and
  `goal_month` are positive numbers. `entity` and each name in `facets` match `^[a-z][a-z0-9_]*$`;
  a note without `facets` lets its entities carry none. Other properties are
  ignored. An invalid metric note is an error in `exo check`, and its metric does not exist for
  every other command.
- Metric ids match `^[a-z][a-z0-9]*(\.[a-z0-9][a-z0-9_-]*)+$`.
- Tools never edit an existing note, with one exception: `exo panels fill`, run by hand, adds the
  default dashboard panels to notes that have none. `exo confirm` may create a new note for a new
  metric; a new note carries the default panels of its value type (see `exo panels fill`).

| value_type | unit | `value` | accepted input units | allowed range |
|---|---|---|---|---|
| `duration` | `min` | required | `min` `h` `s` (also `хв` `год` `с`) | 0 < v ≤ 1440 |
| `mass` | `kg` | required | `kg` `g` `lb` (also `кг` `г`) | 0 < v ≤ 500 |
| `energy` | `kcal` | required | `kcal` `kj` (also `ккал`) | 0 ≤ v ≤ 20000 |
| `count` | free | required, integer | none, or the metric's unit | 0 ≤ v ≤ 100000 |
| `number` | free | required | none, or the metric's unit | finite |
| `boolean` | free | optional, defaults to 1 (`true` and `false` are taken as 1 and 0) | none | 0 or 1 |
| `set` | free (e.g. `sets`) | must be absent | — | see below |

For `duration`, `mass` and `energy` the note's `unit` must be the canonical one shown. For the other
types `unit` is a free label (or absent) used only for display. Input units are matched ignoring
case. The range is checked after conversion.

`set` attributes: `reps` integer 1..1000 (required); `kg` number 0 < kg ≤ 500, or null/absent for
bodyweight; `lb` is accepted on input and converted to `kg` (giving both is an error); `set_index`
integer ≥ 1 (assigned when absent); optional `rpe` 1..10, `set_type` string, `height_cm`
0 < v ≤ 500, `distance_km` 0 < v ≤ 1000 (the optional ones may also be null). Other attributes pass
through. Converted numbers (units and `lb`) are rounded to at most 3 decimals; a value already in the
metric's unit is stored as given. An out-of-range value rejects the whole batch and the error names
the event, the field and the allowed range.

## Name resolution

Deterministic, never done by a language model.

- `fold(s)`: NFC, lower case, diacritics stripped from Latin letters only (Cyrillic `й`, `ї`, `ё`
  are kept), typographic apostrophes and dashes normalised, zero-width characters dropped,
  whitespace collapsed and trimmed.
- Scope for a metric name: every metric id, `title` and alias (from notes and learned aliases).
  Scope for an entity name under a metric: every entity `name` and alias of that metric.
- **exact**: the folded name equals a folded candidate of exactly one target. Resolves at once,
  following merges to the entity they end at. When several targets match exactly, the best rank
  wins (id or name, then title, then declared alias, then learned alias). Targets that still tie
  resolve to the one that has a learned alias in effect for exactly that name, when only one has;
  otherwise the name is **unresolved** and its candidates are all of them. A `same_as` hint for
  such a name records the alias and, in the same write, an `alias-removed` for every learned alias
  of that name that points elsewhere, so the answer holds on every clone.
- **close**: best score ≥ 0.8, where score = max(1 − levenshtein/maxLength, token Jaccard) on folded
  strings. Never resolved by the tool: the name is **unresolved**, with the close matches first
  among its candidates.
- **none**: an entity name is **unresolved** with every entity of its metric as candidates; a metric
  name gets a creation proposal for a new metric (`exo confirm`).
- Candidates of an unresolved entity name: the close matches (best first), then the entities that
  share a word with it (a misspelt word counts from a ratio of 0.75: `bech press` ranks both
  `barbell bench press` and `dumbbell bench press` here, best first), then every other entity of the
  metric by name, each with its description, facets and other names. The ranking never resolves
  anything; only a hint in the batch (`same_as`, `create`) does.
- A name with no letter or digit is rejected (`bad-name`).
- A value in `metric` that no note declares is resolved like a `name` (exact id, title or alias,
  then close, then none).
- A metric without `entity` in its note has no vocabulary: its attributes are stored as given and
  never resolved.
