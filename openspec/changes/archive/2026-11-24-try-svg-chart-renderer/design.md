# Design

## Context

See `proposal.md` for why. What exists once `add-metrics-dashboards` is implemented:

1. `packages/core` turns a panel block and the event files into a mapped chart structure (`runPanel`): x values, series, goal, unit.
2. `packages/plugin` renders the panel shell (title, body of fixed height, one footer line, four states) and passes drawn types to a renderer through one interface. ECharts implements it for `timeseries`, `bar` and `pie`.
3. The visual and interaction rules in that change's design, decision 10, bind every renderer.
4. A test vault with synthetic data is built into `dist/exo-test-vault/`.

Facts from [[Projects/Exoglia/Dashboard UI research]] that shape this:

1. SVG written by hand can use `var(--text-muted)` and similar directly in `fill`, `stroke` and CSS, so the browser restyles it on a theme switch.
2. ECharts needs concrete colours and a repaint on theme change, and measures text with concrete font names.
3. Data per panel is small: about 12 bars, 90 points, at most five series.
4. Hallmark's data-visualisation rules prefer inline SVG written for the data over a chart library.

## Goals / Non-Goals

**Goals:**

1. A fair comparison: same data, same rules, same panel shell, only the drawing differs.
2. An SVG renderer good enough to ship if it wins, not a sketch.
3. A decision the user makes by looking at both on the Mac and the iPhone.

**Non-Goals:**

1. New panel types, zooming, panning or animation.
2. A general charting library. The renderer draws exactly the three types and nothing configurable beyond the panel options that already exist.
3. Changing `values`, `table` or `heatmap`, which are already hand-written.

## Decisions

### 1. One module, no dependencies

The SVG renderer is one module in `packages/plugin` that builds SVG elements with the DOM API. It adds no dependency. Scales, tick selection and arc paths are small pure functions with unit tests.

Alternatives considered:

1. **Observable Plot.** It accepts CSS variables as colours and would save writing scales, but it adds about 70 KB plus d3 parts, is pre-1.0, and has no touch scrubbing of the kind rule 25 needs. It would be a third option to compare, not a simpler version of this one.
2. **D3 scales only.** Useful, but the scales needed here (linear, band, a few date ticks) are under a hundred lines.

### 2. Styling through classes and CSS variables

Marks and labels carry classes (`exo-bar`, `exo-bar--met`, `exo-bar--current`, `exo-line`, `exo-grid`, `exo-tick`, and so on). `styles.css` maps them to the tokens that the plugin already declares from Obsidian's variables. Series colours come from the same resolution chain as the ECharts renderer, written as nested `var()` fallbacks, so no JavaScript reads a colour.

The one thing that still needs JavaScript on a theme change is nothing: geometry does not depend on colours. A font change can alter label widths, so label layout is recomputed on `css-change`, without re-running the query.

### 3. Geometry

1. **Y scale.** Linear from zero for bars; for lines, from zero unless the panel says otherwise. Ticks come from a "nice numbers" function that returns at most five round values.
2. **X scale.** Band scale for bars, point scale for time series over the returned x values. Date-like x values (days, ISO weeks, months) are formatted for display: a week shows its Monday as "Nov 17". At most six x labels, thinned evenly, never rotated.
3. **Bars.** Width capped at 24 px, 2 px rounding at the data end only. The current, incomplete period is lighter. With a goal, bars at or above it take the accent.
4. **Lines.** 2 px stroke, a gap where a period has no data, an end label per series where it fits and a legend otherwise.
5. **Pie.** At most five slices, the rest merged into "Other", drawn as a ring of arcs with direct labels. A stacked horizontal bar is the fallback when the panel is too narrow for labels.
6. **Sizing.** The SVG uses the panel's measured width and the fixed height for its type. A resize recomputes geometry.

### 4. Reading values

One transparent rectangle over the plot receives pointer events, with `touch-action: pan-y`. A horizontal move selects the nearest x value, draws a thin guide line and highlights the marks, and writes the readout to the footer line through the interface's "selected value" hook. A pointer leaving, or a tap outside, clears it. Keyboard focus on the chart allows the arrow keys to move the selection.

