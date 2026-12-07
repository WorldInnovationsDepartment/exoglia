# Tasks

> This change requires `add-metrics-dashboards` to be implemented first. Code lives in `~/my/projects/exoglia`. Tasks marked **(user)** need the user's eyes or hands.

## 1. Renderer selection

- [x] 1.1 Accept an optional `renderer` field in the core block parser and pass it through; `exo panel` ignores it. Verify with unit tests that a block with `renderer: svg` parses, and that `exo panel` prints the same rows with and without the field.
- [x] 1.2 Add a renderer registry per panel type to the plugin, the "Chart renderer" setting (`echarts` or `svg`), and the per-panel override. Verify in the headless run that a panel with `renderer: svg` uses the SVG renderer while its neighbours use the default, and that `renderer: canvas` shows an error naming the available renderers.

## 2. SVG renderer

- [x] 2.1 Write the pure geometry functions: linear, band and point scales, a "nice numbers" tick function capped at five ticks, date-like label formatting (a week as its Monday, "Nov 17"), label thinning to six, and arc paths. Verify with unit tests, including zero-only data, a single point, negative values, and a range of one day.
- [x] 2.2 Draw `bar` panels: bars from zero, the goal line with its label, accent for bars that meet the goal, a lighter current period, one or two series. Verify in the headless run that the fixture panels produce the expected number of bars with the expected heights and classes.
- [x] 2.3 Draw `timeseries` panels: 2 px lines, gaps where a period has no data, up to five series with end labels or a legend. Verify with the pivot-by-exercise fixture that each exercise is one path and that a missing week breaks the line.
- [x] 2.4 Draw `pie` panels: at most five slices plus "Other", direct labels, and the stacked-bar fallback below a width threshold. Verify with a seven-category fixture that six segments are drawn and that their shares sum to the total.
- [x] 2.5 Style everything through classes and the existing tokens in `styles.css`, with no colour or font read in JavaScript. Verify with a test that scans the renderer source for colour literals and `getComputedStyle`, and finds none.
- [x] 2.6 Add value reading: the hit rectangle, nearest-x selection, guide line, readout in the footer line, clearing on leave or outside tap, arrow keys, and `touch-action: pan-y`. Verify in the headless run that a pointer move selects the right x value and writes the expected readout, and that leaving clears it.
- [x] 2.7 Recompute geometry on resize and label layout on `css-change`, without re-running the query. Verify with a query counter that neither event runs a query.
- [x] 2.8 Add a test that draws every fixture panel with both renderers and compares the values each one holds. Verify that it passes and that it fails when one renderer's data is altered.

## 3. Comparison

- [x] 3.1 Add `Renderer comparison.md` to the test vault with the five paired panels from the design, and have the build print the three bundle sizes and the lines of renderer code and tests for each renderer. Verify that the note's panels all pass `exo panel` and that the build prints the numbers.
- [x] 3.2 **(user)** Open the comparison note in the test vault on the Mac and on the iPhone, in light and dark mode, and fill in the checklist from the design. Verify that every criterion has a judgement for both renderers.
- [x] 3.3 **(user)** Decide: switch to SVG, keep ECharts, or keep both. Record the decision and the checklist under a "Result" heading in `design.md`. Verify that the heading exists and names one of the three outcomes.

## 4. Carry out the decision

- [x] 4.1 Apply the outcome as described in design decision 7: remove the losing renderer with its setting and option, or document the option if both stay. Update this change's spec delta to match with `/opsx:update`. Verify that the build, the tests and `openspec validate --strict` pass, and that `main.js` contains only the code that remains.
- [x] 4.2 **(user)** Install the resulting plugin build into the main vault. Verify that the Sport and Habits dashboards render on the Mac and on the iPhone.

## Workflow follow-up

- Archive `add-metrics-dashboards` before this change, so that the `metrics-dashboards` spec exists.
- Archive this change with `/opsx:archive` after 4.2.
