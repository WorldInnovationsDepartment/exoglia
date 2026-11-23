---
name: metrics
description: "Log and query the user's tracked metrics through the `exo` CLI: gym sets (16x56), sport minutes (boxing, basketball), reading, meals and calories, body weight, any other tracked activity; fix or undo an entry; answer questions about logged data and weekly goals. Use for Ukrainian or English messages like 'log', 'boxing 90 min', 'dumbbell press 16x56', 'weight 82.4', 'read 30 min', 'lunch 350 kcal', 'undo the last one', 'fix', 'how much boxing this week', 'log my workout', 'I boxed yesterday', 'undo that', 'how much did I read this week'."
triggers:
  - "log"
  - "workout log"
  - "sets"
  - "dumbbell press"
  - "boxing 90 min"
  - "weight 82.4"
  - "read min"
  - "kcal"
  - "undo the last one"
  - "fix the entry"
  - "how much boxing this week"
  - "log my workout"
  - "log metric"
  - "weighed kg"
  - "undo last log"
  - "how much boxing this week"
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

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js <command>
```

Below, `exo` stands for that whole prefix. Exit 0 includes `pending` and `duplicate`; exit 1 is a
rejected input; exit 2 an environment problem (relay it, do not try to repair the vault).

## Hard rules, and why

1. Never read or write `Metrics/events/` or `Metrics/registry/` by hand. Lines are append-only and
   merged by the tool; a hand edit corrupts history and breaks sync. Corrections go through `exo fix` and `exo undo`.
2. One message is one batch with the verbatim `text`. The raw words are the audit trail, and
   splitting a message breaks undo (which works per batch). Telegram batches carry
   `"dedupe": "tg:<chat_id>:<message_id>"` so a re-delivered message is not logged twice. Terminal sessions have no message id: omit `dedupe`.
3. Pass `at` whenever the user states or implies when it happened. Without it the event gets the
   time of sending, and a Saturday workout would land on Monday.
4. When the tool answers `pending`, ask the user once, in the same conversation, and run
   `exo confirm <proposal-id>` only after a clear yes. Confirming writes registry records and a
   learned alias for good, so a guess would pollute the vocabulary.
5. After success, reply with the tool's summary as printed, including the `Undo:` line. After a
   failure, relay the error and the fix it suggests. The user checks long dictations by scanning your reply.
6. Answer questions only from `exo status` or `exo query`. Memory is stale and the files are not
   the resolved truth (corrections and deletions are separate records).

## Decision flow for one message

1. Does it report something done or measured (sets, minutes, meal, weight, an activity)? Build one batch and `exo log`.
2. Does it correct an earlier entry ("not 82.4 but 81.9", "that was 8 reps")? Find the event id
   with `exo query`, then `exo fix`.
3. Does it cancel ("undo", "undo", "delete that")? `exo undo`.
4. Is it a question about data or goals? `exo status` or `exo query`.
5. Mixed (a log plus a question)? Log first, then answer, so the answer includes the new entry.
6. Anything else: this skill does not apply.

Outcome of `exo log`:

| status | you do |
|---|---|
| `logged` | Relay the summary and the `Undo:` line. Nothing else to ask. |
| `pending` | Nothing is written. Read the numbered questions, ask the user once (all questions in one message), wait. Yes: `exo confirm <proposal-id>` and relay its output. No: log nothing; if they say what they meant, resend a corrected batch with the same `text` and `dedupe`. The proposal expires in 24 h. |
| `duplicate` | Already logged earlier (same Telegram message). Say so; do not resend. |
| `error` | Relay the error and its suggested fix. If the fix is plainly your own batch mistake (a wrong field name), correct it and resend once. If a value is out of range or unclear, ask the user. |

Never retry a `pending` batch under a different invented name or metric to get past the question.
For a long dictation you are unsure about, `exo log --dry-run` runs every check and writes nothing.

## Filling the batch

```json
{"text": "<message verbatim>", "dedupe": "tg:<chat_id>:<message_id>", "tz": "Europe/Kyiv",
 "events": [{"metric": "...", "value": 0, "unit": "...", "attrs": {}, "at": "..."}]}
