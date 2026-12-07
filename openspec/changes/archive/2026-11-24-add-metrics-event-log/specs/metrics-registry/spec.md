# Spec Delta

## Purpose

Defines how metrics and the things logged under them (exercises, books, foods) are declared, named and matched, so that free-form dictation maps onto a stable vocabulary and typos never split a history.

## ADDED Requirements

### Requirement: Metric notes
Each metric SHALL be defined by one note in `Metrics/` whose properties give its id, value type, unit, default aggregation, aliases, tags, goals and, for a metric that holds entities, the attribute that names them (`entity`). That note SHALL be the only definition of the metric. A note that is not a valid definition SHALL be reported, and its metric SHALL be treated as undeclared.

#### Scenario: Boxing metric
- **WHEN** the note for `sport.boxing` declares unit `min`, aggregation `sum`, an alias `boxing` and a weekly goal of 210
- **THEN** queries expose these values through the `metrics` and `goals` views

#### Scenario: Metric that holds entities
- **WHEN** the note for `gym.set` declares `entity: exercise`
- **THEN** the `exercise` attribute of its events is resolved as an entity of `gym.set`

### Requirement: Few metrics, many entities
Things logged repeatedly under one metric, such as exercises, books and foods, SHALL be entities referenced from an event's `attrs`, not separate metrics. Entities SHALL carry a kind, a canonical name, tags and aliases. An entity's kind SHALL be the attribute that its metric's note names in `entity`.

#### Scenario: Exercise not seen before
- **WHEN** a set of an exercise that is not yet declared is proposed under `gym.set`
- **THEN** it is treated as a possible new entity of `gym.set`, never as a new metric

### Requirement: Machine-written registry log
Entities, learned aliases, withdrawn aliases and creation records SHALL be appended to `Metrics/registry/<writer>.jsonl` under the same append-only and per-writer rules as event files. The tool SHALL NOT change an existing metric note: learned aliases go only to the registry log. It SHALL write a metric note only when it creates a new metric.

#### Scenario: Alias learned through Telegram
- **WHEN** the user confirms that "dumbbell press" means dumbbell bench press
- **THEN** an alias record is appended to the agent host's registry file and no metric note changes

### Requirement: Same registry on every clone
Of several declarations of one entity (the same metric, kind and folded name), the one with the greatest record id SHALL apply in full. A learned alias SHALL be in effect while its newest alias record has a greater id than every record that withdraws it. Neither rule SHALL depend on file names or line positions.

#### Scenario: Exercise declared on both clones
- **WHEN** both clones declare the same exercise and then sync
- **THEN** both use the declaration with the greater record id

#### Scenario: Alias withdrawn on another clone
- **WHEN** one clone learns an alias and another clone later withdraws it
- **THEN** after a sync the alias resolves on neither clone

### Requirement: Deterministic name resolution
Names SHALL resolve by fixed rules, independent of any language model. An exact match on a canonical name or alias after case and accent folding resolves at once. A close match returns a question, and no match returns a creation proposal. A name that matches several targets equally well SHALL return a question that names all of them.

#### Scenario: Exact alias in another case
- **WHEN** an event names "Boxing"
- **THEN** it resolves to `sport.boxing` without asking

#### Scenario: Close match
- **WHEN** an event names "bech press"
- **THEN** nothing is logged and the result asks whether it means "bench press"

#### Scenario: Confirmed close match is remembered
- **WHEN** the user confirms that "bech press" means "bench press"
- **THEN** the events are logged and the alias is recorded, so the same name resolves exactly next time

#### Scenario: Name that fits two exercises
- **WHEN** a name is an alias of two different exercises and neither was confirmed for it before
- **THEN** nothing is logged, the result asks which of the two is meant, and the answer is remembered

### Requirement: Look-alike names are not created
A name proposed for creation SHALL be rejected when it differs from an existing name only by look-alike letters of another alphabet, punctuation or spacing, or when one of its words mixes Latin letters with Cyrillic or Greek ones. The error SHALL say what to send instead, and nothing SHALL be parked or written.

#### Scenario: Hyphen instead of a space
- **WHEN** a request insists that "pull up" is a new exercise while "pull-up" exists
- **THEN** it is rejected, and the error names "pull-up" and says how to state that the two are the same

#### Scenario: Cyrillic letter in a Latin word
- **WHEN** a new exercise is proposed as "rоw" with a Cyrillic "о"
- **THEN** it is rejected, and the error names the letter and asks for the word in one alphabet

### Requirement: Confirmation before creation
A new metric or entity SHALL be created only by confirming a creation proposal that an earlier logging request returned. The creation record SHALL name that proposal and the capture that confirmed it. A logging request that meets an unknown name SHALL park its batch and write nothing. An import MAY declare the entities and metrics found in its source without a proposal.

#### Scenario: New sport
- **WHEN** the user dictates "sparring 40 min" and no metric matches
- **THEN** nothing is logged until the user confirms the proposed metric, after which the metric note, the creation record and the event are written together

#### Scenario: Confirmation with an unknown id
- **WHEN** a confirmation carries a proposal id that this clone never issued
- **THEN** it is rejected and nothing is written

### Requirement: Proposals expire and apply once
A proposal SHALL be valid for 24 hours, and only in the clone that returned it. Confirming it SHALL check the parked batch against the registry as it is now, and SHALL reject a proposal that no longer fits, writing nothing. Confirming a proposal that was already applied SHALL write nothing and report the entries as already logged.

#### Scenario: Registry changed since the proposal
- **WHEN** the proposed exercise was declared by another request before the confirmation arrives
- **THEN** the confirmation is rejected as stale and the batch has to be sent again

#### Scenario: Confirmation delivered twice
- **WHEN** the user's "yes" is delivered twice
- **THEN** the second confirmation writes nothing and reports the entries as already logged

#### Scenario: Expired proposal
- **WHEN** a proposal is confirmed two days after it was returned
- **THEN** it is rejected and nothing is written

### Requirement: Hints never bypass confirmation
A logging request MAY say that an unresolved name means an existing metric or entity, that a name is new, or how a new metric or entity should be declared. Such hints SHALL only change the question or proposal that is returned. Nothing SHALL be created or remembered without a confirmation.

#### Scenario: Name stated to be an existing exercise
- **WHEN** a request says that "press" means the existing exercise "dumbbell bench press"
- **THEN** nothing is logged, the result asks to confirm it, and the alias is recorded only on confirmation

#### Scenario: Name stated to be new
- **WHEN** a request marks a name as new after the user rejected a suggested close match
- **THEN** the result is a creation proposal, and nothing is written until it is confirmed

### Requirement: Registry conflicts are reported
The registry SHALL report a name that points at two different targets, an entity declared by two writers with different tags or kinds, an entity whose kind differs from its metric's `entity` attribute, and two notes that declare the same metric. Such a conflict SHALL be a warning and SHALL NOT block logging for unrelated names.

#### Scenario: Both clones declare the same exercise differently
- **WHEN** both clones declare the same exercise with different tags before syncing
- **THEN** the validation check reports the conflict and logging of other names continues
