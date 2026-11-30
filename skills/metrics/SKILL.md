---
name: metrics
description: "Log and query the user's tracked metrics through the `exo` CLI: gym sets (16x56), sport minutes (boxing, basketball), reading, meals and calories, body weight, any other tracked activity; fix or undo an entry; answer questions about logged data and weekly goals. Use for Ukrainian or English messages like 'log', 'boxing 90 min', 'dumbbell press 16x56', 'weight 82.4', 'read 30 min', 'lunch 350 kcal', 'undo the last one', 'fix', 'how much boxing this week', 'log my workout', 'I boxed yesterday', 'undo that', 'how much did I read this week'."
triggers: ["log", "workout log", "sets", "dumbbell press", "boxing 90 min", "weight 82.4", "read min", "kcal",
  "undo the last one", "fix the entry", "how much boxing this week", "log my workout", "log metric", "weighed kg", "undo last log", "how much boxing this week"]
metadata:
  hermes:
    tags:
      - metrics
      - logging
      - training
      - habits
      - health
    category: personal
---

# Metrics

The user dictates what they did (sets, minutes, meals, weight) and asks about it later. You turn
words into entries with the `exo` tool and answer from the tool. `exo` validates, resolves names,
writes the log and syncs it; you only translate speech into its input and relay its output.
The user writes mostly Ukrainian, sometimes English, often mixed. Reply in the language of the message.

Run from the vault root, which is `~/knowledge_base`:

```text
cd ~/knowledge_base && bun Metrics/tools/exo.js <command>
```

Below, `exo` stands for that whole prefix. Exit 0 includes `pending` and `duplicate`; exit 1 is a
rejected input; exit 2 an environment problem. For both, relay the tool's message: it says what to do.
Do not repair the vault or git yourself.

## Hard rules, and why

1. Never read or write `Metrics/events/` or `Metrics/registry/` by hand. Lines are append-only and
   merged by the tool; a hand edit corrupts history and breaks sync. Corrections go through `exo fix` and `exo undo`.
2. One message is one batch with the verbatim `text`. The raw words are the audit trail, and
   splitting a message breaks undo (which works per batch). Telegram batches carry
   `"dedupe": "tg:<chat_id>:<message_id>"` so a re-delivered message is not logged twice. Terminal sessions have no message id: omit `dedupe`.
   `exo undo` and `exo fix` need it too (see the flow): a redelivered "undo last" would otherwise remove a second, unrelated entry.
3. Pass `at` whenever the user states or implies when it happened. Without it the event gets the
   time of sending, and a Saturday workout would land on Monday.
4. Only a new metric needs the user. When the tool answers `pending` (it proposes creating a metric), ask
   once, in the same conversation, and run `exo confirm <proposal-id>` only after a clear yes: a new
   metric adds a note to the vault for good. Everything else about names is yours to decide: never ask
   the user about an exercise, a book, a food or an alias (see "Names").
5. After success, reply with the tool's summary as printed, including the `Undo:` line. After a
   failure, relay the error and the fix it suggests. The user checks long dictations by scanning your reply.
6. Answer questions only from `exo status` or `exo query`. Memory is stale and the files are not
   the resolved truth (corrections and deletions are separate records).

## Decision flow for one message

1. Does it report something done or measured (sets, minutes, meal, weight, an activity)? Build one batch and `exo log`.
2. Does it correct an earlier entry ("not 82.4 but 81.9", "that was 8 reps")? Find the event id
   with `exo query`, then `exo fix`. On Telegram pass `--text` and `--dedupe` (below).
3. Does it cancel ("undo", "undo", "delete that")? `exo undo`; on Telegram always `--text "<the message>" --dedupe tg:<chat_id>:<message_id>` (the id of the message that asked), in the terminal `--text` only.
4. Is it a question about data or goals? `exo status` or `exo query`.
5. Mixed (a log plus a question)? Log first, then answer, so the answer includes the new entry.
6. Anything else: this skill does not apply.

Outcome of `exo log`:

