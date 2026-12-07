# Proposal

## Why

Dashboards are how the user reads their metrics: the Sunday review on the Mac and quick checks on the iPhone. `add-metrics-event-log` gives SQL over the event files from Telegram and the terminal. Nothing yet shows that data inside Obsidian, where the weekly review happens. Existing plugins either read note properties only, or have stalled with an open iOS crash report. Live dashboards therefore need our own small, read-only plugin. Dashboards are written as notes, so the user or an agent can build a sport dashboard, a habits dashboard or a panel in the weekly note.

## What Changes

- **A private Obsidian plugin for the Mac and the iPhone.** It renders `exo` code blocks in any note. Each block is one panel: a type, a title, read-only SQL over the views from `add-metrics-event-log`, and options such as a goal.
- **Panel types modelled on Logfire's dashboards:** time series, bar, table, values, pie, and a calendar heatmap for habits and streaks.
- **Named parameters.** Panels get `:from`, `:to` and `:today`, defaulting from a panel `range`, plus any property of the note. All are bound as values, never pasted into the SQL.
- **Live refresh.** Panels re-run when event files change, when the app comes back to the foreground, and when the note opens.
  - Each panel shows a "data as of" stamp.
  - Malformed lines are flagged instead of blanking a dashboard.
- **Read-only by construction.** SQL runs in an in-memory SQLite database (sql.js, shared with the CLI), so a panel cannot change files or run code. Agents can therefore write dashboards freely.
- **A new command, `exo panel <note>#<panel>`.** It runs a panel from the command line and returns the same rows, so an agent can test a panel before saving it.
- **Default panels in every metric note,** chosen by value type, plus `Metrics/dashboards/Sport.md` and `Metrics/dashboards/Habits.md`.
- **A weekly-review panel snippet** that the user adds to the weekly template. `Templates/` is protected, so agents don't edit it.
- **The iPhone test comes first.** It runs in a separate test vault and checks that sql.js runs in the Obsidian iOS app. If it fails, the phone draws results computed elsewhere instead of running SQL itself.

## Capabilities

### New Capabilities

- `metrics-dashboards`: panel blocks in notes and how they render on the Mac and the iPhone, covering panel types, result mapping, bound parameters, goals, live refresh, data-as-of stamps, error containment, read-only limits, theming, command-line test runs, default metric panels and phone startup safety.

### Modified Capabilities

None. The project has no archived specs yet. The capabilities from `add-metrics-event-log` are used here but their requirements don't change.

## Impact

- **Code:** a new package, `packages/plugin`, in `~/my/projects/exoglia`. It reuses `packages/core`, sql.js and the query validator, and adds the `exo panel` command to the CLI.
- **Vault:**
  - `Metrics/dashboards/` with the first dashboards.
  - Default panels added to the metric notes.
  - `Metrics/AGENTS.md` and the skill document the panel syntax.
- **Plugin installation:** the plugin goes into `.obsidian/plugins/exo-dashboards/`. The user does this step, because `.obsidian/` is protected.
- **A separate iCloud test vault** for the iPhone spike.
- **Size:** the bundle is about 2 MB, mostly sql.js (about 0.9 MB) and a stripped-down ECharts build (about 0.6 MB minified). The SQL engine loads only when the first panel renders.
- **Dependency:** this change requires `add-metrics-event-log`, meaning its event files, views and CLI, to be implemented first.
