# Spec Delta

## ADDED Requirements

### Requirement: Stepping between weeks
The week level of the Operational view SHALL let the user step to the previous and the next weekly note and back to the active week. Back SHALL reach every note of the weekly notes folder, those named by date range included. Forward SHALL stop at the active week, or at the next week's note when it exists. Quarter, month and today SHALL stay on the present while another week is shown.

#### Scenario: One week back
- **WHEN** the active week is W49 and the user steps back once
- **THEN** the week level shows W48 with its dates, and the quarter, month and today levels are unchanged

#### Scenario: Back to the active week
- **WHEN** the user has stepped back to W44 and chooses This week
- **THEN** the week level shows W49 again with its open tasks

#### Scenario: Nothing ahead
- **WHEN** the active week is W49 and no note for W50 exists
- **THEN** the control that steps forward is disabled while W49 is shown

#### Scenario: Next week planned ahead
- **WHEN** today is Thursday 2026-12-03, the active week is W49 and `2026-W50.md` exists
- **THEN** the user can step forward from W49 to W50, and no further

#### Scenario: Oldest note named by dates
- **WHEN** the user steps back past the earliest note named `YYYY-Www`
- **THEN** the older notes named by date range are shown in date order, and back is disabled on the oldest one

### Requirement: A past week as it ended
A week other than the active one SHALL show its Focus line, how many of its tasks were done, dropped, carried and left open, and all its task lines grouped by label as the active week groups them. Each line SHALL show its outcome by glyph and label, and a carried line SHALL name the week it was carried to. A week without a Focus line SHALL say so.

#### Scenario: Week 47 reviewed
- **WHEN** W47 holds under the label Northwind one done line and one carried line, and the next weekly note is W48
- **THEN** W47 shows the label Northwind with both lines, the first marked done and the second marked carried to W48, and the summary counts one done and one carried

#### Scenario: Dropped and left open
- **WHEN** a past week holds a line with box `-` and a line still `[ ]`
- **THEN** the first is marked dropped and the second left open, each told apart by shape as well as colour

### Requirement: A past week is read-only
A week other than the active one SHALL offer no task action: no check, no pull into the week and no add. Its rows SHALL still open their line in their note. Nothing SHALL be written to a past weekly note from the Map.

#### Scenario: Tick attempted on a past week
- **WHEN** the user presses Space on a done row of W47
- **THEN** nothing is written and the row is unchanged

#### Scenario: Source of a past line
- **WHEN** the user opens a row of W47
- **THEN** `Journal/Weeks/2026-W47.md` opens with that line in view

### Requirement: The Map opens on the active week
The week shown SHALL NOT be kept with the Map's state: opening the Map, reopening it after a restart, and the active week changing SHALL show the active week.

#### Scenario: Reopened after a restart
- **WHEN** Obsidian restarts with the Operational view left on W44
- **THEN** the Map reopens on the Operational view showing the active week

### Requirement: Stepping between weeks from the keyboard
On the Operational view, `[` SHALL step to the previous week and `]` to the next, within the same limits as the controls, and the control that returns to the active week SHALL be reachable by focus. Neither key SHALL act while the filter field has focus.

#### Scenario: Three weeks back without a pointer
- **WHEN** the Operational view shows W49 and the user presses `[` three times
- **THEN** W46 is shown and the focused control is visibly marked

#### Scenario: Typing in the filter
- **WHEN** the filter field has focus and the user types `[`
- **THEN** the character goes into the filter and the week does not change
