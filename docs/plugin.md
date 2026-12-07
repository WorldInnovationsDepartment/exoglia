# Obsidian plugin

<sub>[Docs](README.md) · [Development](development.md) · [Obsidian plugin](plugin.md) · [Data format](format.md) · [Commands](commands.md) · [Plan](plan.md) · [Operations](operations.md)</sub>

`packages/plugin` is the private Obsidian plugin `exo-dashboards` (OpenSpec changes
`add-metrics-dashboards` and `add-life-map`). It renders every fenced `exo` block in a note as a
panel, and opens the Map, a tab for the life plan ([below](#the-map)), on macOS and in the iPhone app (a web
view without Node or Electron).

**What the plugin writes.** Panels never write. The plugin writes a file only for the Map's three
task actions, each on an explicit click or key press: checking or unchecking a task, adding a task,
and pulling a task from an inbox into the week. Each one changes the notes exactly as `exo task
done|reopen`, `exo task add` and `exo task move --week` would, through Obsidian's atomic
`vault.process`, and refuses (writing nothing) when the line changed after the Map read it. Nothing
is ever sent to a tracker, and nothing else in the vault is changed.

```sh
bun run release:plugin
```

builds the plugin with esbuild (one CommonJS `main.js`, `obsidian` external, the sql.js wasm
inlined as base64) and writes

- `dist/exo-dashboards/main.js`, `manifest.json` and `styles.css`: the three files to install. Copy
  them into `<vault>/.obsidian/plugins/exo-dashboards/` by hand (or install with BRAT from this
  repository) and enable the plugin. The script never writes into a vault.
- `dist/exo-test-vault/`: a vault to open in Obsidian ("Open folder as vault") for trying the plugin
  without touching a real vault: the plugin in `.obsidian/plugins/exo-dashboards/`, listed in
  `.obsidian/community-plugins.json` (other entries there are kept), `Metrics/` copied from
  `fixtures/vault/Metrics/` (synthetic events and registry, the six metric notes, the dashboards
  in `Metrics/dashboards/`), the sample plan from `fixtures/vault-plan/` (`Plan/`, `Journal/`,
  `Projects/`, `Construct/`, `Templates/`, with one malformed tracker line added so the Map's
  skipped-line notice shows), and the notes in `packages/plugin/test-vault/`: `Start here.md`,
  `No panels.md` (opening it must not start the SQL engine), `Panel states.md` (full, empty,
  error and truncated panels), `Chart gallery.md` (every drawn type in realistic and awkward
  cases, from rows its SQL generates relative to today) and `Map states.md` (every view and state
  of the Map, and how to reach each). A rebuild replaces `Metrics/`, the plan folders and those
  notes, undoing whatever the Map's task actions changed, and leaves Obsidian's own settings in
  `.obsidian/` alone.

```sh
bun run e2e                     # every journey; bun run e2e -- --only inbox-fold for some
```

runs the plugin in the real Obsidian app (`/Applications/Obsidian.app`, or `EXO_E2E_OBSIDIAN`):
it builds, copies `dist/exo-test-vault/` to `dist/e2e-run/vault/`, starts Obsidian with its own
settings folder `dist/e2e-run/profile/` (updates off, the vault trusted, the newest app package the
user's Obsidian downloaded copied in, so the run tests the same version) and drives it over the
Chrome DevTools Protocol with `playwright-core`. "Today" is pinned to Tuesday of 2026-W48 and
scrollbars take width, as with a mouse. The journeys: open the Map from the command palette, the
four views by tab and key, an Inbox group kept open when opening it brings a scrollbar and the Map
redraws, the Operational week stepper, and a pull from the Inbox that must reach the week note on
disk. Any error the plugin throws fails its journey. A window opens for about 10 seconds, on a
second display when one is connected (`EXO_E2E_DISPLAY=primary` keeps it on the main one); the
user's own Obsidian can stay open. `dist/e2e-report/` holds a summary, a screenshot per journey and
the console. It needs Node 22 (`node --experimental-strip-types`): Bun cannot hold the DevTools
connection. Nothing outside `dist/` is written; the user's Obsidian folder is only read.

The build fails when `main.js` requires anything but `obsidian`, mentions Node or Electron, or is
larger than 2.5 MB (it is about 1.8 MB, 0.7 MB gzipped; ECharts is about 0.6 MB of that). `packages/plugin/src/generated/` is
git-ignored.

How it behaves:

- **Same rows as `exo panel`.** The plugin reads `Metrics/events/<YYYY-MM>/<writer>.jsonl`,
  `Metrics/registry/<writer>.jsonl` and `Metrics/*.md` through `app.vault.adapter` (the same files
  `exo` reads), builds one shared database with core's views and runs each block with core's
  `runPanel`, binding the note's properties as read by core's front matter parser. "Today" is the
  device's time zone (`panelToday`); `exo panel` uses `exo.tz` or the system zone, so the two agree
  when those are the same zone. There is no setting for it.
- **Lazy engine.** Loading the plugin registers handlers only. The wasm is compiled on the first
  panel render; a note without panels never starts it. If the engine fails to start, every panel
  says so and the note renders; the next refresh tries again. In the developer console,
  `app.plugins.plugins["exo-dashboards"].debug.engineInits()` counts the starts.
- **Caching.** Each event and registry file's parsed records and each metric note's text are kept
  by the file's modification time and size; the database is rebuilt only when some file's mtime or
  size changed, re-reading only those files. Results are kept by (data version, today, the note's
  properties, block text), so Live Preview re-creating a block paints the last result at once.
- **Refresh.** Open panels re-run on a vault `modify`, `create`, `delete` or `rename` under
  `Metrics/events/` or `Metrics/registry/`, when the app becomes visible again, when a note is
  opened, and on a 30-second mtime/size poll that runs only while a panel is on screen (iCloud
  changes raise no vault event). A refresh keeps the old content until the new result is ready.
- **The panel.** A title on the left, the body (its height fixed per type before the query runs),
  and one footer line: "Data as of <local time>" and any notice (a skipped malformed line with
  its file and line number, truncation at 5,000 rows). States: loading, empty ("No data in this
  range: Nov 1-30"), error (the message `exo panel` prints, inside that panel only) and full.
  Colours and fonts come from Obsidian's CSS variables through the `--exo-*` tokens at the top of
  `packages/plugin/styles.css`.
- **Panel types.** `values` (one number per tile; with a goal a bar with a target tick and
  "180 of 210, 30 remaining") and `table` (a native table) are DOM. `timeseries`, `bar`, `pie` and
  `heatmap` are drawn by renderers behind the `ChartRenderer` interface in
  `packages/plugin/src/renderers.ts` (a type without a renderer shows its rows as a table):
  - `bar`, `timeseries` and `pie` by ECharts 6 (`src/echarts-renderer.ts`; the option is built in
    `src/chart-option.ts`): SVG, only line, bar, pie, grid, mark line and legend, no tooltip, no
    dataZoom, no animation. Bars start at zero; at most five round y ticks with no unit; x ticks
    read "Nov 16", never `2026-W47`, a few of them and never rotated. A week or month with no row
    is a gap in bars and lines (missing periods are filled in); a daily line instead joins
    consecutive measurements across days without one and puts a small dot on each measurement, and
    a missing day still reads "no data" when selected. A zero is a 2 px stub. The current, incomplete
    period is lighter (a bar at 45 % opacity, the last segment of a line). A goal is one 1 px line
    labelled "Goal 210"; with one series, bars that meet it take the accent and the others the
    neutral. Several lines get direct end labels when they fit and a legend otherwise; at most five
    series are drawn (the label says "showing 5 of 7 series"). A pie shows five slices and "Other".
    ECharts needs concrete colours, so `src/theme.ts` resolves the `--exo-*` tokens with
    getComputedStyle and `src/colour.ts` normalises them to sRGB hex (`oklch()`, `hsl()` and the
    others by arithmetic, anything else through a 1×1 canvas); the font is the panel's computed
    interface font. On a theme change (`css-change`) they are re-read and reapplied with
    `setTheme`: no query runs and nothing is re-created.
  - `heatmap` by hand-written SVG (`src/heatmap.ts`): weeks as columns, rows Monday to Sunday,
    month labels, zero plus four steps of the accent (mixed in CSS with `color-mix`), "no data" an
    empty outlined cell, today outlined, and a legend that names the steps ("1-3, 4-5, 6-7, 8-9").
    It shows 26 weeks on a phone-width panel and more as the width allows, up to 53, without
    shrinking the cells to fit a year. Its colours are CSS variables, so a theme change needs no work.
  - Selection (`src/interaction.ts`): there is no floating tooltip. Hovering, tapping or dragging
    sideways across a chart (vertical swipes scroll the note: `touch-action: pan-y`) selects the
    nearest period, slice or day, and its value replaces the footer line ("Nov 16-22: 240 min, goal
    210", "Oct 19-25: no data"). The mouse leaving, a tap outside the chart, scrolling or Escape
    restore the footer. With the chart focused (Tab), the arrow keys move the selection. Each chart
    has `role="img"` and a one-sentence `aria-label` with its latest value.

### The Map

The command **Open Exo-Map** (and the ribbon icon) opens one tab, Exo-Map, with four views of the plan that
`exo plan` reads: **Strategic**, a mind map from the vision through the circles and this year's
goals to the projects and this week's tasks, with a quarter and a month horizon that show
commitments and rocks instead; **Operational**, the quarter, the month, the week's tasks by label
and today, with a line that counts what waits in the inboxes; **Delegated**, tickets held by others
by person, project or state; **Inbox**, every open task of every project's inbox and of
`Plan/INBOX.md`, by circle, by project or oldest first, each project's inbox a folded group with its
count and oldest age, and every row ready to pull into the week. Every circle, goal,
strategy, commitment, project and task has a node page with its chain up to the circle. A
**Blind spots** panel lists goals with nothing this quarter, projects that serve nothing or did not
move, strategies past due and stalled tickets. Everything works from the keyboard (`j`/`k`, `←`/`→`
along the cascade, `x` checks, `o` opens the source, `p` pulls, `n` adds, `/` filters, `1`-`4`
switch views, `Backspace` goes back).

- **Same plan as `exo plan`.** `src/map/plan-store.ts` finds plan notes through the metadata cache,
  reads them, the weekly notes, the inboxes and the tracker log through `app.vault.adapter`, keeps
  each text by modification time and size, and builds the plan with core's `buildPlan`; the views
  use core's listings. It refreshes on vault events for those files, when the app becomes visible,
  and on the 30-second poll while a Map is open.
- **Safe start.** Nothing of the Map runs until its view is shown, and it never starts the SQL
  engine. A panel query that names a `plan_` view (`plan_tasks`, `plan_tickets`, ...) reads the
  plan too, and only then. A failure to read the plan stays inside the Map's region with a
  "Try again" button.
- **State.** The view, horizon, node, grouping, filter, open groups and the mind map's last layout
  are kept in the view state, so Obsidian reopens the Map where it was left, and the loading
  skeleton has the shape of the last map.
- **Look.** `styles.css` has a second token block, `.exo-map`, mapping every colour and font to an
  Obsidian variable (design decision 18); a state is a glyph's shape with a text label, colour only
  repeats it. Below 960 px the side panel becomes a row at the top and below 640 px the map becomes
  an indented outline with touch-sized rows. Motion is limited to 120 ms on a change of state and
  is off under reduced motion. The approved comps are in `packages/plugin/design/`.

Tests: `packages/plugin/test/unit.test.ts` (no Obsidian) and `headless.test.ts`, which builds
`main.js`, loads it against a fake of the Obsidian API with happy-dom, renders the fixture
dashboards and compares every panel's rows with `exo panel --json` on the same files, and checks
the drawn SVG (bars, gaps, goal line, current period, selection readout, theme change without a
query, resize, disposal, heatmap cells). `charts.test.ts` covers the pure chart code (ticks, label
thinning, gaps, heatmap steps, colour normalisation, option building) and both renderers in
happy-dom. `map.test.ts` loads the built plugin on a copy of `fixtures/vault-plan`, compares the
Map's plan with the CLI's, its Delegated groups with `exo plan delegated --json` and its Inbox view
with `exo plan tasks --place inbox --json`, runs the spec's
scenarios (views, node pages, blind spots, keyboard, loading and error states) and checks that each
task action leaves the notes exactly as the matching `exo task` command does, that a failed or
refused write changes nothing, and that a day of looking writes nothing. None of them can show real
layout, fonts, theme colours, the canvas colour path or the iPhone; those are checked by hand in
the test vault (`Chart gallery.md`, `Map states.md`).
