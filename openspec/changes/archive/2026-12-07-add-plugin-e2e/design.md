# Design

## Context

- The plugin's tests (`packages/plugin/test/*.test.ts`) load the built `main.js` into happy-dom with a fake Obsidian (`harness.ts`). They are fast and thorough on data and DOM, and blind to layout, scrollbars and event timing (see proposal.md, Why).
- `build.ts` already writes `dist/exo-test-vault/` through `writeTestVault(pluginDir, vault)`: the plugin in `.obsidian/plugins/exo-dashboards/`, listed in `community-plugins.json`, the fictional sample plan from `fixtures/vault-plan/` (weeks up to 2026-W48) and the notes in `packages/plugin/test-vault/`.
- The plugin exposes `debug.now` and `debug.tz` (`main.ts`), used today by the headless tests to pin the clock.
- Installed: Obsidian 1.15.0 (Electron 43). Its fuses, read from the binary: `RunAsNode` off, `EnableNodeCliInspectArguments` off, `EnableNodeOptionsEnvironmentVariable` off. Playwright's `_electron.launch` passes `--inspect` and so cannot drive it.
- The full `bun test` takes about 13 minutes; the e2e suite has to be cheap enough to run on every plugin change.

## Goals / Non-Goals

**Goals:**
- Drive the installed app exactly as the user runs it, through the visible interface.
- Isolation from the user's Obsidian that is structural (separate folders), not careful.
- A suite small enough to finish in about a minute, with failures readable from the report alone.

**Non-Goals:**
- Replacing the headless tests: edge cases and data checks stay there; e2e covers journeys only.
- Running headless, in CI, or against other Obsidian versions.
- Testing the iOS app or Notion and tracker sync.

## Decisions

1. **Launch Obsidian ourselves and attach over the Chrome DevTools Protocol.** Spawn `/Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir=<run>/profile --remote-debugging-port=<free port>`, wait for `/json/version`, then `chromium.connectOverCDP` from `playwright-core`. Alternatives: Playwright `_electron.launch` (blocked by the inspect fuse); `wdio-obsidian-service` (works the same way underneath, but brings WebdriverIO, mocha and its own Obsidian downloads into a Bun repo); AppleScript/UI scripting (no DOM access, flaky). `playwright-core` adds no browser download; the Playwright Chromium already on the machine is not needed.

2. **Isolation by folders.** Each run gets `dist/e2e-run/` (deleted at start): `vault/` copied from a freshly built `dist/exo-test-vault/`, and `profile/` as Electron's user-data dir. Obsidian keeps its vault list (`obsidian.json`) and single-instance lock in the user-data dir, so a separate one gives a separate instance that ignores the user's running Obsidian. The launcher refuses to start if `profile` resolves anywhere under `~/Library/Application Support/obsidian`. The spike (task 1) confirms both instances can run at once; if they cannot, the run stops with a message instead of touching the user's instance.

3. **Pre-seed the profile so nothing prompts.** Write `profile/obsidian.json` (vault open, updates off) and the window state, copy in the user's current Obsidian package, and trust the vault over CDP before the first journey. Exact keys and why: Spike findings.

