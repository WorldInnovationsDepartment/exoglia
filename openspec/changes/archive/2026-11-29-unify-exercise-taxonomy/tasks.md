# Tasks

> Code lives in `~/my/projects/exoglia`, outside this vault, and needs the user's go-ahead at the start of the apply session. Groups 1 to 6 are done there with `bun test`; groups 7 to 9 are done in the vault. Tasks marked **(user)** need the user's decision or hands. Vault data is written only through the released `exo` commands, never by hand.

## 1. Registry model: facets, description and merges

- [x] 1.1 Add `description` and `facets` to the entity record and `merge` / `merge-removed` to the registry record kinds in `packages/core` (`types.ts`, `records.ts`), all optional for old lines. Verify with record tests: an old tags-only entity line still validates, a merge line round-trips, and an unknown facet type is rejected.
- [x] 1.2 Read `facets: [...]` from a metric note and reject an entity declaration that carries a facet the note does not list. Verify with registry tests for the allowed and the rejected case, and that a note without `facets` accepts none.
- [x] 1.3 Make resolution follow merges to the entity they end at, with the "newest merge beats every withdrawal" rule and chains (A into B into C). Verify with registry tests: exact name of a merged entity, alias of a merged entity, a withdrawn merge, a chain, and the same result when the files are read in the opposite order.
- [x] 1.4 Detect merge cycles and merges with an undeclared source or target; ignore the merge with the greatest id in a cycle and report both as warnings. Verify with a two-writer fixture that both read orders ignore the same record and that `exo check` prints the warning.

## 2. Views and queries

- [x] 2.1 Fill a new `entity` column of the `events` view with the canonical name and rewrite the entity attribute inside `attrs` to the same value when the views are built. Verify with view tests that `entity` and `json_extract(attrs, '$.exercise')` agree after a merge and that a metric without `entity` has a null column and untouched `attrs`.
- [x] 2.2 Extend the `entities` view with `description`, `facets` (JSON) and all resolving names in `aliases`; drop merged-away entities from it; fill `tags` from the facet values. Verify with a query test that filters `json_extract(facets, '$.equipment') = 'dumbbell'` and gets each exercise once.
- [x] 2.3 Make `exo entities` print description, facets and every name per entity, with `--json` to match. Verify with a command test against a merged fixture.

## 3. Logging without questions

- [x] 3.1 Return the outcome `unresolved` for an entity name with no exact match and no hint: write nothing, park nothing, list each name once with close matches first and then the other entities of the metric with description and facets. Verify with batch tests for an unknown name, a close spelling, a name that fits two entities, and two unknown names in one batch.
- [x] 3.2 Apply `same_as` for an entity or an existing metric in the same write as the events (alias record plus events plus capture, or nothing). Verify with write tests that the alias resolves exactly on the next batch, that an unknown `same_as` writes nothing and lists the closest entities, and that a failed append leaves no alias behind.
- [x] 3.3 Apply `create` with `suggest: {name, description, facets}` in the same write: entity record with the dictated name as alias, a `created` record that names the capture and no proposal, then the events. Keep the look-alike rejection and reject a canonical name that already resolves. Verify with write tests for each of the three cases.
- [x] 3.4 Keep parking and `exo confirm` only for a new metric, and remove the entity paths from the pending store. Verify that the existing confirm tests for a new metric still pass, that a proposal for a metric still expires and applies once, and that no test expects `pending` for an entity.
- [x] 3.5 State learned aliases and created entities in the logging summary, in text and in `--json`, and group sets by canonical name. Verify with summary tests for a learned alias, a created entity and a batch that taught nothing.
- [x] 3.6 Check that `exo undo <capture>` withdraws the aliases the capture taught under the new one-write path and leaves created entities in place. Verify with an undo test after 3.2 and after 3.3.

## 4. Registry and deletion commands

- [x] 4.1 Add `exo alias add <metric> "<alias>" "<entity or metric>"` and `exo alias rm`, with `--text` and `--no-sync`. Verify with command tests: the alias resolves, removing it makes the name unresolved again, an unknown target writes nothing and lists the closest entities.
- [x] 4.2 Add `exo entity merge <metric> "<from>" "<into>"` and `exo entity unmerge <metric> "<from>"`; the merge result reports how many events moved. Verify with command tests for a merge, its withdrawal, a merge across kinds (rejected) and a merge that would close a cycle (rejected).
- [x] 4.3 Add `exo entity rename <metric> "<old>" "<new>"` (new declaration with the old description and facets, then a merge) and `exo entity set <metric> "<name>" [description="..."] [<facet>=<value>...]`. Verify that after a rename both names resolve to the new one and that `set` rejects a facet the note does not list.
- [x] 4.4 Add `exo undo --event <id>...` with `--text` and `--dedupe`. Verify with tests: the named events disappear from queries, the rest of the capture stays, an unknown id writes nothing, and a second request with the same key changes nothing.
- [x] 4.5 Make `exo fix <event-id> exercise="<name>"` resolve the new name by the logging rules and reject one that does not resolve. Verify with a fix test that moves a set between two exercises and doubles its weight in one command.
- [x] 4.6 Add the new commands to `exo --help` and to the README command list. Verify that the readme test passes and that each documented command runs as written against the fixture vault.

## 5. Check

