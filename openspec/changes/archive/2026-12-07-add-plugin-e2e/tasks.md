# Tasks

All code in `~/my/projects/exoglia` on a new branch `plugin-e2e` from `main`.

## 1. Spike: isolated, prompt-free Obsidian

- [x] 1.1 By hand, with the user's Obsidian left running: start `/Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir=<scratch>/profile --remote-debugging-port=<port>` and verify a second, separate Obsidian window opens, `http://127.0.0.1:<port>/json/version` answers, and the user's window and vault are unaffected (record the `~/Library/Application Support/obsidian/obsidian.json` checksum before and after; it must not change). If isolation fails, stop and report to the user before any other task.
- [x] 1.2 In the same scratch profile, open a copy of `dist/exo-test-vault/` by hand, trust the plugin, close the release notes; diff the profile and the vault's `.obsidian/` before and after, and write down in design.md which keys turn off restricted mode, the vault picker and release notes, and hold the window size. Verify by starting again on a fresh profile seeded with only those keys: the vault opens with exo-dashboards loaded and no modal.
- [x] 1.3 Connect with `playwright-core`'s `chromium.connectOverCDP`, list the pages, read `app.plugins.plugins["exo-dashboards"].debug` from the page, and record what a clean start prints to the console (answers design.md's open question). Verify by a short scratch script that prints the plugin version and console lines.

## 2. Launcher and report

- [x] 2.1 Add `playwright-core` as a dev dependency of `packages/plugin` and a root script `"e2e": "bun run packages/plugin/e2e/run.ts"`; verify `bun install` adds no browser download and `bun run typecheck` passes.
- [x] 2.2 `e2e/run.ts`: build the plugin, recreate `dist/e2e-run/{vault,profile}` from `dist/exo-test-vault/` plus the keys from 1.2 and the classic-scrollbar CSS snippet, refuse a profile path under `~/Library/Application Support/obsidian`, find a free port, start Obsidian, wait for CDP and the plugin to load, pin `debug.now` and `debug.tz`, and always kill only its own child in `finally` and on SIGINT. Exit non-zero with the looked-at path when Obsidian is missing. Verify: running with no journeys opens and closes a window, the user's `obsidian.json` checksum is unchanged, and a missing-app path prints the message and exits 1.
- [x] 2.3 Error watch and report: collect `pageerror` and error-level console messages per journey (plugin ones fail it, Obsidian ones are listed only), write `dist/e2e-report/` (summary, per-journey screenshot at the end and at a failure, console lines), print one line per journey and a final `e2e: N passed, M failed in Xs`. Verify with a throwaway journey that throws inside the page: the run exits non-zero and the report holds the error and a screenshot.

## 3. Journeys

- [x] 3.1 Open the Map from the command palette; check the four tabs and that the Inbox tab's count equals `inboxTasks` for the sample plan (taken from `exo plan tasks --place inbox` on the run's vault). Verify the journey passes.
- [x] 3.2 Views: by tab and by keys 1-4, each view draws its region (Strategic tree, Operational week, Delegated people, Inbox groups) with no error notice. Verify it passes, and fails when one view is broken on purpose in a scratch build (revert after).
- [x] 3.3 Inbox fold across a redraw: with all groups folded, open one, then cause a redraw (toggle the right sidebar to resize the pane) and check the group is still open with tasks visible. Verify it passes on the current build and fails on a build with commit 536b47f's `keepUnsavedFolds` call removed (scratch build, reverted after).
- [x] 3.4 Week stepper: back, forward, back, Today; check each week label and one known task per week from the sample plan. Verify the journey passes.
- [x] 3.5 Pull from the Inbox: pull a known task, check it leaves its group, the W48 note in `dist/e2e-run/vault` contains it and its project's `INBOX.md` no longer does. Verify the journey passes and that `dist/exo-test-vault/` is unchanged afterwards.
- [x] 3.6 Full run: `bun run e2e` twice in a row with the user's Obsidian open; verify both pass, each in under 3 minutes, and the second started from an unmodified vault.

- [x] 3.7 (added at the user's request, 2026-12-07) The window opens on a second display when one is connected and the window fits, else on the main one; `EXO_E2E_DISPLAY=primary` keeps it on the main one. Verified: runs print "on the second display, 1352x848 work area" on this Mac.

Notes (2026-12-07): 2.1 runs on Node, not Bun (see design, Spike findings). 2.2 missing app: "Obsidian is not installed: no app at /Applications/Nope.app/…", exit 1. 2.3 self-test (`EXO_E2E_SELFTEST=1`): failed with the plugin's stack and a screenshot. 3.2 Delegated broken on purpose: `views` failed at "tab delegated". 3.3 without `keepUnsavedFolds()`: failed 3 of 3; with it: passed. 3.5 the test vault's Garden inbox and W48 note had the same checksums before and after. 3.6 three full runs in a row with the user's Obsidian open: 5 passed, 6.4 s each; the user's `obsidian.json` checksum unchanged. Also fixed a type error in `test/map.test.ts` left by commit 536b47f (`bun run typecheck` had failed on main).

## 4. The rule and docs

- [x] 4.1 `AGENTS.md`: an "End-to-end" section saying a change under `packages/plugin/` is done, and may be reported as working or installed, only after `bun run e2e` passes on the final build, quoting the result line. Verify by reading the file.
- [x] 4.2 README: a paragraph by the test vault on `bun run e2e` (what it opens, that a window appears for about a minute, where the report is, what it never touches). Verify the command in it runs as written.
- [x] 4.3 Save a feedback memory in the knowledge base's Claude memory: run `bun run e2e` before telling the user plugin work works. Verify it is listed in `MEMORY.md`.

## Workflow follow-up

- Commit and push the branch when the user asks.
- Archive the change and sync `plugin-e2e` into the main specs.
