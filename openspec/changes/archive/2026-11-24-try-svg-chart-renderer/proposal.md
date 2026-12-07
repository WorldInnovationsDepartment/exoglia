# Proposal

## Why

`add-metrics-dashboards` draws time series, bar and pie panels with ECharts. The research in [[Projects/Exoglia/Dashboard UI research]] found that the most common defects in Obsidian chart plugins come from the chart library not following the theme: dark text on dark backgrounds, and colours left stale after a theme switch. With 12 bars or 90 points per panel, drawing the charts ourselves as SVG is feasible and would remove that class of defect, at the cost of owning the axis and touch code. The user chose to ship ECharts first and test the hand-written route separately. This change is that test.

## What Changes

- **A second renderer for `timeseries`, `bar` and `pie` panels,** written by hand as SVG. It plugs into the renderer interface that `add-metrics-dashboards` provides and styles every mark and label with Obsidian's CSS variables, so a theme or light/dark switch needs no redraw.
- **A way to choose the renderer.** A plugin setting picks the default for the vault, and a panel can override it with a `renderer` option. This is what makes a side-by-side comparison possible in one note.
- **A comparison note** in the test vault, with each chart drawn by both renderers from the same data.
- **A recorded decision** after the user has compared them on the Mac and the iPhone: switch to the SVG renderer and drop ECharts, keep ECharts and remove the SVG renderer, or keep both.
- No change to panel syntax beyond the optional `renderer` field, to the SQL, to the data path, or to `values`, `table` and `heatmap` panels.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `metrics-dashboards`: adds requirements for a selectable chart renderer, for both renderers showing the same data, and for the SVG renderer following theme changes without a redraw. The capability's main spec is created when `add-metrics-dashboards` is archived, which must happen before this change is archived.

## Impact

- **Code:** `packages/plugin` in `~/my/projects/exoglia`: a new SVG renderer, a setting, and the `renderer` panel option in the core block parser. If the decision is to switch, ECharts leaves the bundle (about 0.2 MB gzipped).
- **Vault:** nothing during the experiment. `Metrics/AGENTS.md` and the metrics skill mention the `renderer` option only if both renderers are kept.
- **Dependency:** `add-metrics-dashboards` must be implemented first, because this change builds on its renderer interface, its visual rules (design decision 10) and its test vault.
- **User time:** one comparison session on the Mac and the iPhone.
