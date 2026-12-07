# metrics-dashboards Specification

## Purpose
Defines dashboards as notes: panel blocks that run read-only SQL over the metrics event log and render live charts and tables in Obsidian on the Mac and on the iPhone.

## Requirements

### Requirement: Panel blocks in any note
An `exo` code block SHALL render as a panel defined by a panel type, an optional title, a SQL query and optional display options. It SHALL work in any note, in Obsidian on the Mac and on the iPhone.

#### Scenario: Panel inside a weekly note
- **WHEN** an `exo` block with a weekly boxing query is placed in a weekly note and the note is shown in reading or live preview mode
- **THEN** the chart is displayed in place of the code block

### Requirement: Panel types
Panels SHALL support the types `timeseries`, `bar`, `table`, `values`, `pie` and `heatmap`.

#### Scenario: Reading heatmap
- **WHEN** a `heatmap` panel returns one row per day with the minutes read
- **THEN** a calendar heatmap shades each day by its minutes

#### Scenario: Values panel
- **WHEN** a `values` panel returns one row with the columns `sets` and `top_kg`
- **THEN** both numbers are shown large with their column names as labels

### Requirement: Result mapping
The first result column SHALL be the x axis or label. Every other numeric column SHALL be a series. If the result has a column named `series`, its distinct values SHALL become separate series built from long-format rows.

#### Scenario: Two numeric columns
- **WHEN** a bar panel returns the columns `week`, `boxing` and `basketball`
- **THEN** the chart shows two series over the weeks

#### Scenario: Pivot by exercise
- **WHEN** a timeseries panel returns the columns `week`, `series` and `top_kg`, with one row per week and exercise
- **THEN** the chart shows one line per exercise

### Requirement: Bound parameters
`:from`, `:to`, `:today` and every property of the note SHALL be available to the SQL as named parameters, bound as values and never inserted into the SQL text. `:from` and `:to` SHALL come from the note's `from` and `to` properties when present, otherwise from the panel's `range`, which defaults to 12 weeks.

#### Scenario: Range set by the note
- **WHEN** a dashboard note's properties set `from: 2026-09-01` and `to: 2026-11-30`
- **THEN** every panel in the note uses that date range

#### Scenario: Hostile property value
- **WHEN** a property used in a query contains `x' or 1=1 --`
- **THEN** it is compared as a literal string and the query's logic is unchanged

### Requirement: Goals on panels
A panel with a `goal` option SHALL draw the target as a reference line in charts and SHALL show progress against it in `values` panels.

#### Scenario: Weekly boxing goal
- **WHEN** a `values` panel with `goal: 210` returns 180 for the current week
- **THEN** it shows 180 of 210 with 30 remaining

### Requirement: Live refresh
An open panel SHALL re-run its query when event or registry files change, when the app returns to the foreground, and when its note is opened.

#### Scenario: New events arrive while a dashboard is open
- **WHEN** the Mac pulls new events while the Sport dashboard is open
- **THEN** its panels update without the note being reopened

### Requirement: Data-as-of stamp
Each panel SHALL show the time of the newest record it read.

#### Scenario: Mac asleep over the weekend
- **WHEN** the iPhone opens a dashboard after the Mac has been asleep since Friday evening
- **THEN** each panel's stamp shows Friday evening's time

### Requirement: Errors stay inside the panel
A failing query or malformed data SHALL be reported inside the affected panel only. Other panels and the rest of the note SHALL render normally.

#### Scenario: One broken panel among three
- **WHEN** one of three panels in a note has a SQL syntax error
- **THEN** that panel shows the error message and the other two render their charts

#### Scenario: Malformed line in an event file
- **WHEN** an event file contains one malformed line
- **THEN** panels render from the valid lines and show a notice naming the skipped line

### Requirement: Read-only and bounded
Panels SHALL only read. Anything other than a single SELECT or WITH statement SHALL be rejected. Results SHALL be capped at a row limit with a visible notice, and no panel SHALL modify any file.

#### Scenario: Delete statement
- **WHEN** a panel's SQL contains a delete statement
- **THEN** the panel shows that only read queries are allowed and no file changes

#### Scenario: Very large result
- **WHEN** a query returns more rows than the limit
- **THEN** the panel renders the first rows up to the limit and says the result was truncated

### Requirement: Theme-aware charts
Charts SHALL use the active Obsidian theme's colours and SHALL re-render when the theme or light/dark mode changes.

#### Scenario: Switching to dark mode
- **WHEN** the user switches Obsidian to dark mode with a dashboard open
- **THEN** the charts re-render in the dark theme's colours

### Requirement: Same rows from the command line
`exo panel <note>#<panel>` SHALL return the same rows the panel shows for the same files, with the same parameter values.

#### Scenario: Agent tests a new panel
- **WHEN** an agent drafts a panel and runs it with `exo panel` before saving the note
- **THEN** the command prints the rows the panel will display, or the same error the panel would show

### Requirement: Default panels for metrics
Each metric note SHALL contain default panels suited to its value type, added when the metric is created. For a set metric that declares an entity, the default panels SHALL be: sets per week; the estimated one-repetition maximum per entity per week, taken as the greatest value of `kg × (1 + reps / 30)` over the sets of 1 to 12 repetitions that carry a weight, for the five entities with the most sets in the range; and the top repetitions per entity per week over the sets that carry no weight.

#### Scenario: New duration metric with a weekly goal
- **WHEN** a duration metric with `goal_week` is created
- **THEN** its note contains a weekly bar panel with the goal line and a values panel for the current week

#### Scenario: Heavy set and long set in one week
- **WHEN** a week holds the sets 5x90 and 20x50 of one exercise
- **THEN** the estimated one-repetition maximum of that week is 105, from the 5x90 set, and the 20-repetition set is not used

#### Scenario: Bodyweight exercise
- **WHEN** a week holds the sets 15, 10 and 10 of `dip` with no weight
- **THEN** `dip` shows 15 in the top repetitions panel and does not appear in the one-repetition maximum panel

#### Scenario: Exercise logged under two names
- **WHEN** an exercise has sets under a name that was merged into it
- **THEN** both panels show one series for it

### Requirement: Phone startup safety
The SQL engine SHALL NOT load until the first panel renders, and a failure to load it SHALL be reported inside the panels without stopping the vault from opening.

#### Scenario: Opening the vault on the iPhone
- **WHEN** the iPhone opens the vault on a note without panels
- **THEN** the SQL engine is not loaded

#### Scenario: Engine fails to load
- **WHEN** the SQL engine fails to initialise on a device
- **THEN** panels show the failure and the rest of the vault keeps working
