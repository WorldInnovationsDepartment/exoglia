# Design

## Context

The code is in `~/my/projects/exoglia`, packages `core` and `plugin`. The motivation is in proposal.md, and the behaviour to build is in `specs/plan-map/spec.md`.

What the code does today, and why it matters here:

1. `weekState` (`core/src/plan/weeks.ts`) picks the active note, along with `upcoming`, which is a note for a week that has not started and is not active. `PlanWeeks.notes` lists every weekly note, oldest first, including the ones named by date range.
2. `buildPlan` (`core/src/plan/build.ts`, around line 618) turns lines of the active note into tasks with `place: "week"`. From **past** notes it keeps only `done` and `dropped` lines, as `place: "history"`. It skips carried (`>`) and still-open lines in past notes, and it skips the upcoming note entirely. The plan model therefore does **not** hold everything a past week needs.
3. The Map's plan store keeps the text of every note the last build read (`plan-store.ts` `text(path)`), and the active week's Focus line already comes from it through `weekFocus` (`core/src/plan/report.ts`).
4. The scanner functions `scanNote`, `findSection` and `walkSection` (`core/src/plan/lines.ts`) can read the task section of any note text. Label resolution happens inside `buildPlan`.
5. The week level is drawn in `plugin/src/map/views.ts` (around line 415). Rows come from `taskRow` (`rows.ts`), which draws a check button for open and done tasks. Actions are attached through `data-check` and `data-pull` in `controller.ts`.
6. `MapState` (`state.ts`) is what Obsidian saves with the workspace. The keys `[` and `]` are not bound yet.

## Goals / Non-Goals

**Goals:**
- Show any weekly note's task section, as it stands in the file, through the existing week layout.
- Change nothing about what other plan consumers count (blind spots, the report, delegation, the CLI).

**Non-Goals:**
- Showing past weeks on the Strategic view, on node pages or in the Delegated view.
- Moving quarter, month or today along with the chosen week.
- Any writing to a weekly note other than the active one.
- Weeks that have no note.

## Decisions

### 1. Past weeks are read on demand from the note, not added to the plan model

A new core function, `weekListing(plan, path, text)` in `core/src/plan/week-listing.ts`, scans the task section of one weekly note and returns its lines. For each line it gives the text, outcome (`done`, `dropped`, `carried`, `open`), label, project, handle and line number, plus the note's Focus line and the outcome counts. It uses the same label resolution as `buildPlan`, so labels group the same way as in the live week. The plugin calls it with `store.text(path)` for the week being shown.

Alternative considered: keeping carried and open lines of past notes as `history` tasks in `buildPlan`. Rejected. Many consumers filter on `place !== "history"` or count statuses, and widening history risks changing blind spots, the Sunday report and the CLI's output. The spec "Same data as the command line" is easier to keep when the model does not change.

If label resolution is local to `buildPlan`, it is lifted into a small exported helper that both use. That is a refactor with no change in behaviour, covered by the existing core tests.

### 2. The carried target is the next weekly note

`exo week new` copies open lines into the next week's note and marks the old line `>`. A carried line therefore went to the next note in `PlanWeeks.notes` order, and the listing names that week. If no later note exists, which would only happen through a manual edit, the line is marked carried with no target.

Alternative considered: matching the line's text in later notes to find where it landed. Rejected as too much work for little gain, since the copy always goes to the next note.

### 3. The shown week is plugin state that is not saved

A field `week: string | null` (a weekly note path, `null` meaning the active week) lives on the controller, not in `MapState`. `parseState` and the saved workspace never see it, so reopening and restarting always land on the active week. When a refresh finds the shown path gone, or equal to the active note, the field resets to `null`.

Alternative considered: putting it in `MapState` and clearing it on load. Rejected, because a field that is saved and then ignored invites someone to start restoring it later.

### 4. Reuse the live week's layout, read-only

When the field is set, the week level renders `weekListing` with the same label groups (`group(...)`) and a summary line in the header. Rows come from their own `pastRow`, not from `taskRow`, because a past line need not be a task of the plan model. It draws the outcome glyph (`outcomeGlyph`), and its words are a `data-src` link, so opening the source line still works. It has no `data-check` or `data-ref`. This makes the spec's "no action on a past week" follow from the DOM: no handler can act on a row that has no action attribute. As a second guard, `toggleTask` refuses any task with `place: "history"`, and pull already acts only on inbox lines.

The upcoming note, a planned week that has not started, is shown through the same read-only path. Its lines read as open.

### 5. Stepping and keys

The stepper uses `PlanWeeks.notes` order. Back is disabled on the first note. Forward is disabled on the active note unless `upcoming` exists and comes next, in which case it is disabled there. "This week" sets the field to `null`. In `onKey`, `[` and `]` step only when the Operational view is shown and the filter field does not have focus, which matches the existing early return for the filter. The stepper buttons carry a new `data-week` attribute, added to `ACTIONABLE` so focus and Enter work on them.

## Risks / Trade-offs

1. [The store may not keep the text of older notes once the plan is built] → Check first that `buildPlan`'s inputs pass through the store's `texts` map for every weekly note. If they don't, read the one note on demand through the host's read function when the user steps to it.
2. [Label resolution in a past note uses today's projects and aliases, so a renamed project may fall back to its circle or to unsorted] → Accept it. The line still shows under its written label text, and past notes are history, not data the plan acts on.
3. [Date-range notes (eight old ones) may have no `Active Projects` heading] → The listing shows "no task section" for that week instead of failing. The fixture `2025-04-14 to 2025-04-21.md` covers it in tests.
4. [A refresh while a past week is shown redraws the view] → The field is kept across redraws, so the user stays on the week they chose.

## Migration Plan

This needs no data migration. `bun run release:plugin` builds `main.js` under `dist/` in the repository and never writes into a real vault. The user installs it into the vault's `.obsidian/plugins/exo-dashboards/`, because that folder is his to change. To roll back, he reinstalls the previous `main.js`.
