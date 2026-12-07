# metrics-registry Specification

## Purpose
Defines how metrics and the things logged under them (exercises, books, foods) are declared, named and matched, so that free-form dictation maps onto a stable vocabulary and typos never split a history.

## Requirements

### Requirement: Metric notes
Each metric SHALL be defined by one note in `Metrics/` whose properties give its id, value type, unit, default aggregation, aliases, tags, goals and, for a metric that holds entities, the attribute that names them (`entity`). That note SHALL be the only definition of the metric. A note that is not a valid definition SHALL be reported, and its metric SHALL be treated as undeclared.

#### Scenario: Boxing metric
- **WHEN** the note for `sport.boxing` declares unit `min`, aggregation `sum`, an alias `boxing` and a weekly goal of 210
- **THEN** queries expose these values through the `metrics` and `goals` views

#### Scenario: Metric that holds entities
- **WHEN** the note for `gym.set` declares `entity: exercise`
- **THEN** the `exercise` attribute of its events is resolved as an entity of `gym.set`

### Requirement: Few metrics, many entities
Things logged repeatedly under one metric and tracked one by one, such as exercises and books, SHALL be entities referenced from an event's `attrs`, not separate metrics. Entities SHALL carry a kind, a canonical name, aliases, an optional description and facets. An entity's kind SHALL be the attribute that its metric's note names in `entity`. A metric whose note names no `entity` SHALL have no vocabulary: its attributes are stored as given and never resolved, asked about or created.

#### Scenario: Exercise not seen before
- **WHEN** a set of an exercise that is not yet declared is proposed under `gym.set`
- **THEN** it is treated as a possible new entity of `gym.set`, never as a new metric

#### Scenario: Food has no vocabulary
- **WHEN** a meal is logged under `food.meal`, whose note names no `entity`, with a description never seen before
- **THEN** it is stored with its calories and description, and no entity is resolved, asked about or created

### Requirement: Machine-written registry log
Entities, learned aliases, withdrawn aliases, merges, withdrawn merges and creation records SHALL be appended to `Metrics/registry/<writer>.jsonl` under the same append-only and per-writer rules as event files. The tool SHALL NOT change an existing metric note: learned aliases go only to the registry log. It SHALL write a metric note only when it creates a new metric.

#### Scenario: Alias learned through Telegram
- **WHEN** a logging request says that "dumbbell press" means dumbbell bench press
- **THEN** an alias record is appended to the agent host's registry file and no metric note changes

#### Scenario: Merge made on the Mac
- **WHEN** two exercises declared by an import are merged from the Mac
- **THEN** a merge record is appended to the Mac's registry file and the import's registry file is unchanged

### Requirement: Same registry on every clone
Of several declarations of one entity (the same metric, kind and folded name), the one with the greatest record id SHALL apply in full. A learned alias SHALL be in effect while its newest alias record has a greater id than every record that withdraws it. A merge SHALL be in effect while its newest merge record has a greater id than every record that withdraws it. None of these rules SHALL depend on file names or line positions.

#### Scenario: Exercise declared on both clones
- **WHEN** both clones declare the same exercise and then sync
- **THEN** both use the declaration with the greater record id

#### Scenario: Alias withdrawn on another clone
- **WHEN** one clone learns an alias and another clone later withdraws it
- **THEN** after a sync the alias resolves on neither clone

#### Scenario: Merge withdrawn on another clone
- **WHEN** one clone merges an exercise and another clone later withdraws that merge
- **THEN** after a sync the exercise is separate on both clones

### Requirement: Deterministic name resolution
Names SHALL resolve by fixed rules, independent of any language model. An exact match on a canonical name or alias after case and accent folding resolves at once, following merges to the entity they end at. A name with no exact match SHALL never be resolved by the tool on its own: a close match, an equal match on several targets and no match at all SHALL each be returned as unresolved with the candidates, and only a hint in the request, or a confirmation for a new metric, SHALL decide it.

#### Scenario: Exact alias in another case
- **WHEN** an event names "Boxing"
- **THEN** it resolves to `sport.boxing` without asking

#### Scenario: Close match
- **WHEN** an event names "bech press" and the request carries no hint
- **THEN** nothing is logged and the result lists the closest entities

