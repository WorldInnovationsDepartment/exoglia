# Tasks

> This change requires `add-metrics-event-log` to be implemented first. Code lives in `~/my/projects/exoglia`, outside this vault, and needs the user's go-ahead at the start of the apply session. Tasks marked **(user)** need the user's hands, such as checks on the iPhone or anything inside `.obsidian/`.

## 1. iPhone test (gate)

- [x] 1.1 **(user)** Create a separate iCloud test vault, then copy `Metrics/` fixtures into it: sample event files and the six metric notes. Verify that it opens in Obsidian on the Mac and on the iPhone.
- [x] 1.2 Build a throwaway plugin with sql.js inlined and one ECharts bar panel over the fixtures, and install it into the test vault only. **(user)** Verify that the chart renders on the iPhone, that a tooltip responds to touch, and that the load time measured in Safari Web Inspector is recorded in the change notes.
- [x] 1.3 **(user)** Append a line to a fixture file on the Mac while the test vault is open on the iPhone. Record whether a vault event fires and how long until the poll picks the line up.
- [x] 1.4 Record the gate decision in `design.md` (decision 9). If sql.js failed on the iPhone, run `/opsx:update` to switch to precomputed results before group 3. Verify that the decision and its evidence are written in `design.md`.

## 2. Plugin scaffold

- [x] 2.1 Create `packages/plugin` from the official sample-plugin layout (manifest `exo-dashboards`, `isDesktopOnly: false`), built with bun and esbuild, importing `packages/core`. Verify that the build produces `main.js`, `manifest.json` and `styles.css`, with `main.js` under 2.5 MB.
- [x] 2.2 Load the engine lazily: compile the sql.js wasm on the first panel render only. Verify that opening a note without panels never initialises the engine, using a debug log counter, and that a simulated init failure shows inside the panel while the note still renders.

## 3. Data loading and refresh

- [x] 3.1 Read the event and registry files through `app.vault.adapter`, cache each file's parsed records by modification time and size, and rebuild the in-memory database with the core views. Verify with shared fixtures that `exo query` and the plugin return identical rows for five reference queries.
- [x] 3.2 Add the refresh triggers: vault events under `Metrics/`, `visibilitychange`, opening a note, and a 30-second modification-time poll while a panel is visible. Verify in the test vault that appending a line updates an open panel without reopening the note.
- [x] 3.3 Add the data-as-of stamp and the malformed-line notice. Verify with a torn-line fixture that the panel renders from the valid lines and names the skipped line.

## 4. Panels

- [x] 4.1 Implement the block parser (type, title, range, goal, unit, sql) and parameter binding: `:from`, `:to`, `:today` and note properties as named parameters. Verify with unit tests for range defaults, note `from`/`to` overriding them, and a hostile property value staying a literal.
- [x] 4.2 Implement result mapping: first column as x, numeric series, pivot on `series`. Verify with unit tests for the two-series and pivot-by-exercise scenarios.
- [x] 4.3 Implement the renderers behind one interface: ECharts (SVG renderer) for timeseries, bar and pie; plain DOM for values (with goal progress) and table; hand-written SVG for heatmap. Follow the visual and interaction rules in design decision 10, with colours from the theme's CSS variables and re-theming on `css-change`. **(user)** Verify every type in light and dark mode on the Mac and on the iPhone.
- [x] 4.4 Add error containment, the read-only validator and the 5,000-row limit with a truncation notice. Verify with tests for a delete statement being rejected, a syntax error in one of three panels, and a truncated result.

## 5. Command-line test runs

- [x] 5.1 Add `exo panel <note-path>#<index|title> [--json]` to the CLI, using the same parser and binding. Verify that, for each fixture dashboard, its output equals the rows the plugin renders, and that a broken panel prints the same error.

## 6. Default panels and dashboards

- [x] 6.1 Add the default panel templates by value type to core, make `exo` include them when it creates a metric, and add a one-off command that fills them into the six seeded metric notes. Verify that each seeded note renders its default panels.
- [x] 6.2 Write `Metrics/dashboards/Sport.md` (sets and top kg per exercise, boxing and basketball minutes against goals, training-days heatmap) and `Metrics/dashboards/Habits.md` (reading heatmap, current streak, weekly reading minutes) with vault frontmatter. Verify that every panel passes `exo panel` and renders on the Mac.
- [x] 6.3 Document the panel syntax, types, parameters and the "test with `exo panel` before saving" rule in `Metrics/AGENTS.md` and in the metrics skill, then re-release the skill. Verify that an agent can build a new panel from the documentation alone and that it passes `exo panel`.

## 7. Release

- [x] 7.1 Add `bun run release:plugin`, which writes the three plugin files to a release folder. **(user)** Copy them into the main vault's `.obsidian/plugins/exo-dashboards/` or install through BRAT, then enable the plugin. Verify that the Sport dashboard renders on the Mac.
- [x] 7.2 **(user)** On the iPhone, open the main vault after iCloud has synced the plugin and enable it. Verify that the vault opens normally, that both dashboards render with a data-as-of stamp, and that a note without panels opens without loading the engine.

## Set aside

- 6.4 (set aside by the user on 2026-11-24; not tracked): Hand the user a weekly-review panel snippet (this week's goals plus sets per exercise) to paste into `Templates/Weekly Note Template.md`, which is protected from agent edits. **(user)** Verify that the panel renders in the next weekly note. The snippet is ready in `Metrics/dashboards/Weekly snippet.md`.

## Workflow follow-up

- Archive the change with `/opsx:archive` after the release checks pass.
