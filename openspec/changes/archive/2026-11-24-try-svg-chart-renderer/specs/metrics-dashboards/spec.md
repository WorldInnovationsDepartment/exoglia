# Spec Delta

## ADDED Requirements

### Requirement: Selectable chart renderer
The `timeseries`, `bar` and `pie` panel types SHALL be drawable by more than one renderer. A plugin setting SHALL choose the default renderer, and a panel's `renderer` option SHALL override it for that panel. An unknown renderer name SHALL be reported inside the panel.

#### Scenario: Panel overrides the default
- **WHEN** the default renderer is `echarts` and a bar panel sets `renderer: svg`
- **THEN** that panel is drawn by the SVG renderer and the other panels in the note by ECharts

#### Scenario: Unknown renderer
- **WHEN** a panel sets `renderer: canvas`
- **THEN** the panel shows an error that names the available renderers, and the rest of the note renders

### Requirement: Renderers show the same data
For the same panel block and the same files, every renderer SHALL show the same values, series, axis range, goal line and current-period marking. The choice of renderer SHALL NOT change the rows a panel reads or the rows `exo panel` prints.

#### Scenario: Side-by-side bar panels
- **WHEN** two bar panels with identical SQL are drawn, one by each renderer
- **THEN** both show the same bars at the same heights against the same goal line

### Requirement: SVG renderer follows the theme without a redraw
Charts drawn by the SVG renderer SHALL take every colour and font from the active theme, and SHALL show the new theme's colours as soon as the theme or light/dark mode changes, without the panel being drawn again.

#### Scenario: Switching to dark mode
- **WHEN** the user switches to dark mode while a note with SVG-drawn charts is open
- **THEN** the charts show the dark theme's colours immediately and no query is re-run

### Requirement: SVG renderer reads values by touch and pointer
A chart drawn by the SVG renderer SHALL let the reader inspect any value by hovering or by dragging a finger across the plot, SHALL show the inspected value in the panel's footer line, and SHALL leave vertical scrolling of the note working when a touch starts on the chart.

#### Scenario: Scrubbing on the iPhone
- **WHEN** the reader drags a finger horizontally across a time series
- **THEN** the footer line shows the date and value under the finger, and no tooltip covers the chart

#### Scenario: Scrolling past a chart
- **WHEN** the reader swipes vertically starting on a chart
- **THEN** the note scrolls