#### Scenario: Confirmed close match is remembered
- **WHEN** a request states that "bech press" means `barbell bench press`
- **THEN** the events are logged and the alias is recorded, so the same name resolves exactly next time

#### Scenario: Name that fits two exercises
- **WHEN** a name is an alias of two different exercises and the request carries no hint
- **THEN** nothing is logged and the result names both; the hint of a later request is remembered

#### Scenario: Alias of a merged exercise
- **WHEN** an event names an alias of an exercise that was merged into another
- **THEN** it resolves to the exercise the merge ends at

### Requirement: Look-alike names are not created
A name proposed for creation SHALL be rejected when it differs from an existing name only by look-alike letters of another alphabet, punctuation or spacing, or when one of its words mixes Latin letters with Cyrillic or Greek ones. The error SHALL say what to send instead, and nothing SHALL be parked or written.

#### Scenario: Hyphen instead of a space
- **WHEN** a request insists that "pull up" is a new exercise while "pull-up" exists
- **THEN** it is rejected, and the error names "pull-up" and says how to state that the two are the same

#### Scenario: Cyrillic letter in a Latin word
- **WHEN** a new exercise is proposed as "rоw" with a Cyrillic "о"
- **THEN** it is rejected, and the error names the letter and asks for the word in one alphabet

### Requirement: Confirmation before creation
A new metric SHALL be created only by confirming a creation proposal that an earlier logging request returned. The creation record SHALL name that proposal and the capture that confirmed it. A logging request that needs a new metric SHALL park its batch and write nothing. A new entity SHALL need no proposal: its creation record SHALL name the capture that created it. An import MAY declare the entities and metrics found in its source without a proposal.

#### Scenario: New sport
- **WHEN** the user dictates "sparring 40 min", no metric matches and the request does not say it means an existing one
- **THEN** nothing is logged until the user confirms the proposed metric, after which the metric note, the creation record and the event are written together

#### Scenario: New exercise
- **WHEN** a request logs a set and marks its exercise as new
- **THEN** the exercise and the set are written at once, and the creation record names the capture

#### Scenario: Confirmation with an unknown id
- **WHEN** a confirmation carries a proposal id that this clone never issued
- **THEN** it is rejected and nothing is written

### Requirement: Proposals expire and apply once
A proposal SHALL be valid for 24 hours, and only in the clone that returned it. Confirming it SHALL check the parked batch against the registry as it is now, and SHALL reject a proposal that no longer fits, writing nothing. Confirming a proposal that was already applied SHALL write nothing and report the entries as already logged.

#### Scenario: Registry changed since the proposal
- **WHEN** the proposed metric was declared by another request before the confirmation arrives
- **THEN** the confirmation is rejected as stale and the batch has to be sent again

#### Scenario: Confirmation delivered twice
- **WHEN** the user's "yes" is delivered twice
- **THEN** the second confirmation writes nothing and reports the entries as already logged

#### Scenario: Expired proposal
- **WHEN** a proposal is confirmed two days after it was returned
- **THEN** it is rejected and nothing is written

### Requirement: Registry conflicts are reported
The registry SHALL report a name that points at two different targets, an entity declared by two writers with different facets, tags or kinds unless the later declaration names the one it replaces, an entity whose kind differs from its metric's `entity` attribute, two notes that declare the same metric, a merge whose source or target is not declared, and merges that form a cycle. Of the merges in a cycle, the one with the greatest record id SHALL be ignored. Such a conflict SHALL be a warning and SHALL NOT block logging for unrelated names.

#### Scenario: Both clones declare the same exercise differently
- **WHEN** both clones declare the same exercise with different facets before syncing
- **THEN** the validation check reports the conflict and logging of other names continues

#### Scenario: Exercise redeclared on purpose by another writer
- **WHEN** the Mac gives facets to an exercise that an import declared, and its declaration names the import's declaration as the one it replaces
- **THEN** the validation check reports no conflict for that exercise

#### Scenario: Two clones merge in opposite directions
- **WHEN** one clone merges A into B and another merges B into A before syncing
- **THEN** after a sync the check reports the cycle, the later merge is ignored on both clones, and both show the events under the same name

