# Design

## Context

See `proposal.md` for the motivation. The facts that shape the approach:

- **Two repositories.** The tool's source is in `~/my/projects/exoglia` (`packages/core`, `packages/cli`, `skills/metrics`). The vault holds the data, the metric notes, a released build (`Metrics/tools/exo.js`) and an installed copy of the skill.
- **An entity is identified by its name.** The registry keys an entity by metric, kind and folded name. Events store the name as text in `attrs` (`"exercise": "vertical pull"`). There is no entity id.
- **Everything is append-only and per writer.** 660 of the 678 event lines belong to the writer `import-wetware`. The Mac may not touch that file; it can only append supersede and delete records to its own.
- **Registry record kinds today:** `entity`, `alias`, `alias-removed`, `created`. The `events` view is built in memory from the files on every query, and `attrs` is serialised there.
- **Logging today parks a batch** whenever a name is unknown and waits for `exo confirm`. `same_as`, `create` and `suggest` exist as batch fields but only shape the question.
- **`exo undo` works on a whole capture.** The Wetware import is one capture, so a single wrong set cannot be deleted today.

## Goals / Non-Goals

**Goals:**

- One canonical name per exercise, with history under two names shown as one series, and no event line rewritten.
- Logging never asks the user about an exercise; a wrong guess costs one registry record to repair.
- A progress chart that compares sets of different repetition counts.
- The existing history cleaned, with every correction traceable to a record.

**Non-Goals:**

- No stable entity ids (decision 1).
- No food catalogue and no vocabulary for food.
- No single taxonomy across sports and exercises; boxing and basketball stay metrics.
- No language model inside the tool. The tool stays deterministic; the agent supplies the judgment.

## Decisions

### 1. Merge records instead of entity ids

A new registry record `merge` says that one entity now is another: `{kind: "merge", metric, entity_kind, from, into}`. A `merge-removed` record withdraws it. Resolution follows merges to the entity they end at. A rename is a new declaration plus a merge of the old name into it.

*Alternative considered:* give each entity a stable id and store the id in events. It was rejected because all 400 existing gym events and every writer would need migrating, and the import writer's file cannot be changed. A merge record gives the same result (rename and merge without touching events) with one new record kind, and the old name keeps working as an alias for free. This replaces the "stable id" idea from the exploration.

### 2. Canonical names are applied when the views are built

The loader that fills the in-memory `events` table already serialises `attrs`. It will replace the entity attribute with the canonical name and fill a new `entity` column. Existing panels that read `json_extract(attrs, '$.exercise')` keep working unchanged, and new queries can use `entity`. The file keeps the name as it was written.

*Alternative considered:* rewrite events with supersede records on every merge. Rejected: a merge of two exercises would append a hundred records, and withdrawing it would append a hundred more.

### 3. Facets replace tags

An entity record gains `description` (text) and `facets` (an object of name to one value). `gym.set` lists its facets in the note: `facets: [equipment, muscle, movement]`. Values used now:

| Facet | Values |
|---|---|
| `equipment` | barbell, dumbbell, machine, cable, bodyweight |
| `muscle` | chest, back, shoulders, arms, legs, core |
| `movement` | push, pull, squat, hinge, curl, raise |

The values are not a closed list in the tool; the skill names them. `tags` stays readable for old records, and the `entities` view fills `tags` from the facet values so old queries still return something sensible.

A redeclaration made by `exo entity set` or `exo entity rename` carries `replaces: <id of the declaration it saw>`. The registry does not report an `entity-conflict` between a declaration and the one it replaces, so giving facets to an exercise that the import declared is not a conflict, while two clones that declare the same exercise differently without knowing of each other still are. (Added during apply: the migration would otherwise leave one warning per redeclared exercise.)

*Why one value per facet:* a chart or a filter needs one group per exercise. The old list mixed three axes and nobody could filter by it.

### 4. The agent decides; the tool applies the hint at once

```
batch with unknown name
        |
        v
tool: unresolved + candidates (close matches, then all entities with facets)
        |
        v
agent picks:  same_as "<existing>"   or   create + suggest {name, description, facets}
        |
        v
tool: one write = capture + alias or entity + events;  summary says what was learned
```

- An unknown name with no hint writes nothing and parks nothing. The round trip is between the agent and the tool, not with the user.
- `same_as` writes an alias record; `create` writes an entity record whose canonical name comes from `suggest.name`, with the dictated name as its first alias, and a `created` record that names the capture (the `proposal` field becomes optional for entities).
- The same applies to an alias of an existing metric ("sparring" means `sport.boxing`).
- **A new metric still asks once.** It creates a note in the vault with a unit and an aggregation, it is rare, and notes belong to the user. This is an assumption drawn from "do not pester the user", which was said about exercises; it is the only question that remains.
- The look-alike rule stays: a `create` whose name differs from an existing one only by look-alike letters, punctuation or spacing is rejected.

