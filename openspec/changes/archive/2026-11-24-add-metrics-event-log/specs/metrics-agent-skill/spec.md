# Spec Delta

## Purpose

Defines how agents, namely the Telegram agent on the agent host and the coding agents on the Mac, turn the user's words into metric entries and answers, using the command-line tool as their only way in.

## ADDED Requirements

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
When the tool returns a creation proposal or a close-match question, the agent SHALL ask the user once about that proposal, in the same conversation, and SHALL confirm it only after the user agrees. When the user says a suggested match is wrong, the agent SHALL send the batch again, stating whether the name means another existing thing or is new, and SHALL ask about the proposal that comes back.

#### Scenario: Unknown activity
- **WHEN** the tool proposes creating metric `sport.sparring` measured in minutes
- **THEN** the agent asks whether to create it and logs the event only after the user says yes

#### Scenario: Suggested match rejected as new
- **WHEN** the tool asks whether a dictated exercise means an existing one and the user says it is a new exercise
- **THEN** the agent sends the batch again with the name marked as new, asks whether to create it, and confirms only after the user says yes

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
