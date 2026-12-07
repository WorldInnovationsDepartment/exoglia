# Proposal

## Why

The Map's Operational view only ever shows the active week, so looking back at how an earlier week went ("what did I finish in W47, what slipped, what did I drop") means opening old weekly notes one by one. Every past weekly note is already read into the plan as history; the Map just never shows it.

## What Changes

- The week level of the Operational view gains a week stepper: back (`◄`), forward (`►`) and a "This week" control, plus `[` and `]` on the keyboard.
- Stepping back walks through every weekly note in the weekly notes folder, oldest included (also the older notes named by date range).
- Stepping forward stops at the active week, or at the next week's note when it already exists. There are no empty future weeks.
- A past week shows its Focus line, a summary of its outcomes (done, dropped, carried, left open), and all its task lines grouped by label like the live week. Each line shows its outcome by glyph, and a carried line names the week it was carried to.
- A past week is read-only: no checkbox, no pull into the week, no add. A row still opens its line in its note.
- Quarter, month and Today stay on the present while another week is shown. The Strategic and Delegated views are unchanged.
- The chosen week is not kept: opening or reopening the Map always shows the active week.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `plan-map`: adds requirements for stepping between weeks on the Operational view, how a past week is shown, that a past week is read-only, that the Map opens on the active week, and the keys `[` and `]`. Existing requirements are unchanged.

## Impact

- Code in `~/my/projects/exoglia`, package `plugin` (`src/map/state.ts`, `src/map/views.ts`, `src/map/controller.ts`, `src/map/rows.ts`) and possibly a small listing helper in `core/src/plan/` that returns the lines of one weekly note and the week each carried line went to.
- Tests in `packages/plugin/test/map.test.ts` against the fixture vault.
- No note is written; no CLI command, tracker or agent skill changes. The rule that past weekly notes are history and never changed is kept.