*Alternative considered:* log an unknown name as it is and sort it out later in a review. Rejected because it leaves temporary duplicates in the chart, and the agent can decide on the spot.

### 5. Vocabulary is per metric, switched by `entity`

A metric with `entity` in its note has a vocabulary and resolves names; a metric without it has none. `food.meal` loses `entity: item`. Its 263 imported events carry no `item` anyway, only `description`, so nothing in the data changes. `habit.read` keeps `entity: book` and gets the same no-question behaviour. No new property is needed.

### 6. Dumbbell weight is the sum, and the rule lives in the skill

The tool cannot know whether "28" was said per dumbbell. The skill reads the exercise's `equipment` facet from the candidates or from `exo entities`, and for `dumbbell` sends the total. This is why `equipment` is a facet and not free text.

### 7. Estimated one-repetition maximum by Epley, sets of 1 to 12 repetitions

`e1RM = kg × (1 + reps / 30)`, greatest value per exercise per week, over sets that carry a weight and have 1 to 12 repetitions. The formula is unreliable above about 12 repetitions and would let a warm-up of 20x50 outrank a working set. A week with only longer sets shows a gap. Sets without a weight go to a second panel, top repetitions per week. Both are plain SQL in the panel, so the number can be changed in the note without a release.

### 8. Single-event delete as `exo undo --event <id>...`

It appends one delete record per id, with an optional `--text` and `--dedupe` like the existing undo. It is needed for the five duplicated sets and is the natural answer to "delete that one set".

### 9. History is migrated with the new commands, from a reviewed script

The migration runs the released commands (`exo entity ...`, `exo alias add`, `exo fix`, `exo undo --event`) from a shell script kept in this change folder, under the writer `mac`. Nothing is written by hand. The script is generated from the two tables below, shown to the user, and run after his yes. Rows marked **check** were not to run until he decided them; he decided all of them on 2026-11-24 (status column).

#### Merged taxonomy (16 entities become 13)

| Canonical name | Equipment | Muscle | Movement | Merged in | Aliases to add |
|---|---|---|---|---|---|
| `barbell bench press` | barbell | chest | push | `bench press` | barbell bench press, bench press, barbell press |
| `dumbbell bench press` | dumbbell | chest | push | | dumbbell press, dumbbell bench press |
| `chest press machine` | machine | chest | push | | machine press, machine chest press |
| `lat pulldown` (new) | cable | back | pull | `vertical pull`, `cable pull vertical` | upper cable pull, pull vertical |
| `seated cable row` (new) | cable | back | pull | `horizontal pull`, `cable pull horizontal` | lower cable pull, pull horizontal |
| `pull-up` | bodyweight | back | pull | | pull-ups |
| `dip` (new) | bodyweight | chest | push | `dips` | dips, parallel bar dips |
| `overhead press` | dumbbell | shoulders | push | | overhead press, seated dumbbell press |
| `biceps curl` | dumbbell | arms | curl | | biceps, biceps curl |
| `mid delt pull` (name unknown, kept) | cable | shoulders | raise | | |
| `hyperextension` | bodyweight | back | hinge | | hyperextension |
| `leg press` | machine | legs | push | | leg press |
| `squat` (new) | bodyweight | legs | squat | `squats` | squats |

Evidence for the two pull merges: the Ukrainian and the English name never occur on the same day, cover the same months and carry the same weights (45 to 85 kg). `bench press` holds only barbell weights (50 to 90 kg), so it is the barbell exercise.

#### Event corrections

