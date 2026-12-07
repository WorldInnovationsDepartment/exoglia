# Tasks

> Code lives in `~/my/projects/exoglia`, outside this vault. Tasks marked **(user)** are done by the user: anything inside `.obsidian/` and every approval. Tests run with `bun test` from the repository root against the fixture vaults (`fixtures/vault-plan`).

## 1. Prerequisites

- [x] 1.1 **(user)** Give the go-ahead to edit the exoglia repository in this apply session. Verify that the answer is written under this task.
  - 2026-12-06: the user ran `/opsx:apply` on this change, whose code lives in the exoglia repository; taken as the go-ahead.
- [x] 1.2 Confirm that the plan store keeps the text of every weekly note after a build (design, risk 1): add a plugin test that builds the store from `fixtures/vault-plan` and reads `store.text()` for a past note such as `Journal/Weeks/2026-W44.md`. If it is null, make the store keep weekly-note texts, or read the note on demand. Verify that the test passes.
  - 2026-12-06: it does; the store caches every file a build read. Test "the store keeps the text of every weekly note" in `packages/plugin/test/map.test.ts`, describe "stepping between weeks".

## 2. Core: one week's listing

- [x] 2.1 Lift the label resolution of `buildPlan` into an exported helper, if it is local, without changing behaviour. Verify that `bun test packages/core` passes unchanged.
  - 2026-12-06: `resolveTaskLabels(labels, projects, circleByNorm)` exported from `core/src/plan/build.ts`; `buildPlan` calls it. `bun test packages/core/test/plan`: 216 pass, unchanged.
- [x] 2.2 Add `weekListing(plan, path, text)` in `core/src/plan/listings.ts`. It returns the week (ISO week or date range), Focus line, counts (done, dropped, carried, open), and every line of the task section with outcome, label, project, handle, line number and parent, plus the carried target week (the next note in `plan.weeks.notes`, or null). Export it from `@exoglia/core`. Verify with core tests on a fixture week that holds done, dropped, carried and open lines under two labels.
  - 2026-12-06: written in its own file, `core/src/plan/week-listing.ts` (it needs `weekFocus` from `report.ts`), exported from `@exoglia/core`. Tests: `packages/core/test/plan/week-listing.test.ts`, 9 pass.
- [x] 2.3 Handle a note with no task section, and the date-range note `2025-04-14 to 2025-04-21.md`, so the result says "no task section" instead of throwing. Verify with core tests on both cases.
  - 2026-12-06: `hasSection: false` and no lines; tested on a note without `Active Projects` and on `2025-04-14 to 2025-04-21.md`.
- [x] 2.4 Add a fixture past week to `fixtures/vault-plan` (or extend one) that holds every outcome, including a carried line whose next note exists, if no existing note does. Verify that the existing core and plugin tests still pass with the fixture changed.
  - 2026-12-06: no fixture change needed. `2026-W47.md` holds done, carried and open lines, `2026-W40.md` done, dropped and open; the synthetic W47 of the core test holds all four outcomes. Leaving the fixture untouched keeps the CLI and report tests as they were.

## 3. Plugin: showing a past week

- [x] 3.1 Add a `week: string | null` field on the Map controller, not in `MapState`, and reset it to null when the shown note disappears or becomes the active one. Verify with a plugin test that `parseState` output and the saved workspace state carry no week, and that reopening after a restart shows the active week (spec "The Map opens on the active week").
  - 2026-12-06: `MapController.week`, reset in `load()` when the note is gone or has become active. Test "reopened after a restart": the saved view state does not name the week, and a restart shows Week 48.
- [x] 3.2 Add a read-only option to `taskRow` that draws the outcome glyph and label (`stateGlyph`), keeps `data-src`, and leaves out `data-check`. Verify with a unit test that a read-only row has no `[data-check]` and that done, dropped, carried and open differ in glyph shape and aria label.
  - 2026-12-06: a separate `pastRow` in `views.ts` instead of an option on `taskRow` (a past line need not be in the plan model), with `outcomeGlyph` in `ui.ts`: Done, Dropped, Carried, Left open. No `data-check`, no `data-ref`; the words are a `data-src` link. Tests "week 47 reviewed" and "dropped and left open".