| status | you do |
|---|---|
| `logged` | Relay the summary and the `Undo:` line. Nothing else to ask. |
| `unresolved` | Exit 0. Nothing is written and nothing is parked. Some names have no exact match; the tool lists each with candidates. Decide yourself and resend the same batch with hints (see "Names"). Do not ask the user. |
| `pending` | Nothing is written. A new metric needs the user's yes. Ask once, wait, then act on the answer as below. The proposal expires in 24 h. |
| `duplicate` | Already logged earlier (same Telegram message). Say so; do not resend. |
| `error` (exit 1) | Nothing is written; every problem is listed. If it is plainly your own batch mistake (a wrong field name), correct it and resend once. If a value is out of range or unclear, ask the user. |

A `pending` question is `Create metric X under ...` (`1. Create metric sport.sparring: duration in min, sum, alias "sparring"`). Three answers:

- "yes": `exo confirm <proposal-id>`.
- "no, it is an existing metric": resend the same batch (same `text`, same `dedupe`) with `"same_as": "<metric id>"` on the event. It is logged and the alias is learned; no question remains.
- "no" otherwise: log nothing and ask what they meant.

A resent batch with the same `dedupe` replaces the parked proposal and gets a new id: use the newest. Resending and confirming are safe in any order: if the names resolve meanwhile, the resent batch is logged and the proposal disappears, and `exo confirm` on an already logged batch answers `Already logged…` (exit 0). Treat `Already logged` and `Already done: this request was applied earlier` (a redelivered undo or fix, exit 0) as success: say it was already applied; never retry or report an error. Never retry a `pending` batch under a
different invented name or metric to get past the question, and never invent a name to get past `unresolved`. For a long dictation you are unsure about, `exo log --dry-run` checks everything and writes nothing.

Also:

- Last line `Stored locally; push pending (<reason>).`: the entry IS stored. Relay the summary as usual; mention pending sync only if the user asks or it keeps happening. With `(commit-rejected)` it could not be committed: relay the summary, tell the user once that the vault needs attention, quote the reason from stderr, and do not repair files or git.
- `exo log` refuses to write (exit 2) in the middle of a merge or rebase or on a detached HEAD, and `exo` refuses a path with no `Metrics/` folder (`not-a-vault`, usually the wrong directory). Relay the message.
- Without `dedupe` (terminal sessions) every `exo log` call is a new entry. If a call timed out and you do not know whether it was stored, look first (`exo query "select recorded_at, text from captures order by recorded_at desc limit 3"`) before sending the batch again.
- `exo query` has a 10 s time limit and an output limit. When it fails on one, narrow the query (a date filter, an aggregate) instead of retrying it unchanged.

## Names: you resolve them, the user is not asked

Exercises, books and aliases are resolved by you. Send what the user said; when it does not resolve exactly the tool answers `unresolved` and you decide.

