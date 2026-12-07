# Proposal

## Why

The exercise vocabulary is the core of the metrics system: the user says whatever comes to mind, in Ukrainian or English, and the system has to learn that all of it means one exercise. Today it does not. The 16 exercises under `gym.set` have no aliases at all, two exercises are each split into a Ukrainian and an English entity (100 sets between them), dumbbell sets sit under `barbell bench press`, dumbbell weights are logged partly per hand and partly as the sum, and the tool has no way to add an alias, merge two entities or rename one. `exo check` still reports zero problems. The stated goal for exercises is a chart that shows whether the lifted weight grows, and that chart cannot be trusted on this data.

## What Changes

- **One canonical name per exercise.** Every exercise has one English canonical name, any number of aliases in any language, a short description and facets (`equipment`, `muscle`, `movement`) that replace the flat tag list.
- **Merge, rename and alias as registry records.** New `exo` commands add or withdraw an alias, merge one entity into another, undo a merge, rename an entity and redeclare its facets. A merge is an appended record; events are never rewritten, and queries see the canonical name.
- **BREAKING: the agent resolves names while logging and does not ask the user.** A name the tool does not know comes back to the agent as `unresolved` with candidates. The agent answers in the batch itself: the name means an existing entity, or it is new. The tool applies that at once, writes the alias or the entity in the same write, and reports what it learned in the summary. The confirm-before-create step stays only for a new metric.
- **BREAKING: food has no vocabulary.** `food.meal` stops declaring an entity. A food is logged with its calories and a free-text description, and nothing is ever asked or created for it.
- **Weight rule for dumbbells.** For an exercise whose equipment is `dumbbell`, `kg` is the sum of both dumbbells.
- **Single-event delete.** `exo undo` can delete named events, not only a whole capture, so one wrong set can be removed from a large import.
- **Progress chart.** The default exercise panel shows the estimated one-repetition maximum per exercise per week instead of the top weight, and a second panel shows top repetitions for bodyweight exercises.
- **History is merged into the taxonomy.** The 16 existing entities become 13: two Ukrainian/English pairs and `bench press` are merged, `dips` and `squats` become singular, Ukrainian aliases are added, mislabelled and per-hand sets are corrected, and five duplicated sets are deleted. The full list is in `design.md`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `metrics-registry`: entities gain description and facets; merges and their withdrawal are new registry records; name resolution follows merges; an unknown entity name is resolved by the batch's own hint without a confirmation; confirmation is kept for new metrics only.
- `metrics-cli`: new registry commands (alias, merge, unmerge, rename, redeclare); deletion of single events; the logging summary reports learned aliases and created entities; the `events` and `entities` views expose canonical names and facets; the check reports merge problems.
- `metrics-agent-skill`: the agent decides what a name means and never asks the user about an entity; it states what it learned in the reply and corrects it on one sentence from the user; dumbbell weight is sent as the sum of both.
- `metrics-dashboards`: the default panels of a set metric show estimated one-repetition maximum and top repetitions.

## Impact

- **Tool source** (`~/my/projects/exoglia`, outside this vault): `packages/core` (record types and validation, registry, resolver, views, panel templates), `packages/cli` (batch planning, pending and confirm, summary, new commands, checker), `skills/metrics/SKILL.md`, and the tests of each.
- **Vault:** a new release build at `Metrics/tools/exo.js`, the installed skill at `.claude/skills/metrics/SKILL.md`, rule 3 and the command list in `Metrics/AGENTS.md`, the panels in `Metrics/gym.set.md` and `Metrics/dashboards/Sport.md`, and the `entity` property of `Metrics/food.meal.md`.
- **Data:** new records appended to `Metrics/registry/mac.jsonl` and `Metrics/events/<month>/mac.jsonl`. No existing line changes. Between 17 and 63 events are corrected or deleted through supersede and delete records, depending on the rows that still need a decision.
- **Agents:** the Telegram agent on the agent host must run the new skill and the new build together, because the old skill expects `pending` answers that the new tool no longer returns for entities.
- **Out of scope:** a food catalogue, a taxonomy that joins sports and exercises, and the possible double count of three boxing sessions (see `design.md`, open questions).
