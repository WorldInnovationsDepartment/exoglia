# Design

## Context

See `proposal.md` for why. This change builds on `add-metrics-event-log`, which provides:

1. The event and registry files under `Metrics/`.
2. `packages/core`: the reader, resolver, registry and sql.js views `events`, `captures`, `metrics`, `entities` and `goals`.
3. The query validator.
4. The `exo` CLI.

Facts from [[Projects/Exoglia/Tracking research]] that shape the approach:

1. **Plugins on iOS.** They run in a web view without Node or Electron and install as three files: `main.js`, `manifest.json` and `styles.css`. Any WebAssembly must be inlined into `main.js`.
2. **Mobile startup.** Obsidian 1.15.1 on mobile suggests restricted mode when plugins load slowly.
3. **Crash risk.** An open SQLSeal issue reports that enabling it on a Mac stopped the iPhone from opening the shared iCloud vault. A plugin that crashes on iOS can lock the user out of the vault.
4. **WebAssembly in the iOS app is unverified.** No published device test exists. The only evidence is a user report of SQLSeal charts working on a phone.
5. **File-change events on iOS are undocumented.** It is also unknown whether events fire for `.jsonl` files changed by iCloud.
6. **Mermaid.** Obsidian 1.15 renders Mermaid with its own library, Pele, which colours series from `--pele-series-1` to `--pele-series-8`.
7. **Bases.** Its API broke compatibility in 1.12, whereas `registerMarkdownCodeBlockProcessor` has been stable since 0.9.7.

## Goals / Non-Goals

**Goals:**

1. Dashboards defined entirely in note text, so a person or an agent can write them, and so they diff in git.
2. The same SQL and the same rows in the plugin and in `exo panel`.
3. Never put the main vault at risk on the iPhone.

**Non-Goals:**

1. Editing or logging data from Obsidian. The plugin is a read-only viewer; writes stay with `exo`.
2. Bases views, custom panes or a dashboard editor UI.
3. Listing in the community directory.
4. Running JavaScript from notes.

## Decisions

### 1. Code-block panels

The plugin registers `registerMarkdownCodeBlockProcessor("exo", …)`. Each block is YAML:

````
```exo
type: bar                      # timeseries | bar | table | values | pie | heatmap
title: Boxing minutes per week
range: 12w                     # sets :from/:to unless the note's properties set from/to
goal: 210
unit: min
sql: |
  select week, sum(value) as minutes
  from events
  where metric = 'sport.boxing' and date between :from and :to
  group by week order by week
```
````

1. **Bucketing needs no macros.** Panels choose the `day`, `week` or `month` columns from the `events` view instead of a Logfire-style `time_bucket` macro.
2. **Parameters.** `:from`, `:to` and `:today`, plus every note property, are bound through sql.js named parameters. Nothing is ever spliced into the SQL text.

Alternatives considered:

1. **A Bases view.** It is one row per file, and its API has already broken once.
2. **A custom pane.** It can't live inside the weekly note.
3. **dataviewjs-style JavaScript blocks.** They would let agents run arbitrary code inside Obsidian.

### 2. Engine loading and data cache

1. **Shared engine.** The plugin reuses `packages/core` with sql.js inlined. The wasm module is compiled on the first panel render, not at plugin load.
2. **Data loading.** Event and registry files are read through `app.vault.adapter`, which works on iOS. The parsed records of each file are cached by modification time and size, and the in-memory database is rebuilt from the cache when any file changes.
3. **Speed.** At about 10,000 events a year this is well within budget: plain JavaScript aggregated 10,000 events in under 30 ms on the Mac.
4. **Same results everywhere.** The views, validator and row limit are identical to the CLI's, because they come from the same core.

### 3. Refresh triggers

Panels re-run on four triggers:

1. `vault.on("modify" | "create" | "delete")` for paths under `Metrics/events/` and `Metrics/registry/`.
2. `document` `visibilitychange` to visible, which covers the app returning to the foreground on iOS.
3. Opening a note.
4. A 30-second modification-time poll while at least one panel is visible.

The poll covers iCloud changes that never raise a vault event.

### 4. Result mapping and charts

Results map onto charts by these rules:

1. The first column is the x axis or label, and the other numeric columns are series. A `series` column pivots long-format rows into one series per value.
2. `values` shows the first row's numeric columns as large numbers, with "x of goal" when a goal is set.
3. `heatmap` expects a date column and one numeric column.

**Who draws what** (decided 2026-11-24 after [[Projects/Exoglia/Dashboard UI research]]):

| Panel type | Drawn by |
|---|---|
| `timeseries`, `bar`, `pie` | ECharts 6, SVG renderer, stripped down to line, bar and pie |
| `values`, `table` | Plain DOM, so the theme styles the text and tables |
| `heatmap` | Hand-written SVG or CSS grid, because a year of days on a phone needs its own layout |