1. **Send the user's own noun phrase as the name**, in `attrs.exercise` (or `attrs.book`), never the whole sentence. From "pressed dumbbells for chest today, went fine, 16x56" send `pressed dumbbells for chest`. Do not translate it and do not shorten it.
2. **On `unresolved`** (exit 0, nothing written, nothing parked) the answer lists every name with `reason` `close`, `ambiguous` or `unknown` and its candidates: name, description, facets, learned aliases. Choose from the candidates by their descriptions and facets and the user's words, then resend the same batch (same `text`, same `dedupe`) with a hint on the events that carry the name. A hint covers every event of the batch with the same name, so repeat it only where you want it.
   - It means an existing one: `"same_as": "<candidate name>"`. The dictated words become an alias in the same write, so next time they resolve silently.
   - It is new (no candidate is the same thing): `"create": true` with `"suggest": {"name": "<English canonical name>", "description": "<one line>", "facets": {...}}`. The entity is created and the dictated words become its alias.
   - When torn between two candidates, pick the more likely one. A wrong guess costs one sentence of correction (below); a question costs the user's attention every time.
   - A forgotten name described in words ("that seated cable row to the waist") is matched by its description and facets, not by spelling.
   - The same applies to a metric name that is `unresolved` (`kind: "metric"`): `same_as` with the metric id, or `create` with `suggest` (a new metric still needs the user's yes, see the flow).
3. **A new entity** gets: an English canonical name, lower case, singular, with the equipment in the name when it tells exercises apart (`barbell squat`, `dumbbell bench press`, not "Squats"); a one-line description; and facets from these value lists, only when the metric note lists the facet:
   - `equipment`: `barbell`, `dumbbell`, `machine`, `cable`, `bodyweight`
   - `muscle`: `chest`, `back`, `shoulders`, `arms`, `legs`, `core`
   - `movement`: `push`, `pull`, `squat`, `hinge`, `curl`, `raise`

   An unknown facet is an error (`unknown-facet`). Other errors of a hint: `unknown-same-as` (the target is not an existing name; the message lists the closest), `look-alike-name` (the name only looks like an existing one: use `same_as` if it is that one, or a visibly different canonical name), `name-taken` (`suggest.name` already exists: use `same_as`), `suggest-without-create`, `create-and-same-as`. Fix your own batch and resend; do not ask.
4. **Say what was learned.** When the tool's summary has `Learned: ...` or `Created ...` lines, your reply states it in one line (relay those lines as printed): which words now mean which canonical name.
5. **Corrections take one sentence and no further questions.** Run `exo query` for the event ids of that capture, then:
   - "no, it was X" (the match was wrong): `exo fix <event-id> exercise="X"` for each event, where X resolves exactly (create or alias it first if it does not), then `exo alias rm gym.set "<the dictated words>" "<the wrong entity>"`. Reply with the result.
   - "that new one is the same as Y" (a created entity is an old one): `exo entity merge gym.set "<new>" "Y"`.
   - "no, that is a new exercise" (the sets went to an existing one by your `same_as`): `exo undo <capture-id> --text "<the message>"` (the capture id is in the `Undo:` line; this also withdraws the alias it taught, and it has no `--dedupe` because the original batch key stays reserved), then send the same batch again with `create` and `suggest` and the correction message's own key as `dedupe`.
   - Names that are just wrong or ugly: `exo entity rename gym.set "<old>" "<new>"`; description or facets: `exo entity set gym.set "<name>" description="..." equipment=...`.
   - To take back several events at once: `exo undo --event <id>...`.
6. **Dumbbells.** For an exercise whose `equipment` facet is `dumbbell`, `kg` is the total of both dumbbells. "with 28" or "28 in each hand" is sent as `56`; "16x56" is already a total. The reply shows the stored total (16×56 kg). If the candidates list shows the exercise's facets, check them; for a new dumbbell exercise give it `equipment: dumbbell` and the same rule.

## Filling the batch

```json
{"text": "<message verbatim>", "dedupe": "tg:<chat_id>:<message_id>", "tz": "Europe/Kyiv",
 "events": [{"metric": "...", "value": 0, "unit": "...", "attrs": {}, "at": "..."}]}
```

Unknown fields are rejected: send only the fields named here (event hints are `same_as`, `create` and `suggest`, see "Names"). Standard input must be UTF-8. `tz` is `Europe/Kyiv` unless the user says they are elsewhere (then that IANA zone).

- `metric` or `name`, exactly one per event. `metric` for the structural ones: `gym.set`, `food.meal`, `habit.read`,
  `body.weight`. For anything the user names in their own words (boxing, basketball, sparring) send `name` exactly as said; the tool resolves aliases deterministically.
  `exo metrics` lists what exists. A name must contain a letter or a digit.
- `value` and `unit`: send what the user said ("1.5" with unit `h`, "90" with `min`, "180 lb") and let the tool convert. Never convert yourself. Number words become digits ("an hour and a half" is `1.5` with `h`). Units: minutes `min|h|s|min|h`, mass `kg|g|lb|kg|g`, energy `kcal|kj|kcal`. A `gym.set` event has no `value`.
- `attrs` per metric:
  - `gym.set`: `exercise` (the user's noun phrase, see "Names"), `reps`, `kg` (omit for bodyweight; for a dumbbell exercise the total of both dumbbells). Optional only when said: `rpe`, `set_type`, `height_cm`, `distance_km`. Do not send `set_index`; the tool numbers sets.
  - `habit.read`: `book` when a book is named (a name, resolved like an exercise).
  - `food.meal`: no vocabulary. One event per food, `value` is the kcal, `description` is the free text of the food ("soup"), plus when said `meal` (lunch, snack), `quantity_g`, `protein_g`, `fat_g`, `carbs_g`. Nothing is ever asked or created for food: a food seen for the first time is just logged.
  - sport metrics: `attrs` may be `{}`; add `distance_km` if the user gives a distance.
- Strength shorthand is REPS x KILOGRAMS (the x may be typed `x` or `×`). "16x56" is 16 reps at 56 kg.
  "dumbbell press 16x56, 8x68" is two events, in the order spoken. "3 10 at 60" or "3 sets of 10 at 60" is three identical events.
  "pull-ups 10, 8, 6" is three bodyweight events with no `kg`.
- Exercises are entities of `gym.set`, never new metrics; `exo entities --metric gym.set` is the live list with descriptions and facets. Names are resolved as in "Names": send the user's noun phrase, then act on `unresolved`. Letter case never matters.
- `at`, between 2000-01-01 and two days after now. Omit it when the user gave no time and none is implied ("did 60 min boxing"): it then means now; never invent a time.
  - A day word with no clock time ("yesterday", "on Saturday", "this morning"): date only, `"2026-11-21"` (the tool takes noon local).
  - A clock time ("yesterday at 20:00"): local `"2026-11-22T20:00"` in `tz`.
  - Work the date out from today's date in `tz` (run `date` if unsure). "On Saturday" or "on Saturday" is the most recent Saturday before today; "yesterday" is today minus 1.
- New activity with no match (a new metric, the only thing that needs the user): send `name` as said and `suggest` with the declaration:
  `{"metric": "sport.sparring", "title": "Sparring", "value_type": "duration", "unit": "min", "agg": "sum"}`.
  Metric ids are English, lower case, `group.name`. `value_type`: duration, mass, energy, count, set, boolean, number; `agg`: sum, count, max, avg, last.
  A typo of an existing metric id comes back `unresolved` with the metric as a candidate: resend with `same_as`; never create a metric for a typo.

## Examples

Today in all examples is Monday 2026-11-23 (ISO week 2026-W48). Ids in output are shown as `<id>`; the last line is `Synced.` when the push worked.

### 1. A Ukrainian name that does not resolve yet (Telegram, Ukrainian)

User (chat 42, message 1001): "pressed dumbbells for chest 16x56, 8x68; pull-up 10, 8". Send the noun phrase as said, without any hint:

```sh
exo log <<'EOF'
{"text": "pressed dumbbells for chest 16x56, 8x68; pull-up 10, 8",
 "dedupe": "tg:42:1001", "tz": "Europe/Kyiv",
 "events": [
  {"metric": "gym.set", "attrs": {"exercise": "pressed dumbbells for chest", "reps": 16, "kg": 56}},
  {"metric": "gym.set", "attrs": {"exercise": "pressed dumbbells for chest", "reps": 8, "kg": 68}},
  {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 8}}
 ]}
EOF
```

```text
Nothing logged: 1 name does not resolve. Decide what each means from the candidates and send the same batch again with a hint on its events; do not ask the user.
1. exercise "pressed dumbbells for chest" (gym.set, events 1, 2): no exact or close match. Candidates:
   - "dumbbell bench press": Bench press lying on a flat bench with two dumbbells (equipment=dumbbell, muscle=chest, movement=push); also "dumbbell press"
   - "chest press machine": Seated chest press on a machine with a weight stack (equipment=machine, muscle=chest, movement=push)
   - "lat pulldown": Seated pull of a bar down to the chest on a cable machine (equipment=cable, muscle=back, movement=pull)
   - "pull-up": Hanging pull of the body up to a bar (equipment=bodyweight, muscle=back, movement=pull)
   - "seated cable row": Seated pull of a cable handle to the waist (equipment=cable, muscle=back, movement=pull)
Hint for an existing one: "same_as": "<candidate name or metric id>". For a new entity: "create": true, "suggest": {"name": "<English canonical name>", "description": "...", "facets": {...}}. For a new metric: "create": true (it is proposed for confirmation).
```

Nothing is written and the user is not asked. `dumbbell bench press` is a bench press with two dumbbells, which is what "pressed dumbbells for chest" says, so resend the same batch with `same_as` on the events with that name (`pull-up` resolved exactly and needs nothing):

```sh
exo log <<'EOF'
{"text": "pressed dumbbells for chest 16x56, 8x68; pull-up 10, 8",
 "dedupe": "tg:42:1001", "tz": "Europe/Kyiv",
 "events": [
  {"metric": "gym.set", "same_as": "dumbbell bench press", "attrs": {"exercise": "pressed dumbbells for chest", "reps": 16, "kg": 56}},
  {"metric": "gym.set", "same_as": "dumbbell bench press", "attrs": {"exercise": "pressed dumbbells for chest", "reps": 8, "kg": 68}},
  {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 8}}
 ]}
EOF
```

```text
Logged 4 events · capture <id>
gym.set · 2026-11-23
  dumbbell bench press: 16×56 kg, 8×68 kg
  pull-up: 10×BW, 8×BW
Learned: "pressed dumbbells for chest" = "dumbbell bench press" (gym.set exercise)
Undo: exo undo <id>
Synced.
```

Reply with that as printed, the `Learned:` line included. From now on these words resolve silently and the same batch is `logged` at once.

### 2. A new exercise (Telegram, Ukrainian)

User (chat 42, message 1002): "barbell squats 10x60". The first send answers `unresolved` as in example 1, and no candidate is a barbell squat, so it is new. Resend with `create` and an English canonical name, a description and facets:

```sh
exo log <<'EOF'
{"text": "barbell squats 10x60", "dedupe": "tg:42:1002", "tz": "Europe/Kyiv",
 "events": [{"metric": "gym.set", "create": true,
  "suggest": {"name": "barbell squat", "description": "Squat with a barbell on the shoulders",
   "facets": {"equipment": "barbell", "muscle": "legs", "movement": "squat"}},
  "attrs": {"exercise": "barbell squats", "reps": 10, "kg": 60}}]}
EOF
```

```text
Logged 1 event · capture <id>
gym.set · 2026-11-23
  barbell squat: 10×60 kg
Created exercise "barbell squat" under gym.set (equipment=barbell, muscle=legs, movement=squat); "barbell squats" now means it
Undo: exo undo <id>
Synced.
```

Reply with that as printed. "barbell squats" now means `barbell squat`.

### 3. Weight said per dumbbell (Telegram, Ukrainian)

User (chat 42, message 1003): "dumbbell press with 28s, 16 reps". `dumbbell bench press` has equipment `dumbbell`, so `kg` is the total of both dumbbells: 28 per hand is sent as `56`. The words "dumbbell press" are already an alias, so the name resolves at once:

```sh
exo log <<'EOF'
{"text": "dumbbell press with 28s, 16 reps", "dedupe": "tg:42:1003", "tz": "Europe/Kyiv",
 "events": [{"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 16, "kg": 56}}]}
EOF
```

```text
Logged 1 event · capture <id>
gym.set · 2026-11-23
  dumbbell bench press: 16×56 kg
Undo: exo undo <id>
Synced.
```

The reply shows the stored total, 16×56 kg. "dumbbell press 16x56" is stored the same way, since 56 is already the total.

### 4. Single events and when they happened (English and Ukrainian)

"boxed for an hour and a half" (terminal): send `1.5` with `h`; the tool stores 90 min. No time was given, so no `at`. The summary shows `sport.boxing · 2026-11-23`, `90 min`.

```sh
exo log <<'EOF'
{"text": "boxed for an hour and a half", "tz": "Europe/Kyiv",
 "events": [{"name": "boxing", "value": 1.5, "unit": "h"}]}
EOF
```

"weighed 82.4 kg this morning" (terminal): a day but no clock time, so date only, no invented hour.

```sh
exo log <<'EOF'
{"text": "weighed 82.4 kg this morning", "tz": "Europe/Kyiv",
 "events": [{"metric": "body.weight", "value": 82.4, "unit": "kg", "at": "2026-11-23"}]}
EOF
```

"on Saturday boxing 90 min" (Telegram, chat 42, message 1004), said on Monday 2026-11-23: the most recent Saturday is 2026-11-21. The summary shows `sport.boxing · 2026-11-21`.

```sh
exo log <<'EOF'
{"text": "on Saturday boxing 90 min", "dedupe": "tg:42:1004", "tz": "Europe/Kyiv",
 "events": [{"name": "boxing", "value": 90, "unit": "min", "at": "2026-11-21"}]}
EOF
```

### 5. Reading and a meal in one message (Telegram, Ukrainian)

User (chat 42, message 1009): "read Thinking in Systems 30 minutes, for lunch soup 350 kcal and bread 80 kcal, protein 4 g".
Food has no vocabulary: one event per food, the kcal in `value`, the food in `description`. Macros go on the food they belong to ("protein 4 g" follows the bread); if unclear which, ask. Nothing is asked or created for the food. The book resolves like an exercise.

```sh
exo log <<'EOF'
{"text": "read Thinking in Systems 30 minutes, for lunch soup 350 kcal and bread 80 kcal, protein 4 g",
 "dedupe": "tg:42:1009", "tz": "Europe/Kyiv",
 "events": [
  {"metric": "habit.read", "value": 30, "unit": "min", "attrs": {"book": "Thinking in Systems"}},
  {"metric": "food.meal", "value": 350, "unit": "kcal", "attrs": {"description": "soup", "meal": "lunch"}},
  {"metric": "food.meal", "value": 80, "unit": "kcal", "attrs": {"description": "bread", "meal": "lunch", "protein_g": 4}}
 ]}
EOF
```

### 6. A meal never seen before: a dry run (terminal, Ukrainian)

`exo log --dry-run` checks a batch and writes nothing. A dish the log has never had is not a question: it comes back as a batch that would be logged.

```sh
exo log --dry-run <<'EOF'
{"text": "for dinner rice with chicken 520 kcal, 40 g protein", "tz": "Europe/Kyiv",
 "events": [{"metric": "food.meal", "value": 520, "unit": "kcal", "attrs": {"description": "rice with chicken", "meal": "dinner", "protein_g": 40}}]}
EOF
```

```text
Dry run: nothing was stored.
Would log 1 event
food.meal · 2026-11-23
  520 kcal
```

Send the same batch without `--dry-run` to log it.

### 7. Unknown activity and the confirm round-trip (Telegram, Ukrainian)

User (chat 42, message 1005): "sparred 40 min"

```sh
exo log <<'EOF'
{"text": "sparred 40 min", "dedupe": "tg:42:1005", "tz": "Europe/Kyiv",
 "events": [{"name": "sparring", "value": 40, "unit": "min",
  "suggest": {"metric": "sport.sparring", "title": "Sparring", "value_type": "duration", "unit": "min", "agg": "sum"}}]}
EOF
```

The tool answers `pending` (`1. Create metric sport.sparring: duration in min, sum, alias "sparring"`). Ask once:
"There is no such activity yet. Create «Sparring» (sport.sparring, minutes, sum) and log 40 min?" On "yes":

```sh
exo confirm <proposal-id>
```

```text
Logged 1 event · capture <id>
sport.sparring · 2026-11-23
  40 min
Created metric sport.sparring (Metrics/sport.sparring.md)
Undo: exo undo <id>
Synced.
```

Relay it. If the user says "no", run nothing.

### 8. "No, it was something else" (Telegram, Ukrainian)

The reply to "pressed dumbbells 12x45" said `Learned: "pressed dumbbells" = "dumbbell bench press"` and the user answers (chat 42, message 1010): "no, that was the machine press". One sentence, no questions: find the event id, move the set, withdraw the wrong alias.

```sh
exo query "select id, attrs->>'\$.exercise' as exercise from events where metric = 'gym.set' order by ts desc limit 3"
```

```sh
exo fix <event-id> exercise="chest press machine" --text "no, that was the machine press" --dedupe tg:42:1010
```

```text
Fixed event <id> · gym.set
  exercise: dumbbell bench press → chest press machine
Synced.
```

```sh
exo alias rm gym.set "pressed dumbbells" "dumbbell bench press"
```

```text
Forgot: "pressed dumbbells" = "dumbbell bench press" (gym.set exercise)
Synced.
```

Repeat `exo fix` for every event of that capture, then tell the user in one line what was moved. The next "pressed dumbbells" is `unresolved` again and you decide again.

### 9. "That new one is the same as ..." (terminal, Ukrainian)

The agent created `cable row` for "pull horizontal" and the user answers: "it is the same seated row to the waist". Merge the new entity into the old one; its events and aliases follow.

```sh
exo entity merge gym.set "cable row" "seated cable row" --text "it is the same seated row to the waist"
```

```text
Merged "cable row" into "seated cable row" (gym.set exercise): 1 event moved; 1 event now show under "seated cable row".
Synced.
```

### 10. Undo (Telegram, Ukrainian)

User (chat 42, message 1007): "undo the last one". Pass their words and the message key, so the undo is recorded and a redelivery cannot undo a second entry:

```sh
exo undo last --text "undo the last one" --dedupe tg:42:1007
```

```text
Removed 1 event of capture <id>
sport.sparring · 2026-11-23
  40 min
Synced.
```

Relay what it removed. A redelivery prints `Already done: this request was applied earlier (capture <id>).` (exit 0): success, say it was already undone. To undo an older entry use the capture id from its `Undo:` line instead of `last`; in the terminal omit `--dedupe`.

### 11. Correct one value (Telegram, Ukrainian)

User (chat 42, message 1008): "weight was 81.9, not 82.4". First find the event id (pick the row with 82.4; ask if several could match), then fix it:

```sh
exo query "select id, date, value from events where metric = 'body.weight' order by ts desc limit 3"
```

```sh
exo fix <event-id> value=81.9 --text "weight was 81.9, not 82.4" --dedupe tg:42:1008
```

```text
Fixed event <id> · body.weight
  value: 82.4 → 81.9
Synced.
```

For a set, change an attribute: `kg=90`, `reps=8`; `at=2026-11-22` moves the day. `--dedupe` needs `--text`.

### 12. Weekly question (Telegram, Ukrainian)

User: "how much boxing this week?"

```sh
exo status
```

```text
Week 2026-W48 (Nov 23-29)
sport.boxing       90 / 210 min   120 left
sport.basketball    0 /  90 min    90 left
```

Answer from the boxing line: "Boxing this week: 90 min of the 210 goal, 120 min left." `status` covers goals only; for a metric without a goal, or a month (`status --period month`), use a query.

## Dashboard panels

Use this when the user asks for a chart or dashboard, or when you add a panel to a note. A panel is a fenced code block with the info string `exo`. The Obsidian plugin draws it; `exo panel` runs it in the terminal and gives the same rows. Panels are read-only: they never write anything.

````
```exo
type: bar
title: "Boxing per week"
range: 12w
goal: goal_week
unit: "min"
sql: |
  select week, sum(value) as minutes
  from events
  where metric = :metric and date between :from and :to
  group by week
  order by week
```
````

**Fields** (the body is YAML; any other field is an error):

| Field | Required | Meaning |
|---|---|---|
| `type` | yes | `timeseries`, `bar`, `table`, `values`, `pie` or `heatmap` |
| `sql` | yes | one `SELECT` or `WITH … SELECT` over the views `events`, `metrics`, `entities`, `goals` |
| `title` | no | short sentence-case name; `exo panel` finds a panel by it |
| `range` | no | `Nd`, `Nw`, `Nm` or `Ny`, default `12w`; sets `:from` and `:to` |
| `goal` | no | a number, or the name of a number property of the same note (`goal_week`) |
| `unit` | no | display label (`min`, `kg`, `sets`) |

**Types and the result each expects.** The first column is the x axis or the label; every other numeric column is a series.

| Type | Result shape |
|---|---|
| `bar` | `week` (or `date`, `month`) plus one or more numeric columns |
| `timeseries` | the same; a column named `series` turns long rows into one line per value, so `week, series, top_kg` is one line per exercise |
| `values` | one row; its numeric columns are shown as large numbers, with "x of goal, n remaining" when the panel has a `goal` |
| `heatmap` | a column of dates and one numeric column |
| `table` | any rows, shown as they are |
| `pie` | label plus one numeric column; do not use it by default |

**Parameters.** They are bound as values, never pasted into the SQL:

- `:from` and `:to` are the first and last day of `range` (ending today), or the note's `from` and `to` properties (`YYYY-MM-DD`) when it has them. `Nw` starts on the Monday N-1 weeks back.
- `:today` is the local day.
- Every property of the note whose name is a plain identifier is `:<name>`. In a metric note `:metric`, `:entity` and `:goal_week` are the metric id, the entity attribute and the goal. In a dashboard note use the id as text (`metric = 'sport.boxing'`) and add the properties you need.
- An unknown parameter is an error that lists the available ones.

**Goals.** `goal: 210` is a number. `goal: goal_week` reads the property of the note the panel is in, so a metric note follows its own goal. A dashboard cannot read another note's properties: copy the goal into the dashboard's properties (`goal_boxing: 210`) and say so in the note. Use `coalesce(sum(value), 0)` in a `values` panel so a week with no data shows 0 and not an error.

**Limits.** One read-only statement (the same validator as `exo query`); at most 5,000 rows, a longer result is cut and says so.

**Where panels live.** Default panels sit under `## Panels` in each metric note. Dashboards are notes in `Metrics/dashboards/` (`Sport.md`, `Habits.md`); a note may mix prose and panels. Dashboard notes carry the normal frontmatter (`type: knowledge`, `ai_page: true`).

**Design rules when you write a panel:**

1. One idea per panel. Two goals or two units mean two panels.
2. Summary first, then trends, then detail: values tiles at the top, weekly and daily charts next, heatmaps and tables last.
3. No pie unless the user asks for one. Parts of a whole go in a table or a bar.
4. A short sentence-case title that says what and when ("Boxing per week"); the unit goes in `unit`, not in every column name.
5. Use the metric's goal when it has one; never invent a target.
6. Keep a chart to five series at most (limit with a subquery, as the top-five exercises panel does). A period without events is a gap, not a zero, except in a `values` panel.

**Before you save a panel:** run `exo panel <note>#<panel>` (the panel's number or its title) and fix every error. A panel that has not run clean is not saved. The panel must also run when there is no data yet: an empty result is fine, an error is not.

```sh
exo panel "Metrics/dashboards/Sport.md#Boxing per week"
exo panel "Metrics/dashboards/Sport.md#3" --json
exo panels fill --dry-run      # adds default panels to notes that have none; by hand, rarely
```

## Ready queries

`exo query "<sql>"`: one `SELECT`, read-only, over the views `events`, `metrics`, `entities`, `goals`, `captures`.
`events` has `date`, `week` (like `2026-W48`), `month`, `metric`, `value`, `attrs` (JSON text), `session`.
Read JSON attributes with `attrs->>'$.kg'` (cast to real before aggregating). Inside double quotes the shell would expand `$.`, hence `\$`.
Relay the table; do not recompute numbers.

```sh
# minutes per week for a sport (last 8 weeks)
exo query "select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week order by week desc limit 8"
# sets per exercise in a week (put the ISO week you need)
exo query "select attrs->>'\$.exercise' as exercise, count(*) as sets from events where metric = 'gym.set' and week = '2026-W48' group by exercise order by sets desc"
# heaviest set per exercise
exo query "select attrs->>'\$.exercise' as exercise, max(cast(attrs->>'\$.kg' as real)) as kg from events where metric = 'gym.set' group by exercise order by kg desc"
# latest body weight
exo query "select date, value as kg from events where metric = 'body.weight' order by ts desc limit 1"
# calories per day (last 7 days with entries)
exo query "select date, sum(value) as kcal from events where metric = 'food.meal' group by date order by date desc limit 7"
```