### 5. Choosing the renderer

1. The core block parser accepts an optional `renderer` field and passes it through unchanged; it does not validate the name, because the set of renderers belongs to the plugin.
2. The plugin has a registry of renderers per panel type and a setting, "Chart renderer", with the values `echarts` and `svg`.
3. A panel's `renderer` overrides the setting. An unknown name is an error in that panel.
4. `exo panel` ignores the field: rows do not depend on the renderer.

### 6. The comparison

The build adds `Renderer comparison.md` to the test vault. For each of: a 12-week bar with a goal, a two-series bar, a 90-day line, a five-series line pivoted by exercise, and a pie, it holds the same block twice, once per renderer. The user looks at it in light and dark mode on the Mac and on the iPhone and fills in a short checklist:

| Criterion | How it is judged |
|---|---|
| Follows decision 10 | Rule by rule, per renderer |
| Theme switch | Any stale colour or flash |
| Touch | Scrubbing works, scrolling is not captured, nothing sticks |
| Text | Sharp, in the theme's font, no clipped or overlapping labels |
| Narrow panel | Readable at phone width and inside a callout |
| Size | `main.js` with ECharts only, SVG only, and both |
| Code owned | Lines of renderer code and tests for each |

The numbers for the last two rows are produced by the build; the rest is the user's judgement.

### 7. After the decision

1. **Switch to SVG:** the default becomes `svg`, ECharts and its renderer are removed, and the `renderer` option and setting are removed with them, since one renderer remains. The spec requirements "Selectable chart renderer" and "Renderers show the same data" are dropped from this change's delta before archive.
2. **Keep ECharts:** the SVG renderer, the setting and the option are removed. The change is archived with `skip_specs`, as nothing observable remains.
3. **Keep both:** everything stays, and `Metrics/AGENTS.md` and the skill document the `renderer` option.

The decision and its evidence are written into this file under a "Result" heading.

## Risks / Trade-offs

1. [The SVG renderer takes more work than expected to match ECharts on label layout] → The comparison shows it honestly; "keep ECharts" is a valid outcome and costs only the removal.
2. [Hand-written code has bugs ECharts fixed years ago: odd values, empty series, one data point, negative numbers] → Unit tests cover those cases explicitly, and the fixture note includes them.
3. [`var()` in SVG presentation attributes behaves differently between Chromium and WebKit] → Colours are applied through CSS classes, not attributes, which both engines handle the same way.
4. [Two renderers drift apart] → Both read the same mapped chart structure, and a test compares the values each one draws for the fixture panels.
5. [Keeping both doubles the maintenance] → The design treats "keep both" as the least likely outcome and makes the other two cheap.

## Open Questions

1. Whether pie stays as a ring or becomes a stacked bar by default. The comparison note shows both.

## Result

**Outcome: keep ECharts** (decided by the user on 2026-11-24: "lets stay on escharts pls - i see no difference").

**Checklist.** The user gave one overall judgement, no visible difference between the renderers, and did not fill in the checklist row by row. The measured rows:

| Criterion | ECharts | SVG |
|---|---|---|
| `main.js` with this renderer only | 1,740,428 B (703,818 B gzipped) | 1,171,119 B (506,976 B gzipped) |
| `main.js` with both | 1,754,225 B (708,536 B gzipped) | same |
| Lines of renderer code | 761 | 718 |
| Lines of renderer tests | 467 | 921 |

Differences seen in headless renders (estimated text widths, not a real browser): the SVG pie was a ring that fell back to a stacked bar when labels did not fit, where ECharts shortens labels; the ECharts legend crowded the x labels on a five-series line at 360 px. Bars and lines matched.

**Carried out.** The four experiment commits in the exoglia repository (`f875984`, `de9a816`, `dbf160a`, `157ca74`) were reverted, which removes the SVG renderer, the "Chart renderer" setting and the `renderer` panel option. They stay in the history if the experiment is ever reopened. The rebuilt plugin is byte-identical to the build already installed in the main vault, so no reinstall was needed. The change is archived with `--skip-specs`; the spec delta in this folder describes behaviour that was not kept.
