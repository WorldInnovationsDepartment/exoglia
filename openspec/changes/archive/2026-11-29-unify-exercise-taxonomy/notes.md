# Notes

## Rehearsal of the migration on a copy (2026-11-25)

Task 8.1 written and rehearsed (8.3 on a copy). Nothing in the vault outside this folder was touched; the real-vault steps (7.1 to 7.4, 8.4) are still open.

**Setup.**

1. Build: the bundling step of `scripts/release.ts` (Bun.build of `packages/cli/src/bundle.ts`, shebang, sql.js wasm inlined) run from the uncommitted working tree of `~/my/projects/exoglia` into a scratch folder, not `bun run release`, because that one overwrites `dist/` in the repository and by default copies into a vault. `exo --version` prints `exo 0.1.0`, the same version as the build in the vault today: the release step does not bump the version, so the check of 7.1 ("shows the new version") cannot tell the two builds apart. The self-test passes (SQLite 3.54.1).
2. Copy: a new git repository with no remote, holding a copy of `Metrics/`, with `exo.writer=mac` and `exo.tz=Europe/Kyiv`. The old build's `exo check` on it: `ok: 0 errors, 0 warnings, 5 files checked`.
3. On the copy: the new build in `Metrics/tools/exo.js`, the note edits of 7.3 and the AGENTS.md edits of 7.2 (one patch, applies cleanly to the vault: `git apply --check` passes). `exo check` after them and before any migration record: `ok: 0 errors, 0 warnings, 5 files checked`. The three changed panels run clean with `exo panel`.
4. Every command shown in the rewritten `Metrics/AGENTS.md` ran as written on a throwaway clone of the migrated copy (placeholders replaced by real ids and names), all exit 0. The `exo confirm` line needs a pending new metric, and a new metric named only in Cyrillic needs `suggest.metric` before it returns `pending`.

**Data against the tables.** Before scripting, every affected set was printed with `exo query` and compared with decision 9 row by row. Every row agrees: row 1 has 5 sets (15x26 10x30 7x34 5x34 5x32, set 1 to 5 of 2026-07-26), row 2 has 6, row 3 has 1, row 4 has 5, row 5 has 5, row 6 has 25 sets on exactly 07-10, 07-23, 08-03, 08-09, 09-12 and sets 3 to 6 of 11-04, row 7 has 4, row 8 has 5 + 5, and row 9 has the two `reps 4, 20 kg` events. Nothing disagreed.

**`migrate.sh`.** Run as `bash migrate.sh <vault> [--no-sync]`. It writes only through the vault's own `exo` and reads with `exo query --json`. Order: preconditions (new build, `facets` in `gym.set.md`, `exo check` clean), a check of all 63 events before any write, the registry part (4 renames, 3 merges, 13 `entity set`, 21 aliases), then the event part (1 `undo --event` of 5 ids, 58 `fix`). The event ids are those of the Wetware import, which never changes; before every change the script asserts the event's date, exercise, set order, reps and kg. An event in any other state than "original" or "already corrected" stops the script before its first write. Each write carries `--text` naming the change and the row, and each event write a `--dedupe` key, so every correction is traceable to a capture.

**Run 1 (on the copy, `--no-sync`).** 101 commits, about 110 s.

| Check | Result |
|---|---|
| `exo entities --metric gym.set` | 13 exercises, each with description, facets and aliases |
| `exo check` | `ok: 0 errors, 0 warnings, 6 files checked` |
| gym sets in all | 359 (364 minus 5 deleted) |

Sets per exercise (`select entity, count(*), min(kg), max(kg) from events where metric = 'gym.set' group by entity`):

| Exercise | Sets | Expected | Min kg | Max kg |
|---|---|---|---|---|
| barbell bench press | 27 | 27 | 50 | 90 |
| dumbbell bench press | 64 | 64 | 44 | 80 |
| lat pulldown | 52 | 52 | 45 | 80 |
| seated cable row | 48 | 48 | 40 | 85 |
| dip | 30 | 30 | | |
| squat | 1 | 1 | | |
| biceps curl | 54 | 54 | 24 | 36 |
| overhead press | 26 | 26 | 24 | 44 |
| hyperextension | 32 | 32 | | |
| leg press | 12 | 12 | 50 | 100 |
| pull-up | 5 | 5 | | |
| chest press machine | 5 | 5 | 40 | 80 |
| mid delt pull | 3 | 3 | 27.5 | 27.5 |

No dumbbell exercise keeps a per-hand weight: the lightest `dumbbell bench press` set is 44 kg, `biceps curl` 24 kg and `overhead press` 24 kg (totals). `hyperextension` has no weight left at all. `lat pulldown` runs from 2026-07-16 to 2026-11-23 and `seated cable row` likewise, each under one name.

Panels after the migration (12-week range): `gym.set.md#Estimated 1RM per exercise per week` and `dashboards/Sport.md#Estimated 1RM per exercise per week` show five series, one per exercise (biceps curl, dumbbell bench press, lat pulldown, overhead press, seated cable row); `gym.set.md#Top reps per exercise per week, no weight` shows dip, hyperextension and squat.