| # | Events | Now | Becomes | Status |
|---|---|---|---|---|
| 1 | `barbell bench press`, 2026-07-26, first 5 sets: 15x26 10x30 7x34 5x34 5x32 | duplicate of `dumbbell bench press` 15x52 10x60 7x68 5x68 5x64 of that day, per dumbbell | deleted | sure |
| 2 | `barbell bench press`, 2026-07-14, 6 sets: 13x32 13x32 7x36 6x36 6x36 3x36 | dumbbell sets per dumbbell; the barbell of that day is under `bench press` | `dumbbell bench press`, 64 64 72 72 72 72 kg | sure |
| 3 | `barbell bench press`, 2026-09-12, 1 set: 12x26 | same | `dumbbell bench press`, 52 kg | sure |
| 4 | `dumbbell bench press`, 2026-08-03, 5 sets: 15x30 15x32 15x32 15x32 9x32 | per dumbbell | 60 64 64 64 64 kg | sure |
| 5 | `barbell bench press`, 2026-09-27, 5 sets: 12x56 8x60 7x64 6x68 5x68 | steps of 4 kg look like dumbbell totals | `dumbbell bench press`, weights unchanged | decided: yes |
| 6 | `biceps curl`, 25 sets with 12 to 18 kg (2026-07-10, 07-23, 08-03, 08-09, 09-12, and the last four sets of 11-04) | per dumbbell; later sets are 24 to 32 kg | weight doubled | decided: yes |
| 7 | `overhead press`, 2026-07-10, 4 sets: 20x14 20x16 20x16 20x16 | per dumbbell | weight doubled | decided: yes |
| 8 | `overhead press`, 2026-11-13 (5 sets of 10x16) and 2026-11-19 (5 sets of 5x22) | unclear: later than the switch to totals, but 16 and 22 kg totals are light next to 5x32 on 11-08 | per dumbbell: weight doubled (32 and 44 kg) | decided: yes |
| 9 | `hyperextension`, 2026-07-28 and 2026-08-19, one event each: reps 4, 20 kg | likely "4 sets of 20" read as 4 repetitions at 20 kg | reps 20, no weight | decided: yes |

Row 6 carries a doubt worth stating: doubled, the July sets read 20x32, while in the autumn 8x32 is a working set. Either the early repetitions count both arms in turn, or the early weights were lighter totals. The user knows which.

Left as they are: `barbell bench press` on 2026-07-26 (15x60 10x80 9x80) and 2026-09-04 (15x60 10x70 6x80 6x80 6x80) are real barbell sets. `dip` on 2026-08-03 has one set of 60, probably a day total.

## Risks / Trade-offs

- **[The agent guesses wrong and nobody notices]** → The reply states every learned name in one line; the alias, the merge and the created entity are each withdrawn by one command; undoing the capture withdraws its aliases. `exo entities` shows every name that points at an exercise.
- **[The agent creates near-duplicates over time]** → The tool always returns the full candidate list with descriptions before a `create` is possible, the look-alike rule still rejects trivial variants, and merging is cheap. A later change can add a periodic review if duplicates appear in practice.
- **[Old skill with the new tool]** → The old skill waits for `pending` on an unknown exercise and would stall on `unresolved`. The skill and the build are released together and the agent host is updated in the same step (migration plan).
- **[A merge cycle from two clones]** → The merge with the greatest id in the cycle is ignored on every clone and `exo check` reports it, so both clones still agree.
- **[Re-running the Wetware import]** → Its dedupe keys stop events from being appended again, but it may redeclare `bench press` with a newer id. The merge still applies because it is keyed by name. A test covers a re-import after the migration.
- **[Corrections to the history are partly inference]** → Only rows marked sure run without a decision; every correction is a supersede or delete record and can itself be superseded.
- **[Epley flatters or hides some weeks]** → The 12-repetition cut-off is a panel setting, not tool logic.

## Migration Plan

1. Release the tool and the skill from `~/my/projects/exoglia`; the old registry and events must read unchanged (no record is rewritten, new fields are optional).
2. Copy the build and the skill into the vault, update `Metrics/AGENTS.md`, `Metrics/gym.set.md`, `Metrics/food.meal.md` and `Metrics/dashboards/Sport.md`.
3. Update the agent host (`relay`) to the same build and skill before it logs again.
4. Run the registry part of the migration (declarations, merges, aliases), then the event corrections marked sure, then the checked rows after the user's decisions.
5. Verify: 13 rows in `exo entities --metric gym.set`, set totals per exercise as computed in the tasks, `exo check` clean.

**Rollback.** Registry: withdraw the merges and aliases; the old entities are still declared. Events: supersede again with the old values, or leave them, since the original lines are intact. Tool: put the previous `exo.js` back; it ignores the record kinds it does not know and reports them, so it shows the pre-merge names.

## Open Questions

- **`mid delt pull`.** Three sets of 10x27.5 on one day. Is it a cable lateral raise, a face pull or a machine? It stays under its current name with the facets above until the user names it; renaming later is one command.
- **Boxing counted twice.** The import has 90-minute sessions on 2026-10-31, 11-03 and 11-07, and the Wednesday-and-Friday backfill added 10-30, 11-04 and 11-06. If these are the same sessions, three events should be deleted. Not part of this change.
- **Missing hyperextension sets.** If row 9 is right, six sets were never recorded. Adding them is a new log, not a correction.