The drawn types sit behind one renderer interface, so a renderer can be swapped per type. ECharts needs concrete colours, so its theme is resolved from the CSS variables and reapplied with `setTheme` on `css-change`. A hand-written SVG renderer for the three ECharts types is a separate change, `try-svg-chart-renderer`, to be compared against this one.

1. **Colours.** Series colours come from `--pele-series-1..8` when the theme defines them, which keeps the plugin consistent with Mermaid charts. Otherwise they come from `--color-accent` and the base palette, read with `getComputedStyle`.
2. **Theme changes.** Charts re-render on the workspace `css-change` event.

Alternatives considered:

1. **Chart.js.** Smaller, but it has no calendar heatmap.
2. **uPlot.** Smallest, but it would need a hand-written heatmap, and it has had no release in 20 months.
3. **Observable Plot.** SVG output and lighter than ECharts, but it has weaker built-in interactivity.

### 5. Safety

1. **Read-only queries.** Only a single SELECT or WITH statement is accepted, using the shared validator. The database is in-memory and the plugin has no write path to vault files.
2. **Row limit.** 5,000 rows, with a truncation notice.
3. **Error containment.** Every panel renders inside a try/catch, so a broken panel never breaks the note.
4. **Phone startup.** Lazy engine loading keeps it fast, and a failed engine load is shown inside the panels.

### 6. `exo panel`

The CLI gains `exo panel <note-path>#<index|title> [--json]`. It parses the block with the same core parser and binds the same parameters from the note's properties. An agent runs it before saving a panel.

### 7. Default and first dashboards

Metric notes get default panels by value type. The panel templates live in core, so `exo` adds them when it creates a metric, and a one-off command fills them into the six seeded notes.

| Value type | Default panels |
|---|---|
| `duration`, `energy`, `number` | A 12-week bar of `agg(value)` per week with the goal line, and a values panel for this week |
| `mass` | A 90-day line of the last value per day |
| `set` | Sets per week (bar), and top kg per exercise per week (timeseries pivoted by exercise) |
| `boolean`, `count` | A calendar heatmap and a current-streak values panel |

The first dashboards:

1. `Metrics/dashboards/Sport.md`: sets and top kg per exercise, boxing and basketball minutes against their goals, and a training-days heatmap.
2. `Metrics/dashboards/Habits.md`: a reading heatmap, the current streak, and weekly reading minutes.

### 8. Distribution and the iPhone test

The plugin is private, with id `exo-dashboards`, built from `packages/plugin` with bun and esbuild. `bun run release:plugin` writes the three files to a folder the user copies into `.obsidian/plugins/exo-dashboards/`. As an alternative, the user can install it with BRAT from the private exoglia repository. iCloud carries the plugin to the phone.

The iPhone test runs first, in a separate iCloud vault, and is debugged with Safari Web Inspector. It uses a throwaway plugin with sql.js inlined and one ECharts panel over sample JSONL. It measures load time and checks whether vault events fire for `.jsonl` files on iOS.

### 9. Gate on the iPhone test

1. **If sql.js runs on the iPhone,** build as designed.
2. **If it fails,** switch to precomputed results. After each log, `exo panels refresh` on the agent host computes every panel in `Metrics/` and writes `Metrics/.cache/panels/<hash>.json`. The host is the only writer of these files.

   The plugin then:

   1. Draws the cached rows on iOS, with a "computed at …" stamp.
   2. Keeps running live SQL on the Mac.

   The fallback changes the iOS data path but not the panel syntax or the specs' behaviour. Task 1.4 records the decision, and `/opsx:update` revises this design and the tasks before group 3.

**Gate result (2026-11-24): sql.js runs on the iPhone. Build as designed; no precomputed results.**

Evidence from the throwaway plugin `spikes/ios-sqljs` in the exoglia repository (sql.js 1.17.0 with SQLite 3.54.1 inlined, ECharts 6.1.0, `main.js` 1.49 MB raw and 0.62 MB gzipped), run in a separate iCloud test vault with 323 synthetic events:

1. **Mac (Obsidian 1.15.0):** the panel rendered. Engine init 17 ms, six files read in 12 ms, query 1 ms, chart 23 ms, 66 ms in total to the first chart.
2. **iPhone:** the vault opened with the plugin enabled and the panel rendered the same chart. The user did not report the on-screen timings or the tooltip separately; they reported that it works and looks the same as on the Mac.
3. **File changes on the iPhone:** a line appended on the Mac was in the panel a couple of seconds later, after the user reopened the note. Whether a vault event or the poll would have updated the open panel without that was not observed. Refresh on opening a note is therefore confirmed on iOS; the vault-event and poll triggers remain unconfirmed there and stay in the design as planned.

**Display preference from the test.** The user does not want a block of text above the chart. A panel shows its title, the chart, and one small line for the data-as-of stamp and any notice. Timings and platform details are debug output and are not shown.

### 10. Visual and interaction rules