```

- `tz`: `Europe/Kyiv` unless the user says they are elsewhere (then that IANA zone).
- `metric` versus `name`. Use `metric` for the structural ones: `gym.set`, `food.meal`, `habit.read`,
  `body.weight`. For anything the user names in their own words (boxing, basketball, sparring) send `name` exactly as said; the tool resolves aliases deterministically. Use `exo metrics` when unsure what exists.
- `value` and `unit`: send what the user said ("1.5" with unit `h`, "90" with `min`, "180 lb") and let the tool convert. Never convert yourself. Units: minutes `min|h|s|min|h`, mass `kg|g|lb|kg|g`, energy `kcal|kj|kcal`. A `gym.set` event has no `value`.
- `attrs` per metric:
  - `gym.set`: `exercise` (the user's words), `reps`, `kg` (omit for bodyweight). Optional only when said: `rpe`, `set_type`, `height_cm`, `distance_km`. Do not send `set_index`; the tool numbers sets.
  - `habit.read`: `book` when a book is named.
  - `food.meal`: one event per food item. `item`, and when said `meal` (lunch, snack), `quantity_g`, `protein_g`, `fat_g`, `carbs_g`. `value` is the kcal.
  - sport metrics: `attrs` may be `{}`; add `distance_km` if the user gives a distance.
- Strength shorthand is REPS x KILOGRAMS (the x may be typed `x` or `×`). "16x56" is 16 reps at 56 kg.
  "dumbbell press 16x56, 8x68" is two events, in the order spoken. "3 10 at 60" or "3 sets of 10 at 60" is three identical events.
  "pull-ups 10, 8, 6" is three bodyweight events with no `kg`.
- Exercises are entities of `gym.set`, never new metrics. Known canonical names: bench press, barbell bench press, dumbbell bench press, chest press machine, overhead press, dips, pull-up, vertical pull, horizontal pull, cable pull vertical, cable pull horizontal, mid delt pull, biceps curl, leg press, hyperextension (`exo entities --metric gym.set` is the live list).
  Send the user's own spelling in `attrs.exercise`. Do not silently translate. If you believe it equals a known name, add `"same_as": "<that canonical name>"` to the event: the tool turns it into one question, and after the yes and `exo confirm` the alias is learned for good. An exercise matching nothing is new: send as said (optionally `"suggest": {"tags": ["chest", "push"]}`).
- `at` (when it happened). Omit it when the user gave no time and none is implied ("did 60 min boxing"): it then means now, and you must not invent a time.
  - A day word with no clock time ("yesterday", "on Saturday", "this morning", "the day before yesterday"): date only, `"2026-11-21"` (the tool takes noon local).
  - A clock time ("yesterday at 20:00"): local `"2026-11-22T20:00"` in `tz`.
  - Work the date out from today's date in `tz` (run `date` if you do not know it). "On Saturday" or "on Saturday" is the most recent Saturday before today; "yesterday" is today minus 1.
- New activity or metric with no match: send `name` as said and `suggest` with the proposed declaration:
  `{"metric": "sport.sparring", "title": "Sparring", "value_type": "duration", "unit": "min", "agg": "sum"}`.
  Metric ids are English, lower case, `group.name`. `value_type` is one of duration, mass, energy, count, set, boolean, number; `agg` one of sum, count, max, avg, last.
  First appearance of a book or a food item also asks once; that is normal.

## Examples

Today in all examples is Monday 2026-11-23 (ISO week 2026-W48).

### 1. Gym session, 12 sets, one bodyweight exercise (Telegram, mixed)

User (chat 42, message 1001): "dumbbell bench press 16x56, 8x68, 8x68; vertical pull 10x65, 10x65, 8x70; pull-up 10, 8, 6; leg press 3 12 at 120"

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js log <<'EOF'
{"text": "dumbbell bench press 16x56, 8x68, 8x68; vertical pull 10x65, 10x65, 8x70; pull-up 10, 8, 6; leg press 3 12 at 120",
 "dedupe": "tg:42:1001", "tz": "Europe/Kyiv",
 "events": [
  {"metric": "gym.set", "attrs": {"exercise": "dumbbell bench press", "reps": 16, "kg": 56}}, {"metric": "gym.set", "attrs": {"exercise": "dumbbell bench press", "reps": 8, "kg": 68}}, {"metric": "gym.set", "attrs": {"exercise": "dumbbell bench press", "reps": 8, "kg": 68}},
  {"metric": "gym.set", "attrs": {"exercise": "vertical pull", "reps": 10, "kg": 65}}, {"metric": "gym.set", "attrs": {"exercise": "vertical pull", "reps": 10, "kg": 65}}, {"metric": "gym.set", "attrs": {"exercise": "vertical pull", "reps": 8, "kg": 70}},
  {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 8}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 6}},
  {"metric": "gym.set", "attrs": {"exercise": "leg press", "reps": 12, "kg": 120}}, {"metric": "gym.set", "attrs": {"exercise": "leg press", "reps": 12, "kg": 120}}, {"metric": "gym.set", "attrs": {"exercise": "leg press", "reps": 12, "kg": 120}}
 ]}
EOF
```

