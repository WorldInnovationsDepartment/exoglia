# Proposal

## Why

The Inbox view (add-map-inbox-view) passed every test and was reported installed, but its groups would not open in real Obsidian: a scrollbar appeared, the Map redrew, and the late `toggle` event was lost. The plugin's tests run the built `main.js` in happy-dom against a fake Obsidian API, which has no layout, no scrollbars and fires `toggle` synchronously, so they cannot catch this class of bug. A plugin change is not shown to the user as working until it has run in real Obsidian.

## What Changes

- A new end-to-end suite in the exoglia repository, `bun run e2e`, that drives the real Obsidian app (the installed `/Applications/Obsidian.app`) through the user's main journeys on the Map.
- Each run uses a fresh copy of the test vault the plugin build already writes (`dist/exo-test-vault/`: fictional sample plan, plugin enabled) and its own Obsidian settings folder, so the user's vaults, settings and running Obsidian are never touched.
- "Today" is pinned to the sample plan's week through the plugin's existing `debug.now` / `debug.tz` hooks; classic, space-taking scrollbars are forced so layout-driven redraws happen as they do with a mouse attached.
- Journeys: open the Map; switch through all four views by tab and key; open an Inbox group and keep it open across a redraw; step the Operational view back and forward through weeks and return to Today; pull a task from the Inbox into the week and see the week note change on disk.
- Each run leaves a report (pass/fail per journey, screenshots, console errors) in `dist/e2e-report/` and exits non-zero on any failure or any uncaught error from the plugin.
- A rule in the repository's `AGENTS.md`: a change that touches the plugin is done, and may be reported as working, only after `bun run e2e` passes, and the report quotes the result.
- A visible Obsidian window opens for the length of a run (about a minute); the user accepted this.

Out of scope: the iPhone app (WebKit), Notion and tracker sync, the metrics dashboards (they can be added as journeys later), running in CI.

## Capabilities

### New Capabilities
- `plugin-e2e`: the end-to-end check of the Obsidian plugin in the real app: how a run is isolated from the user's Obsidian, what it pins (clock, scrollbars), which journeys it must cover, what it reports, and when it must pass before plugin work is reported as working.

### Modified Capabilities
<!-- none: the Map's behaviour does not change -->

## Impact

- exoglia: new `packages/plugin/e2e/` (launcher, journeys), a root script `e2e`, Playwright (`playwright-core`, using the installed Obsidian, no bundled browser) as a dev dependency, `AGENTS.md` and README updated. `build.ts` is reused (`writeTestVault`), not changed in behaviour.
- The user's machine: during a run, an Obsidian window and a temporary settings folder under the run's directory; nothing in `~/Library/Application Support/obsidian` or in the knowledge-base vault.
- Depends on Obsidian accepting `--user-data-dir` and `--remote-debugging-port` (Playwright's own Electron launch is blocked: the app's `EnableNodeCliInspectArguments` fuse is off). The first task proves this before anything else is built.