**Run 2.** Exit 0, every step reports "skip" or "Nothing written", no commit, both `mac.jsonl` files byte for byte unchanged.

**Failure test.** On a pre-migration clone with one row-6 set changed to 5x17, the script stopped at the check with `row 6 01M83JYJ0J3CJEWDKKW3P94AEQ: expected 2026-07-23 biceps curl set 3 5x18, found: ... 5x17` and wrote nothing.

**Git on the copy.** The migration commits change only `Metrics/registry/mac.jsonl` (new file, 45 lines: 17 `entity`, 7 `merge`, 21 `alias`) and `Metrics/events/2026-11/mac.jsonl` (163 appended lines: 100 `capture`, 5 `delete`, 58 `supersede`). No existing line of any `.jsonl` file was removed or changed. The other changes are the tool and the four notes from step 3.

**Notes for the real run.**

1. Run the script only after the build, the note edits (7.3, it checks `facets` in `gym.set.md`) and AGENTS.md (7.2) are in the vault. Without `--no-sync` every one of its roughly 100 writes commits and pushes.
2. A moved set (rows 2, 3, 5) keeps its `set_index` on the new exercise, because that day has no other sets of it.
3. The Sport dashboard panel keeps that dashboard's top-five subquery (most sets in the range, ties by name), counted over the sets the panel can draw (with a weight, 1 to 12 repetitions), so a bodyweight exercise does not take one of the five places with no line.
4. Besides removing `entity: item`, the rehearsal patch rewrites two sentences of `food.meal.md` that still described the food as an entity in `item`. They now name the free-text `description`, as the skill does. Drop those two lines from the patch if the user wants only the property removed.

## Blind skill test (task 6.5), 2026-11-25

An agent given only `skills/metrics/SKILL.md` processed ten dictated messages against a clone of the migrated scratch vault. Result: 10 of 10 logged, 0 questions to the user, `exo check` 0 errors and 0 warnings.

| # | Message | Landed under | Path |
|---|---|---|---|
| 1 | dumbbell press 16x56, 8x68, 6x72 | dumbbell bench press | alias, first send |
| 2 | upper cable pull 12x65, 10x75, 8x75 | lat pulldown | alias, first send |
| 3 | that seated cable row to the waist, forgot what it is called | seated cable row | unresolved, then `same_as` chosen by description |
| 4 | pressed dumbbells for chest with 28s, 15 reps, then with 34s for 6 | dumbbell bench press, 15x56 and 6x68 | unresolved, then `same_as`; per-dumbbell weight doubled |
| 5 | dips 15, 12, 10 | dip | alias, first send |
| 6 | barbell squats 10x60, 8x80, 5x100 | barbell squat (created) | unresolved, then `create`; bodyweight `squat` was rightly not reused |
| 7 | bench 10x80, 5x90 | barbell bench press | unresolved, then `same_as` (chosen by weight) |
| 8 | did some biceps today too, went fine: 12x28, 8x32 | biceps curl | alias, first send; noun phrase taken from the sentence |
| 9 | lunch: rice with chicken 520 kcal | food.meal, 520 kcal | no vocabulary, first send |
| 10 | boxing yesterday 90 min | sport.boxing, 2026-11-24 | alias, first send |

Observations: a bare `NxK` on a dumbbell exercise is stored as said (the total), which is the agreed rule. A short form such as "bench" costs one extra round trip with the tool the first time, then it is an alias.

## Real vault, 2026-11-25 (tasks 7.1-7.3, 8.2-8.4)

- Installed the new build to `Metrics/tools/exo.js` and the skill to `.claude/skills/metrics/` and `.agents/skills/metrics/`. `exo --version` still prints 0.1.0: nothing bumps the version, so the build is told apart by its behaviour (the `entity` command exists), not by the number.
- Applied the note edits (`Metrics/AGENTS.md`, `gym.set.md`, `food.meal.md`, `dashboards/Sport.md`). They are uncommitted, as are the tool and the skill.
- All check rows were decided by the user on 2026-11-24 (design.md, status column) and are in `migrate.sh`.
- Ran `migrate.sh <vault> --no-sync` under writer `mac`. Result: 13 exercises; 359 gym sets; barbell bench press 27, dumbbell bench press 64, lat pulldown 52, seated cable row 48, dip 30, squat 1; `exo check` 0 errors, 0 warnings. Only appended lines: 45 in `Metrics/registry/mac.jsonl`, 163 in `Metrics/events/2026-11/mac.jsonl`; no line removed anywhere. 103 local commits, not pushed.
- Panels run from the command line with one series per exercise. Not yet looked at in Obsidian (9.1).
- Full test suite of the tool: 1037 pass, 3 fail; the 3 are 5-second timeouts in `fix.test.ts` under load, and that file passes alone (23 of 23).
- Previous build and skill are kept for rollback in the session scratchpad (`backup/`), and in git history.