4. **Pin the clock and scrollbars from the test, not the build.** After the plugin loads: `app.plugins.plugins["exo-dashboards"].debug.now = () => new Date("2026-11-24T10:00:00+02:00")`, `debug.tz = "Europe/Kyiv"` (the headless tests' Tuesday of W48), then open the Map. Classic scrollbars: a CSS snippet in the run's vault (`::-webkit-scrollbar { width: 12px }` and a visible thumb), enabled in `appearance.json`; Chromium then lays scrollbars out with width, as with a mouse. Alternative considered: a build flag for a fake clock, rejected because the shipped `main.js` must be the one tested.

5. **Journeys as one script (run by Node, see Spike findings), steps as plain functions.** `packages/plugin/e2e/run.ts` (launcher, report) and `packages/plugin/e2e/journeys.ts` (one function per journey, sharing one Obsidian instance, each starting from a reset Map: close all leaves, reopen). Not `bun test`: Bun cannot hold the CDP connection, and a test runner would start Obsidian per file or need global setup, and the report format wants to be ours. `playwright-core` has no `expect`, so checks use its locators with `waitFor` plus a small `check(cond, message)` that polls until a timeout. Files on disk (journey 5) are read with `node:fs` from the run's vault after Obsidian reports the write.

6. **Errors.** Listen to `page.on("pageerror")` and `page.on("console")` at error level; any message from the plugin (its stack names `plugin:exo-dashboards`) during a journey fails it. Messages from Obsidian itself are reported but do not fail, so an Obsidian update's noise does not block plugin work; the spike lists what a clean start prints.

7. **Window.** One visible window of a fixed size (1280x800), so layouts and screenshots compare across runs; the user accepted a visible window, and asked (2026-12-07) that it open on a second monitor when one exists. Electron does not implement the browser's window commands (`Browser.getWindowForTarget` is "not found"), so the window is placed and resized through `@electron/remote`, which Obsidian ships: after start, the window moves to the centre of the first non-main display whose work area fits it, else stays on the main one (`EXO_E2E_DISPLAY=primary` forces that). The fold journey uses the same API to resize the window for real.
8. **Reproducing the fold bug.** With the sample plan, the folded Inbox leaves room in an 800-pixel window, so opening a group never brought a scrollbar and the journey passed even without the fix. The journey therefore binary-searches the smallest window height at which the folded Inbox shows no scrollbar, then opens a group: the scrollbar appears, the pane's width changes, the Map redraws before Chromium's toggle event, which is the user's case. Verified: without `keepUnsavedFolds()` the journey failed 3 runs of 3; with it, it passed every run.

9. **The rule.** `AGENTS.md` gains a short "End-to-end" section: run `bun run e2e` after the final build of any change under `packages/plugin/`, before saying it works or is installed, and quote the result line. The README gets a paragraph next to the test vault.

## Risks / Trade-offs

- [Obsidian ignores `--user-data-dir` or hands off to the running instance] → Spike first (task 1); stop the change and come back to the user if it cannot be isolated.
- [An Obsidian update changes prompt settings or DOM around the Map] → Selectors use the plugin's own classes and data attributes only; the seeded keys sit in one function with a comment saying where they came from; the run fails loudly on an open modal.
- [Window steals focus for about a minute] → Accepted by the user.
- [Flaky timing] → Wait for state (selectors, file contents), never fixed sleeps; one retry is not allowed, a flaky journey is a bug to fix.
- [Free port collision] → Pick a free port by binding port 0 first.
- [Obsidian left running after a crash] → The launcher kills its child process in `finally` and on SIGINT; it only ever kills the process it started.

## Migration Plan

None: new files and a dev dependency. Rollback is removing `packages/plugin/e2e/`, the script and the AGENTS.md section.

## Spike findings (tasks 1.1-1.3, 2026-12-07)

- `--user-data-dir` gives a fully separate instance: it ran alongside the user's Obsidian (pid unchanged), and the user's `obsidian.json` checksum was the same before and after every launch.
- Seeded in the profile: `obsidian.json` = `{ "updateDisabled": true, "vaults": { "<16-hex id>": { "path": <run vault>, "ts": <now>, "open": true } } }` and `<id>.json` = `{ "x": 40, "y": 40, "width": 1280, "height": 800, "isMaximized": false }` (the window state; the page then reports 1280x800). Key names read from Obsidian's own launcher code.
- Without `updateDisabled` the test profile downloaded Obsidian 1.15.1 into itself. With it, the log says "Updates disabled." and nothing is fetched. To test the version the user runs, the newest `obsidian-*.asar` from the user's Obsidian folder is **copied** (read only) into the profile; Obsidian loads it ("Loaded updated app …/profile/obsidian-1.15.1.asar"). Without one, the installed app's own package is used.
- The "Do you trust the author of this vault?" prompt is gated by `localStorage["enable-plugin-<vault id>"]`, which lives in the profile's LevelDB and cannot be seeded as a file. The launcher sets it over CDP on the first page and reloads; the plugin is then loaded within about 0.3 s and no modal is open.
- No release-notes window appeared on a fresh profile.
- `connectOverCDP` hangs under Bun (the WebSocket never opens) and works under Node 22 (`node --experimental-strip-types`). The runner therefore runs on Node; Bun still builds the plugin first. This replaces the "one Bun script" in decision 5.
- A clean start prints one console message, Obsidian's "Obsidian Developer Console" banner (log level). The error allow-list for Obsidian itself starts empty.