These come from [[Projects/Exoglia/Dashboard UI research]]. They are written to be checked.

**Panel shell**

1. A panel is: a title on the left, the body, and one small footer line holding the data-as-of stamp and any notice. Nothing else. No debug text.
2. The body's height is fixed per panel type before the query runs, so the note does not jump. Width follows the note column.
3. Every panel has four designed states: loading (a quiet placeholder of the final size), empty ("No data in this range" with the range), error (the message, in the panel), and full.
4. No card inside a card, no shadows, no gradients. At most a 1 px border in `--background-modifier-border`.

**Theme**

5. Every colour and font comes from an Obsidian CSS variable through tokens declared once in `styles.css`. No literal colour or font family elsewhere.
6. Text uses `--text-normal`, `--text-muted` and `--text-faint`. Text never takes a series colour; a series is identified by a swatch or a direct label.
7. Series colours resolve through `--mermaid-color-N`, then `--pele-series-N`, then the extended palette. A single series uses `--color-accent`.
8. Numbers use tabular figures everywhere. Labels are sentence case, untracked, in the interface font.
9. Marks keep 3:1 contrast against the background and text 4.5:1, in light and dark. The lighter steps of the heatmap scale are exempt; they only need to differ visibly from zero and from each other.

**Charts**

10. Bars start at zero. At most five y ticks, on round values. Gridlines are 1 px, solid, from the rule colour. One y axis only.
11. Units go in the title or the footer, not on every tick.
12. Week axes show a readable date ("Nov 17") on a few ticks, never `2026-W47`. The full period appears in the value readout.
13. The current, incomplete period is drawn lighter than finished ones.
14. A goal is one thin reference line with its value labelled; bars that meet it take the accent, the others a neutral. With more than one series only the line is drawn, since meeting the goal is undefined for several series.
15. More than one series: direct labels where they fit, otherwise a legend. At most five lines.
16. A zero is drawn as zero. A week or month with no data is a gap, not a zero. A daily line connects its measurements across days without one and marks each real point with a dot, because measurements such as body weight are not taken every day.
17. No entry animation. Transitions only for state, and none under reduced motion.

**Values tiles**

18. One number per tile, with its label, unit and period. A missing value shows a dash, not 0.
19. With a goal: a horizontal bar with a target tick and "180 of 210, 30 remaining". Never a ring or gauge.
20. No delta colouring by default: rising is not always good.

**Heatmap**

21. Zero plus four steps of one hue. "No data" looks different from zero. Today is outlined.
22. On a narrow panel it shows the most recent 26 weeks at a readable cell size instead of shrinking a year. Wider panels show more weeks as the width allows, up to 53.

**Touch and pointer**

23. The important numbers are visible without any interaction.
24. The whole plot is the hit area. Dragging horizontally scrubs; vertical swipes scroll the note (`touch-action: pan-y`).
25. The selected value is shown in the panel's footer line, not in a floating tooltip, so nothing sticks or covers the chart. Tapping a heatmap cell selects it the same way.

**Structure and accessibility**

26. `values` and `table` panels are real DOM text; a table is a native table that the theme styles.
27. Each chart has `role="img"` and a one-sentence label.
28. One render child per panel, disposed with its element. A `ResizeObserver` per panel that ignores width 0.
29. Default panels and the first dashboards use no pie. The type stays available.

## Risks / Trade-offs

1. [sql.js fails in the iOS app] → The gate in decision 9 switches to precomputed results. Dashboards still render on the phone, with an older stamp.
2. [A plugin crash on iOS locks the user out of the main vault] → Develop and test in a separate vault, load the engine lazily, and contain every error inside its panel. Install into the main vault only after the test vault has run cleanly on the iPhone.
3. [A heavy agent-written query freezes the view, since sql.js runs on the main thread] → Row limits apply, and `exo panel` runs every agent-written panel before it is saved. A Web Worker can be added later if freezes appear.
4. [iCloud lag means stale numbers on the phone] → The data-as-of stamp makes it visible, and Telegram answers from the agent host stay real-time.
5. [Touch tooltips on iOS are untested for ECharts] → The test exercises a tooltip. The adapter allows a library swap if tooltips misbehave.
6. [Bundle size, about 2 MB] → It loads lazily. This is acceptable for a private plugin; revisit if mobile startup warnings appear.

## Migration Plan

1. Run the iPhone test and record the gate decision.
2. Build the plugin and `exo panel`, add default panels to the six metric notes, and write the Sport and Habits dashboards.
3. The user installs the plugin into the main vault on the Mac. iCloud carries it to the iPhone, where the user enables it and checks that the vault still opens.
4. Rollback: disable or delete `.obsidian/plugins/exo-dashboards/`. Panels fall back to plain code blocks and no data is affected.

## Open Questions

1. **The exact default ranges and row limits.** These get tuned after a week of use.
2. **BRAT versus manual copy.** This is the user's choice at install time.
