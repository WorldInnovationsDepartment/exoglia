# metrics-agent-skill Specification

## Purpose
Defines how agents, namely the Telegram agent on the agent host and the coding agents on the Mac, turn the user's words into metric entries and answers, using the command-line tool as their only way in.

## Requirements

### Requirement: Agents write only through the tool
Agents SHALL NOT edit files under `Metrics/events/` or `Metrics/registry/` directly. They SHALL log, correct and query only through the command-line tool.

#### Scenario: User asks to fix a logged value
- **WHEN** the user asks an agent to change a logged weight
- **THEN** the agent uses the tool's correction command and does not edit any event file

### Requirement: One message, one batch
An agent SHALL turn one user message into one logging batch that includes the message text exactly as received and the user's time zone. For Telegram messages, the batch SHALL carry one dedupe key derived from the chat and message ids, from which the tool derives a key for each event.

#### Scenario: Several exercises in one dictation
- **WHEN** the user sends "dumbbell press 16x56, 8x68; pull vertical 10x65"
- **THEN** the agent sends one batch with three set events and the original text

### Requirement: Confirmation before creating
When the tool returns a creation proposal for a new metric, the agent SHALL ask the user once about that proposal, in the same conversation, and SHALL confirm it only after the user agrees. When the user says the activity is an existing one under another name, the agent SHALL send the batch again saying which metric the name means. The agent SHALL NOT ask the user before creating an entity or teaching an alias.

#### Scenario: Unknown activity
- **WHEN** the tool proposes creating metric `sport.sparring` measured in minutes
- **THEN** the agent asks whether to create it and logs the event only after the user says yes

#### Scenario: Proposed metric is an existing one
- **WHEN** the tool proposes a new metric for "sparring" and the user answers that it is boxing
- **THEN** the agent sends the batch again saying the name means `sport.boxing`, the event is logged, and the alias is learned

#### Scenario: Suggested match rejected as new
- **WHEN** the agent logged a set under an existing exercise and the user answers that it is a new exercise
- **THEN** the agent creates the new exercise, moves the set to it and withdraws the alias, without asking whether to create it

#### Scenario: Unknown exercise
- **WHEN** the tool returns an exercise name as unresolved
- **THEN** the agent resolves it itself and the user is not asked

### Requirement: Reply with summary and undo
After a successful log the agent SHALL reply with the tool's summary and how to undo it. After a failed log it SHALL relay the tool's error together with the suggested fix, except that it MAY first correct an evident slip in its own batch, once. It SHALL treat an answer that the entries were already logged as a success.

#### Scenario: Gym session stored
- **WHEN** a dictated gym session is stored
- **THEN** the reply lists the sets per exercise and says how to undo the entry

### Requirement: Answers come from the tool
An agent SHALL answer questions about logged data by running the tool's queries or goal report, never from memory and never by reading raw event files.

#### Scenario: Weekly progress question
- **WHEN** the user asks "how much boxing this week?"
- **THEN** the agent answers from the tool's goal report, including the goal and what remains

### Requirement: When the event happened
An agent SHALL pass the time the event happened when the user states or implies it, such as "yesterday" or "this morning". Otherwise it SHALL pass no time, so that the tool records the moment it receives the batch. An agent SHALL NOT invent a time.

#### Scenario: Backfill from the weekend
- **WHEN** on Monday the user says "on Saturday I boxed 90 minutes"
- **THEN** the logged event's date is that Saturday

### Requirement: Undo and corrections are applied once
When the user asks through Telegram to undo or correct an entry, the agent SHALL pass the message text and a dedupe key derived from the chat and message ids, and SHALL treat an answer that the request was already applied as a success.

#### Scenario: Undo message delivered twice
- **WHEN** Telegram delivers the user's "undo that" twice
- **THEN** one entry is undone, and the second delivery undoes nothing more

### Requirement: The agent resolves entity names itself
When the tool returns an entity name as unresolved, the agent SHALL decide from the candidates, their descriptions and facets and the user's words whether the name means an existing entity or is new, SHALL send the batch again with that decision, and SHALL NOT ask the user. When it cannot tell two candidates apart, it SHALL choose the more likely one. A new entity SHALL get an English canonical name, a description and facets, and the user's words SHALL become its alias.

#### Scenario: Ukrainian phrase for a known exercise
- **WHEN** the user sends "pressed dumbbells for chest 16x56, 8x68" and the tool returns the exercise name as unresolved
- **THEN** the agent sends the batch again saying it means `dumbbell bench press`, and the user gets no question

#### Scenario: Exercise described, name forgotten
- **WHEN** the user sends "that seated cable row to the waist 12x70" and the candidates include `seated cable row`, described as a seated pull of a cable handle to the waist
- **THEN** the agent logs the set under `seated cable row` without asking

#### Scenario: Exercise that is new
- **WHEN** the user sends "barbell squats 10x60" and no candidate is a barbell squat
- **THEN** the agent sends the batch again creating `barbell squat` with equipment `barbell`, muscle `legs` and movement `squat`, and the user gets no question

#### Scenario: Whole sentence as the name
- **WHEN** the user sends "pressed dumbbells for chest today, went fine, 16x56"
- **THEN** the agent sends "pressed dumbbells for chest" as the exercise name, not the whole sentence

### Requirement: Learned names are stated and corrected on one sentence
After a log that taught an alias or created an entity, the agent's reply SHALL say in one line which words now mean which canonical name. When the user answers that this was wrong, the agent SHALL move the logged events to the right entity and withdraw the wrong alias, or merge the wrongly created entity into the right one, without asking further questions.

#### Scenario: Reply after learning a name
- **WHEN** two sets dictated as "pressed dumbbells" were stored under `dumbbell bench press`
- **THEN** the reply lists the sets under `dumbbell bench press` and says that "pressed dumbbells" now means it

#### Scenario: User says the match was wrong
- **WHEN** the user answers "no, that was the machine press" after that reply
- **THEN** the agent corrects the two sets to `chest press machine`, withdraws the alias and replies with the result

#### Scenario: User says a new exercise is an old one
- **WHEN** the agent created `cable row` and the user answers "it is the same pull horizontal"
- **THEN** the agent merges `cable row` into `seated cable row` and replies with the result

### Requirement: Dumbbell weight is the sum of both
For an exercise whose equipment is `dumbbell`, the agent SHALL send as `kg` the total of both dumbbells. A weight that the user states per dumbbell SHALL be doubled, and the reply SHALL show the total that was stored.

#### Scenario: Weight said per dumbbell
- **WHEN** the user sends "dumbbell press with 28s, 16 reps"
- **THEN** the set is stored with 56 kg and the reply shows 16x56

#### Scenario: Weight said as usual
- **WHEN** the user sends "dumbbell press 16x56"
- **THEN** the set is stored with 56 kg
