<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/logo/svg/exoglia-wordmark-on-dark-animated.svg">
  <img src="design/logo/svg/exoglia-wordmark-on-light-animated.svg" alt="exoglia" width="444">
</picture>

**The mind decides. The exoglia keeps it there.**

A local-first operating layer for one life, kept in an Obsidian vault:<br>
a metrics log, a plan from vision to this week, and the agents that keep both.

![Bun](https://img.shields.io/badge/runtime-Bun_1.3-E8E1D1?style=flat-square&labelColor=0E0F12)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-E8E1D1?style=flat-square&labelColor=0E0F12)
![Obsidian](https://img.shields.io/badge/Obsidian-macOS_·_iPhone-E8E1D1?style=flat-square&labelColor=0E0F12)
![Storage](https://img.shields.io/badge/storage-plain_files_+_git-E8E1D1?style=flat-square&labelColor=0E0F12)
![README](https://img.shields.io/badge/README-tested-FF9D33?style=flat-square&labelColor=0E0F12)

[Quick start](#quick-start) · [The Map](#the-map) · [Commands](#commands) · [Plan](#plan) · [Brand](#brand) · [Reference](#reference)

</div>

<br>

> **exoglia** *(n.)*: nonconscious supervisory software that runs outside a mind and keeps its parameters, habits
> and dispositions where the mind set them. *Exo-* (outside) + *glia*, the brain's support cells: they never fire,
> they look after the neurons that do.

Exoglia keeps a person's goals and habits where that person set them. It records what happened (sets at the gym,
minutes of boxing, pages read), keeps the plan in one cascade from the vision to today's tasks, and shows both, in
the terminal and in Obsidian. It never sets the goals. People and agents do all of this through one program, `exo`,
and everything it keeps is plain Markdown and JSON Lines in git.

## What's inside

| | Part | What it does |
|---|---|---|
| ▦ | **`exo`**, the CLI | The only write path for `Metrics/` and the plan notes. It logs, corrects, undoes and queries in SQL, plans the week and moves tasks. It ships as one 1.5 MB file. |
| ▦ | **Exo-Map and panels**, the Obsidian plugin | Draws every ` ```exo ` block as a live chart or table, and opens the **Map**, four views of the plan, on macOS and the iPhone. |
| ▦ | **Agent skills** | `metrics`, `plan`, `plan-week`, `plan-month`, `plan-quarter`, `plan-year`, `d`, `w`. An agent logs "boxing 90 min" or plans next week through `exo`, in Ukrainian or English. |
| ■ | **The vault** | The one store. Every record is a line in a file, and every change is a commit. |

<table>
  <tr>
    <td width="50%"><img src="design/screens/map-strategic.png" alt="Exo-Map, Strategic view: circles, year goals, projects and this week's tasks as one mind map"></td>
    <td width="50%"><img src="design/screens/map-inbox.png" alt="Exo-Map, Inbox view: every project's inbox grouped by circle, with counts and oldest age"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Strategic</b>: from the vision through the circles and year goals to this week</sub></td>
    <td align="center"><sub><b>Inbox</b>: every inbox in one place, ready to pull into the week</sub></td>
  </tr>
</table>

<sub>The screenshots come from the sample plan vault, taken by `bun run e2e` in the real Obsidian app.</sub>

## How it fits together

```mermaid
flowchart LR
  you([You]) -->|"boxing 90 min"| agent[Agent + skills]
  you -->|terminal| exo
  agent --> exo[exo CLI]
  exo -->|append only| metrics[(Metrics/<br>events · registry)]
  exo -->|edits lines| plan[(Plan notes<br>vision → week)]
  metrics --> git[(git)]
  plan --> git
  metrics -.->|reads| plugin[Obsidian plugin]
  plan -.->|reads| plugin
  plugin --> panels[Panels]
  plugin --> map[Exo-Map]
```

`@exoglia/core` is pure TypeScript with no file system, git or Node. The CLI and the plugin both use it, so
`exo panel` and a panel in Obsidian, or `exo plan` and the Map, always show the same rows.

## Principles

1. **One write path.** Agents and scripts change `Metrics/` and the plan only through `exo`, and a pre-commit hook
   checks every staged metrics file.
2. **Append only.** Event lines are never edited or removed. A correction or a deletion is a new record, so the
   history explains itself.
3. **Plain files in git.** Markdown and JSON Lines in a vault you own. There is no server and no database to keep.
   SQLite (sql.js) is built in memory when needed.
4. **The mind writes the plan.** The tool scaffolds periods, carries open tasks and flags blind spots. Every level
   above the week is written by a person.
5. **Same answer everywhere.** The CLI, the plugin and the agents read through one core.
6. **The documentation runs.** Every `sh example` block in this file is run by `packages/cli/test/readme.test.ts`
   against the sample vaults, so the commands and output shown are what the tool actually does.

## Quick start

From a clone (needs [Bun](https://bun.sh) 1.3 and git 2.38 or later):

```sh
bun install
bun run typecheck
alias exo='bun packages/cli/src/main.ts'
export EXO_NOW=2026-11-23T10:00:00.000Z EXO_NO_SYNC=1
```

Read this week's progress in the sample metrics vault:

```sh
exo --vault fixtures/vault status
```

```text
Week 2026-W48 (Nov 23-29)
sport.boxing       90 / 210 min   120 left
sport.basketball    0 /  90 min    90 left
```

Then read the whole sample plan, from the values down to this week, with `exo --vault fixtures/vault-plan plan`.

To try the plugin, run `bun run release:plugin` and open `dist/exo-test-vault/` in Obsidian ("Open folder as
vault"). To use exoglia in a real vault, see [Install on a clone](#install-on-a-clone) and [Release](#release).

| Task | Command |
|---|---|
| Typecheck (fast, run after every change) | `bun run typecheck` |
| Tests for one area | `bun test packages/core/test/plan` |
| Full suite (about 13 min, before a release) | `bun test` |
| The plugin in the real Obsidian app | `bun run e2e` |
| Bundle the CLI and the skills into a vault | `bun run release` |

## Brand

<img src="design/logo/svg/exoglia-app-icon-on-dark.svg" alt="exoglia app icon" width="64" align="right">

The word is half-lit, like glia. Every cell is a 2 × 2 checker that runs in the background. The only solid cell is
the dot of the i, in amber: the mind. In the animated wordmark the checker shimmers and the dot never moves.

<img src="design/logo/overview.png" alt="The exoglia wordmark on dark and light, the app icon at four sizes, and the six brand colours">

| Ground | Bone | Amber | Paper | Ink | Deep amber |
|---|---|---|---|---|---|
| `#0E0F12` | `#E8E1D1` | `#FF9D33` | `#F3F0E8` | `#14161A` | `#C96A00` |

The kit is in [`design/logo/`](design/logo/). It has the wordmark in four colourways, animated versions, the
icon with a 16 px cut, web icons, the Obsidian ribbon icon and the build script. Read the
[usage guidelines](design/logo/GUIDELINES.md) before using the logo.

<br>

## Reference

This README is the normative reference for the on-disk format and the command-line contract. The behavioural
requirements live in the vault's OpenSpec changes, `add-metrics-event-log` and `add-life-map`
(`openspec/changes/…/design.md` and `specs/*/spec.md`). When the two disagree, the OpenSpec specs win and this
file gets fixed.

`exo` is the single write and query path for the metrics event log kept in an Obsidian vault (`Metrics/`).
Agents and scripts log, correct and query through `exo`. Nothing else writes `Metrics/events/` or
`Metrics/registry/`.

1. **Build and ship:** [Repository layout](#repository-layout) · [Install on a clone](#install-on-a-clone) ·
   [Release](#release) · [Obsidian plugin](#obsidian-plugin) ([The Map](#the-map))
2. **The data:** [Vault layout](#vault-layout) · [Records](#records) · [Metric notes](#metric-notes) ·
   [Name resolution](#name-resolution)
3. **[Commands](#commands):** `log`, `confirm`, `undo`, `fix`, `alias`, `entity`, `query`, `status`, `check`,
   `hooks install`, `metrics`, `entities`, `import wetware`, `panel`, `panels fill`
4. **[Plan](#plan):** plan notes, tasks in weekly notes, how the tool edits notes, `plan`, `task`, `week new`,
   plan views, [trackers and delegated work](#trackers-and-delegated-work),
   [the hourly refresh](#the-hourly-refresh), [the Sunday report](#the-sunday-report)
5. **Operations:** [Locking and sync](#locking-and-sync) ·
   [When something goes wrong](#when-something-goes-wrong) · [The vault's sync script](#the-vaults-sync-script) ·
   [The Wetware export file](#the-wetware-export-file) · [Environment](#environment)


## Repository layout

```
packages/core/     @exoglia/core: format, reader, resolver, registry, sql.js views.
                   Pure TypeScript. No fs, no git, no process, no Bun or Node APIs, because the
                   Obsidian plugin (iOS web view) reuses it. Inputs are strings and bytes.
packages/cli/      @exoglia/cli: the `exo` program. Bun-only: files, git, lock, arguments.
packages/plugin/   @exoglia/plugin: the Obsidian plugin exo-dashboards (macOS and the iPhone app),
                   which renders `exo` blocks as panels through core's runPanel.
skills/            The agent skills (metrics, plan, plan-week, plan-month, plan-quarter, plan-year, d, w),
                   released into the vault; Hive takes them as a submodule.
scripts/           release.ts (bundle and copy into the vault), make-fixtures.ts (sample vault),
                   wetware-export.sql (the query behind the Wetware export file).
fixtures/vault/    A small synthetic vault (six metric notes, events and registry of two writers,
                   `mac` and `relay`, two dashboard notes in Metrics/dashboards/) used by the
                   examples in this file.
fixtures/vault-plan/ A synthetic plan vault (root, goals, projects, twelve weekly notes, task files,
                   a tracker log) built by scripts/make-plan-fixtures.ts, used by the plan examples.
test/sync-sh/      sync.sh, the tested copy of the vault's sync script, and its test harness.
```

Development: `bun install`, `bun test`, `bun run typecheck`. Run the CLI from source with
`bun packages/cli/src/main.ts <command>`. In a vault it runs as `bun Metrics/tools/exo.js <command>`.

### Running the examples

In examples, `exo` stands for the CLI. From a checkout, `alias exo='bun packages/cli/src/main.ts'`
makes them runnable as written from the repository root. The examples assume

```sh
export EXO_NOW=2026-11-23T10:00:00.000Z EXO_NO_SYNC=1
```

`EXO_NOW` fixes the clock (the sample vault ends in the ISO week of Monday 2026-11-23) and
`EXO_NO_SYNC=1` keeps writes local.

- Reading examples run in place: `exo --vault fixtures/vault …`. `fixtures/vault` is a plain
  directory inside this repository, not a git repository of its own; the surrounding repository
  gives it a git work tree, which is all the reading commands (`query`, `status`, `check`,
  `metrics`, `entities`, `panel`, `panels fill --dry-run`) need. They write nothing: `git status`
  stays clean.
- Never run a writing command (`log`, `confirm`, `undo`, `fix`, `import`, `hooks install`,
  `panels fill`) against
  `fixtures/vault`. Make a writable copy instead:

  ```sh
  bun run scripts/make-fixtures.ts --demo /tmp/exo-demo
  ```

  It copies the fixtures into a fresh git repository at that path (which must not exist or be
  empty), sets `exo.writer` to `demo` and `exo.tz` to `Europe/Kyiv`, and commits the files. Writing
  examples are marked `sh example writes` and use `--vault /tmp/exo-demo`; the test makes a new copy
  for every block.
- `bun run scripts/make-fixtures.ts` without arguments regenerates `fixtures/vault/Metrics/events/`
  and `registry/` by running the real CLI in a temporary vault; ids differ between runs.
- A writing command prints `Stored locally; push pending (no-sync).` as its last line under
  `EXO_NO_SYNC=1`. Without it, in the demo repository (which has no upstream), the reason is
  `no-upstream`.
- In a block, `<proposal-id>`, `<capture-id>` and `<event-id>` stand for the id of that kind printed
  by an earlier command of the same block. Expected output marked `text normalized` has every
  26-character id replaced by `<id>`.

## Install on a clone

A machine that uses the tool from a vault needs `bun` (developed and tested with 1.3.11) and `git`
(2.38 or later for the index-preserving merge described under [Locking and sync](#locking-and-sync);
tested with 2.46). The vault must be the root of its git repository: writing commands refuse otherwise. The
bundle `Metrics/tools/exo.js` is committed to the vault, so nothing else is installed.

```sh
git config --local exo.writer mac          # a writer id of your choice, unique per clone
git config --local exo.tz Europe/Kyiv      # optional; matters on a server whose system zone is UTC
bun Metrics/tools/exo.js hooks install     # pre-commit check of staged metrics files
bun Metrics/tools/exo.js check             # must print "ok: 0 errors, ..."
```

The writer id decides which files the clone appends to; two clones must not share one. `exo.tz` is
the zone for events without a `tz` and for "today" in `exo status`; without it the system zone is
used. Reading commands need neither setting.

## Release

`bun run release` bundles the CLI into one file, `dist/exo.js` (about 1.5 MB, the sql.js wasm
inlined), smoke-tests it from a temporary directory (`--version` and a self-test that loads SQLite
and checks that 2026-12-31 is in `2026-W53`), and copies it and the skill into place. It does not
commit or push anything; the copy in the vault becomes part of the vault's next commit.

| option | meaning |
|---|---|
| `--vault <path>` | vault root (env `EXO_VAULT`, default `~/knowledge_base`); must contain `Metrics/` |
| `--no-vault` | build and smoke-test only; copy nothing |
| `--no-skill` | do not copy the skill folders |
| `--dry-run` | build and smoke-test, print what would be copied, write only under `dist/` |
| `--help`, `-h` | print the usage |

It writes `dist/exo.js` and `packages/cli/src/generated/sql-wasm.ts` (both git-ignored), then
`<vault>/Metrics/tools/exo.js`, and every folder of `skills/` (`skills/metrics/`, `skills/plan/`, …) to
`<vault>/.claude/skills/<name>/` and `<vault>/.agents/skills/<name>/`. Each destination folder is made
identical to the source.
Hive is not a release target: it holds this repository as the submodule
`vendor/exoglia`, so Relay reads `skills/*/SKILL.md` straight from a
checkout, and the host's daily `agent-sync.sh` moves that checkout to the tip of `main`. Exit code 1 for bad options or a missing vault, 2 when the smoke test
fails.

Make releases deliberately: git keeps every version of the bundle, so each release adds about 1.5 MB
to the vault's history. The vault's pre-commit hook runs `Metrics/tools/exo.js`, so a clone
cannot commit event or registry files until it has pulled a vault that contains a released bundle.

## Obsidian plugin

`packages/plugin` is the private Obsidian plugin `exo-dashboards` (OpenSpec changes
`add-metrics-dashboards` and `add-life-map`). It renders every fenced `exo` block in a note as a
panel, and opens the Map, a tab for the life plan (below), on macOS and in the iPhone app (a web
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

## Vault layout

```
Metrics/
  AGENTS.md                       rules for agents
  <metric>.md                     one note per metric, e.g. sport.boxing.md  (user-owned)
  events/YYYY-MM/<writer>.jsonl   event log; YYYY-MM is the month the line was APPENDED
  registry/<writer>.jsonl         entities, learned aliases, creation records
  tools/exo.js                    released single-file bundle of this CLI
```

- A writer id matches `^[a-z0-9][a-z0-9-]{0,31}$` (`relay`, `mac`, `import-wetware`). It comes
  from `git config --local exo.writer`. A writer appends only to its own files, with two
  exceptions: `exo undo` and `exo fix` append to the running clone's files even when the records
  they refer to were written by another writer, and `exo import wetware` always writes as
  `import-wetware`.
- `YYYY-MM` is the UTC month of the clock (`EXO_NOW`) at the time of the append, not the month of
  the event.
- Files are UTF-8 JSON Lines: one JSON object per line, no blank lines, final newline.
  Readers also accept a leading byte-order mark; `exo check` reports CRLF line ends (`crlf-line-ending`). The tool writes U+2028, U+2029 and U+0085 inside strings as `\u2028`, `\u2029` and `\u0085` so no line splitter tears a record; readers accept both forms.
- Lines are never edited or removed. Corrections and deletions are new records.
- `.gitkeep` files are allowed in `events/` and `registry/` and ignored by every reader.
- Only top-level `Metrics/*.md` files are considered metric notes; subfolders are ignored.
  `exo check` scans `events/` and `registry/` for stray files; `tools/` and everything else under
  `Metrics/` is not scanned.

## Records

All instants are UTC in the fixed form `YYYY-MM-DDTHH:MM:SS.sssZ` (what `Date#toISOString` prints),
so string order equals time order. Readers accept any ISO-8601 instant with `Z` or an offset and
normalise it; the tool always writes the fixed form. Ids are ULIDs (26 characters, Crockford
base32, upper case), minted by the tool and monotonic within a process. Readers ignore fields
they do not know.

### Event files (`Metrics/events/…`)

| kind | required | optional |
|---|---|---|
| `event` | `id` `ts` `recorded_at` `tz` `date` `metric` `attrs` `src` | `value` `session` `capture` `dedupe_key` |
| `capture` | `id` `recorded_at` `src` `text` | `dedupe_key` |
| `supersede` | `id` `recorded_at` `src` `target` `event` | `capture` |
| `delete` | `id` `recorded_at` `src` `target` | `capture` |

- `ts`: when it happened. `recorded_at`: when it was logged.
- `tz`: IANA zone. `date`: the local calendar day of `ts` in `tz` (`YYYY-MM-DD`), always computed
  by the tool. Invariant: `date == localDate(ts, tz)`; a record that breaks it is skipped by readers
  and reported (`date-mismatch`). All bucketing uses `date`.
- `metric`: a declared metric id. `value`: the primary quantity in the metric's unit (number).
- `attrs`: JSON object, free-form. `src`: the writer id of the file the line is in.
- `session`: groups the sets of one gym day (see "Sessions and set index").
- `capture`: id of the capture record holding the user's text for this action.
- `dedupe_key`: see `exo log`.
- `supersede.target` is the id of the ORIGINAL event; `supersede.event` is the full corrected event
  and keeps that same `id`. Its `kind` may be omitted on input (readers fill it in); `exo fix`
  always writes it. `delete.target` is an event id.

```jsonl
{"kind":"capture","id":"01KAM8X0000000000000000000","recorded_at":"2026-11-19T16:50:02.000Z","src":"relay","text":"dumbbell press 16x56, 8x68; boxing yesterday 90 min","dedupe_key":"tg:42:1001"}
{"kind":"event","id":"01KAM8X0000000000000000001","ts":"2026-11-19T16:42:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-19","metric":"gym.set","attrs":{"exercise":"dumbbell bench press","set_index":1,"reps":16,"kg":56},"src":"relay","session":"01KAM8X0000000000000000009","capture":"01KAM8X0000000000000000000","dedupe_key":"tg:42:1001:1"}
{"kind":"event","id":"01KAM8X0000000000000000003","ts":"2026-11-18T10:00:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-18","metric":"sport.boxing","value":90,"attrs":{},"src":"relay","capture":"01KAM8X0000000000000000000","dedupe_key":"tg:42:1001:3"}
```

### Resolved view

Queries never see raw lines. The resolver:

1. Collects `event` records by `id` (a duplicate id keeps the first seen, in file path order, and is
   reported as the warning `duplicate-id`).
2. Applies `supersede`: for each target the supersede with the greatest `id` wins.
3. Applies `delete`: a deleted event is dropped for good, whatever supersedes exist.
4. Ignores supersede and delete records whose target is unknown (warning `dangling-target`).
5. Orders by `ts`, then `id`. File names and line positions never matter.

Dedupe keys of every `event`, `capture` and `supersede` record count, including those of deleted
events: undoing a capture does not free its `dedupe` key.

A reader skips a line that is blank, is a git conflict marker, is not valid JSON or not an object,
has an unknown `kind` (or one that belongs to the other kind of file), or fails validation. A file
without a final newline is reported but its last line is still read. `query`, `status`,
`metrics` and `entities` print one line per problem on stderr before their result and carry on, so
stdout stays parseable: `warning: <file>:<line>: <message> (skipped; run `exo check` for details)`
when a line was left out, and `warning: <message> (run `exo check` for details)` for a missing final
newline or invalid UTF-8, where nothing is left out. `check` lists the same problems among its
findings instead.

### Sessions and set index

For metrics of value type `set`, the tool assigns:

- `session`: the session id of an existing resolved event with the same `metric` and `date` (the
  latest by `ts`, then `id`), otherwise a new ULID. All sets of one local day share one session,
  whichever exercise and writer.
- `attrs.set_index` when the batch does not give it: 1 + the number of resolved events with the
  same `metric`, `date` and entity, counting earlier events of the same batch. It is stored right
  after the entity attribute.

`exo fix` derives both again when it moves a set to another day, metric or exercise.

### Registry files (`Metrics/registry/…`)

| kind | required | optional |
|---|---|---|
| `entity` | `id` `recorded_at` `src` `metric` `entity_kind` `name` `tags` `aliases` | `description` `facets` `replaces` `capture` |
| `alias` | `id` `recorded_at` `src` `alias` `metric` | `entity_kind` `name` `capture` |
| `alias-removed` | `id` `recorded_at` `src` `alias` `metric` | `entity_kind` `name` `capture` |
| `created` | `id` `recorded_at` `src` `what` `metric` `capture` | `proposal` (required for a metric) `entity_kind` `name` |
| `merge` | `id` `recorded_at` `src` `metric` `entity_kind` `from` `into` | `capture` |
| `merge-removed` | `id` `recorded_at` `src` `metric` `entity_kind` `from` | `into` `capture` |

- An entity is a thing logged repeatedly under one metric: an exercise under `gym.set`, a book
  under `habit.read`, a food item under `food.meal`. `entity_kind` is the attribute key that holds
  it in `attrs` (`exercise`, `book`, `item`); `name` is the canonical name.
- Canonical entity names are stored NFC, lower case, single spaces (`dumbbell bench press`,
  `cable pull vertical`).
- `alias` with `entity_kind` + `name` targets that entity; without them it targets the metric.
  `entity_kind` and `name` must appear together in `alias`, `alias-removed` and `created`
  records; one without the other is invalid.
- `description` is a short text that tells an entity apart from its neighbours. `facets` is an
  object of facet name to one text value (`{"equipment":"dumbbell","muscle":"chest","movement":"push"}`);
  the facet names an entity may carry are listed by its metric note (`facets: [equipment, muscle,
  movement]`). A facet the note does not list is ignored and reported (`unknown-facet`). `tags` is
  still written (the facet values, or `[]`) so that older readers keep the line.
- `merge` says that entity `from` now is entity `into` (same metric and kind; names folded). From
  then on every name of `from` resolves to `into`, and the views show its events under `into`'s
  canonical name; no event line changes. Merges chain (A into B into C ends at C). `merge-removed`
  withdraws the merge of `from`. A rename is a new declaration plus a merge of the old name into it.
- `entity.replaces` is the id of the declaration the new one redeclares on purpose; `exo entity set` and `exo entity rename` fill it with the declaration in effect. The registry reports no `entity-conflict` between a declaration and what it replaces, directly or through a chain. Old lines without it stay valid.
- `created.what` is `metric` or `entity` (an entity creation carries `entity_kind` and `name`).
  `created.capture` is the capture of the write that made it. `created.proposal` is the ULID of the
  confirmed proposal: always present for a metric; for an entity only when it was created together
  with a new metric by `exo confirm` (an entity created by a batch hint names only its capture).
- Merge rule: entity declarations merge by (`metric`, `entity_kind`, folded `name`); the record with
  the greatest `id` wins. Learned aliases are added to the winner: the registry takes the greatest
  `alias` id and the greatest `alias-removed` id for each alias and target, whatever the order of the
  records, and the alias is in effect when the `alias` id is the greater. The tool mints the ids of
  new `alias`, `alias-removed` and `entity` records to sort after the records they must override, so
  a clone whose clock is behind still gets its answer applied. A merge is in effect while the
  greatest `merge` id of its `from` is greater than the greatest `merge-removed` id of that `from`.
- Conflicts are reported by `exo check` (and on stderr by `metrics` and `entities`), never fatal,
  and never block logging of unrelated names. All are warnings:

  | code | meaning |
  |---|---|
  | `alias-conflict` | a folded name (id, title, alias or learned alias) names two different metrics, or two different entities of one metric; the name then asks instead of resolving |
  | `entity-conflict` | the same entity declared by different writers with different tags or facets (unless the later declaration `replaces` the earlier one), or under different kinds; the later declaration wins |
  | `entity-kind-mismatch` | an entity whose kind differs from the `entity:` key of its metric |
  | `unknown-entity` | a learned alias that targets an entity nobody declared |
  | `duplicate-metric` | two notes declare the same metric id; the note named `<metric>.md` (else the first by path) is used |
  | `file-name-mismatch` | a metric note whose file name is not `<metric>.md` |
  | `unknown-facet` | an entity declaration carries a facet its metric note does not list; the facet is ignored |
  | `merge-undeclared` | a merge whose source or target is not declared; the merge is ignored |
  | `merge-cycle` | merges in effect that form a cycle; the one with the greatest id is ignored on every clone |

  A metric's unit cannot conflict between writers, because the unit lives only in the note: two
  different units can only meet through two notes declaring the same id (`duplicate-metric`).

## Metric notes

`Metrics/<metric>.md`, owned by the user. The properties are the only definition of a metric.

```yaml
---
title: "Boxing"
created: 2026-11-23
updated: 2026-11-23
type: metric
tags: [metric, sport]
ai_page: true
metric: sport.boxing
value_type: duration   # duration | mass | energy | count | set | boolean | number
unit: min
agg: sum               # sum | count | max | avg | last
aliases: [boxing, boxing]
goal_week: 210         # optional
goal_month: 900        # optional
entity: exercise       # optional: the attrs key that names an entity (gym.set → exercise)
facets: [equipment, muscle, movement]  # optional: the facet names its entities may carry
---
```

- A note is a metric note when `type: metric` and `metric:` are present. The file name should be
  `<metric>.md` (`file-name-mismatch` otherwise).
- `metric` and `value_type` are required. `title` defaults to the metric id. `agg` defaults by value
  type: `sum` for `duration`, `energy`, `count` and `number`; `last` for `mass`; `count` for
  `boolean` and `set`. `aliases` and `tags` take a list or one string. `goal_week` and
  `goal_month` are positive numbers. `entity` and each name in `facets` match `^[a-z][a-z0-9_]*$`;
  a note without `facets` lets its entities carry none. Other properties are
  ignored. An invalid metric note is an error in `exo check`, and its metric does not exist for
  every other command.
- Metric ids match `^[a-z][a-z0-9]*(\.[a-z0-9][a-z0-9_-]*)+$`.
- Tools never edit an existing note, with one exception: `exo panels fill`, run by hand, adds the
  default dashboard panels to notes that have none. `exo confirm` may create a new note for a new
  metric; a new note carries the default panels of its value type (see `exo panels fill`).

| value_type | unit | `value` | accepted input units | allowed range |
|---|---|---|---|---|
| `duration` | `min` | required | `min` `h` `s` (also `хв` `год` `с`) | 0 < v ≤ 1440 |
| `mass` | `kg` | required | `kg` `g` `lb` (also `кг` `г`) | 0 < v ≤ 500 |
| `energy` | `kcal` | required | `kcal` `kj` (also `ккал`) | 0 ≤ v ≤ 20000 |
| `count` | free | required, integer | none, or the metric's unit | 0 ≤ v ≤ 100000 |
| `number` | free | required | none, or the metric's unit | finite |
| `boolean` | free | optional, defaults to 1 (`true` and `false` are taken as 1 and 0) | none | 0 or 1 |
| `set` | free (e.g. `sets`) | must be absent | — | see below |

For `duration`, `mass` and `energy` the note's `unit` must be the canonical one shown. For the other
types `unit` is a free label (or absent) used only for display. Input units are matched ignoring
case. The range is checked after conversion.

`set` attributes: `reps` integer 1..1000 (required); `kg` number 0 < kg ≤ 500, or null/absent for
bodyweight; `lb` is accepted on input and converted to `kg` (giving both is an error); `set_index`
integer ≥ 1 (assigned when absent); optional `rpe` 1..10, `set_type` string, `height_cm`
0 < v ≤ 500, `distance_km` 0 < v ≤ 1000 (the optional ones may also be null). Other attributes pass
through. Converted numbers (units and `lb`) are rounded to at most 3 decimals; a value already in the
metric's unit is stored as given. An out-of-range value rejects the whole batch and the error names
the event, the field and the allowed range.

## Name resolution

Deterministic, never done by a language model.

- `fold(s)`: NFC, lower case, diacritics stripped from Latin letters only (Cyrillic `й`, `ї`, `ё`
  are kept), typographic apostrophes and dashes normalised, zero-width characters dropped,
  whitespace collapsed and trimmed.
- Scope for a metric name: every metric id, `title` and alias (from notes and learned aliases).
  Scope for an entity name under a metric: every entity `name` and alias of that metric.
- **exact**: the folded name equals a folded candidate of exactly one target. Resolves at once,
  following merges to the entity they end at. When several targets match exactly, the best rank
  wins (id or name, then title, then declared alias, then learned alias). Targets that still tie
  resolve to the one that has a learned alias in effect for exactly that name, when only one has;
  otherwise the name is **unresolved** and its candidates are all of them. A `same_as` hint for
  such a name records the alias and, in the same write, an `alias-removed` for every learned alias
  of that name that points elsewhere, so the answer holds on every clone.
- **close**: best score ≥ 0.8, where score = max(1 − levenshtein/maxLength, token Jaccard) on folded
  strings. Never resolved by the tool: the name is **unresolved**, with the close matches first
  among its candidates.
- **none**: an entity name is **unresolved** with every entity of its metric as candidates; a metric
  name gets a creation proposal for a new metric (`exo confirm`).
- Candidates of an unresolved entity name: the close matches (best first), then the entities that
  share a word with it (a misspelt word counts from a ratio of 0.75: `bech press` ranks both
  `barbell bench press` and `dumbbell bench press` here, best first), then every other entity of the
  metric by name, each with its description, facets and other names. The ranking never resolves
  anything; only a hint in the batch (`same_as`, `create`) does.
- A name with no letter or digit is rejected (`bad-name`).
- A value in `metric` that no note declares is resolved like a `name` (exact id, title or alias,
  then close, then none).
- A metric without `entity` in its note has no vocabulary: its attributes are stored as given and
  never resolved.

## Commands

```
exo [--vault <path>] [--json] <command> [args]
```

| global option | meaning |
|---|---|
| `--vault <path>` | the vault root. Default: the git top level of the current directory. It must be inside a git work tree |
| `--json` | one JSON object on stdout with a `status` field, for every command and every error |
| `--help`, `-h` | without a command, the global usage; after a command, that command's usage (exit 0, nothing else is done) |
| `--version` | `exo <version>` |

Global options are recognised anywhere before a literal `--`. Exit codes: `0` done (including
"unresolved", "pending", "duplicate" and a reading command that found warnings), `1` invalid input, invalid
arguments or a failed check, `2` environment problem (no or invalid writer id, not a vault or not a
git work tree, bad `EXO_NOW`, lock timeout, git unusable, a repository state that a write refuses) and any internal error.

Errors that are not part of a command's own result are printed by the dispatcher. Text mode: one
line `exo: <message>` on stderr. With `--json`, one object on stdout:

```json
{"status":"error","error":"usage"|"environment"|"internal","message":"…","code":"…","details":{}}
```

`error` is `usage` for exit 1, `environment` for exit 2 and `internal` for a bug (exit 2, the
message holds the stack). `code` (a short kebab-case name such as `no-writer`, `not-a-vault`,
`lock-timeout`, `unknown-proposal`, `invalid-import`) and `details` appear when there is one.
The commands that have a result of their own for invalid input (`log`, `fix`, `query`, `check`)
print it as described below instead.

```sh example
exo --json --vault /nonexistent status # exit 2
```

```text
{"status":"error","error":"environment","message":"--vault /nonexistent: not a directory","code":"not-a-vault"}
```

Writing commands (`log`, `confirm`, `undo`, `fix`, `alias`, `entity`, `import`) need a writer id (except `import`),
take the clone's lock, and finish with commit and sync (see [Locking and sync](#locking-and-sync));
their JSON results carry `"sync":{"pushed":bool,"reason":null|"<reason>","detail":"…"}`. Commit
messages are `metrics: log 2 gym.set, 1 sport.boxing (capture <id>)`,
`metrics: confirm <proposal>, log … (capture <id>)`, `metrics: undo <capture> (N events)`,
`metrics: delete N events`, `metrics: fix <event>`, `metrics: alias "<alias>" = "<name>"`,
`metrics: withdraw alias "<alias>" of <metric>`, `metrics: merge "<from>" into "<into>" (<metric>)`,
`metrics: unmerge …`, `metrics: rename "<old>" to "<new>" (<metric>)`, `metrics: redeclare "<name>" (<metric>)`, `metrics: import wetware (16 events, 2 entities, 1 new metric)` and, for a
write that had nothing new to write, `metrics: commit records left uncommitted by an earlier write`. A
writing command run in a clone without a writer id exits 2 (`exo log` before it reads stdin):

```sh example writes
git -C /tmp/exo-demo config --local --unset exo.writer
exo --vault /tmp/exo-demo log < /dev/null 2>&1 # exit 2
```

```text
exo: No writer id configured for this clone; refusing to write. Set it once per clone with: git config --local exo.writer <id>  (lower case letters, digits and '-', 1-32 characters, e.g. mac or relay)
```

**Refused before writing.** Right after taking the lock, `log` (not `--dry-run`), `confirm`, `undo`,
`fix`, `alias`, `entity` and `import` (not `--dry-run`) check the repository and exit 2, writing nothing, when

| code | the problem |
|---|---|
| `vault-not-toplevel` | the vault root is not the top level of its git repository (`exo: the vault /tmp/outer/vault is not the top level of its git repository (/tmp/outer); refusing to write a second Metrics/ tree there. Nothing written. Run exo from the repository's top level, or pass --vault /tmp/outer`) |
| `detached-head` | `HEAD` is not on a branch |
| `operation-in-progress` | a rebase, merge, cherry-pick or revert is under way |
| `unmerged-index` | the index has unmerged entries |

Reading commands are unaffected, and work with `--vault` below the top level. Every command also
exits 2 with `not-a-vault` when `<vault>/Metrics` does not exist (an empty `Metrics/` is a valid
vault):
`exo: /tmp/nm has no Metrics/ folder, so it is not an exo vault (check the --vault path /tmp/nm). Run exo inside the vault or pass --vault <vault root>; in a new vault, create the folder first (mkdir Metrics)`.
A new metric note whose path `.gitignore` ignores is refused at `exo confirm` (`note-ignored`:
`exo: the metric note Metrics/sport.sparring.md is ignored by git (pattern "Metrics/sport.sparring.md" in .gitignore:1), so exo could never commit it. Nothing written. Change that rule, or add the line "!Metrics/sport.sparring.md" after it, then run the command again`),
and a file-system error during a write is one line with exit 2 and `write-failed`
(`exo: could not write Metrics/events/2026-11/demo.jsonl (EACCES: permission denied, open '…'). Nothing was committed; fix the cause and run the command again`).

```sh example writes
git -C /tmp/exo-demo checkout --detach
echo '{"text": "weight 82", "events": [{"name": "weight", "value": 82}]}' | exo --vault /tmp/exo-demo log 2>&1 # exit 2
```

```text
exo: HEAD is detached (not on a branch); a commit made now would be lost from the branch. Nothing written. Check out the branch first, e.g. git switch main, then run exo again
```

**Commits.** A write appends first and commits second. If another git process holds `index.lock`,
exo waits for it with backoff (`EXO_INDEX_LOCK_TIMEOUT` seconds, default 10). If the commit fails
for good (a pre-commit hook rejects it, or the lock stays), exo unstages exactly its own paths, the
lines stay on disk, and the outcome is `commit-rejected`: stdout and the exit code are those of a
success, with `Stored locally; push pending (commit-rejected).` as the last line, and stderr gets

```
exo: warning: the records are stored in the vault but NOT committed; they will go into a later commit.
git commit failed (pre-commit hook?): <the hook's output>
```

Every commit also takes along log files that an earlier interrupted or rejected write left
uncommitted, but only clean leftovers: a file under `Metrics/events/` or `Metrics/registry/` that is
untracked, or a pure append to the committed version, with every added line valid (the checks the
hook applies). This holds for a write with nothing new to write too (a duplicate `exo log`, an
already applied `exo confirm`, an `exo import` with nothing to import). Any other dirty log file (a
changed committed line, an invalid uncommitted line, in any writer's file) is left exactly as it is,
not staged, and reported on stderr once per file and write; it does not block the commit of exo's own
records:

```
exo: warning: Metrics/events/2026-11/mac.jsonl was not committed and is left as it is (not staged): an uncommitted line is not valid (invalid-json at line 33). Look at it with git diff -- Metrics/events/2026-11/mac.jsonl; a changed committed line is restored with git checkout -- Metrics/events/2026-11/mac.jsonl; an invalid uncommitted line is removed by hand (README "When something goes wrong").
```

The one case that still ends in `commit-rejected` is an invalid uncommitted line in the very file the
current write appends to. An untracked metric note is committed with the records only when its file
name is exactly `<metric id>.md` for a metric the records reference and no tracked note already
defines that metric; a tracked note with uncommitted edits never is.

### `exo log [--dry-run] [--no-sync]`

Reads one JSON batch on stdin: The user's message and the events extracted from it.

```json
{
  "text": "dumbbell press 16x56, 8x68; boxing yesterday 90 min",
  "dedupe": "tg:42:1001",
  "tz": "Europe/Kyiv",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 16, "kg": 56}},
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 8, "kg": 68}},
    {"name": "boxing", "value": 90, "unit": "min", "at": "2026-11-22"}
  ]
}
```

| batch field | |
|---|---|
| `text` | required, non-empty: The user's message, verbatim |
| `events` | required, non-empty array |
| `dedupe` | optional: the capture gets `dedupe_key = <dedupe>`, event *i* (1-based, position in this batch) gets `<dedupe>:<i>` |
| `tz` | optional IANA zone for the events; default `git config exo.tz`, then the system zone. A name that differs from the zone database's only by case is stored with its capitalisation (`europe/kyiv` becomes `Europe/Kyiv`); one zone name is never replaced by another |

| event field | |
|---|---|
| `metric` | a metric id. Exactly one of `metric` and `name` is required. A declared id is used as is. Any other value is resolved like a `name` (exact id, title or alias; a close match such as `sport.boxin` is returned as unresolved, `sport.boxing` first among the candidates); if nothing is close it is a proposal for a new metric when it is a valid id |
| `name` | a free-form name, resolved against metric ids, titles and aliases |
| `value`, `unit` | the quantity and its unit. A value without a unit is taken in the metric's own unit |
| `attrs` | object. For a metric that declares `entity`, the value of that attribute is resolved like a name and replaced by the canonical entity name (merges followed); events without that attribute are stored as they are |
| `at` | an instant with `Z`/offset, a local `YYYY-MM-DDTHH:MM[:SS]` in `tz`, or a date `YYYY-MM-DD` (12:00 local). Omitted: the time of the `exo log` call (`EXO_NOW` or the clock). It must lie between 2000-01-01 and two days after now (`at-out-of-range`) |
| `same_as` | string: "the unresolved name in this event (the metric name, else the entity) means this existing metric or entity". Applied in the same write as the events: an `alias` record is appended and the name resolves exactly from then on. A `same_as` that names nothing existing is an error listing the closest entities (`unknown-same-as`); one that contradicts what the name already means is `same-as-mismatch`. A hint applies to every event of the batch that uses the same name |
| `create` | boolean. With `true`, a name in this event that does not resolve exactly is new. A new **entity** is created in the same write: an `entity` record (canonical name `suggest.name` or the name as written, `description`, `facets`, `tags` from `suggest`, the name as written as its alias) and a `created` record that names the capture. A new **metric** is proposed and confirmed with `exo confirm`. Nothing changes for a name that resolves exactly. A name that only looks like an existing one is refused (`look-alike-name`), and so is a `suggest.name` that already names an entity (`name-taken`). `create` together with `same_as` is an error (`create-and-same-as`) |
| `suggest` | object: the declaration of something new. For a metric: `metric`, `title`, `value_type`, `unit`, `agg`, `entity` (strings), `aliases` (list of strings). For an entity (with `create`): `name` (the canonical name), `description`, `facets` (object of facet name to one text value; only facets the metric note lists), `tags`, `aliases`. Without `suggest.metric` the id of a new metric is `misc.<slug of the name>`, so a name with no Latin letters or digits needs one. Value type and unit are inferred from the event's unit (`min` gives duration/min; no unit and no value gives a boolean). `suggest.name`, `description` or `facets` without `create` is an error (`suggest-without-create`) |

The batch is checked strictly: an unknown field, at the top level, in an event or in `suggest`, is an
error. `null` counts as absent for `dedupe`, `tz`, `metric`, `name`, `value`, `unit`, `at`, `same_as`,
`create` and `suggest`; `attrs` must be an object when present. Standard input must be valid UTF-8 (`invalid-utf8`); a name with no letter or digit is `bad-name`.
Every problem of the batch is collected and listed together, with the event number (1-based) and the field.

Outcomes, in this order of precedence: any error gives `error`; otherwise a name without an exact
match and without a hint gives `unresolved`; otherwise a new metric gives `pending`; otherwise a
batch whose events are all already in the log gives `duplicate`; otherwise `logged`.

| status | exit | written |
|---|---|---|
| `logged` | 0 | capture + all events in ONE append to the writer's event file, and the registry records the hints teach (aliases, new entities) in the same write, then commit and sync |
| `dry_run` | 0 | `--dry-run` of a batch that would be logged. Nothing |
| `unresolved` | 0 | nothing, and nothing is parked. Every name without an exact match and without a hint, once, with its candidates. The agent decides and sends the same batch again with a hint on its events; the user is not asked |
| `pending` | 0 | nothing in the vault. A new metric needs the user's yes. The batch is parked under `<git-dir>/exo/pending/<proposal-id>.json` for 24 h. With `--dry-run` nothing is parked and no proposal id exists |
| `duplicate` | 0 | nothing |
| `error` | 1 | nothing |

A dry run does every check, including the ones that need the vault, and prints what it would store.
`exo log` writes registry records only for what the batch's hints teach, in the same write as the
events (if the events cannot be appended, the registry lines of the write are taken back). It never
writes a metric note: only `exo confirm` creates a metric.

```sh example writes
exo --vault /tmp/exo-demo log --dry-run <<'EOF'
{
  "text": "dumbbell press 16x56, 8x68; boxing yesterday 90 min",
  "tz": "Europe/Kyiv",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 16, "kg": 56}},
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 8, "kg": 68}},
    {"name": "boxing", "value": 90, "unit": "min", "at": "2026-11-22"}
  ]
}
EOF
```

```text
Dry run: nothing was stored.
Would log 3 events
gym.set · 2026-11-23
  dumbbell bench press: 16×56 kg, 8×68 kg
sport.boxing · 2026-11-22
  90 min
```

"dumbbell press" resolves exactly because the sample vault has learned it as an alias of
`dumbbell bench press`. Units are converted to the metric's unit and the range is checked: 1.5
hours of boxing is stored as 90 minutes, 180 lb as 81.647 kg, 1,000 kg is rejected.

**Logged.** Text output (agents relay it as is). Sets are grouped by metric and day in order of
first appearance, then by canonical entity name; bodyweight sets print as `10×BW`. After the groups
comes one line per thing the hints taught (`Learned: "<alias>" = "<name>" (<metric> <kind>)`,
`Learned: "<alias>" = <metric>`, `Created <kind> "<name>" under <metric> (<facets>); "<words>" now
means it`, `Forgot: …` for a learned alias an ambiguous name's hint withdrew). The last line is
`Synced.`, `Nothing to commit.` or `Stored locally; push pending (<reason>).`

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{
  "text": "dumbbell press 16x56, 8x68; boxing yesterday 90 min",
  "tz": "Europe/Kyiv",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 16, "kg": 56}},
    {"metric": "gym.set", "attrs": {"exercise": "dumbbell press", "reps": 8, "kg": 68}},
    {"name": "boxing", "value": 90, "unit": "min", "at": "2026-11-22"}
  ]
}
EOF
exo --vault /tmp/exo-demo undo last
```

```text normalized
Logged 3 events · capture <id>
gym.set · 2026-11-23
  dumbbell bench press: 16×56 kg, 8×68 kg
sport.boxing · 2026-11-22
  90 min
Undo: exo undo <id>
Stored locally; push pending (no-sync).
Removed 3 events of capture <id>
sport.boxing · 2026-11-22
  90 min
gym.set · 2026-11-23
  dumbbell bench press: 16×56 kg, 8×68 kg
Stored locally; push pending (no-sync).
```

With `--json`:

```json
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"sport.boxing","date":"2026-11-22","ts":"2026-11-22T10:00:00.000Z","value":90,"attrs":{}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 1 event · …","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
```

`learned` lists `{"alias","metric","entity_kind"?,"name"?,"events":[…]}` per alias the hints taught,
`created` lists `{"metric","entity_kind","name","description","facets","aliases","events":[…]}` per
new entity, `forgotten` lists `{"alias","metric","entity_kind"?,"name"?}` per withdrawn learned alias.
`dry_run` has the same shape with `"capture":null`, `"id":null` in every event and no `sync`.
`duplicate` is `{"status":"duplicate","message":"…"}`.

**Redelivery.** An event whose key already exists anywhere in the log is not appended again. When
every event is a duplicate the result is `duplicate` and nothing is written; when only some are, the
rest is logged and the summary says how many were skipped:

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "weight 82", "dedupe": "tg:42:3001", "events": [{"name": "weight", "value": 82}]}
EOF
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "weight 82", "dedupe": "tg:42:3001", "events": [{"name": "weight", "value": 82}]}
EOF
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "weight 82; boxing 30 min", "dedupe": "tg:42:3001", "events": [{"name": "weight", "value": 82}, {"name": "boxing", "value": 30, "unit": "min"}]}
EOF
```

```text normalized
Logged 1 event · capture <id>
body.weight · 2026-11-23
  82 kg
Undo: exo undo <id>
Stored locally; push pending (no-sync).
Already logged: the entry of this message (dedupe tg:42:3001) is in the log. Nothing written.
Logged 1 event · capture <id>
sport.boxing · 2026-11-23
  30 min
Skipped 1 event already logged.
Undo: exo undo <id>
Stored locally; push pending (no-sync).
```

**Unresolved.** An entity name (or metric name) without an exact match stops the whole batch:
nothing is logged or parked, and the answer lists every such name once, with its candidates. The
agent decides what each name means and sends the same batch again with a hint on its events;
The user is not asked:

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "pull-ups 10; dips 8", "events": [{"metric": "gym.set", "attrs": {"exercise": "pull-ups", "reps": 10}}, {"metric": "gym.set", "attrs": {"exercise": "dips", "reps": 8}}]}
EOF
exo --vault /tmp/exo-demo log <<'EOF'
{
  "text": "pull-ups 10; dips 8",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "pull-ups", "reps": 10}, "same_as": "pull-up"},
    {"metric": "gym.set", "attrs": {"exercise": "dips", "reps": 8}, "create": true,
     "suggest": {"name": "dip", "description": "push-up between parallel bars", "tags": ["chest", "push"]}}
  ]
}
EOF
```

```text normalized
Nothing logged: 2 names do not resolve. Decide what each means from the candidates and send the same batch again with a hint on its events; do not ask the user.
1. exercise "pull-ups" (gym.set, event 1): no exact match, similar names exist. Candidates:
   - "pull-up"
   - "dumbbell bench press"; also "dumbbell press"
   - "cable pull vertical"
2. exercise "dips" (gym.set, event 2): no exact or close match. Candidates:
   - "dumbbell bench press"; also "dumbbell press"
   - "pull-up"
   - "cable pull vertical"
Hint for an existing one: "same_as": "<candidate name or metric id>". For a new entity: "create": true, "suggest": {"name": "<English canonical name>", "description": "...", "facets": {...}}. For a new metric: "create": true (it is proposed for confirmation).
Logged 2 events · capture <id>
gym.set · 2026-11-23
  pull-up: 10×BW
  dip: 8×BW
Learned: "pull-ups" = "pull-up" (gym.set exercise)
Created exercise "dip" under gym.set; "dips" now means it
Undo: exo undo <id>
Stored locally; push pending (no-sync).
```

The `reason` of an unresolved name is `close` (similar names exist), `ambiguous` (it names more
than one target exactly) or `unknown`. With `--json` (the shape the agent reads):

```json
{"status":"unresolved","unresolved":[{"kind":"entity","events":[1],"name":"bech press","metric":"gym.set","entity_kind":"exercise","reason":"unknown","candidates":[{"name":"dumbbell bench press","kind":"exercise","description":null,"facets":{},"aliases":["dumbbell press"],"score":0.6,"matched":"dumbbell bench press"},{"name":"pull-up","kind":"exercise","description":null,"facets":{},"aliases":[]}]}],"message":"…"}
```

A metric name is `{"kind":"metric","events":[…],"name":"…","reason":"close"|"ambiguous","candidates":[{"metric","title","value_type","unit","aliases","score"?,"matched"?}]}`.
`score` and `matched` are present for the candidates ranked by similarity. With `--dry-run` the
object also has `"dry_run":true`.

**Pending.** Only a new metric asks the user: the batch is parked and the output lists the
proposals:

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{
  "text": "pull-up 10; sparring 40 min",
  "dedupe": "tg:42:3002",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}},
    {"name": "sparring", "value": 40, "unit": "min", "suggest": {"metric": "sport.sparring", "title": "Sparring"}}
  ]
}
EOF
```

```text normalized
Nothing logged yet. Confirmation needed (proposal <id>, valid 24 h):
1. Create metric sport.sparring: duration in min, sum, alias "sparring"
Ask the user once. If they agree: exo confirm <id>
If they say it is an existing metric, resend the batch with "same_as": "<metric id>" on its events.
```

JSON: `{"status":"pending","proposal":"<id>","expires_at":"<instant>","decisions":[…],"message":"…"}`;
each decision is `{"kind":"create_metric","events":[…],"name","metric","def","input","question"}`.
With `--dry-run` the text starts `Dry run: nothing was stored and nothing was parked.`, then
`Confirmation would be needed:`, and the JSON has `"proposal":null`, `"expires_at":null` and
`"dry_run":true`. Several events asking for the same metric are one question; two events that
want conflicting things (the same name mapped two ways) are an error (`conflicting-decision`,
`conflicting-hint`).

Sending the same message again with the same `dedupe` returns the unanswered proposal when the batch
and the questions are identical; sent corrected, it replaces the parked proposal (the old one is
deleted, a new id is returned). Without a `dedupe`, an identical batch is a new request: it gets a
fresh proposal id and the old proposal is removed (`exo confirm <old id>` is then an unknown
proposal), or, if its names now resolve, it is logged at the current time under a new capture.
`exo log` completes a parked proposal only when an `exo confirm` of it was under way and was
interrupted; it then does what `exo confirm` would do and prints the same output.

A name that two exercises share is unresolved with both as candidates. Here another clone has
declared the alias `press` for two exercises (the file is written by hand for the example); the
hint records the answer, and the next `press` resolves to `bench press` at once:

```sh example writes
cat >> /tmp/exo-demo/Metrics/registry/other.jsonl <<'EOF'
{"kind":"entity","id":"01M83XJ880AAAAAAAAAAAAAAA1","recorded_at":"2026-11-20T10:00:00.000Z","src":"other","metric":"gym.set","entity_kind":"exercise","name":"bench press","tags":["chest"],"aliases":["press"]}
{"kind":"entity","id":"01M83XJ880AAAAAAAAAAAAAAA2","recorded_at":"2026-11-20T10:00:00.000Z","src":"other","metric":"gym.set","entity_kind":"exercise","name":"overhead press","tags":["shoulders"],"aliases":["press"]}
EOF
exo --vault /tmp/exo-demo log 2>/dev/null <<'EOF' | head -4
{"text": "press 8x40", "events": [{"metric": "gym.set", "attrs": {"exercise": "press", "reps": 8, "kg": 40}}]}
EOF
exo --vault /tmp/exo-demo log 2>/dev/null <<'EOF' | head -4
{"text": "press 8x40", "events": [{"metric": "gym.set", "attrs": {"exercise": "press", "reps": 8, "kg": 40}, "same_as": "bench press"}]}
EOF
exo --vault /tmp/exo-demo log <<'EOF'
{"text": "press 8x45", "events": [{"metric": "gym.set", "attrs": {"exercise": "press", "reps": 8, "kg": 45}}]}
EOF
```

```text normalized
Nothing logged: 1 name does not resolve. Decide what each means from the candidates and send the same batch again with a hint on its events; do not ask the user.
1. exercise "press" (gym.set, event 1): it names more than one. Candidates:
   - "bench press"; also "press"
   - "overhead press"; also "press"
Logged 1 event · capture <id>
gym.set · 2026-11-23
  bench press: 8×40 kg
Learned: "press" = "bench press" (gym.set exercise)
Logged 1 event · capture <id>
gym.set · 2026-11-23
  bench press: 8×45 kg
Undo: exo undo <id>
Stored locally; push pending (no-sync).
```

**Errors.** Every problem is listed at once, on stderr in text mode, exit 1, nothing written:

```sh example writes
exo --vault /tmp/exo-demo log 2>&1 <<'EOF' # exit 1
{
  "text": "boxing 2000 min; pull-ups -3",
  "colour": "blue",
  "events": [
    {"name": "boxing", "value": 2000, "unit": "min"},
    {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": -3}},
    {"metric": "gym.set", "name": "boxing", "extra": 1}
  ]
}
EOF
```

```text
Nothing logged: the batch has 5 problems.
- unknown batch field "colour" (allowed: text, dedupe, tz, events)
- event 1: value 2000 min is outside the allowed range 0 < min ≤ 1440 (metric sport.boxing)
- event 2: attrs.reps -3 is outside the allowed range 1..1000
- event 3: unknown field "extra" (allowed: metric, name, value, unit, attrs, at, same_as, create, suggest)
- event 3: give either "metric" or "name", not both
```

Other batch errors worth knowing: a name to create that only looks like an existing one
(`look-alike-name`: a Cyrillic letter in place of a Latin one, a hyphen instead of a space, trailing
punctuation), for example `"pull up"` with `"create": true` next to `pull-up`:

```
- event 1: cannot create exercise "pull up" under gym.set: "pull up" looks like the existing exercise "pull-up" but is not the same name; if it is the same thing, send "same_as": "pull-up"; if not, use a visibly different name
```

a word that mixes Latin letters with Cyrillic or Greek ones (`mixed-script-name`; words wholly in one
alphabet are fine in any combination): `event 1: cannot create exercise "rоw" under gym.set: the word "rоw" in "rоw" mixes Latin with Cyrillic or Greek letters (the letter "о" is Cyrillic); retype the word in one alphabet`;
a `suggest.name` that already names an entity (`name-taken`: `event 1: cannot create exercise "pull-up" under gym.set: the name already names the exercise "pull-up"; send "same_as" with it instead of "create"`);
and a `same_as` that contradicts what the name already means (`same-as-mismatch`); the message says
which learned alias gives the current meaning and how to withdraw it (`exo alias rm`, or
`exo undo <the capture that taught it>`).

With `--json` the object goes to stdout:
`{"status":"error","errors":[{"event":2,"field":"attrs.reps","code":"out-of-range","message":"…"}]}`
(`event` and `field` are `null` for a problem of the batch itself, such as `invalid-json`).

### `exo confirm <proposal-id> [--no-sync]`

Applies a parked batch: re-validates it against the vault as it is now, writes new metric notes,
appends registry records, then the capture and the events, in one locked section and one commit.
Nothing else can create a metric. It writes, in this order: the note `Metrics/<metric>.md` and a
`created` record (`what: metric`) for each new metric; then what the batch itself teaches, as
`exo log` would: an `entity` + `created` (`what: entity`) for each entity named under a new metric
(it has no other entity to mean) or marked `create`, and an `alias` for each `same_as`.

All of them, and the capture, carry the capture id of this confirmation, and every `created` record
carries the proposal id. A `same_as` for an ambiguous name also appends an `alias-removed` for every
learned alias of that name that points at another target. A file parked by an older version that
still holds questions about entities or aliases is rejected as stale; send the batch again.

The capture id is fixed when `exo log` parks the batch, so `exo confirm` is resumable: after an
interrupted run, a second confirm writes only what is missing and commits everything; after
`commit-rejected` the proposal is kept, and the next confirm commits what is on disk. A note at the
metric's path that is identical to the proposed one is accepted; a different one makes the proposal
stale. Events without `at` keep the time of the original `exo log` (`ts`); their `recorded_at`
is the time of the confirmation.

```sh example writes
exo --vault /tmp/exo-demo log <<'EOF'
{
  "text": "pull-up 10; sparring 40 min with Igor",
  "events": [
    {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}},
    {"name": "sparring", "value": 40, "unit": "min", "suggest": {"metric": "sport.sparring", "title": "Sparring"}}
  ]
}
EOF
exo --vault /tmp/exo-demo confirm <proposal-id>
exo --vault /tmp/exo-demo confirm <proposal-id>
```

```text normalized
Nothing logged yet. Confirmation needed (proposal <id>, valid 24 h):
1. Create metric sport.sparring: duration in min, sum, alias "sparring"
Ask the user once. If they agree: exo confirm <id>
If they say it is an existing metric, resend the batch with "same_as": "<metric id>" on its events.
Logged 2 events · capture <id>
gym.set · 2026-11-23
  pull-up: 10×BW
sport.sparring · 2026-11-23
  40 min
Created metric sport.sparring (Metrics/sport.sparring.md)
Undo: exo undo <id>
Stored locally; push pending (no-sync).
Already logged: all 2 entries of this message are in the log (capture <id>). Nothing written.
```

Output: the summary of `exo log`, then one line per metric created (`Created metric …`) and per
thing the batch taught (as in `exo log`), then `Undo:` and the sync line. With `--json`:
`{"status":"logged","proposal":"<id>","capture":"<id>","events":[…],"skipped_duplicates":0,"applied":["Created metric …"],"learned":[…],"created":[…],"forgotten":[…],"summary":"…","sync":{…}}`.
With `--json` and everything already logged the result is `{"status":"duplicate","message":"…"}`.

```sh example writes
exo --vault /tmp/exo-demo confirm 01KAN0A0000000000000000000 2>&1 # exit 1
```

```text
exo: no pending proposal 01KAN0A0000000000000000000 in this clone (it was never made here, was already confirmed, or expired); nothing written. Resend the batch with exo log
```

A completed proposal is remembered until its original expiry (`<id>.done.json` beside the pending
files), so a redelivered "yes" is harmless: `exo confirm <id>` exits 0 with `Already logged: … (capture
<id>). Nothing written.` (`{"status":"duplicate",…,"capture":"<id>"}` with `--json`).

Errors (exit 1, nothing written): an id that is not a ULID (`bad-proposal-id`); an id that is
never issued in this clone (`unknown-proposal`), or expired (`expired-proposal`; an
expired proposal is deleted); a **stale** proposal (`stale-proposal`), meaning the registry changed
since it was made (the metric or its note now exists, a name of the batch no longer resolves) —
it is rejected with the reasons listed and kept until it expires, so resend the batch with
`exo log`. Proposals live in the clone that made them; another clone cannot confirm them.

### `exo undo <capture-id|last> [--text "<user message>" [--dedupe <key>]] [--no-sync]`

Also: `exo undo --event <event-id>... [--text "<user message>" [--dedupe <key>]] [--no-sync]`.

Takes a capture back. Appends, in one locked section and one commit:

- one `delete` record for every event of the capture that is still live (to the event file);
- one `alias-removed` record for every alias the capture learned (to the registry file);
- with `--text`, first a `capture` record holding the text of the undo request, which the records
  above reference.

The records go to the running clone's files for the current month, whoever wrote the events.
`last` is this writer's most recent capture that still has live events. What undo does not remove:
entities and metric notes the capture created (a wrongly created entity is merged into the right
one with `exo entity merge`), and the capture's `dedupe` keys (see above). The aliases a capture
taught through `same_as` are withdrawn, so such a name is unresolved again the next time it is used. An
`alias-removed` only takes effect when its id is greater than the alias record's, so its ids are
minted from the millisecond after the aliases it removes, even when the clock has not moved.

`--dedupe <key>` (it requires `--text`) makes a redelivered request harmless: the key is stored as the
`dedupe_key` of the capture written for the request, and if a capture with that key was already
written by this command, nothing is written and the result is `Already done: this request was
applied earlier (capture <id>).`, exit 0 (`{"status":"duplicate","capture":"<id>","message":"…"}` with
`--json`). A key that belongs to a logged batch, to one of its events, or to the other command is a
usage error. Without `--dedupe` nothing changes.

Text: `Removed N events of capture <id>`, the removed events grouped like a log summary,
`Forgot alias "<alias>" = "<name>" (<metric> <kind>)` per alias, then the sync line. With `--json`:

```json
{"status":"undone","capture":"<id>","deleted":["<event id>"],"aliases_removed":[{"alias":"…","metric":"…","entity_kind":"…","name":"…"}],"events":[{"id":"…","metric":"…","date":"…","ts":"…","attrs":{}}],"sync":{…}}
```

```sh example writes
exo --vault /tmp/exo-demo log --json <<'EOF'
{"text": "boxing 30 min", "events": [{"name": "boxing", "value": 30, "unit": "min"}]}
EOF
exo --vault /tmp/exo-demo undo <capture-id> --text "undo" --dedupe tg:42:3003
exo --vault /tmp/exo-demo undo <capture-id> --text "undo" --dedupe tg:42:3003
```

```text normalized
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"sport.boxing","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","value":30,"attrs":{}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 1 event · capture <id>\nsport.boxing · 2026-11-23\n  30 min\nUndo: exo undo <id>\nStored locally; push pending (no-sync).","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
Removed 1 event of capture <id>
sport.boxing · 2026-11-23
  30 min
Stored locally; push pending (no-sync).
Already done: this request was applied earlier (capture <id>).
```

```sh example writes
exo --vault /tmp/exo-demo log --json <<'EOF'
{"text": "boxing 30 min", "events": [{"name": "boxing", "value": 30, "unit": "min"}]}
EOF
exo --vault /tmp/exo-demo undo <capture-id> --text "that was a mistake"
exo --vault /tmp/exo-demo undo <capture-id> # exit 1
exo --vault /tmp/exo-demo query "select text from captures where src = 'demo' order by text"
```

```text normalized
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"sport.boxing","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","value":30,"attrs":{}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 1 event · capture <id>\nsport.boxing · 2026-11-23\n  30 min\nUndo: exo undo <id>\nStored locally; push pending (no-sync).","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
Removed 1 event of capture <id>
sport.boxing · 2026-11-23
  30 min
Stored locally; push pending (no-sync).
| text |
| --- |
| boxing 30 min |
| that was a mistake |
```

Errors (exit 1): no argument; an argument that is neither a ULID nor `last`; a ULID that is not a
capture in the log (the message says so, and points to `exo fix` when it is an event id); a capture
whose events are all gone (`already undone`); `last` when this writer has nothing to undo.

**Single events.** `--event <id>...` deletes only the named events (ids from `exo query "select id,
… from events"`), one `delete` record each, and leaves the rest of their captures and every alias
alone; this is how one wrong set leaves a large import. `--text` and `--dedupe` work as above. An id
that names no live event (unknown, already deleted, a capture id) is an error naming it, and nothing
is written for the request (`unknown-event`, exit 1). Text: `Removed N events`, the events grouped
like a log summary, the sync line. JSON: as above with `"capture":null` and `"aliases_removed":[]`.

```sh example writes
exo --vault /tmp/exo-demo log --json <<'EOF'
{"text": "pull-up 10, 10, 8", "events": [{"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 10}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 8}}]}
EOF
exo --vault /tmp/exo-demo undo --event <event-id> --text "the second set of 10 was logged twice"
exo --vault /tmp/exo-demo undo --event <event-id> 2>&1 # exit 1
```

```text normalized
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":1,"reps":10}},{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":2,"reps":10}},{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":3,"reps":8}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 3 events · capture <id>\ngym.set · 2026-11-23\n  pull-up: 10×BW, 10×BW, 8×BW\nUndo: exo undo <id>\nStored locally; push pending (no-sync).","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
Removed 1 event
gym.set · 2026-11-23
  pull-up: 10×BW
Stored locally; push pending (no-sync).
exo: undo: nothing written: <id> was already deleted
```

### `exo fix <event-id> key=value… [--text "<user message>" [--dedupe <key>]] [--no-sync]`

Corrects one event by appending one `supersede` record that carries the full corrected event (the
live version of the event with the changes applied; same `id`, `recorded_at`, `src`, `capture` and
`dedupe_key`; `date` recomputed). With `--text`, a `capture` record for the correction
request is appended first and referenced. The record goes to the running clone's event file, whoever
wrote the event; the inner event keeps its original `src`.

| key | effect |
|---|---|
| `value=<number>` | new value, read in the metric's unit |
| `unit=<unit>` | how to read `value=`; only valid together with `value=` |
| `at=<when>` | new time: an instant, a local date-time in the event's own zone, or a date (12:00 local). `date` follows |
| `metric=<id>` | move the event to another declared metric |
| any other key | `attrs.<key>`. A number, `true`, `false` or `null` is stored as that JSON value, anything else as a string. `key=null` stores null, `key=` (nothing after the `=`) removes the attribute |

A key may be given once. The corrected event is validated like a new one. An entity attribute
(`exercise="<name>"`) is resolved by the rules of `exo log` and stored under its canonical name: a
canonical name, an alias or the name of a merged entity resolves; anything else (a close, ambiguous
or unknown name) is an error that lists the closest entities, since a correction carries no hint
(teach the name first with `exo alias add`). So a set moves to another exercise and gets twice the
weight in one command: `exo fix <event-id> exercise="dumbbell bench press" kg=64`, and a set stored
as `reps: 4, kg: 20` becomes 20 repetitions without a weight with `exo fix <event-id> reps=20 kg=`. A set that ends up on another date, metric or exercise joins that day's session and continues
its `set_index`, by the rules of `exo log`, unless the command sets `set_index=`; both are reported as
changes. The supersede with the greatest id wins, so when an event
was already corrected its new record is given an id from the millisecond after the newest earlier
correction, and the latest fix wins even within one millisecond.

Text: `Fixed event <id> · <metric>`, then one line per change, `  <field>: <old> → <new>` (`(unset)` for
an absent value; the fields are `metric`, `value`, `at`, `date`, `session` and attribute names), then the sync
line. With `--json`:
`{"status":"fixed","event":{…},"changes":[{"field":"kg","from":60,"to":62.5}],"sync":{…}}`.
An invalid result prints `exo: fix: the corrected event is invalid (N problems). Nothing written.` and
the problems on stderr (with `--json`: `{"status":"error","errors":[…]}` on stdout), exit 1.

```sh example writes
exo --vault /tmp/exo-demo log --json <<'EOF'
{"text": "pull-up 8, 6", "events": [{"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 8}}, {"metric": "gym.set", "attrs": {"exercise": "pull-up", "reps": 6, "kg": 5}}]}
EOF
exo --vault /tmp/exo-demo fix <event-id> reps=9 kg=null --text "was 9"
exo --vault /tmp/exo-demo fix <event-id> reps=0 2>&1 # exit 1
exo --vault /tmp/exo-demo fix <event-id> reps=9 2>&1 # exit 1
```

```text normalized
{"status":"logged","capture":"<id>","events":[{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":1,"reps":8}},{"id":"<id>","metric":"gym.set","date":"2026-11-23","ts":"2026-11-23T10:00:00.000Z","attrs":{"exercise":"pull-up","set_index":2,"reps":6,"kg":5}}],"skipped_duplicates":0,"learned":[],"created":[],"forgotten":[],"summary":"Logged 2 events · capture <id>\ngym.set · 2026-11-23\n  pull-up: 8×BW, 6×5 kg\nUndo: exo undo <id>\nStored locally; push pending (no-sync).","sync":{"pushed":false,"reason":"no-sync","detail":"commit only (--no-sync / EXO_NO_SYNC=1)"}}
Fixed event <id> · gym.set
  kg: (unset) → null
  reps: 8 → 9
Stored locally; push pending (no-sync).
exo: fix: the corrected event is invalid (1 problem). Nothing written.
- attrs.reps 0 is outside the allowed range 1..1000
exo: fix: nothing to change; event <id> already has these values
```

Other errors (exit 1): no id, no `key=value`, an argument that is not `key=value`, an id that is not
a ULID, `unit=` without `value=`; an event that was deleted (`was deleted (undone); nothing to
fix`), a capture id (`is a capture, not an event`), an unknown id (`no live event`), and a fix that
changes nothing.

### `exo alias add|rm <metric> "<alias>" ["<entity or metric>"] [--text "<user message>"] [--no-sync]`

`exo alias add <metric> "<alias>" "<entity or metric>"` teaches a name: from then on `"<alias>"`
resolves exactly to that entity of `<metric>`, or to `<metric>` itself when the target names the
metric (`exo alias add sport.boxing "sparring" sport.boxing`). It appends one `alias` record, minted
after every alias record of the same name and target, so it is in effect on every clone. When the
name named several targets exactly, the learned aliases of it to the others are withdrawn in the
same write (`Forgot: …`). `exo alias rm <metric> "<alias>" ["<target>"]` withdraws the learned
alias (only the one to the given target, when one is given) with one `alias-removed` record; the
name no longer resolves through it.

The target resolves exactly (a canonical name, an alias, the name of a merged entity). An unknown
target writes nothing and lists the closest entities; an alias that already means another target
is refused (`alias-taken`, with the command that withdraws it when it is a learned alias); one that
already means the target writes nothing and says so (exit 0, `"status":"unchanged"` with `--json`).
`rm` of a name that is not a learned alias (a declared alias, a canonical name, a merged name) is
`no-learned-alias`: declared names are changed with `exo entity`, merges with `exo entity unmerge`.
`--text` stores the user's message as a capture that the record references. Registry records only,
one write, one commit (`metrics: alias "<alias>" = "<name>"`). With `--json`:
`{"status":"ok","alias":"…","metric":"…","entity_kind":"…","name":"…","forgotten":[…],"capture":"<id>"|null,"sync":{…}}`
for `add`, `{"status":"ok","removed":[{"alias","metric","entity_kind"?,"name"?}],"capture":…,"sync":{…}}` for `rm`.

```sh example writes
exo --vault /tmp/exo-demo alias add gym.set "upper cable pull" "cable pull vertical" --text "upper cable pull is cable pull vertical"
exo --vault /tmp/exo-demo alias add gym.set "pull" "cable pull vertica" 2>&1 # exit 1
exo --vault /tmp/exo-demo alias rm gym.set "upper cable pull"
```

```text
Learned: "upper cable pull" = "cable pull vertical" (gym.set exercise)
Stored locally; push pending (no-sync).
exo: alias: "cable pull vertica" is neither a known exercise of gym.set nor the metric itself; closest: "cable pull vertical". Nothing written.
Forgot: "upper cable pull" = "cable pull vertical" (gym.set exercise)
Stored locally; push pending (no-sync).
```

### `exo entity merge|unmerge|rename|set <metric> … [--text "<user message>"] [--no-sync]`

Maintains the entities of a metric that declares `entity`. Each subcommand appends registry
records only (plus the capture of `--text`, which they reference), in one write and one commit;
no event line ever changes, and the views show the events under the canonical name.

| subcommand | writes | effect |
|---|---|---|
| `merge <metric> "<from>" "<into>"` | one `merge` | `<from>`, its aliases and its events show under `<into>`; prints how many events moved and how many now show under `<into>` |
| `unmerge <metric> "<from>"` | one `merge-removed` | `<from>` (a declared name) is an entity of its own again |
| `rename <metric> "<old>" "<new>"` | `entity` `<new>` (with the description and facets of `<old>`) + `merge` of `<old>` into it | both names resolve to `<new>`; aliases and events of `<old>` follow |
| `set <metric> "<name>" [description="…"] [<facet>=<value>…]` | one `entity` (a new declaration of the same entity) | new description and facets; `<key>=` with nothing after `=` clears it; facets must be listed in the metric note's `facets` |

Names resolve exactly (canonical names, aliases, names of merged entities); a name that does not
resolve writes nothing and lists the closest entities (`unknown-entity`). A merge across kinds
(`kind-mismatch`), a merge that would close a cycle (`merge-cycle`), a rename to a name that
already names an entity (`name-taken`; merge into it instead) and a facet the note does not list
(`unknown-facet`, naming the allowed facets) are refused, exit 1, nothing written. Merging an entity
that is already merged into the same target writes nothing (exit 0). Records whose effect depends on
being the newest of their kind (`merge`, `merge-removed`, `entity`) get ids minted after the
existing ones. With `--json`: `{"status":"merged"|"unchanged","metric","entity_kind","from","into","end","moved","events",…}`,
`{"status":"unmerged","from","into","moved","events",…}`, `{"status":"renamed","from","to","events",…}`
and `{"status":"set","name","description","facets",…}`, each with `"capture"` and `"sync"`.

```sh example writes
exo --vault /tmp/exo-demo entity rename gym.set "cable pull vertical" "lat pulldown"
exo --vault /tmp/exo-demo entity set gym.set "lat pulldown" description="cable bar pulled down to the chest"
exo --vault /tmp/exo-demo entity merge gym.set "pull-up" "lat pulldown" --text "it is one exercise"
exo --vault /tmp/exo-demo entity unmerge gym.set "pull-up"
exo --vault /tmp/exo-demo entity merge gym.set "pull-up" "dune" 2>&1 # exit 1
exo --vault /tmp/exo-demo entities --metric gym.set
```

```text
Renamed "cable pull vertical" to "lat pulldown" (gym.set exercise): both names resolve to "lat pulldown"; 3 events show under it.
Stored locally; push pending (no-sync).
Redeclared "lat pulldown" (gym.set exercise): description "cable bar pulled down to the chest"; facets none.
Stored locally; push pending (no-sync).
Merged "pull-up" into "lat pulldown" (gym.set exercise): 6 events moved; 9 events now show under "lat pulldown".
Stored locally; push pending (no-sync).
Unmerged "pull-up" from "lat pulldown" (gym.set exercise): 6 events show under "pull-up" again.
Stored locally; push pending (no-sync).
exo: entity merge: target "dune" is not a known exercise of gym.set; closest: "dumbbell bench press", "lat pulldown", "pull-up". Nothing written.
| metric | kind | name | description | facets | tags | aliases |
| --- | --- | --- | --- | --- | --- | --- |
| gym.set | exercise | dumbbell bench press |  |  | chest, push | dumbbell press |
| gym.set | exercise | lat pulldown | cable bar pulled down to the chest |  | back, pull | cable pull vertical |
| gym.set | exercise | pull-up |  |  | back, pull |  |
```

### `exo query "<sql>" [--json] [--limit N] [--timeout <seconds>]`

Read-only SQLite over five views. Exactly one statement, which must be `SELECT` or `WITH … SELECT`.
It takes no lock and needs no writer id.

| view | columns |
|---|---|
| `events` | `id` `ts` `recorded_at` `tz` `date` `day` `week` `month` `metric` `entity` `value` `attrs` `src` `session` `capture` `dedupe_key` |
| `captures` | `id` `recorded_at` `src` `text` `dedupe_key` |
| `metrics` | `metric` `title` `value_type` `unit` `agg` `entity` `aliases` `tags` `goal_week` `goal_month` `path` |
| `entities` | `metric` `kind` `name` `description` `facets` `tags` `aliases` `src` `recorded_at` |
| `goals` | `metric` `period` `target` `agg` `unit` |

`events` is the resolved view. `day` equals `date`; `week` is `strftime('%G-W%V', date)`
(`2026-W48`); `month` is `substr(date, 1, 7)`; `value` is REAL. `attrs`, `aliases` and `tags` are
JSON text (`attrs->>'$.kg'`). For a metric whose note names an `entity`, `entity` holds the
canonical name of the event's entity with merges applied, and the entity attribute inside `attrs`
holds the same name (the file keeps the name as written; a name that resolves to no entity is shown
as written); for other metrics `entity` is NULL and `attrs` is as written. `entities` lists only
entities that are not merged into another; `facets` is JSON, `tags` holds the facet values (the
declared tags for an entity without facets), and `aliases` every other name that resolves to the
entity, the names of merged entities included. `metrics.aliases` includes learned aliases. `goals` has one row per
goal of a metric: `period` is `week` or `month`. The engine is sql.js (SQLite 3.54); the tool
refuses to run on one older than 3.46.

```sh example
exo --vault fixtures/vault query "select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week order by week"
```

```text
| week | minutes |
| --- | --- |
| 2026-W44 | 60 |
| 2026-W45 | 90 |
| 2026-W46 | 165 |
| 2026-W47 | 180 |
| 2026-W48 | 90 |
```

Output is a markdown table: NULL is an empty cell, `|` in a value is written `\|`, a newline
`<br>`. An empty result adds `(no rows)` after the table; a result cut by `--limit N` (a positive
integer, default 1000) adds `(showing the first N rows; more exist)`. With `--json` the output is
one object, not an array: `{"status":"ok","columns":[…],"rows":[{…}],"truncated":bool}`. Rows are
objects keyed by column name (a repeated name gets `_2`, `_3`, …; `attrs` stays a JSON string).

```sh example
exo --vault fixtures/vault --json query "select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week order by week" --limit 2
exo --vault fixtures/vault query "select id from events where metric = 'nothing'"
exo --vault fixtures/vault query "select attrs->>'\$.exercise' as exercise, count(*) as sets from events where metric = 'gym.set' group by 1 order by 1"
```

```text
{"status":"ok","columns":["week","minutes"],"rows":[{"week":"2026-W44","minutes":60},{"week":"2026-W45","minutes":90}],"truncated":true}
| id |
| --- |

(no rows)
| exercise | sets |
| --- | --- |
| dumbbell bench press | 5 |
| pull-up | 6 |
| cable pull vertical | 3 |
```

The validator is a tokenizer, not a pattern match. It refuses a second statement, any statement
that does not start with `SELECT` or `WITH`, and the keywords `INSERT UPDATE DELETE DROP CREATE
ALTER ATTACH DETACH PRAGMA VACUUM REINDEX ANALYZE BEGIN COMMIT ROLLBACK SAVEPOINT RELEASE` and a
bare `REPLACE` anywhere outside a string, comment or quoted identifier (the function
`replace(…)` is fine). It follows that an unquoted identifier spelled like one of those keywords is
refused too: write `"release"` or `[release]` to use it as a name. The database is also opened with
`PRAGMA query_only = ON`. An error exits 1 with a message on stderr (text mode) or
`{"status":"error","code":"…","message":"…"}` on stdout (`--json`); the codes are `bad-sql`,
`empty-query`, `multiple-statements`, `not-select`, `forbidden-keyword`, `sql-error`.

The query runs in a supervised child process (about 0.1 s per query), so a runaway query cannot hang
the caller. `--timeout <seconds>` (default `EXO_QUERY_TIMEOUT`, else 10) stops it with
`exo: query exceeded the time limit of <n> s and was stopped`; output beyond `EXO_QUERY_MAX_BYTES`
(default 10,000,000) stops it with `exo: query output exceeded <n> bytes and was stopped`. Both exit 1,
print nothing of a partial result, and with `--json` give the codes `query-timeout` and
`query-output-limit`. The engine has a 128 MiB heap limit, so one enormous value fails with
`out of memory`. The worker also runs a small `sh` watchdog that stops it about two seconds after the
time limit, or within a second or two of its supervising parent disappearing, so a query whose parent
was killed does not keep running.

```sh example
exo --vault fixtures/vault query "delete from events" 2>&1 # exit 1
exo --vault fixtures/vault --json query "select release from events" # exit 1
exo --vault fixtures/vault query "with recursive c(n) as (select 1 union all select n+1 from c) select count(*) from c" --timeout 1 2>&1 # exit 1
```

```text
exo: only SELECT or WITH … SELECT is allowed, found "delete"
{"status":"error","code":"forbidden-keyword","message":"keyword RELEASE is not allowed in a read-only query"}
exo: query exceeded the time limit of 1 s and was stopped
```

### `exo status [--period week|month] [--json]`

Progress against every goal of the period (default `week`) containing the current local day. "Today"
is the local day of the clock (`EXO_NOW`) in the clone's default zone (`exo.tz`, else the system
zone). It takes no lock and needs no writer id.

```sh example
exo --vault fixtures/vault status
```

```text
Week 2026-W48 (Nov 23-29)
sport.boxing       90 / 210 min   120 left
sport.basketball    0 /  90 min    90 left
```

The current value is the metric's `agg` over the period's events: `sum`, `count`, `max`, `avg` or
`last` (the latest by `ts`, then `id`); a period without events counts as 0. A reached goal prints
`done` instead of `N left`. Goals are listed largest target first, then by metric id. Only metrics
with a `goal_week` (or `goal_month` for `--period month`) are listed; when there are none the output
is the header and `No goals for this week.` (or `month`). The unit column is left out when no goal
has a unit. Whole numbers print as integers, others with one decimal.

```sh example
exo --vault fixtures/vault status --period month
exo --vault fixtures/vault --json status
```

```text
Month 2026-11 (Nov 1-30)
No goals for this month.
{"status":"ok","period":"week","label":"2026-W48","start":"2026-11-23","end":"2026-11-29","goals":[{"metric":"sport.boxing","unit":"min","agg":"sum","current":90,"target":210,"remaining":120,"done":false},{"metric":"sport.basketball","unit":"min","agg":"sum","current":0,"target":90,"remaining":90,"done":false}]}
```

In JSON, `current` is `null` when the period has no events and `agg` is not `sum` or `count`
(the text prints 0), and `unit` is `null` for a metric without one. `--period` other than `week` or
`month`, and any argument, exit 1.

### `exo check [--staged] [--strict]`

Validates the event and registry files and the metric notes. It takes no lock, needs no writer id
and never writes. Exit 0 when there are no errors, 1 when there are (or, with `--strict`, any
warning), 2 for an environment problem.

```sh example
exo --vault fixtures/vault check
exo --vault fixtures/vault --json check
```

```text
ok: 0 errors, 0 warnings, 5 files checked
{"status":"ok","files":5,"errors":[],"warnings":[]}
```

**Errors** (they fail the check; "reader" problems are also what makes the other commands skip a line):

| code | meaning |
|---|---|
| `invalid-json`, `not-object`, `blank-line`, `conflict-marker`, `missing-final-newline`, `invalid-utf8` | the file is not well-formed JSON Lines |
| `unknown-kind` | a `kind` that does not exist, or belongs to the other kind of file |
| `missing-field`, `bad-type`, `bad-value`, `bad-id`, `bad-instant`, `bad-timezone`, `bad-date`, `bad-metric`, `bad-src`, `bad-field`, `target-mismatch` | a required field is missing or malformed (`target-mismatch`: a supersede whose inner event id is not its target) |
| `date-mismatch` | `date` is not the local day of `ts` in `tz` |
| `src-mismatch` | `src` differs from the writer id in the file name (for a supersede, the outer record; the inner event keeps its original `src`) |
| `undeclared-metric` | an event, supersede or registry record names a metric that no valid note declares |
| `icloud-conflict-copy` | a file or folder name under `events/` or `registry/` contains a space (`mac 2.jsonl`) |
| `icloud-placeholder` | a `.<name>.icloud` placeholder under `events/` or `registry/` |
| `unexpected-file` | anything else under `events/` and `registry/` that is not `<YYYY-MM>/<writer>.jsonl` or `<writer>.jsonl` (a stray file or folder, a bad month or writer name, nesting too deep); `.gitkeep` is allowed, and Finder's `.DS_Store` is skipped in the working tree (a staged one is still refused, so ignore `.DS_Store` in git) |
| `bad-front-matter`, `unclosed-front-matter`, `bad-value-type`, `bad-agg`, `bad-unit`, `bad-type`, `bad-goal`, `bad-entity`, `bad-metric` | an invalid metric note (a top-level `Metrics/*.md` whose front matter cannot be read is an error even when it is not a metric note) |
| `crlf-line-ending` | a line ends with a carriage return (both modes) |
| `file-deleted` | `--staged` only: the commit deletes a valid event or registry file. Deleting an invalid path such as a conflict copy is allowed |
| `not-append-only` | `--staged` only: a committed line was changed or removed; names the first changed line |
| `unreadable` | a staged file whose content cannot be read from git |

**Warnings** (they never fail the check, except with `--strict`): `duplicate-id`, `dangling-target`
(see "Resolved view"), `older-problems` (`--staged` only), the registry conflicts `alias-conflict`, `entity-conflict`,
`entity-kind-mismatch`, `unknown-entity`, `duplicate-metric`, `file-name-mismatch`, `unknown-facet`,
`merge-undeclared`, `merge-cycle` (see "Registry files"), and `unresolved-entity`: a live event of a
metric that declares an entity names one that no canonical name, alias or merged name resolves to
exactly, or that names several (`event <id> of gym.set names exercise "cable fly", which matches no
exercise or alias; declare it, add an alias (exo alias add) or correct the event (exo fix)`; located
at the line that holds the event's live version).

Text output is one line per finding, sorted by file and line, then a summary:

```
<severity padded to 7> <file>[:<line>] <code> <message>
ok|failed: N error(s), N warning(s), N file(s) checked
```

`files` counts the event and registry files read (and stray paths, but not folders); metric notes are
not counted. With `--json`: `{"status":"ok"|"failed","files":N,"errors":[{"file":"…","line":N,"code":"…","message":"…"}],"warnings":[…]}`;
`file` and `line` are left out when a finding has none.

`--staged` validates what the commit adds, and requires that it only appends. It compares the
staged event and registry files (`.gitkeep` excluded) in the git index with `HEAD`: a new file is
checked line by line; when the `HEAD` version is a byte prefix of the staged one only the appended
lines are checked, with their real line numbers (a `HEAD` file without a final newline followed by
`\n` and new lines is accepted); anything else is `not-append-only`, and a deleted file is
`file-deleted`. Problems in the already committed part are one `older-problems` warning per file.
Metric notes and the whole-log warnings come from the working tree, and a problem in a metric note
is only a warning here, so a commit that stages events is not blocked by a note. When nothing is
staged it prints `Nothing to check: no event or registry files are staged.` (JSON: `"files":0`).
This is what the pre-commit hook runs. It works when the vault is below the top level of its
repository; the hook itself assumes the vault is the top level.

```sh example writes
printf '<<<<<<< HEAD\n' > /tmp/exo-demo/Metrics/events/2026-11/demo.jsonl
git -C /tmp/exo-demo add Metrics
exo --vault /tmp/exo-demo check --staged # exit 1
exo --vault /tmp/exo-demo check --strict # exit 1
```

```text
error   Metrics/events/2026-11/demo.jsonl:1 conflict-marker git conflict marker
failed: 1 error, 0 warnings, 1 file checked
error   Metrics/events/2026-11/demo.jsonl:1 conflict-marker git conflict marker
failed: 1 error, 0 warnings, 6 files checked
```

### `exo hooks install [--force]`

Writes a `pre-commit` hook into the clone's hooks directory (`git rev-parse --git-path hooks`, so
`core.hooksPath` is honoured). It does not need a released bundle to run, but the hook it writes does.
The hook, a POSIX `sh` script marked `# exo-hook: pre-commit`:

1. lists the staged files (added, copied, deleted, modified, renamed) under `Metrics/events/` and
   `Metrics/registry/`, ignoring `.gitkeep`; if there are none it exits 0 at once, so every other
   commit, including edits to metric notes, passes untouched and needs no bun;
2. otherwise finds bun on `PATH`, then in `~/.bun/bin`, `/opt/homebrew/bin`, `/usr/local/bin` (commits
   made from Obsidian do not inherit the shell's `PATH`); without bun it rejects the commit (exit 1)
   with an install hint;
3. runs `bun <exo> --vault <top level> check --staged` and exits with its status. `<exo>` is
   `$EXO_BIN` when that variable is set, else `<top level>/Metrics/tools/exo.js`; when that file is
   missing the commit is rejected with a message to pull it.

A commit is therefore rejected when a staged metrics file has an error (a malformed line, a missing
final newline, conflict markers, an edited or deleted committed line, an iCloud conflict copy such as `mac 2.jsonl`, …); warnings do not
reject it. Running `install` again replaces a hook that carries the marker (`Updated pre-commit
hook`). A pre-commit hook that exo did not write is left alone (exit 1, code `foreign-hook`) unless
`--force`, which first renames it to `pre-commit.before-exo` (`.2`, `.3`, … when that name is taken).
Output: `Installed pre-commit hook: <path>` or `Updated …`, and `Saved the previous hook as <path>`.
With `--json`: `{"status":"installed","path":"…","replaced":"none"|"exo"|"foreign","backup":"…"}`
(`backup` only after `--force` replaced a foreign hook). A vault that is not the top level of its repository is refused (exit 2, `vault-not-toplevel`): the
hook looks for staged files relative to the top level. A missing or unknown subcommand exits 1.

```sh example writes
exo --vault /tmp/exo-demo hooks install
exo --vault /tmp/exo-demo hooks install
printf '#!/bin/sh\necho mine\n' > /tmp/exo-demo/.git/hooks/pre-commit
exo --vault /tmp/exo-demo hooks install 2>&1 # exit 1
exo --vault /tmp/exo-demo --json hooks install --force
```

```text
Installed pre-commit hook: /tmp/exo-demo/.git/hooks/pre-commit
Updated pre-commit hook: /tmp/exo-demo/.git/hooks/pre-commit
exo: /tmp/exo-demo/.git/hooks/pre-commit already exists and was not written by exo; leaving it alone. Run "exo hooks install --force" to replace it (the old hook is saved as pre-commit.before-exo), or add a call to "exo check --staged" to it yourself.
{"status":"installed","path":"/tmp/exo-demo/.git/hooks/pre-commit","replaced":"foreign","backup":"/tmp/exo-demo/.git/hooks/pre-commit.before-exo"}
```

### `exo metrics [--json]` and `exo entities [--metric <id>] [--json]`

List the registry: every declared metric, and every declared entity. Read-only; no lock, no writer
id. Registry conflicts are printed as `warning: …` lines on stderr.

```sh example
exo --vault fixtures/vault metrics
exo --vault fixtures/vault entities --metric gym.set
exo --vault fixtures/vault --json entities --metric habit.read
```

```text
| metric | title | type | unit | agg | entity | aliases | goal_week | goal_month |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| body.weight | Body weight | mass | kg | last |  | weight, body weight, weight |  |  |
| food.meal | Meal | energy | kcal | sum | item | meal, food, meal |  |  |
| gym.set | Gym set | set | sets | count | exercise | set, sets, set, sets |  |  |
| habit.read | Reading | duration | min | sum | book | reading, reading |  |  |
| sport.basketball | Basketball | duration | min | sum |  | basketball, basketball | 90 |  |
| sport.boxing | Boxing | duration | min | sum |  | boxing, boxing | 210 |  |
| metric | kind | name | description | facets | tags | aliases |
| --- | --- | --- | --- | --- | --- | --- |
| gym.set | exercise | dumbbell bench press |  |  | chest, push | dumbbell press |
| gym.set | exercise | pull-up |  |  | back, pull |  |
| gym.set | exercise | cable pull vertical |  |  | back, pull |  |
{"status":"ok","entities":[{"metric":"habit.read","kind":"book","name":"thinking in systems","description":null,"facets":{},"tags":["nonfiction"],"aliases":[],"src":"relay","recorded_at":"2026-11-03T20:15:00.000Z"}]}
```

Metrics are sorted by id; the `aliases` column holds the aliases of the note and the learned ones.
Entities are sorted by metric, kind and name; an entity merged into another is not listed on its
own. Their aliases are every other name that resolves to them: declared and learned aliases, and
the names and aliases of the entities merged into them. Facets are printed as `name=value`.
`--json` prints `{"status":"ok","metrics":[{"metric","title","value_type","unit","agg","entity","aliases","tags","goal_week","goal_month","path"}]}`
or `{"status":"ok","entities":[{"metric","kind","name","description","facets","tags","aliases","src","recorded_at"}]}`
(the same fields as the `metrics` and `entities` views). `--metric` names a declared metric; an
unknown one exits 1.

### `exo import wetware <export.json> [--dry-run] [--no-sync] [--map "<name>=<metric id>"]…`

Imports a Wetware export (the JSON produced by the query in `scripts/wetware-export.sql`; see
[The Wetware export file](#the-wetware-export-file)) under writer `import-wetware`: it writes
`Metrics/events/<month of the run>/import-wetware.jsonl` and `Metrics/registry/import-wetware.jsonl`
with `src: "import-wetware"`, whatever `exo.writer` is (none is needed). Every event carries the
dedupe key `wetware:<table>:<id>` (`table` is `workout_entries`, `body_weight_entries` or
`diary_entries`), so a second run appends nothing.

| option | |
|---|---|
| `--dry-run` | print the report, write nothing. It still takes the clone's lock, so use a demo vault for examples |
| `--map "<name>=<metric id>"` | repeatable. Maps a timed exercise (matched by folded name) to a metric id; split at the last `=`. Needed when the name has no ASCII letters or matches more than one metric. It is an error to map a name that is not a timed exercise with entries in this export, or to give two metrics for one name |
| `--no-sync` | commit only |

| Wetware | Becomes |
|---|---|
| `exercises`, modality `reps` | `entity` records under `gym.set` (`entity_kind: exercise`) for EVERY such exercise, used or not; canonical name = `name_key` (else `name`), with tags. Skipped when an identical declaration already exists |
| `exercises`, modality `timed`, with entries | a metric: the exercise name resolved against metric ids, titles and aliases (`boxing` → `sport.boxing`). When nothing resolves, a new note `sport.<slug>` (duration, min, sum, alias = the name). A timed exercise without entries is skipped |
| reps entries | `gym.set` events: `attrs.exercise`, `set_index`, `reps`, and `kg`, `height_cm`, `distance_km` when not null; one `session` per date (an existing session of that date is reused) |
| timed entries | events of the mapped metric: `value` = `duration_min`, `attrs.distance_km` when present |
| `goals` of kind `maintain` / `total_duration_min` on a timed exercise | compared with the note's `goal_week`; a mismatch is reported, an existing note is never edited; a note created by the import gets the goal |
| other goals | listed in the report as not imported |
| `body_weight_entries` | `body.weight` events, `value` = `weight_kg` |
| `diary_entries` | `food.meal` events: `value` = `kcal`; `attrs`: `description`, `meal` (the label, when present), `quantity_g` (when present), `protein_g`, `fat_g`, `carbs_g`, `source_type` |

`set_index` is the position by id within (`entry_date`, exercise) over the whole export, not only
the rows imported by this run, so a partial re-import keeps the original numbering.

Time fields. Wetware pinned `entry_date` to the UTC day, so imported events carry `tz: "UTC"` and
`date` = `entry_date`, which keeps the invariant `date == localDate(ts, tz)` true for every row.
`ts` = `created_at` when its UTC date equals `entry_date`, otherwise 12:00 Europe/Kyiv on
`entry_date`. `recorded_at` = `created_at`. Body weights use their `recorded_at` for both.

Ids are minted in Wetware id order, so events that share a `ts` keep their original order. One
`capture` record describes the run (`text`: `import wetware <file name> (exported <time>): N workout
entries, N body weights, N diary entries`, `dedupe_key` `wetware:import:<exported_at>`) and every
imported event references it, so `exo undo <capture>` takes a whole import back (the entities and new
notes stay). A run that appends nothing writes no capture and no commit.

Input is validated before anything is written, and any problem exits 1 (code `invalid-import`; the
first 50 are listed, each naming the table and row id): a file that is not a Wetware export (`source`,
`exported_at` and the five arrays `exercises`, `workout_entries`, `goals`, `body_weight_entries`,
`diary_entries` are required); a malformed row; a duplicate row id; an entry that refers to an
unknown exercise; and a field that the mapping has no place for, that is `duration_min` on a reps
exercise, a missing `reps` on a reps entry, a missing `duration_min` on a timed entry, or `reps`,
`weight_kg` or `height_cm` on a timed entry. It also fails when `gym.set`, `body.weight` or
`food.meal` is needed and not declared in the vault, or when a timed exercise needs `--map`.

Outcome statuses (all exit 0): `dry_run`, `imported`, `nothing_to_import` (everything was already
imported). Text starts `Dry run: nothing written. Wetware export …`, `Imported N events, N entities,
N notes from … · capture <id>` or `Nothing to import from …`, then the sections `Events per metric`,
`Entities`, `Notes`, `Timed exercises`, `Goals`, `Skipped`, and for an import `Undo:` and the sync
line.

```sh example writes
exo --vault /tmp/exo-demo import wetware packages/cli/test/fixtures/wetware-export.json --dry-run
```

```text
Dry run: nothing written. Wetware export wetware-export.json (exported 2026-11-20T03:00:00Z)
Events per metric:
  metric            to import  already imported
  body.weight               2                 0
  food.meal                 3                 0
  gym.set                   8                 0
  sport.basketball          1                 0
  sport.boxing              1                 0
  sport.jump-rope           1                 0
  total                    16                 0
Entities (gym.set exercise): 2 to declare, 1 already declared
  + bench press [chest, push]
  + calf raise [legs]
Notes to create:
  + Metrics/sport.jump-rope.md (duration, min, sum, goal_week 100)
Timed exercises:
  boxing → sport.boxing (existing metric, 1 entry)
  basketball → sport.basketball (existing metric, 1 entry)
  Jump Rope → sport.jump-rope (new note, 1 entry)
Goals:
  #1 maintain total_duration_min on boxing = 210: matches sport.boxing goal_week 210
  #2 maintain total_duration_min on basketball = 120: MISMATCH, sport.basketball has goal_week 90, Wetware 120 (note not changed)
  #3 maintain total_duration_min on Jump Rope = 100: goal_week 100 on the new note sport.jump-rope
  #4 achieve max_weight_kg on Bench Press = 100: not imported (kind achieve / max_weight_kg is not a weekly minutes goal)
Skipped:
  exercise Plank Hold: timed exercise without entries
```

A real run, and a second run that finds everything imported:

```sh example writes
exo --vault /tmp/exo-demo --json import wetware packages/cli/test/fixtures/wetware-export.json --map "Jump Rope=sport.skipping" | cut -c1-20
exo --vault /tmp/exo-demo import wetware packages/cli/test/fixtures/wetware-export.json | head -1
```

```text normalized
{"status":"imported"
Nothing to import from wetware-export.json (exported 2026-11-20T03:00:00Z): everything is already imported.
```

`--json` prints one object with the keys `status`, `file`, `exported_at`, `rows` (rows per table),
`metrics` (`[{metric,to_import,already_imported}]`), `totals`, `entities` (`to_declare`,
`already_declared`), `notes`, `timed` (`how` is `resolved`, `mapped`, `created` or `mapped-created`),
`goals` (`outcome` is `matches`, `mismatch`, `set-on-new-note` or `not-imported`) and `skipped`; an
import adds `capture`, `undo` (the command), `paths`, `commit`, `sync` (the sync line) and
`sync_reason`.

### `exo panel <note-path>#<index|title> [--json] [--timeout <seconds>]`

Runs one dashboard panel the way the Obsidian plugin renders it and prints its rows, or the error the
panel would show. Agents run it on every panel before saving a note. Read-only: no lock, no writer id,
no writes. The plugin and this command both call `runPanel` in `@exoglia/core`, so for the same files
and the same day they give the same rows.

A panel is a fenced code block with the info string `exo` in any note. Its body is YAML:

````
```exo
type: bar                      # timeseries | bar | table | values | pie | heatmap
title: Boxing minutes per week # optional
range: 12w                     # optional, default 12w: Nd, Nw, Nm or Ny
goal: 210                      # optional: a number, or a note property such as goal_week
unit: min                      # optional, a display label
sql: |
  select week, sum(value) as minutes
  from events
  where metric = 'sport.boxing' and date between :from and :to
  group by week order by week
```
````

- `type` and `sql` are required; any other field name is an error (`unknown panel field "tittle"`).
  The SQL is one read query over the views of [`exo query`](#exo-query-sql---json---limit-n---timeout-seconds).
  Anything else fails with `only read queries are allowed: …`.
- Parameters are bound as values, never pasted into the SQL: `:today` (the local day, by the same rule
  as `exo status`), `:from` and `:to`, and `:<name>` for every property of the note whose name is a
  plain identifier (lists and mappings are bound as JSON text, booleans as 1 and 0). `:from` and `:to`
  come from the note's `from` and `to` properties (`YYYY-MM-DD`) when it has them, else from the
  panel's `range` ending today: `Nd` is today and the N-1 days before, `Nw` starts on the Monday N-1
  ISO weeks before the current one, `Nm` on the 1st of the month N-1 months back, `Ny` is 12×N
  months. A parameter that is not bound is an error that lists the available ones.
- Results map onto charts like this: the first column is the x axis or label and every other numeric
  column is a series. A column named `series` turns long rows into one series per distinct value.
  `values` shows the first row's numeric columns, with `<current> of <goal>, <n> remaining` when the
  panel has a goal. `heatmap` takes a column of dates and one numeric column. `pie` uses the first
  numeric column. `table` shows the rows as they are.
- At most 5,000 rows; a longer result is cut and says so. Malformed lines in the event files are
  skipped and named (on stderr here, as a notice on the panel in Obsidian). The stamp `data as of` is
  the newest `recorded_at` of any record read.
- The panel is chosen by its number in the note (1 = the first `exo` block) or by its title (exact,
  else ignoring case). A note with one panel needs no `#`. The note path is taken relative to the vault
  root, else to the current directory. `--timeout` and the output limit work as in `exo query`.

Text output: the title and type, a line with the bound dates, the goal and the data-as-of time, then
the rows as a markdown table (plus the goal progress for a `values` panel). An error exits 1 with
`exo: panel <n> ("<title>"): <message>` on stderr; argument and note errors (no such panel, no such
note) exit 1 like any usage error.

```sh example
exo --vault fixtures/vault panel "Metrics/dashboards/Sport.md#1"
exo --vault fixtures/vault panel "Metrics/dashboards/Sport.md#Top kg per exercise"
```

```text
Boxing and basketball per week (bar)
from 2026-10-19 to 2026-11-23, today 2026-11-23; data as of 2026-11-23T08:30:00.000Z
| week | boxing | basketball |
| --- | --- | --- |
| 2026-W44 | 60 | 90 |
| 2026-W45 | 90 | 0 |
| 2026-W46 | 165 | 60 |
| 2026-W47 | 180 | 45 |
| 2026-W48 | 90 | 0 |
Top kg per exercise (timeseries)
from 2026-09-07 to 2026-11-23, today 2026-11-23; data as of 2026-11-23T08:30:00.000Z
| week | series | top_kg |
| --- | --- | --- |
| 2026-W45 | dumbbell bench press | 68 |
| 2026-W45 | cable pull vertical | 50 |
| 2026-W47 | dumbbell bench press | 62.5 |
```

`fixtures/vault/Metrics/dashboards/November.md` sets `from` and `to` in its properties and holds two
broken panels. With `--json` the output is one object: `status`, `note`, `panel` (`index`, `line`,
`title`, `type`, `range`, `goal`, `unit`), `params` (`from`, `to`, `today`, `goal`), `columns`, `rows`
(objects, as in `exo query --json`), `truncated`, `data_as_of`, `notices` and `chart`, the structure
a chart adapter draws (`kind` is `series`, `table`, `values` or `heatmap`). An error is
`{"status":"error","code","message","note","panel","data_as_of","notices"}`.

```sh example
exo --vault fixtures/vault panel "Metrics/dashboards/November.md#2" 2>&1 # exit 1
exo --vault fixtures/vault --json panel "Metrics/dashboards/November.md#Syntax error" # exit 1
exo --vault fixtures/vault --json panel "Metrics/dashboards/Sport.md#3"
```

```text
exo: panel 2 ("Broken"): unknown panel type "bad-type"; use one of timeseries, bar, table, values, pie, heatmap
{"status":"error","code":"sql-error","message":"near \"as\": syntax error","note":"Metrics/dashboards/November.md","panel":{"index":3,"line":29,"title":"Syntax error"},"data_as_of":"2026-11-23T08:30:00.000Z","notices":[]}
{"status":"ok","note":"Metrics/dashboards/Sport.md","panel":{"index":3,"line":37,"title":"Boxing this week","type":"values","range":"12w","goal":210,"unit":"min"},"params":{"from":"2026-09-07","to":"2026-11-23","today":"2026-11-23","goal":210},"columns":["minutes"],"rows":[{"minutes":90}],"truncated":false,"data_as_of":"2026-11-23T08:30:00.000Z","notices":[],"chart":{"kind":"values","items":[{"label":"minutes","value":90}],"goal":{"target":210,"current":90,"remaining":120,"reached":false,"text":"90 of 210, 120 remaining"},"unit":"min"}}
```

### `exo panels fill [--dry-run] [--json]`

A one-off that adds the default panels to every metric note that has no `exo` block yet. A note with
any `exo` block, and a file under `Metrics/` that is not a valid metric note, is left alone, so a
second run changes nothing. The panels go under a `## Panels` heading before the note's closing
`---` / `**See also:**` footer (at the end when there is none); nothing else in the note changes. It
takes the clone lock while writing, needs no writer id and commits nothing: review the notes and
commit them yourself. `--dry-run` writes nothing. `exo confirm` and `exo import wetware` put the same
panels into every note they create. The panels use the note's own properties (`:metric`, `:entity`,
`goal: goal_week`), so they follow later edits to the note.

| value type | default panels |
|---|---|
| `duration`, `energy`, `number` | a 12-week bar of the metric's `agg` per week with the `goal_week` line; a values panel for the current week |
| `mass` | a 90-day line of the last value per day |
| `set` | sets per week (bar); when the metric has an `entity`: the estimated one-repetition maximum per entity per week, Epley `kg × (1 + reps / 30)`, the greatest over the sets of 1 to 12 reps that carry a weight, for the five entities with the most such sets (timeseries pivoted by the `entity` column); and the top reps per entity per week over the sets without a weight |
| `boolean`, `count` | a 26-week calendar heatmap; the current streak in days (values) |

```sh example
exo --vault fixtures/vault panels fill --dry-run
```

```text
Metrics/body.weight.md: would add 1 panel (Body weight, last 90 days)
Metrics/food.meal.md: would add 2 panels (Meal per week; Meal this week)
Metrics/gym.set.md: would add 3 panels (Sets per week; Estimated 1RM per exercise per week; Top reps per exercise per week, no weight)
Metrics/habit.read.md: would add 2 panels (Reading per week; Reading this week)
Metrics/sport.basketball.md: would add 2 panels (Basketball per week; Basketball this week)
Metrics/sport.boxing.md: would add 2 panels (Boxing per week; Boxing this week)
Dry run: 6 notes would change; nothing written.
```

```sh example writes
exo --vault /tmp/exo-demo panels fill
exo --vault /tmp/exo-demo panel "Metrics/body.weight.md"
```

```text
Metrics/body.weight.md: added 1 panel (Body weight, last 90 days)
Metrics/food.meal.md: added 2 panels (Meal per week; Meal this week)
Metrics/gym.set.md: added 3 panels (Sets per week; Estimated 1RM per exercise per week; Top reps per exercise per week, no weight)
Metrics/habit.read.md: added 2 panels (Reading per week; Reading this week)
Metrics/sport.basketball.md: added 2 panels (Basketball per week; Basketball this week)
Metrics/sport.boxing.md: added 2 panels (Boxing per week; Boxing this week)
6 notes changed; nothing committed.
Body weight, last 90 days (timeseries)
from 2026-08-26 to 2026-11-23, today 2026-11-23; data as of 2026-11-23T08:30:00.000Z
| date | kg |
| --- | --- |
| 2026-10-30 | 83.1 |
| 2026-11-06 | 82.8 |
| 2026-11-13 | 82.5 |
| 2026-11-20 | 82.2 |
| 2026-11-23 | 82 |
```

With `--json`: `{"status":"ok","dry_run":bool,"notes":[{"path","action","panels","reason"}]}`, where
`action` is `added`, `would-add`, `unchanged` or `skipped`.

## Plan

The plan is one cascade, kept in ordinary notes: the **vision** (values, circles, someday and
five-year goals), one **year note** per calendar year (the GPS goal, its priorities and personal
goals with dated strategies, the quarters with their commitments and the months with their rocks),
**projects** with their milestones, and **tasks** in the weekly note and in one inbox per project.
`exo plan`, `exo task` and `exo week` read and change it; core's `buildPlan` turns note texts and the
tracker log into one model, so the CLI and the Obsidian plugin show the same records. The user writes
every level above the week himself: the tool scaffolds periods and never fills them.

The examples read the sample plan vault `fixtures/vault-plan/` (synthetic, built by
`bun run scripts/make-plan-fixtures.ts`) on Monday 2026-11-23; writing examples use a copy made by
`bun run scripts/make-fixtures.ts --demo-plan /tmp/exo-plan-demo`, which is marked as a note editor.
The behavioural requirements are the specs of the vault's OpenSpec change `add-life-map`.

### Plan notes

A note takes part in the plan when its front matter carries `plan` with one of five values. The
folder a note lies in does not change what it is.

| `plan` | The note is | Properties |
|---|---|---|
| `root` | the vision, `Plan/Vision.md` | `circles` (list, display order, required), `values` (list, order of precedence), `tasks_heading` (default `Active Projects`) |
| `year` | the plan of one calendar year, `Plan/Years/<year>.md` | `year` (required) |
| `project` | the record of one project | `status` (`focus`, `active`, `maintain`, `someday`, `done`, `dropped`; required), `serves` (the year goal) or `circle`, optional `owner`, `due`, `outcome`, `tracker` (links to the project's tracker parts), `inbox` (default `INBOX.md` beside the note), `reviewed`, `aliases`, `title` |
| `trackers` | the tracker sources, `Plan/Trackers.md` (see [Trackers](#trackers-and-delegated-work)) | `sources`, `stalled_days` |
| `none` | not plan content: its checkboxes are never tasks and the inventory skips it | |

- Plan notes are searched everywhere except `Templates/`, `Assets/`, `Archive/`, `data/`, `raw/`,
  `openspec/`, `Metrics/` and hidden folders. A note that cannot be read (an iCloud file not
  downloaded to this machine) is skipped and named on stderr.
- **Method lines.** Every plan note, quarter and month section, inbox and weekly note starts with
  a link to the method note of its level, `Method: [[How to plan a week]]`. The tool writes it into
  everything it creates, and `exo plan check` warns where one is missing. The method notes live in
  the vault, in `Projects/Exoglia/Method/`.

### The vision

```markdown
---
plan: root
circles: [Job, Business, Finances, Physical health, Personal life, Key relationships, Spiritual life]
values: [Curiosity, Craft, Kindness, Health, Courage]
---
Method: [[How to set goals]]

## Someday
- [ ] Open a small bakery [circle:: Business]

## Five years
- [ ] Teach a course of my own at a university [circle:: Job] [due:: 2031-07-31]
```

Exactly one note is the vision; every plan command reads circles and values from it and from
nowhere else. The checkbox lines under `Someday` and `Five years` are the someday and five-year
goals; a checked one is achieved, a `[-]` one dropped.

### Year notes

```markdown
---
plan: year
year: 2026
---
Method: [[How to plan a year]]

## GPS
**Goal:** By Jul 2027 the thesis is defended and the first seminar taught

### P1 Finish the thesis [circle:: Job]
- [x] S1 First full draft [due:: 2026-09-30] [completion:: 2026-09-28]
- [ ] S2 Thesis to the department [due:: 2026-11-20]

## Personal
### Half marathon under two hours [circle:: Physical health] [due:: 2027-05-31]
- [ ] Run 10 km without stopping [due:: 2027-01-31]

## Q4 · Oct–Dec
Method: [[How to plan a quarter]]
**Focus:** thesis to the department, the seminar syllabus drafted
- [ ] P1 S2 and S3 land → [[#P1 Finish the thesis|P1]]

### December
Method: [[How to plan a month]]
- [ ] Professional: extended session → [[#P1 Finish the thesis|P1]]
- [ ] Personal: plant the tulips [circle:: Personal life]
```

- The `###` headings under `GPS` are the **priorities**, those under `Personal` the **personal
  goals**; together they are the year goals. A heading may carry `[circle:: …]`, `[due:: …]` and
  `[status:: achieved|dropped]`; its leading key (`P1`) is a name it can be referred to by. More
  than three priorities, or more than five strategies under one goal, is warned about.
- The checkbox lines under a year goal are its **strategies**, each dated with `due` and reached
  when checked.
- A `##` heading that starts with `Q1`…`Q4` is that calendar quarter; a `###` heading under it that
  starts with an English month name is that month (a month in the wrong quarter is an error).
  `**Focus:**` gives a period's focus. A quarter's checkbox lines outside its months are its
  **commitments**, a month's are its **rocks**.
- **What serves what.** A commitment or rock names the year goal it serves by a heading link
  (`[[#P1 Finish the thesis|P1]]`, `[[2026#P1 …]]`), a `[serves:: …]` field or its leading key
  (`P1 …`), or names a circle with `[circle:: …]`. One that names neither serves nothing and is
  warned about. A project names its year goal in `serves` (a heading link, a key or a title) and
  takes its circle from it; a `circle` that disagrees is an error. Heading links are compared the
  way Obsidian writes them, so renaming a heading in Obsidian keeps everything serving it.
- Two notes for one year are an error. A year runs January to December; a goal keeps its own date,
  so "by July 2027" shows in 2027.

### Projects, milestones and inboxes

```yaml
---
title: "Thesis"
type: project
plan: project
status: focus
serves: "[[2026#P1 Finish the thesis]]"
aliases: [Thesis work, Dissertation]
reviewed: 2026-10-20
---
Method: [[How to run a project]]
```

- A project needs no year goal when it names a circle; one in `focus` or `active` that serves no
  year goal is listed as serving nothing. More than three projects in `focus`, or a `focus` project
  without a year goal, is warned about. `owner` absent means the project is the user's; any owner
  makes it delegated.
- The checkbox lines under a project note's `Roadmap` heading are its **milestones**, dated with
  `due` and reached when checked. The next milestone is the open one with the earliest date; one
  without a date is listed after the dated ones and warned about.
- Each project keeps its not-yet-scheduled tasks in its **inbox**: `INBOX.md` beside the project
  note, or the note its `inbox` property names. Every task line in it belongs to the project,
  whatever headings it holds. Two projects whose inbox is the same note are an error. Tasks without
  a project go to `Plan/INBOX.md`, where headings and bold lines are labels as in the week.
- A record refers to another by wikilink or by the exact title or alias, without regard to letter
  case. A reference that matches nothing, or more than one record, is a problem and is never
  guessed. Two projects that share a title or alias are an error, and the name resolves to neither.

### Tasks in weekly notes and inboxes

Weekly notes are the notes of `Journal/Weeks/`, named `YYYY-Www.md` (or by an old-style date range,
`2025-04-14 to 2025-04-21.md`). The **active** note is the latest one whose week has started, or,
from Friday, the next week's note once it exists (`exo week new` makes it then); its task section, the heading named by the vision's `tasks_heading`, holds the week's tasks. Open tasks
are those of the active week and of the inboxes. Checkbox lines anywhere else (habits, the Sunday
review, daily notes) are not tasks, an unchecked line in an older weekly note is never an open
task, and callout lines (`> …`: the inbox embed, the delegated block) are never tasks.

```markdown
## Active Projects

### Job
**Thesis**
- [/] rewrite the introduction [scheduled:: 2026-11-23]
- [ ] idea: a glossary of terms #i
- [ ] print the forms #d
> [!note]- Inbox
> ![[Projects/Thesis/INBOX]]

### Inbox
- [ ] buy batteries [created:: 2026-11-20]
```

- **Labels.** Inside the section, a heading or a line that holds only bold text is a label, and a
  task belongs to the nearest label above it. A label resolves to a project by title or alias,
  otherwise to a circle by name. A label that resolves to neither falls back to the label above it;
  when none resolves the task is unsorted under the label as written. `exo plan check` warns about
  every such label in the active note. Tasks under `Inbox`, or under no label, are unsorted.
- **Statuses.** `[ ]` to do, `[/]` in progress, `[x]` done, `[-]` dropped, `[>]` carried into a
  later week (neither open, done nor dropped). A checkbox without text is ignored. Any other
  character reads as to do and is warned about.
- **Fields** use the Tasks plugin's form: `[created:: …]`, `[due:: …]`, `[scheduled:: …]`,
  `[completion:: …]`, `[cancelled:: …]`, `[owner:: …]`, `[ticket:: ORN-142]` (or
  `[ticket:: orion:ORN-142]`); `(key:: value)` is read too. A link to a ticket of a declared
  tracker also ties the task to that ticket. Everything else on the line is the task's text.
- **The day.** A task with `scheduled` is a task for that day. It stays in the weekly note; the
  daily note shows it through a Tasks query, whose controls tick and reschedule it in place.
- **Tags.** `#i`/`#inbox`, `#w`/`#week` and `#d`/`#day`, as separate words on a task line of the
  week or an inbox, ask the sweep to move the task (see `exo task sweep`). The same words elsewhere,
  inside a word or inside a field, are left alone.
- **Subtasks.** A checkbox line indented under a task is its subtask; it belongs to its parent's
  project and moves with it.
- **Age** runs from `created`; without it, from the Monday of the earliest week in the unbroken run
  of weekly notes, ending at the active one, that hold a line with the same text.
- **Done history.** A checked task in any weekly note or inbox counts as done on its `completion`
  date, or on the last day of its note's week when it has none.
- **Handles.** Listings print a handle per task (`@wf5c0x2`): a hash of the note, the line and its
  place among identical lines. It survives lines added above it and changes when the line changes,
  so a command given a handle from an old listing refuses instead of changing the wrong line.

### Blind spots

One function finds what is not moving, for a date: a strategy past its date; a strategy due within
14 days whose projects did nothing for two weeks; a year goal of this year with nothing planned
this quarter; a commitment or rock that serves nothing; a project in `focus` or `active` that serves
no year goal, or has no task this week and no ticket moving; a circle with no open goal and no
project in flight; this year, quarter or month without a note or section; a scheduled day that
passed with the task still open; a delegated ticket that is overdue, due soon or stalled. `exo plan
check` warns about the ones that are faults of the notes (past-due strategies, commitments that
serve nothing, missing periods); `exo plan check --json` lists them all, and the Sunday report and
the Map read the same list.

### How the tool edits notes

Commands that change notes (`plan new|adopt|set|milestone|period|ignore|retire|move`, `task`,
`week new`, the refresh) run only in a clone marked as a note editor,
`git config --local exo.editNotes true` (the Mac); elsewhere they write nothing and say that notes
are edited on the Mac. They take the lock of [Locking and sync](#locking-and-sync) and refuse in an
unsafe repository as every write does. Each reads its notes, computes the new text with core's pure
edit functions (which change or insert only the lines the action needs and keep every other byte,
line endings included), checks that the notes are still what it read, and replaces each by a
temporary file and a rename. When a note changed in between (Obsidian saved it), the edit is made
again on the new content, once. A move between two notes writes both or neither. **Note edits are
never committed**: they stay in the working tree like the user's own typing, for the next sync.

### `exo plan`

`exo plan` prints the outline from the vision through this year's goals to the projects serving
them. `goals` (every horizon), `projects`, `quarter`, `month`, `show`, `check`, `review` and `tasks`
list one kind of thing, each also as JSON with `--json`. Reading subcommands take no lock and write
nothing.

```sh example
exo --vault fixtures/vault-plan plan show P1
```

```text
goal P1 Finish the thesis (Plan/Years/2026.md:13)
  horizon: 2026 priority
  circle: Job
  status: open
  strategies:
    [x] S1 First full draft · 2026-09-30
    [ ] S2 Thesis to the department · 2026-11-20, 3 day(s) late
    [ ] S3 Extended session passed · 2026-12-25
  served by:
    2026-Q3 commitment [x] P1 S1 lands → [[#P1 Finish the thesis|P1]]
    2026-09 rock [x] Professional: the last chapter written → [[#P1 Finish the thesis|P1]]
    2026-Q4 commitment [ ] P1 S2 and S3 land → [[#P1 Finish the thesis|P1]]
    2026-11 rock [ ] Professional: pre-defense papers → [[#P1 Finish the thesis|P1]]
    2026-12 rock [ ] Professional: extended session → [[#P1 Finish the thesis|P1]]
  project Thesis · focus · next Extended session 2026-12-25 · 5 open this week · 2 in inbox
```

```sh example
exo --vault fixtures/vault-plan plan quarter
```

```text
2026-Q4 · Q4 · Oct–Dec (Plan/Years/2026.md:35)
Focus: thesis to the department, the seminar syllabus drafted
Commitments:
  [ ] P1 S2 and S3 land → [[#P1 Finish the thesis|P1]] · serves P1 Finish the thesis
  [ ] P2 syllabus first draft · serves P2 Teach one seminar
October: no section
November: 2 rock(s)
December: 3 rock(s)
```

`exo plan tasks` lists task lines with their handles, filtered by `--project`, `--circle`,
`--status`, `--older-than <days>` and `--place week|inbox|unsorted`; `--today` or `--day <date>`
lists the open tasks scheduled for that day and, apart, those whose scheduled day has passed.

```sh example
exo --vault fixtures/vault-plan plan tasks --project Thesis
exo --vault fixtures/vault-plan plan tasks --today
```

```text
| handle | status | task | project or circle | place | age | scheduled | due | owner | ticket |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| @wf5c0x2 | todo | Submit the grant application | Thesis | week | 9w |  |  |  |  |
| @ae0yy7s | started | rewrite the introduction | Thesis | week | 0d | 2026-11-23 |  |  |  |
| @vyfjzje | todo | send the draft to the supervisor | Thesis | week | 0d | 2026-11-20 |  |  |  |
| @xe8k98q | todo | idea: a glossary of terms | Thesis | week | 0d |  |  |  |  |
| @s4d65c0 | todo | print the forms | Thesis | week | 0d |  |  |  |  |
| @vq4cfav | todo | reread the methods chapter | Thesis | inbox | 7w |  |  |  |  |
| @2nhdpdq | todo | get the act signed by the department | Thesis | inbox | 3w |  |  |  |  |
| handle | status | task | project or circle | place | age | scheduled | due | owner | ticket |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| @ae0yy7s | started | rewrite the introduction | Thesis | week | 0d | 2026-11-23 |  |  |  |

Days that passed (1):
| handle | task | project or circle | scheduled | days |
| --- | --- | --- | --- | --- |
| @vyfjzje | send the draft to the supervisor | Thesis | 2026-11-20 | 3 |
```

`exo plan check` prints every problem and exits 1 when one is an error (an unusable or ambiguous
record), 0 when only warnings remain. Warnings: labels that resolve to nothing, milestones and
strategies without a date, past-due strategies, commitments and rocks that serve nothing, missing
periods and method lines, the focus rules, and notes outside the plan that still hold unchecked
task lines. `exo plan review` lists the projects due for review, never-reviewed first, then oldest:
`focus` and `active` 30 days after `reviewed`, `maintain` after 90, `someday` after 180.

```sh example
exo --vault fixtures/vault-plan plan check
exo --vault fixtures/vault-plan plan review
```

```text
warning: Journal/Weeks/2026-W48.md:57: label `Reading group` names no project and no circle; give a project the alias `Reading group` or rename the label
warning: Journal/Weeks/2026-W48.md:61: label `Ceramics club` names no project and no circle; give a project the alias `Ceramics club` or rename the label
warning: Projects/Thesis/Thesis.md:21: milestone `Print the bound copies` of Thesis has no due date
warning: Projects/Atlas/Atlas.md: project Atlas is in focus but serves no year goal
warning: Plan/Years/2026.md:15: strategy `S2 Thesis to the department` of P1 Finish the thesis is 3 day(s) past its date 2026-11-20
warning: Plan/Years/2026.md:50: rock `Tidy the shed` of 2026-12 names no year goal and no circle
warning: 3 note(s) and 11 unchecked task line(s) are outside the plan; exo plan inventory lists them
ok: 8 goal(s), 7 project(s), 26 task(s); 0 error(s), 7 warning(s)
| project | status | reviewed | days | every |
| --- | --- | --- | --- | --- |
| Budget | maintain | never |  | 90 |
| Pottery | someday | never |  | 180 |
| Thesis | focus | 2026-10-20 | 34 | 30 |
```

Records are created and changed through named properties. `exo plan new project "<title>"
key=value...` writes `Projects/<title>/<title>.md` (or `--path`) with its method line and an empty
`Roadmap`, and never overwrites a file; `exo plan adopt <note> --as root|year|project key=value...`
adds plan properties to a note's front matter (creating it when absent) and the method line at the
top of its body, and changes nothing else; `exo plan set <project | vision> key=value...` changes
properties and the note's `updated` date (`key=` removes one); `exo plan milestone add|done`
appends to or checks a line of the `Roadmap` section. Lists are comma-separated
(`aliases=Thesis work,Dissertation`). A change that would leave the record invalid (an unknown
circle, an impossible date) writes nothing. Year goals are not set through the tool: The user writes
them in the year note.

`exo plan period new <yyyy | yyyy-Qn | yyyy-mm>` scaffolds a year note, a quarter section or a
month section inside its quarter (the quarter, and the year note, created when missing), in
calendar order, each with its method line. It never overwrites a section and never writes
commitments or rocks.

```sh example writes
exo --vault /tmp/exo-plan-demo plan set Bakery status=active
exo --vault /tmp/exo-plan-demo plan milestone add Thesis "Defense rehearsal" --due 2027-02-15
exo --vault /tmp/exo-plan-demo plan period new 2027-01
exo --vault /tmp/exo-plan-demo plan set Thesis due=2027-02-30 # exit 1
exo --vault /tmp/exo-plan-demo plan period new 2026-12 # exit 1
```

```text
project Bakery: status=active.
Changed Projects/Bakery/Bakery.md; not committed (the next sync picks it up).
Milestone added to Thesis: Defense rehearsal on 2027-02-15.
Changed Projects/Thesis/Thesis.md; not committed (the next sync picks it up).
Added to Plan/Years/2027.md: 2027, Q1 · Jan–Mar, January.
Changed Plan/Years/2027.md; not committed (the next sync picks it up).
```

### `exo task`

`exo task add "<text>" [--project <p> | --circle <c>] [--inbox] [--day | --on <date>] [--due <date>] [--owner <name>]`
appends `- [ ] <text> [created:: <today>]` to the active weekly note after the last task under the
project's or circle's label (the label is created at the end of the section when missing), or under
`Inbox` when no target is named; `--inbox` appends to the project's inbox instead (created with its
method line when missing), or to `Plan/INBOX.md` without a project; `--day` adds
`[scheduled:: <today>]`, and `--on <date>` puts the task on another day of the active week, from
today to its Sunday. `exo task done|start|drop|reopen <handle | part of the text>` changes one
task's box and fields as the Tasks plugin does (`done` adds `completion`, `drop` adds `cancelled`,
`reopen` and `start` remove both). `exo task move <task> --inbox | --week` moves a task with its
subtasks between the week and its project's inbox (`Plan/INBOX.md` without a project), stamping
`created`; `exo task move <task> --project <p>` moves it, from the week or any inbox, to the end of
that project's inbox. A part of the text that matches several tasks changes nothing and lists them with their
handles.

```sh example writes
exo --vault /tmp/exo-plan-demo task add "write the introduction" --project Dissertation
exo --vault /tmp/exo-plan-demo task done "send"
exo --vault /tmp/exo-plan-demo task add "map zoom shortcuts" --project Garden --inbox
exo --vault /tmp/exo-plan-demo task move "buy batteries" --inbox
exo --vault /tmp/exo-plan-demo task done "buy" # exit 1
```

```text
Added to 2026-W48 under Thesis: write the introduction
Changed Journal/Weeks/2026-W48.md; not committed (the next sync picks it up).
Done: send the draft to the supervisor (Thesis)
Changed Journal/Weeks/2026-W48.md; not committed (the next sync picks it up).
Added to Projects/Garden/INBOX.md: map zoom shortcuts
Changed Projects/Garden/INBOX.md; not committed (the next sync picks it up).
Moved to Plan/INBOX.md: buy batteries
Changed Journal/Weeks/2026-W48.md, Plan/INBOX.md; not committed (the next sync picks it up).
```

`exo task sweep [--dry-run]` applies the tags on the task lines of the active week and the inboxes
and removes them: `#i` in the week moves the task to the end of its project's inbox (or
`Plan/INBOX.md`); `#w` in an inbox moves it under its project's label in the active week (the label
is created when missing); `#d` adds `[scheduled:: <today>]`, and in an inbox also moves the task
into the week. A moved task keeps its subtasks and fields and gains `created` with the date its age
runs from. A tag that cannot be applied stays on its line and is named: an inbox task tagged `#w`
while the current week has no note, a tag on a subtask, a line that asks for the inbox and the week
at once. "Today" is the date of the sweep, so a tag typed late on Sunday and swept after midnight
lands on Monday. The hourly refresh runs the sweep.

```sh example writes
exo --vault /tmp/exo-plan-demo task sweep
```

```text
#i idea: a glossary of terms → Projects/Thesis/INBOX.md
#d print the forms → Journal/Weeks/2026-W48.md
#w get the act signed by the department → Journal/Weeks/2026-W48.md
Changed Journal/Weeks/2026-W48.md, Projects/Thesis/INBOX.md; not committed (the next sync picks it up).
```

### `exo week new [--dry-run]`

Creates the weekly note that follows the active one (the current week's when weeks were skipped)
from `Templates/Weekly Note Template.md`, which it only reads, and starts it with its method line.
Its task section holds every open task of the active week under the labels it stood under, with
open subtasks and nested lines; done, dropped and carried lines and the delegated blocks stay
behind. A copied line without `created` gains the date its age runs from. Each `focus` or `active`
project without a task gets a heading, and under the first label of every project stands a folded
callout that embeds its inbox. In the active note the copied lines become `[>]`; nothing else
changes. An existing note is never overwritten, and the next week's note is made at most 3 days
before that week starts (from Friday), because carrying empties the week it carries from. From that
moment the new note is the active one: tasks added, moved, swept or traced by a ticket go into it,
while the ending week keeps its done lines, its review and its Sunday report.
`--dry-run` prints the note and writes nothing.

```sh example writes
EXO_NOW=2026-11-29T18:00:00.000Z exo --vault /tmp/exo-plan-demo week new
EXO_NOW=2026-11-29T18:00:00.000Z exo --vault /tmp/exo-plan-demo week new # exit 1
```

```text
Created Journal/Weeks/2026-W49.md: 14 task line(s) carried from Journal/Weeks/2026-W48.md and marked [>] there.
Inboxes embedded under: Thesis, Garden, Atlas, Choir.
Changed Journal/Weeks/2026-W49.md, Journal/Weeks/2026-W48.md; not committed (the next sync picks it up).
```

### Migration

`exo plan inventory` lists every note outside the plan's task places that holds unchecked task
lines, with their number; it leaves out weekly and daily notes, plan notes (`plan: none`
included), the inboxes and the excluded folders. The plan is **clean** when it is empty, and
`exo plan check` warns until then.

```sh example
exo --vault fixtures/vault-plan plan inventory
```

```text
| note | unchecked |
| --- | --- |
| Projects/INBOX.md | 6 |
| Projects/Garden/TASKS.md | 3 |
| Projects/Thesis/ROADMAP.md | 2 |
3 note(s), 11 unchecked line(s) outside the plan.
```

- `exo task import <note> --to inbox|week|roadmap [--project <p>] [--section <heading>]
  [--match <text>]... [--line <n>]... [--dated] [--dry-run]` moves unchecked task lines with their
  open subtasks out of a note: into a project's inbox (or `Plan/INBOX.md`), under a label of the
  active week, or into a project's `Roadmap` as milestones (`--dated` takes only lines with `due`).
  Both notes change or neither. From a past weekly note it copies instead, leaves the note as it
  is, and stamps each copy with the Monday of that week. `--drop` marks the selected lines `[-]`
  where they stand.
- `exo plan ignore <note>` marks a note `plan: none` and changes nothing else.
- `exo plan retire <note>` moves a note to `Archive/` under the same path and name and rewrites
  every wikilink that names it by path; links by name keep working. It refuses while the note
  holds unchecked task lines, when the target exists, or when the name would no longer find exactly
  one note. `exo plan move <note> --to <folder>` moves a note the same way (the method sources).
  Nothing is deleted.
- Every import, copy, drop, ignore, retirement and move adds an entry to `Plan/Migration.md`: the
  date, the source, the target, the number of lines, and the full text of every dropped line.

```sh example writes
EXO_NOW=2026-11-24T10:00:00.000Z exo --vault /tmp/exo-plan-demo task import Projects/Garden/TASKS.md --to inbox --project Garden
exo --vault /tmp/exo-plan-demo plan retire Projects/Thesis/ROADMAP.md # exit 1
```

```text
Moved 3 task line(s) from Projects/Garden/TASKS.md to Projects/Garden/INBOX.md.
Changed Projects/Garden/TASKS.md, Projects/Garden/INBOX.md, Plan/Migration.md; not committed (the next sync picks it up).
```

### Plan views

`exo query` and `exo panel` see the plan as read-only views; their data is loaded only when the SQL
names a `plan_` view, because reading the plan means reading every note. The `goals` view keeps
its meaning: the targets of metrics.

| View | Columns |
|---|---|
| `plan_circles` | `circle`, `position` |
| `plan_goals` | `goal`, `horizon` (`someday`, `five-year`, `year`), `kind` (`priority`, `personal`), `key`, `year`, `circle`, `status`, `due`, `completion`, `path`, `line`, `problems` |
| `plan_strategies` | `strategy`, `goal`, `goal_key`, `status`, `due`, `completion`, `path`, `line` |
| `plan_periods` | `period`, `kind` (`year`, `quarter`, `month`), `year`, `quarter`, `month`, `start`, `end`, `heading`, `focus`, `path`, `line` |
| `plan_commitments` | `commitment`, `kind` (`commitment`, `rock`), `period`, `status`, `serves`, `circle`, `path`, `line` |
| `plan_projects` | `project`, `path`, `circle`, `serves`, `status`, `owner`, `delegated`, `due`, `outcome`, `next_milestone`, `next_milestone_due`, `open_tasks`, `inbox_tasks`, `inbox`, `reviewed`, `aliases`, `tracker`, `problems` |
| `plan_milestones` | `project`, `milestone`, `status`, `due`, `completion`, `path`, `line` |
| `plan_tasks` | `handle`, `status`, `text`, `project`, `circle`, `label`, `place` (`week`, `inbox`, `history`), `week`, `created`, `due`, `scheduled`, `completion`, `cancelled`, `closed_on`, `owner`, `ticket`, `age_days`, `path`, `line`, `parent` |
| `plan_tickets` | `source`, `key`, `title`, `state`, `state_type`, `open`, `own`, `assignee`, `author`, `due`, `days_in_state`, `signals`, `project`, `part`, `watch`, `left`, `url`, `recorded_at` |
| `plan_pulls` | `source`, `recorded_at`, `seen`, `recorded`, `src` |
| `plan_writes` | `source`, `key`, `action`, `from_state`, `to_state`, `ok`, `reason`, `line`, `recorded_at`, `src` |

`plan_tasks` holds the active week, the inboxes, and the done and dropped lines of past weeks;
`week` is the ISO week a closed task was closed in. `plan_tickets` holds the latest snapshot of
every ticket in the tracker log.

```sh example
exo --vault fixtures/vault-plan query "select circle, count(*) as projects from plan_projects where status in ('focus', 'active') group by circle order by circle"
exo --vault fixtures/vault-plan query "select goal_key, strategy, due from plan_strategies where status = 'todo' and due < '2026-12-01'"
```

```text
| circle | projects |
| --- | --- |
| Job | 2 |
| Personal life | 2 |
| goal_key | strategy | due |
| --- | --- | --- |
| P1 | S2 Thesis to the department | 2026-11-20 |
```

### Trackers and delegated work

The user's tickets and the work he delegates come into the plan from Linear and Jira, and the family's
to-dos from a Notion database. The tool reads them into an append-only log, keeps the lines of his own tickets in step with their tickets in both
directions, shows his delegated tickets in the weekly note, and creates or changes tickets only on
his explicit request.

**The trackers note.** One note with `plan: trackers` declares the sources, their defaults for new
tickets, and where each person's tickets go:

```yaml
---
plan: trackers
stalled_days: 14
sources:
  - id: orion
    kind: linear
    workspace: orionhq        # linear.app/<workspace>/…
    team: ORN                    # the team of new tickets
    started_state: In Progress   # when a team has several states of one type
  - id: initech
    kind: jira
    site: https://initech.atlassian.net
    project: AI                  # the project and issue type of new tickets
    issue_type: Task
    started_state: In Progress
  - id: family
    kind: notion
    database: 0123456789abcdef0123456789abcdef   # the To-dos database (its id, dashes or not)
    me: Alex Morgan            # his name in that workspace
    circle: Key relationships    # the circle his to-dos serve
    properties: { status: Status, assignees: Assign, due: Due, key: ID }
people:                          # where a new ticket for each person goes
  - name: Andrew Nash
    source: orion
    team: AI
  - name: Leo Hart
    source: initech
    project: NWD
    issue_type: Task
---
```

A person's place wins over the source's defaults for tickets in that person's source. A ticket in
another team or project (Hart in LAB) is made only when the user names it, with `--in`. A person
whose to-dos go to a Notion source names only the source: a database has no teams or projects.

When two users of a source share a name (two Notion accounts of one person, say), `exo tracker
create` and `update --assignee` stop and list them with their ids. Pin the right one with `account`
under the person, the user id the error printed (dashes or not; never an e-mail address):

```yaml
  - name: Sam Rivera
    source: family
    account: 0a1b2c3d-4e5f-6789-abcd-ef0123456789
```

The pinned account is then used among the users called by the person's name; one that is none of
them stops the request with both ids named. Listings are unchanged: a holder is grouped by name.

A Jira project may require a component on every new ticket. Give it with `--component <name>`
(repeat it for several), or once under the person, for the tickets that go to their own project:

```yaml
  - name: Leo Hart
    source: initech
    project: NWD
    issue_type: Task
    component: AI & Automation   # or a list: [AI & Automation, Data]
```

Names are checked against the project's components before anything is sent (letter case does not
matter); a name the project lacks stops the request with the list. When Jira refuses a ticket
because a component is required and none was given, the error lists the project's components.
`--component` is for Jira sources only.

Every source may also set `stalled_days` (a number, or `none`) and `weekly_block` (`true` or
`false`). Linear and Jira default to the note's `stalled_days` and a weekly block; a `notion` source
defaults to `none` and `false`: family to-dos are never stalled and never listed in the weekly
note's delegated blocks, while overdue and due soon apply as for tickets.

A project links to its part of a tracker in `tracker`: a Linear project
(`https://linear.app/<ws>/project/<slug>-<id>`), a Jira epic or a single ticket
(`https://<site>/browse/TL-103`). A link into no declared source is warned about. A project may
also link a Notion source's database (`https://www.notion.so/<id>`, or the database's link with its
workspace, title and dashes): every to-do of that source then belongs to the project, as with a
whole Linear workspace, so a closer link of another project still wins. The user's new to-dos then go
to the project's inbox, and the others' are listed under the project.

**Credentials** come from the environment or from `~/.config/exo/credentials` (`KEY=value` lines):
`<SOURCE>_LINEAR_API_KEY` for a Linear source, `<SOURCE>_JIRA_API_KEY` and `<SOURCE>_JIRA_EMAIL`
for a Jira source, `<SOURCE>_NOTION_TOKEN` for a Notion source (the token of an internal
integration the database is shared with), where `<SOURCE>` is the source id in capitals
(`MERIDIAN_LINEAR_API_KEY`, `FAMILY_NOTION_TOKEN`). The
tool refuses the file when other users can read it or when it lies inside the vault or any git
repository, and never prints a credential. A source without credentials is skipped and named. The
Linear key needs write permission on issues; the Jira token acts with its owner's rights.

**What is watched.** A pull records the open tickets assigned to the authenticated user, the open
tickets that user watches that are assigned to someone else (Linear subscribers, Jira watchers),
and every ticket tied to a task line; then, for each ticket open in the log that was not returned,
it asks once by key and records why it left: `closed`, `unwatched` or `unreachable`. Nothing else
is recorded, whatever tracker part it lies in.

- *Linear*: GraphQL at `https://api.linear.app/graphql`; the issues query filters on the server by
  assignee (`isMe`) and by subscriber (`subscribers: { some: { isMe } }`), open states only. The
  time in a state comes from the issue's history.
- *Jira*: REST v3 with Basic auth (e-mail and API token). Searches use the enhanced endpoint
  `GET /rest/api/3/search/jql` with `nextPageToken` pagination (the old `/rest/api/3/search` is
  being removed), with the bounded queries `assignee = currentUser() AND statusCategory != Done` and
  `watcher = currentUser() AND assignee != currentUser() AND assignee IS NOT EMPTY AND
  statusCategory != Done`. A ticket's epic is its part (`parent` with hierarchy level 1). Transitions
  are read with `expand=transitions.fields`, which says whether a field is required, and sent as
  `{"transition": {"id": …}}`; a new ticket's description is sent as an Atlassian document. A 429
  answer carries `Retry-After`. (Read from Atlassian's OpenAPI description on 2026-11-30.)
- *Notion*: REST at `https://api.notion.com/v1`, `Notion-Version: 2022-06-28` (its database query
  endpoint; `2025-09-03` moves queries to data sources). Only the declared database is read. Its
  schema is checked once per run: the one title property, and the named status, people, date and
  ID (`unique_id`) properties; a missing or mistyped one fails the source and is named. Notion has
  no watching, so every open to-do is followed: the query filters out every status option of the
  group Complete and asks only for the five properties (`filter_properties`), page by page. A to-do
  is the user's (`assigned`) when he is among its assignees, alone or with others; otherwise the
  first assignee in alphabetical order holds it (`watched`), and one with no assignee is listed as
  unassigned. The key is the ID property's prefix and number (`FAM-12`): add an ID property with a
  prefix in Notion first, or the source fails and says so. Status groups give the type: To-do is
  `todo`, In progress `started`, Complete `done`. `me` is found by name among the workspace's
  users, or, when the integration may not read users (403), among the people named on the
  database's to-dos. The author is the creator's name when known; `state_since` is null, since
  Notion keeps no state history. Requests are spaced by 350 ms (Notion allows about three a
  second), and a 429 is sent again after its `Retry-After`, at most three times; a limit that
  persists fails the source. A due date with a time is the day in the vault's zone. (Checked
  against the real database on 2026-12-04: the property types, the 403 on users, names on people.)

**The tracker log** is `Plan/tracker/YYYY-MM/<writer>.jsonl`, under the file rules of the event
log: one file per writer per month, lines never changed or removed, ULID ids, instants in UTC.

| Record | Holds |
|---|---|
| `ticket` | a snapshot: `source`, `key`, `url`, `title`, `state` and `state_type`, `state_since`, `assignee` and `author` (`{id, name}`), `watched`, `due`, `part` (`{kind: project|epic, id, name}`), `created_at`, `started_at`, `closed_at`, `updated_at`, `watch` (`assigned`, `watched`, `task`), `left` |
| `write` | every write, refused write and failed write: `key`, `action` (`status`, `create`, `update`), `from`, `to`, `fields`, `line`, `ok`, `reason` |
| `sync` | the state a task line and its ticket were left in: `line_status`, `ticket_type`, `conflict` |
| `pull` | a source read in full: `seen`, `recorded`, `me` |

A snapshot is written when a ticket is first seen and when its title, state, assignee, due date,
part or watch changes; the latest one wins (by `recorded_at`, then id). No description, comment,
attachment or e-mail address is ever stored. `exo check`, the pre-commit hook and the commit rule
treat these files as they treat event files. **State types**: Linear's triage and backlog, and
Jira's statuses without a category, are `backlog`; unstarted and To Do are `todo`; started and In
Progress are `started`; completed and Done are `done`; canceled and duplicates are `cancelled`.
Only `done` and `cancelled` close a ticket. **Attention**, computed when data is read and never
stored: overdue, due within 7 days, and stalled (`started` with no change of state for
`stalled_days`, default 14). The time in a state runs from the tracker's own moment, from the
first snapshot that shows it, or, for a ticket first seen in it, from the tracker's last update.

**Own tickets become lines.** An open ticket assigned to the user that no task line carries, and
that never had one, gets one line, once, in the inbox of its project (`Plan/INBOX.md` without one):
`- [ ] retry queue [ticket:: ORN-142] [created:: …]` (with `orion:ORN-142` when another source
uses the same prefix). A line of no project (a Notion source that no project links) gets its
source's circle, so the Map can place it:
`- [ ] Book the dentist [ticket:: FAM-12] [circle:: Key relationships] [created:: …]`. Never in
the week: he picks it with `#w`.

**Status sync.** For each task line tied to a ticket, the last `sync` record says what the line
and the ticket were left in. Only the line changed, on his own ticket: a done line moves the ticket
to its done state, a started line to its started state; a dropped line is not sent. Only the
ticket changed: the line follows (done, dropped for cancelled, started, open again). Both changed:
the tracker wins and the conflict is recorded. The target state is the team's one state of that
type (Linear), the one transition into that category (Jira) or the one status option of the group
Complete or In progress (Notion); several, or a transition with a
required field, sends nothing and records why, unless `done_state` / `started_state` names the one
to use. A line whose ticket is assigned to someone else is never sent; ticked while its ticket is
open, it is named in the Sunday report. When a ticket is reassigned, its line gains or loses
`[owner:: …]`. One run sends at most 10 writes: more sends none and names them.

**The delegated block.** Under each project label of the active week that has open delegated
tickets without a task line, the refresh keeps one folded callout the tool owns, and one at the end
of the task section for tickets of no project:

```markdown
> [!exo-delegated]- Delegated (2) · initech · 14:00
> - TL-171 · Indexes · Olena Koval · In Progress · 10d
> - TL-172 · Docs · Olena Koval · To Do · 10d
```

The title gives the time of the data. Only these blocks are rewritten, empty ones are removed, and
anything typed into them is lost. A ticket with a task line is shown by its line, never twice.

**People.** A ticket's owner is its assignee, by source and tracker id, shown by full name. A name
written in `owner` joins an assignee when it equals the assignee's name, or is the title or an
alias of a person note (`type: person`) that carries that name; otherwise it is shown as written.

`exo tracker pull [--source <id>] [--dry-run]` reads the sources, appends what changed (one append
per source) and commits the tracker log only; a source that fails leaves no line and makes the
command exit 2, naming it. `exo tracker ingest --source <id>` records a JSON list of tickets in the
ticket form (an agent fetched them through a connector) as a pull; one invalid ticket rejects the
list. `exo tracker status` says when each source was last read in full, flags it stale after 24
hours, and whether its credentials are set. `exo plan delegated [--by person|project|state]
[--attention]` lists open delegated tickets and tasks, attention items first, with the age of each
source.

```sh example
EXO_CREDENTIALS=/nonexistent exo --vault fixtures/vault-plan tracker status
exo --vault fixtures/vault-plan plan delegated --attention --by project
```

```text
acme (linear): read 0 h ago; credentials missing ACME_LINEAR_API_KEY; 2 own and 2 delegated open ticket(s), 2 need attention
globex (jira): read 48 h ago, stale; credentials missing GLOBEX_JIRA_API_KEY, GLOBEX_JIRA_EMAIL; 0 own and 1 delegated open ticket(s), 1 need attention
home (notion): read 49 h ago, stale; credentials missing HOME_NOTION_TOKEN; 0 own and 3 delegated open ticket(s), 1 need attention
Tracker data: acme read 0 h ago, globex read 48 h ago (STALE), home read 49 h ago (STALE).

Atlas (2)
| key | title | person | state | days | due | attention |
| --- | --- | --- | --- | --- | --- | --- |
| ATL-20 | Pricing page copy | Mira Stone | Todo | 3 | 2026-11-27 | due-soon |
| ATL-15 | Flaky end-to-end suite | Mira Stone | In Review | 22 |  | stalled |

no project (2)
| key | title | person | state | days | due | attention |
| --- | --- | --- | --- | --- | --- | --- |
| GBX-7 | Seminar room booking | Ivan Petrenko | In Progress | 13 | 2026-08-28 | overdue |
| FAM-5 | Order the birthday cake | Sam Rivera | Not started | 34 | 2026-11-24 | due-soon |
```

FAM-3, Sam's to-do of the Notion source `home`, has stood in progress for 34 days and is not
listed: family to-dos are never stalled.

**Tickets on request.** `exo tracker create --title "<title>" --assignee <name> [--source <id>]
[--in <team or project>] [--project <p>] [--description-file <file>] [--due <date>] [--inbox]
[--dry-run]` creates one ticket and adds a trace line under the project's label in the active week
(`--inbox`: in its inbox):
`- [ ] Retry queue [ticket:: ORN-150] [owner:: Andrew Nash] [due:: 2026-12-04] [created:: …]`.
The ticket goes to the assignee's place in the trackers note (found by full, first or last name),
else to `--source` and its defaults; `--in` names another Linear team or Jira project for this one
ticket, and the ticket lands in the tracker part of `--project` when that project links one. A
person with no place and no `--source` is refused. `exo tracker update <KEY> [--title …] [--assignee …] [--due …] [--description-file …]` changes one
ticket. The assignee is resolved among the tracker's users by full name, display name or first
name; a name that matches no one or several refuses, with the candidates. Both record the write
(field names only, never the description). Agents run them only after the user said yes to the draft.

In a Notion source a new to-do has a title, an assignee, and optionally a due date and a
description (sent as paragraphs of the page); `--in` and `--project` are refused. Its write and its
snapshot are recorded at once. One for the user gets its line in the same run: in the inbox of the
project that links the database, or in `Plan/INBOX.md` with the source's circle when none does; one for anyone else changes no note and shows in the Delegated
view under its holder. A name that matches nobody lists the people of the workspace. `update`
changes the title, the assignee and the due date; a description update is refused, since it would
replace the page's contents.

### The hourly refresh

`exo plan refresh [--dry-run] [--max-writes <n>]` runs, in this order: pull every source; send the
status writes ticked lines ask for (at most 10; `--max-writes` lets more through once); bring lines
in line with their tickets; add lines for new own tickets; the sweep; rewrite the delegated blocks
of the active week; rewrite the Home links. A failing step is named (exit 2) and the steps that do
not depend on it go on: with a tracker down, the other source, the sweep and the Home links still
run. Only tracker log lines are committed. A run with nothing to do writes no note and appends no
line: a pull that found no change records its pull line only when the last one is older than 12
hours.

**Home links.** `Home.md` holds, between `<!-- exo:plan-links -->` and `<!-- /exo:plan-links -->`,
links to this year's note, its current quarter and its current month
(`- Year: [[2027]]`, `- Quarter: [[2027#Q1 · Jan–Mar]]`, `- Month: [[2027#January]]`); a period
without a section says so and names `exo plan period new`. Nothing outside the markers changes.

### The Sunday report

At 22:00 every Sunday an agent reads the week's facts and the user's answers to the review questions
and writes at most six lines into the ending week's note. The report's week is the one of the
latest Sunday on or before today, so a run that starts on Monday after sleep reports the week that
ended. `exo week report --facts [--week <yyyy-Www>]` returns: tasks done, open and carried; the
Focus line and whether it was done; scheduled days that passed undone; tasks carried four weeks or
more; the blind spots; delegated attention items; tracker conflicts and refused writes of the week;
delegated lines ticked while their ticket is open; and the answers under the review section's bold
questions (`review.done` is false when all are empty). `exo week report --write [--text …]` (or the
text on stdin) adds `## Accountability · Www` with the lines at the end of that week's note; more
than six non-empty lines writes nothing, and a second report for the week writes nothing unless
`--replace` is given.

```sh example
EXO_NOW=2026-11-29T20:00:00.000Z exo --vault fixtures/vault-plan --json week report --facts | grep -o '"tasks":{[^}]*}'
```

```text
"tasks":{"done":1,"open":14,"carried":0,"dropped":0,"total":15}
```

### The schedule

`exo schedule install` writes two LaunchAgent definitions for the current user and loads them with
`launchctl bootstrap`: `exo.plan.refresh` runs `exo plan refresh` every hour, and `exo.plan.report`
runs Claude Code headless (`claude -p`) in the vault on Sunday at 22:00, with the plan skill's
report conversation and an allowlist of `exo week report --facts` and `--write` only. launchd runs
the report on wake when the Mac slept through Sunday 22:00. Each run appends its output and a line
`exo-schedule: exit <code> at <instant>` to `~/Library/Logs/exo/<job>.log`, outside the vault.
`exo schedule status` says whether each job is loaded, when it last ran, with what result, and its
next run; `exo schedule remove` unloads and deletes both; `--dry-run` prints the definitions. The
commands run only on the note-editing clone (the Mac); the definitions are never edited by hand.

## Locking and sync

One lock per clone, shared with the vault's `sync.sh` (which is the reference implementation of
this protocol in bash; keep the two identical). `log` (also with `--dry-run`), `confirm`, `undo`,
`fix` and `import` (also with `--dry-run`) take it, and so do the plan commands that edit notes;
`query`, `status`, `check`, `metrics`, `entities` and the reading plan commands do not.

- Directory `<git-dir>/exo.lock.d` (`git rev-parse --absolute-git-dir`; on the Mac the git dir is
  outside the working tree), created with a plain atomic `mkdir`. Right after, the owner writes
  `<lock>/owner` with one line: `<pid> <epoch-seconds-when-acquired> <name>` (`exo` or `sync.sh`).
- Release: remove `owner`, then `rmdir`; only by the owner (the owner line must still be its own).
- A lock is stale only when its age is at least `EXO_LOCK_STALE_SECONDS` (600) AND its owner pid is
  not running (`kill -0`). An owner pid equal to the waiter's own pid counts as not running
  (recycled pid). With no readable owner file the owner counts as not running and the age is the
  lock directory's mtime, with a floor of 60 s so a lock is never broken between its `mkdir` and its
  owner write.
- Breaking a stale lock: rename it to `<lock>.stale.<pid>` (atomic; if that fails, retry
  acquiring), re-read the owner line; if it is not the stale owner seen before, rename it back
  (only when `<lock>` does not exist) and retry; otherwise delete it and retry acquiring.
- `exo` waits up to `EXO_LOCK_TIMEOUT` seconds (default 60, polling every 100 to 250 ms), then
  exits 2 (`lock-timeout`) naming the holder. `sync.sh` waits up to 300 s and exits 75.

Under the lock a write does, in order: write new metric notes; repair a missing final newline;
append the whole batch to the registry file and to the event file, each with ONE `O_APPEND` write;
`git add` + `git commit --only -m "metrics: …" -- <its files>` (so the user's staged work is never
swept in; a pre-commit hook runs here); then, unless sync is off, `git fetch <remote>`; `git rebase`
onto the upstream when the tracked tree is clean, else `git merge --no-edit`; `git push <remote>
HEAD:<upstream branch>`. A push that is rejected because the remote moved is followed by a fetch,
integrate and push again, up to three retries (four pushes in all). Fetch and push time out after
`EXO_GIT_TIMEOUT` seconds (default 30; a timeout is reported as `offline`). Never `--autostash`,
never `stash`, never a force push. On a conflict it aborts the rebase or merge, keeps its commit
local and reports.

One case needs plumbing. `git merge` refuses every real merge while the index holds staged changes,
even for unrelated paths. When that happens exo merges without touching the user's index or files:
`git merge-tree --write-tree` computes the result (a conflict changes nothing), `git commit-tree`
records the merge commit, `git read-tree -m -u` moves index and work tree with checkout semantics
(local edits to paths the merge does not touch are kept; overlapping ones make it refuse before
changing anything), and `git update-ref` moves the branch. This needs git 2.38 or later; on an
older git the commit stays local (`integrate-failed`).

The outcome is one line, `Synced.`, `Nothing to commit.` or `Stored locally; push pending
(<reason>).`; in JSON, `sync.reason` is `null` for `Synced.`. The reason is one of:

| reason | meaning |
|---|---|
| `no-sync` | `--no-sync` or `EXO_NO_SYNC=1` (exactly `1`): committed only |
| `no-upstream` | the branch has no upstream (or tracks a local branch, or HEAD is detached): committed only |
| `offline` | fetch or push failed or timed out |
| `conflict` | the rebase or merge conflicted; aborted, the commit stays local, the conflicted paths are named |
| `dirty-overlap` | uncommitted local edits overlap the incoming changes; the integration was not started |
| `push-rejected` | the push was refused and the remote did not move, or it kept moving for more than three retries |
| `commit-rejected` | `git add` or `git commit` failed (the pre-commit hook, or `index.lock` held past `EXO_INDEX_LOCK_TIMEOUT`); exo's paths are unstaged again, the files stay on disk, and stderr carries a warning (see "Commits") |
| `operation-in-progress` | a rebase, merge, cherry-pick or revert was already under way, or the index has unmerged entries; nothing was committed |
| `integrate-failed` | the rebase or merge failed for another reason, or `git merge-tree` is unavailable; aborted, the commit stays local |
| `nothing-to-commit` | the files had no changes (printed as `Nothing to commit.`) |

## When something goes wrong

Only what the tool cannot recover by itself. Nothing below loses data.

**`Stored locally; push pending (commit-rejected)`.** The records are in the file but not committed.
Read the warning on stderr, which carries git's and the hook's own words. The usual cause is that the
pre-commit hook found a bad line among the uncommitted lines of the log file this write appends to,
for example a half-written line after a crash. (A bad uncommitted line in any other log file does not
reject the commit; exo leaves that file alone and warns, see "Commits".) Such a line was never committed, so removing it by hand does not break the
append-only rule: delete exactly the lines `exo check` reports in the UNCOMMITTED part of the file
(compare with `git diff`), run `exo check`, and the next exo write commits everything. Never edit or
remove a line that is already committed. When the message is `index.lock`, another git process holds
the index; wait for it, or remove `.git/index.lock` if no git is running.

**`older-problems` warnings** (from `check --staged`) are problems in the committed part of a file.
They do not block commits and `exo check` lists them. They cannot be edited away; a wrong event is
superseded or deleted with `exo fix` and `exo undo`.

**`Stored locally; push pending (<reason>)`.** The commit is safe on this clone; the next exo write or
the scheduled sync retries.

| reason | what clears it |
|---|---|
| `offline` | restore the network (or the remote); nothing else |
| `push-rejected` | the remote refused the push or kept moving; run `git pull --rebase` and `git push` by hand, or wait for the next sync. A remote hook's message is in the detail |
| `conflict` | the same lines changed on two clones, which the per-writer files should prevent: look for a hand-edited file. Resolve with `git pull --rebase`, fix the conflicted files, `git rebase --continue`, push |
| `dirty-overlap` | uncommitted local edits overlap the incoming change: commit or stash those files, then pull |

**A refused write** exits 2 and writes nothing:

| code | do |
|---|---|
| `detached-head` | `git switch <branch>` |
| `operation-in-progress` | finish or abort the rebase, merge, cherry-pick or revert (the message gives the command) |
| `unmerged-index` | resolve the files and `git add` them, or `git restore --staged` them |
| `vault-not-toplevel` | run exo from the repository's top level, or pass `--vault <top level>` |
| `not-a-vault` | the path has no `Metrics/` folder: check `--vault`, or `mkdir Metrics` for a new vault |

**A lock timeout** (exit 2, `lock-timeout`, "held by pid … since …") means another exo or `sync.sh` is
working; run the command again. A lock is broken automatically only when it is at least
`EXO_LOCK_STALE_SECONDS` (600) old and its owner process is gone; do not delete `exo.lock.d` by hand
while that process is alive.

## The vault's sync script

`test/sync-sh/sync.sh` is the tested copy of the vault's `sync.sh`: the vault's copy is this file.
It is the scheduled (hourly) sync for an unattended clone. It finds its repository from its own
location, takes the shared lock, refuses to touch a clone with a rebase, merge or cherry-pick in
progress, an unmerged index or a detached HEAD, stages everything (`git add -A`), takes iCloud
artefacts (conflict copies such as `mac 2.md`, `.<name>.icloud` placeholders, deletions of evicted
files) back out of the index and reports each, commits the rest with the message `update`, pulls with
an explicit `git pull --rebase --no-autostash`, aborts the rebase and reports on a conflict, pushes,
and after a rejected push pulls again and retries once. A lock owned by another user's live process
counts as held (`kill -0` fails for it, so `ps` is asked too). Network waits are bounded: ssh gets
fail-fast options (`BatchMode`, `ConnectTimeout`, `ServerAlive*`) unless the user configured an ssh
command, and pull and push give up when an http(s) transfer stays below 1000 B/s for 30 s
(`http.lowSpeedLimit`, `http.lowSpeedTime`), so a stalled connection cannot hold the shared lock
forever. Its output (all of it, git's included) is
buffered and printed once at the end, so a log redirected into the work tree cannot dirty it; point
the cron entry's output outside the repository.

| line | meaning | exit |
|---|---|---|
| `sync: ok <time> (<notes>)` | success; notes say whether it committed, refused iCloud paths or retried the push | 0 |
| `sync: REFUSED iCloud copy: <path>` | one per new iCloud artefact left out of the commit; the run continues | |
| `sync: CONFLICT in N file(s): …` | rebase conflict, aborted, local commits kept | 1 |
| `sync: FAILED <stage>: <reason>` | any other failure (`locate`, `preflight`, `stage`, `commit`, `pull`, `push`) | 1 |
| `sync: LOCKED by pid <pid> (<name>) since <time>` | the lock was not free within `EXO_LOCK_TIMEOUT` (default 300 s) | 75 |

The harness runs a script against a throwaway bare remote and clones, prints `PASS` or `FAIL` for
each check and a `TOTAL:` line, and exits non-zero if any check fails (2 for a missing argument):

```sh
bun run test:sync                                           # the copy in this repository
bash test/sync-sh/test-sync.sh ~/knowledge_base/sync.sh    # any other copy
```

It takes about a minute (245 checks at the time of writing) and keeps its scratch clones under
`test/sync-sh/runs/` (git-ignored). When the two copies differ, the one under `test/sync-sh/` is the
reference.

## The Wetware export file

`exo import wetware` reads a JSON file produced by the query in `scripts/wetware-export.sql`. Run it
against the Wetware database with a read-only role and a read-only transaction, and save its single
result row (one JSON object) as the file. The query is scoped to one user, the one with the most
workout entries; check that this is the person whose history you mean before importing. Take the
connection details from the Wetware deployment; they are not kept in this repository. The file has
a `user_hash` field (the first 8 characters of an md5 of the user id) and no credentials. The
synthetic export `packages/cli/test/fixtures/wetware-export.json` shows the shape.

## Environment

| setting | meaning |
|---|---|
| `git config --local exo.writer` | writer id of this clone; required for every write except `import wetware` |
| `git config --local exo.tz` | default IANA zone for this clone (optional); otherwise the system zone |
| `EXO_NOW` | ISO-8601 instant with `Z` or an offset used instead of the clock (tests and examples); anything else exits 2 |
| `EXO_NO_SYNC=1` | commit but do not fetch, integrate or push |
| `EXO_LOCK_TIMEOUT` | seconds to wait for the lock (default 60; `sync.sh`: 300) |
| `EXO_LOCK_STALE_SECONDS` | stale age threshold (default 600) |
| `EXO_GIT_TIMEOUT` | seconds before a fetch or push is given up (default 30) |
| `EXO_INDEX_LOCK_TIMEOUT` | seconds to wait for another git process's `index.lock` before a commit fails (default 10) |
| `EXO_QUERY_TIMEOUT` | default of `exo query --timeout`, in seconds (default 10) |
| `EXO_QUERY_MAX_BYTES` | output limit of `exo query` (default 10,000,000) |
| `EXO_BIN` | for the pre-commit hook: the script to run instead of `Metrics/tools/exo.js` |
| `EXO_VAULT` | default for `bun run release --vault` |

<br>

<div align="center">
  <img src="design/logo/svg/exoglia-app-icon-on-dark.svg" alt="" width="48"><br>
  <sub>The mind decides. The exoglia keeps it there.</sub>
</div>