- [x] 3.3 Render a past or upcoming week in the week level of `views.ts`: header with week number, dates, outcome counts and the Focus line (or "not written yet"), label groups like the live week, a "→ W48" chip on carried lines, and the empty state when there is no task section. Verify with a plugin test for scenario "Week 47 reviewed" and "Dropped and left open".
  - 2026-12-06: `pastWeek` in `views.ts`; summary such as "1 done, 1 carried, 2 left open", carried chip "→ W48", "Focus not written" when there is none, "This note has no task section". Tests as in 3.2 and "the oldest note".
- [x] 3.4 Make `toggleTask` and pull refuse any task whose path is not the active note. Verify with a plugin test for scenario "Tick attempted on a past week": Space on a past row writes nothing.
  - 2026-12-06: `toggleTask` returns for `place === "history"`; pull already needs an inbox line. Test "a past week is read-only": Space, x and a direct toggle of a W47 done line write nothing.
- [x] 3.5 Verify that opening a past row opens its note at that line (scenario "Source of a past line") with a plugin test.
  - 2026-12-06: test "the source of a past line": W47 opens at the carried line.

## 4. Plugin: stepping

- [x] 4.1 Add the stepper to the week header (`◄`, `►`, "This week" as buttons with `data-week`, added to `ACTIONABLE`) with the limits of design decision 5. Verify with plugin tests for "One week back", "Back to the active week", "Nothing ahead", "Next week planned ahead" and "Oldest note named by dates".
  - 2026-12-06: `weekSteps` and `weekStepper` in `views.ts`, `stepWeek`/`showWeek` in `controller.ts`, `[data-week]` in `ACTIONABLE`; styles in `styles.css`. Tests "one week back", "back to the active week from W44", "nothing ahead", "next week planned ahead", "the oldest note".
- [x] 4.2 Bind `[` and `]` in `onKey` on the Operational view only, not while the filter field has focus. Verify with plugin tests for "Three weeks back without a pointer" and "Typing in the filter".
  - 2026-12-06: `[` and `]` in `onKey`; the filter field returns before the switch. Disabled stepper buttons are not keyboard rows. Tests "three weeks back without a pointer", "typing [ in the filter", "[ and ] do nothing outside the Operational view".
- [x] 4.3 Keep the shown week across a refresh redraw. Verify with a plugin test that a vault change while W46 is shown leaves W46 shown.
  - 2026-12-06: test "a refresh while W46 is shown keeps W46".
- [x] 4.4 Check the stepper and past week on a narrow leaf (390 px): no sideways scroll and rows follow the narrow-row rule. Verify with a plugin test at 390 px width.
  - 2026-12-06: the headless harness has no real layout, so this checks what it can: at 390 px the stepper sits in the head and all four W47 rows draw (test "on a narrow leaf"). The head already wraps (`flex-wrap`), and the stepper has no fixed width. The real check of no sideways scroll is in 5.2 and 5.3.
- [x] 4.5 Run Hallmark's linter on the changed screen (`node ~/.agents/skills/hallmark/scripts/sloplint.mjs --scope app`) and fix what it flags for the new elements. Verify that it reports nothing new for them.
  - 2026-12-06: `sloplint.mjs styles.css --scope app` gives the same 10 findings before and after the change; none is about the new rules.

## 5. Release and check

- [x] 5.1 Run `bun test` and `bun run release:plugin` from the repository root. Verify that both pass and that `dist/` holds the new `main.js`.
  - 2026-12-06: `bun test`: 1512 pass, 1 skip, 1 fail. The failure was a 5-second timeout in `packages/cli/test/fix.test.ts` (metrics `exo fix`, untouched by this change); that file alone then passed 23 of 23. `bun run release:plugin` passed: `dist/exo-dashboards/main.js`, 1.83 MB.
- [ ] 5.2 Open `dist/exo-test-vault` in Obsidian and step back through the fixture weeks with the mouse and with `[` `]`. Verify by sight that quarter, month and today stay on the present and that no past row can be ticked.
  - 2026-12-06: not done in this session. It needs Obsidian opened on `dist/exo-test-vault` and a look at the screen; left for the user, together with 5.3.
- [ ] 5.3 **(user)** Install the new `main.js` into `.obsidian/plugins/exo-dashboards/` and step back through a few real weeks on the Mac and on the iPhone. Verify by writing the result under this task.

## Workflow follow-up

- Archive the change after the user's check in 5.3, so the `plan-map` spec takes the added requirements.