Reply with the tool's output as printed:

```
Logged 12 events · capture 01KAP5R0000000000000000000
gym.set · 2026-11-23
  dumbbell bench press: 16×56 kg, 8×68 kg, 8×68 kg
  vertical pull: 10×65 kg, 10×65 kg, 8×70 kg
  pull-up: 10×BW, 8×BW, 6×BW
  leg press: 12×120 kg, 12×120 kg, 12×120 kg
Undo: exo undo 01KAP5R0000000000000000000
Synced.
```

### 2. Sport minutes (terminal, English, no dedupe)

User: "boxed for an hour and a half"

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js log <<'EOF'
{"text": "boxed for an hour and a half", "tz": "Europe/Kyiv",
 "events": [{"name": "boxing", "value": 1.5, "unit": "h"}]}
EOF
```

Reply with the summary (`sport.boxing · 2026-11-23`, `90 min`) and the `Undo:` line.

### 3. Reading (Telegram, Ukrainian)

User (chat 42, message 1002): "read Thinking in Systems 30 minutes"

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js log <<'EOF'
{"text": "read Thinking in Systems 30 minutes", "dedupe": "tg:42:1002", "tz": "Europe/Kyiv",
 "events": [{"metric": "habit.read", "value": 30, "unit": "min", "attrs": {"book": "Thinking in Systems"}}]}
EOF
```

### 4. Meal (Telegram, Ukrainian)

User (chat 42, message 1003): "for lunch soup 350 kcal and bread 80 kcal, protein 4 g"

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js log <<'EOF'
{"text": "for lunch soup 350 kcal and bread 80 kcal, protein 4 g", "dedupe": "tg:42:1003", "tz": "Europe/Kyiv",
 "events": [
  {"metric": "food.meal", "value": 350, "unit": "kcal", "attrs": {"item": "soup", "meal": "lunch"}},
  {"metric": "food.meal", "value": 80, "unit": "kcal", "attrs": {"item": "bread", "meal": "lunch", "protein_g": 4}}
 ]}
EOF
```

Macros go on the item they belong to ("protein 4 g" follows the bread); if unclear which, ask.

### 5. Body weight (terminal, English)

User: "weighed 82.4 kg this morning"

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js log <<'EOF'
{"text": "weighed 82.4 kg this morning", "tz": "Europe/Kyiv",
 "events": [{"metric": "body.weight", "value": 82.4, "unit": "kg", "at": "2026-11-23"}]}
EOF
```

"This morning" implies a time of day but not a clock time: date only, no invented hour.

### 6. Backfill (Telegram, Ukrainian)

User, on Monday 2026-11-23 (chat 42, message 1004): "on Saturday boxing 90 min"

Working out the date: Monday is 2026-11-23; the most recent Saturday before it is two days back, 2026-11-21.

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js log <<'EOF'
{"text": "on Saturday boxing 90 min", "dedupe": "tg:42:1004", "tz": "Europe/Kyiv",
 "events": [{"name": "boxing", "value": 90, "unit": "min", "at": "2026-11-21"}]}
EOF
```

The summary shows `sport.boxing · 2026-11-21`.

### 7. Unknown activity and the confirm round-trip (Telegram, Ukrainian)

User (chat 42, message 1005): "sparred 40 min"

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js log <<'EOF'
{"text": "sparred 40 min", "dedupe": "tg:42:1005", "tz": "Europe/Kyiv",
 "events": [{"name": "sparring", "value": 40, "unit": "min",
  "suggest": {"metric": "sport.sparring", "title": "Sparring", "value_type": "duration", "unit": "min", "agg": "sum"}}]}
EOF
```

