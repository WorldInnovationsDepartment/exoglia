# Spec Delta

## ADDED Requirements

### Requirement: Registry maintenance commands
The tool SHALL provide commands that add an alias to an entity or metric, withdraw an alias, merge one entity into another, withdraw a merge, rename an entity, and redeclare an entity's description and facets. Each SHALL append registry records only, under the same lock, sync and writer rules as logging. A command that names an entity which does not resolve SHALL write nothing and list the closest entities.

#### Scenario: Alias added from a terminal
- **WHEN** the alias "bench press" is added to `barbell bench press`
- **THEN** one alias record is appended and a set dictated as "bench press" resolves to that exercise

#### Scenario: Merge of two exercises
- **WHEN** `horizontal pull` is merged into `seated cable row`
- **THEN** one merge record is appended, no event file changes, and the result says how many events now show under `seated cable row`

#### Scenario: Rename
- **WHEN** `squats` is renamed to `squat`
- **THEN** `squat` is declared with the description and facets of `squats`, `squats` is merged into it, and both names resolve to `squat`

#### Scenario: Merge of an unknown name
- **WHEN** a merge names "horizontal pul" as its source
- **THEN** nothing is written and the error lists `horizontal pull` as the closest entity

#### Scenario: Command that carries the user's message
- **WHEN** a merge is run with the text of the user's message
- **THEN** a capture holding that text is appended with the merge record, and the record references it

#### Scenario: Merge across kinds
- **WHEN** a merge names an exercise as its source and a book as its target
- **THEN** it is rejected and nothing is written

### Requirement: Deleting single events
The tool SHALL delete named events by appending one delete record for each, leaving every other event of their capture in place. The request MAY carry the user's message and a dedupe key, and a second request with the same key SHALL change nothing. An id that names no live event SHALL be reported, and nothing SHALL be written for the request.

#### Scenario: Duplicated sets inside an import
- **WHEN** five events of an import that holds 660 events are deleted by id
- **THEN** five delete records are appended to this writer's file, the five sets no longer appear in queries, and the other events of the import are unchanged

#### Scenario: Unknown event id
- **WHEN** a delete request names an id that no live event has
- **THEN** nothing is written and the error names that id

### Requirement: Unresolved names in a logging result
A logging request with an entity name that cannot be resolved SHALL return the outcome `unresolved`, write nothing, park nothing, and list each such name once with its candidates. The same batch, sent again with a hint for every listed name, SHALL be logged in full.

#### Scenario: Two unknown names in one batch
- **WHEN** a batch names two exercises that the registry does not know
- **THEN** the result is `unresolved`, lists both names with candidates, and no event of the batch is stored

#### Scenario: Batch sent again with hints
- **WHEN** that batch is sent again with a hint for both names
- **THEN** every event is stored and the aliases or entities are written in the same write

## MODIFIED Requirements

### Requirement: Logging summary with undo handle
A successful log SHALL return a summary of what was stored, grouped by metric and by the canonical name of the entity, together with the capture id that undoes it. The summary SHALL state every alias the request taught and every entity it created, naming the dictated words and the canonical name.

#### Scenario: Gym session logged
- **WHEN** a batch of 14 sets across 4 exercises is stored
- **THEN** the result lists the sets per exercise and returns the capture id for undo

#### Scenario: Alias learned while logging
- **WHEN** a batch stores two sets dictated as "pressed dumbbells" with a hint that it means `dumbbell bench press`
- **THEN** the summary lists the sets under `dumbbell bench press` and says that "pressed dumbbells" was learned as its alias

#### Scenario: Exercise created while logging
- **WHEN** a batch creates the exercise `barbell squat` for sets dictated as "barbell squats"
- **THEN** the summary says that the exercise was created and which words now mean it

### Requirement: Undo and correction
The tool SHALL undo a capture by appending delete records for all of its events and by withdrawing every alias that the capture taught, and SHALL correct an event by appending a supersede record. Metrics and entities that the capture created SHALL stay. A correction that changes an event's entity SHALL resolve the new name by the same rules as logging and SHALL reject a name that does not resolve. An undo or correction MAY carry the user's message and a dedupe key, and a second request with the same key SHALL change nothing.

#### Scenario: Undo the last capture
- **WHEN** the user asks to undo the last logged message
- **THEN** delete records for all its events are appended and the result lists what was removed

#### Scenario: Undo request delivered twice
- **WHEN** the same "undo last" message is delivered twice with its dedupe key
- **THEN** the second request removes nothing and reports that it was already applied

#### Scenario: Undo of a wrongly learned alias
- **WHEN** a capture that taught a wrong alias is undone
- **THEN** the alias stops resolving, and the name is returned as unresolved the next time it is used

#### Scenario: Set moved to another exercise
- **WHEN** a set stored under `barbell bench press` is corrected to the exercise `dumbbell bench press` with twice the weight
- **THEN** a supersede record is appended and queries show the set under `dumbbell bench press` with the new weight

### Requirement: Read-only SQL over named views
The tool SHALL run read-only SQLite queries over the views `events`, `captures`, `metrics`, `entities` and `goals`, and SHALL return results as a markdown table or as JSON. The `events` view SHALL expose `day`, `week` (ISO, `YYYY-Www`) and `month` (`YYYY-MM`) derived from the local `date`. For a metric that declares an entity, the `events` view SHALL expose the entity's canonical name, with merges applied, both in a column `entity` and in the entity attribute of `attrs`. The `entities` view SHALL list only entities that are not merged into another, each with its description, facets and every name that resolves to it.

#### Scenario: Weekly boxing minutes
- **WHEN** an agent runs `select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week`
- **THEN** the tool returns one row per ISO week with the summed minutes

#### Scenario: Last days of 2026
- **WHEN** an event dated 2026-12-31 is queried
- **THEN** its `week` is `2026-W53`

#### Scenario: Write statement in a query
- **WHEN** a query contains an insert, update, delete, drop or attach statement
- **THEN** it is rejected and no file changes

#### Scenario: Sets per exercise after a merge
- **WHEN** an agent runs `select entity, count(*) from events where metric = 'gym.set' group by entity` after two exercises were merged into a third
- **THEN** the three appear as one row under the canonical name

#### Scenario: Existing panel that reads the attribute
- **WHEN** a panel groups by `json_extract(attrs, '$.exercise')` after a merge
- **THEN** it returns the same canonical names as the `entity` column

#### Scenario: Exercises with dumbbells
- **WHEN** an agent asks the `entities` view for the exercises whose equipment is `dumbbell`
- **THEN** it gets each such exercise once, with its aliases, and no merged-away name as a row of its own

### Requirement: Validation check
The tool SHALL validate event and registry files and metric notes, either all of them or only what a commit is about to add. It SHALL check that every line parses, each file ends with a newline, no conflict markers are present, record kinds are known, metrics are declared and no iCloud conflict copies exist. It SHALL warn about an event whose entity name resolves to no declared entity, and about a merge whose source or target is not declared or that is part of a cycle.

#### Scenario: Conflict markers staged
- **WHEN** a staged event file contains git conflict markers
- **THEN** the check fails and names the file and line

#### Scenario: Event names an exercise nobody declared
- **WHEN** an event of `gym.set` names an exercise that matches no entity or alias
- **THEN** the check warns and names the event and the exercise
