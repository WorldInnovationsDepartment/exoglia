# plugin-e2e Specification

## Purpose

Checks the exo-dashboards Obsidian plugin in the real Obsidian app, on a throwaway test vault, so layout, timing and file-writing bugs are caught before plugin work is reported as working.

## Requirements

### Requirement: One command runs the suite
The exoglia repository SHALL provide `bun run e2e`, which builds the plugin, runs every journey in the installed Obsidian app and exits 0 only when every journey passes. A whole run SHALL take no more than 3 minutes on the user's Mac.

#### Scenario: All journeys pass
- **WHEN** `bun run e2e` runs and every journey passes
- **THEN** it exits 0 and prints one line per journey marked passed, with the total time

#### Scenario: A journey fails
- **WHEN** any journey fails or times out
- **THEN** the run still quits Obsidian, prints which journey and step failed, and exits non-zero

#### Scenario: Obsidian is not installed
- **WHEN** no Obsidian app is found at the expected location
- **THEN** the run exits non-zero with a message naming the path it looked at, and runs no journey

### Requirement: A run never touches the user's Obsidian
Each run SHALL use a fresh copy of the test vault and its own Obsidian settings folder, both inside the run's own directory under the repository's `dist/`. A run SHALL NOT read or write the user's vaults, the user's Obsidian settings folder, or a running Obsidian's windows.

#### Scenario: User's Obsidian is open
- **GIVEN** the user's own Obsidian is running with their vault
- **WHEN** `bun run e2e` runs
- **THEN** the suite opens its own separate Obsidian window, the user's window and vault are unchanged, and the user's Obsidian keeps running after the run

#### Scenario: User's Obsidian settings unchanged
- **WHEN** a run finishes, passed or failed
- **THEN** the user's Obsidian settings folder and its vault list are byte-for-byte as they were before the run

#### Scenario: Fresh vault each run
- **WHEN** two runs follow each other
- **THEN** the second starts from an unmodified copy of the test vault, whatever the first wrote

### Requirement: Runs are not blocked by Obsidian's first-run prompts
A run SHALL open the test vault with the plugin enabled, with no prompt waiting for a person: no trust-the-author or restricted-mode prompt, no vault picker and no release-notes window.

#### Scenario: First run on a new settings folder
- **WHEN** a run starts with a fresh settings folder
- **THEN** the test vault opens directly with exo-dashboards loaded, and no modal is open when the first journey starts

### Requirement: The window opens on a second display when there is one
A run SHALL place its Obsidian window on a display other than the main one when such a display is connected and the 1280x800 window fits its work area, and on the main display otherwise. Setting `EXO_E2E_DISPLAY=primary` SHALL keep it on the main display. The run SHALL say which display it used.

#### Scenario: A second monitor is connected
- **GIVEN** a Mac with a main display and a second display whose work area fits 1280x800
- **WHEN** `bun run e2e` runs
- **THEN** the test window opens on the second display, and the run prints and reports "second display"

#### Scenario: One display only
- **WHEN** only the main display is connected
- **THEN** the test window opens on the main display and the run still passes

### Requirement: A run is reproducible
A run SHALL pin "today" to a fixed date inside the sample plan's weeks, in a fixed time zone, and SHALL force classic scrollbars that take space in the layout, whatever the Mac's own scrollbar setting.

#### Scenario: Run on any real date
- **WHEN** a run happens on any calendar date
- **THEN** the Map shows the same current week of the sample plan as on every other run

#### Scenario: Trackpad-only Mac
- **GIVEN** the Mac shows scrollbars only while scrolling
- **WHEN** a journey makes the Map taller than its pane
- **THEN** a scrollbar takes width in the Map's pane, as it does with a mouse attached

### Requirement: Journeys cover the Map's main use
The suite SHALL include at least these journeys, each acting through the visible interface (clicks and keys) and checking what is shown:
1. open the Map;
2. switch through all four views by tab and by keys 1-4;
3. open an Inbox group and keep it open across a redraw;
4. step the Operational view's weeks back and forward and return to Today;
5. pull a task from the Inbox into the week.

#### Scenario: Open the Map
- **WHEN** the Map is opened from the command palette
- **THEN** it shows the Strategic, Operational, Delegated and Inbox tabs, and the Inbox tab's count equals the number of open inbox tasks in the sample plan

#### Scenario: Switch views
- **WHEN** each of the four views is chosen by its tab and then by its key
- **THEN** each view draws its own content, with no error notice and no uncaught error

#### Scenario: Fold survives a redraw
- **GIVEN** the Inbox view with every group folded
- **WHEN** a group is opened and the Map then redraws, for example because a scrollbar appeared or the pane was resized
- **THEN** the group is still open and its tasks are visible

#### Scenario: Week stepper
- **WHEN** the Operational view steps back one week, forward one week, back again and then chooses Today
- **THEN** each step shows the matching week's label and tasks, and Today returns to the pinned current week

#### Scenario: Pull from the Inbox
- **WHEN** a task's pull action is used in the Inbox view
- **THEN** the task leaves that inbox's group, the current week's note in the run's vault contains the task, and the project's inbox file no longer does

### Requirement: Uncaught errors fail the run
A run SHALL watch the app's console during every journey and SHALL fail the journey on any uncaught error or error-level message from the plugin.

#### Scenario: Plugin throws while drawing
- **WHEN** the plugin throws an uncaught error during a journey whose checks otherwise pass
- **THEN** that journey fails and the report shows the error message

### Requirement: Each run leaves a report
Each run SHALL write a report to `dist/e2e-report/` that replaces the previous one: per journey, passed or failed, its duration, the failing step and message if any, and a screenshot of the Obsidian window at the end of the journey and at a failure.

#### Scenario: Report after a failed run
- **WHEN** a run fails in the Inbox fold journey
- **THEN** `dist/e2e-report/` holds a summary naming that journey and step, its screenshot at the failure, and the console messages from that journey

### Requirement: Plugin work is reported as working only after the suite passes
The repository's agent rules SHALL state that a change touching the plugin is done, and may be reported to the user as working or installed, only after `bun run e2e` passes on the final build; the report to the user SHALL quote the result line.

#### Scenario: Agent finishes a plugin change
- **WHEN** an agent has finished a change under `packages/plugin/`
- **THEN** it runs `bun run e2e` on the final build before telling the user the change works, and includes the pass line, or the failure, in its message