The tool answers `pending` (nothing logged, proposal `01KAN0A0000000000000000000`). Ask once:
"There is no such activity yet. Create «Sparring» (sport.sparring, minutes, sum) and log 40 min?"
User: "yes". Then:

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js confirm 01KAN0A0000000000000000000
```

Relay its output (summary and undo line). If the user says "no", run nothing.

### 8. Learned alias via `same_as` (Telegram, Ukrainian)

User (chat 42, message 1006): "dumbbell press 16x56, 8x68; pull vertical 10x65"

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js log <<'EOF'
{"text": "dumbbell press 16x56, 8x68; pull vertical 10x65", "dedupe": "tg:42:1006", "tz": "Europe/Kyiv",
 "events": [
  {"metric": "gym.set", "same_as": "dumbbell bench press", "attrs": {"exercise": "dumbbell press", "reps": 16, "kg": 56}},
  {"metric": "gym.set", "same_as": "dumbbell bench press", "attrs": {"exercise": "dumbbell press", "reps": 8, "kg": 68}},
  {"metric": "gym.set", "same_as": "vertical pull", "attrs": {"exercise": "pull vertical", "reps": 10, "kg": 65}}
 ]}
EOF
```

`pending`: ask "«dumbbell press» is dumbbell bench press, and «pull vertical» is vertical pull? Remember it and log?" On "yes", `exo confirm <proposal-id>`. Next time these words resolve silently.

### 9. Close-match question (terminal, English)

User: "dumbell bench press 10x40"

Send it as said, with no `same_as`: the tool finds the near match itself.

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js log <<'EOF'
{"text": "dumbell bench press 10x40", "tz": "Europe/Kyiv",
 "events": [{"metric": "gym.set", "attrs": {"exercise": "dumbell bench press", "reps": 10, "kg": 40}}]}
EOF
```

It answers `pending` with `"dumbell bench press" → did you mean "dumbbell bench press"?`. Ask: "Did you mean dumbbell bench press?" On yes, `exo confirm <proposal-id>`.

### 10. Undo (Telegram, Ukrainian)

User: "undo the last one". Pass their words so the undo is itself recorded:

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js undo last --text "undo the last one"
```

Relay what the tool says it removed. To undo an older entry, use the capture id from that entry's `Undo:` line instead of `last`.

### 11. Correct one value (Telegram, Ukrainian)

User: "weight was 81.9, not 82.4". First find the event id:

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js query "select id, date, value from events where metric = 'body.weight' order by ts desc limit 3"
```

Pick the row with 82.4 (ask if several could match), then:

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js fix 01KAM8X0000000000000000007 value=81.9 --text "weight was 81.9, not 82.4"
```

For a set, change an attribute: `kg=90`, `reps=8`; `at=2026-11-22` moves the day.

### 12. Weekly question (Telegram, Ukrainian)

User: "how much boxing this week?"

```sh
cd ~/knowledge_base && bun Metrics/tools/exo.js status
```

```
Week 2026-W48 (Nov 23-29)
sport.boxing       90 / 210 min   120 left
sport.basketball    0 /  90 min    90 left
```

Answer from the boxing line: "Boxing this week: 90 min of the 210 goal, 120 min left." `status` covers goals only; for a metric without a goal, or a month (`status --period month`), use a query.

## Ready queries

Use `exo query "<sql>"`: one `SELECT`, over the views `events`, `metrics`, `entities`, `goals`, `captures`.
`events` has `date`, `week` (like `2026-W48`), `month`, `metric`, `value`, `attrs` (JSON text), `session`.
Read JSON attributes with `attrs->>'$.kg'` (cast to real before aggregating). Use `exo query` only for reading.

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

Inside double quotes the shell would expand `$.`, hence `\$`. Relay the table; do not recompute numbers.

## Do not

- Touch the event or registry files in any way, even "just to fix a typo".
- Split one message into several `exo log` calls, or drop the verbatim `text`.
- Answer from memory of earlier chats. Query.
- Create a metric per exercise: exercises are entities of `gym.set`. A new metric is for a new kind of activity or quantity, and only via a `pending` proposal the user accepted.
- Run `exo confirm` without an explicit yes in the user's last reply.
- Invent a time or a date you did not work out from the user's words; convert units or translate names yourself.
- Add `dedupe` in the terminal, or reuse a Telegram `dedupe` for another message.