### Requirement: Entity description and facets
An entity SHALL carry one canonical name, aliases, an optional short description and facets: named properties with one value each. A metric note MAY list the facet names its entities use. An entity declaration that carries a facet its metric does not list SHALL be rejected. An older declaration that carries only tags SHALL still be read, with no facets.

#### Scenario: Exercise with facets
- **WHEN** `dumbbell bench press` is declared under `gym.set` with equipment `dumbbell`, muscle `chest` and movement `push`
- **THEN** queries expose the three facets and the description of that exercise

#### Scenario: Facet the metric does not list
- **WHEN** an exercise is declared with a facet `colour` and the note for `gym.set` lists only `equipment`, `muscle` and `movement`
- **THEN** the declaration is rejected and the error names the allowed facets

#### Scenario: Declaration written before facets existed
- **WHEN** the registry holds an exercise declared with tags only
- **THEN** it resolves as before and its facets are empty

### Requirement: Entity merges
An entity SHALL be mergeable into another entity of the same metric and kind by an appended merge record. From then on the merged entity's canonical name and aliases SHALL resolve to the target, and queries SHALL show its events under the target's canonical name. No event line SHALL change. A merge SHALL be withdrawable by a later record, after which both entities are separate again.

#### Scenario: Ukrainian and English entity of one exercise
- **WHEN** `cable pull vertical` and `vertical pull` are both merged into `lat pulldown`
- **THEN** a query of sets per exercise returns one row for `lat pulldown` that counts the sets of all three, and no event file changed

#### Scenario: Old name used after a merge
- **WHEN** a set is logged as "vertical pull" after that merge
- **THEN** it is stored and shown under `lat pulldown` without a question

#### Scenario: Merge withdrawn
- **WHEN** the merge of `vertical pull` is withdrawn
- **THEN** `vertical pull` is an entity of its own again and its events are shown under its own name

#### Scenario: Merge into an entity that was itself merged
- **WHEN** A is merged into B and B is later merged into C
- **THEN** names and events of A and B are shown under C

### Requirement: Renaming keeps history
Renaming an entity SHALL keep every event and alias of the old name under the new canonical name, and the old name SHALL keep resolving to it.

#### Scenario: Plural to singular
- **WHEN** `dips` is renamed to `dip`
- **THEN** all sets logged as `dips` are shown under `dip`, and a set dictated as "dips" resolves to `dip`

### Requirement: Batch hints resolve entity names at once
A logging request MAY say that an unresolved entity name means an existing entity, or that it is new and how it should be declared. The tool SHALL apply such a hint in the same write as the events: it SHALL record the alias, or create the entity with the given canonical name, description and facets and record the dictated name as its alias. No confirmation step SHALL be required for an entity or for an alias of an existing metric.

#### Scenario: Name stated to be an existing exercise
- **WHEN** a request logs a set as "pressed dumbbells" and says it means `dumbbell bench press`
- **THEN** the set is stored under `dumbbell bench press`, the alias is recorded in the same write, and the same words resolve exactly next time

#### Scenario: Name stated to be new
- **WHEN** a request logs a set as "barbell squats" and says it is a new exercise named `barbell squat` with equipment `barbell`
- **THEN** the exercise is created with that canonical name and facets, "barbell squats" is recorded as its alias, and the set is stored, all in one write

#### Scenario: Hint names an entity that does not exist
- **WHEN** a request says a name means "seated row" and no entity resolves from that
- **THEN** nothing is written and the error lists the closest existing entities

#### Scenario: New name that is already taken
- **WHEN** a request marks a name as new with a canonical name that already resolves to an entity
- **THEN** nothing is written and the error names that entity

### Requirement: Unknown entity names return candidates
A logging request that names an entity the registry cannot resolve exactly, and carries no hint for it, SHALL write nothing and SHALL return the name as unresolved together with the candidates: the close matches first, then the other entities of that metric with their descriptions and facets. Nothing SHALL be parked for a later confirmation.

#### Scenario: Unknown Ukrainian name
- **WHEN** a set is logged as "seated row to the waist" and no entity or alias matches
- **THEN** nothing is written, and the result marks the name unresolved and lists the exercises of `gym.set` with descriptions and facets

#### Scenario: Close spelling
- **WHEN** a set is logged as "bech press"
- **THEN** nothing is written, and the result lists `barbell bench press` and `dumbbell bench press` as the closest candidates