- [x] 5.1 Warn in `exo check` about an event whose entity name resolves to no entity, and about the merge problems of 1.4. Verify with checker tests and that the check of an untouched copy of today's vault still reports 0 errors.
- [x] 5.2 Test a second run of the Wetware import on a migrated fixture. Verify that it appends no event, that the merged names still resolve to their targets, and that set totals per exercise do not change.

## 6. Panels and skill

- [x] 6.1 Replace the top-weight template for set metrics in `packages/core/src/panel-templates.ts` with the estimated one-repetition maximum panel (top five entities, sets of 1 to 12 repetitions with a weight) and add the top-repetitions panel for sets without a weight. Verify with panel tests: a week with 5x90 and 20x50 gives 105, a bodyweight exercise appears only in the repetitions panel, and both panels run on an empty log.
- [x] 6.2 Rewrite the naming rules of `skills/metrics/SKILL.md`: the `unresolved` answer and how to pick from candidates, `same_as` and `create` with `suggest` on the second send, never asking about an entity, the noun phrase as the exercise name, English canonical names with facets from the fixed value lists, the one-line "learned" reply, and the one-sentence corrections (`exo fix`, `exo alias rm`, `exo entity merge`). Keep the question only for a new metric. Verify that `packages/cli/test/skill.test.ts` passes with examples updated to the new answers.
- [x] 6.3 Add the dumbbell rule to the skill: `kg` is the total of both dumbbells for an exercise with equipment `dumbbell`, a per-dumbbell statement is doubled, and the reply shows the stored total. Verify with a skill example for "with 28" that logs 56.
- [x] 6.4 Drop `item` as an entity from the skill's `food.meal` rules: one event per food with kcal and a free-text `description`, nothing asked. Verify with a dry run of a meal never seen before that returns `logged`.
- [x] 6.5 Run a blind test as in the Wetware import: give an agent only the new skill and ten dictated messages (Ukrainian names, a forgotten name described in words, a per-dumbbell weight, one new exercise) against a copy of the vault. Verify that every message is logged without a question to the user and that the summaries name the expected canonical exercises; record the result in the change notes.

## 7. Release into the vault

- [x] 7.1 Run the release step and copy `exo.js` to `Metrics/tools/exo.js` and the skill to `.claude/skills/metrics/SKILL.md`. Verify that `exo --version` shows the new version and that `exo check` on the vault reports 0 errors before any migration record is written.
- [x] 7.2 Update `Metrics/AGENTS.md`: rule 3 (a new metric needs a yes; exercises and aliases are resolved by the agent), the command list, and the layout line for the registry. Verify that every command shown there runs as written.
- [x] 7.3 **(user)** Edit the metric notes with the user's go-ahead: add `facets: [equipment, muscle, movement]` to `Metrics/gym.set.md` and state the dumbbell rule in its text, replace its top-weight panel with the two new panels, remove `entity: item` from `Metrics/food.meal.md`, and replace the top-weight panel in `Metrics/dashboards/Sport.md`. Verify each changed panel with `exo panel "<note>#<title>"`.
- [ ] 7.4 **(user)** Update the agent host `relay` to the same build and skill before it logs again. Verify with one dictated test set through Telegram that uses a Ukrainian name and gets no question, then undo it.

## 8. Migrate the history

- [x] 8.1 Write `migrate.sh` in this change folder from the two tables in `design.md` (decision 9): the registry part first, then the corrections marked sure, each with the event ids looked up by `exo query`. Verify that the script only calls `exo` commands and that the looked-up sets match the tables row by row.
- [x] 8.2 **(user)** Show the user the rows marked check (rows 5 to 9, the equipment of `overhead press` and `biceps curl`, and the name of `mid delt pull`) and add his decisions to `migrate.sh`. Verify that every check row is either scripted or recorded as left alone in the change notes.
- [x] 8.3 Run the script on a copy of the vault first. Verify there: `exo entities --metric gym.set` lists 13 exercises, `exo check` reports 0 errors and 0 warnings, and with only the sure rows the totals are `barbell bench press` 32, `dumbbell bench press` 59, `lat pulldown` 52, `seated cable row` 48, `dip` 30, `squat` 1 and 359 gym sets in all (364 minus the 5 deleted).
- [x] 8.4 **(user)** Run the script in the vault under the writer `mac` after the user's yes. Verify the same numbers as in 8.3, adjusted for the decided check rows, and that `git diff` shows only appended lines in `Metrics/registry/mac.jsonl` and `Metrics/events/<month>/mac.jsonl`.

## 9. Integration check

- [x] 9.1 Open `Metrics/gym.set.md` and `Metrics/dashboards/Sport.md` in Obsidian and run the same panels with `exo panel`. Verify that each exercise is one series, that `lat pulldown` and `seated cable row` run from July to November without a break in name, and that the plugin and the command line return the same rows.
- [x] 9.2 Log one real gym session by dictation in Ukrainian, on the Mac or through Telegram. Verify that no question about an exercise is asked, that the reply names what was learned, and that `exo entities --metric gym.set` still lists 13 exercises unless a new one was really done.

## Workflow follow-up

- Archive the change after the migration is verified and the user has reviewed the charts.
- Decide the two open questions outside this change: the three possibly doubled boxing sessions and the missing hyperextension sets.
