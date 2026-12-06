---
title: "Map states"
---

# Map states

The Map draws the sample plan in `Plan/`, `Journal/Weeks/` and `Projects/` (copied from
`fixtures/vault-plan` in the exoglia repository; every person, project and ticket in it is made up).
Open it with the command **Open Exo-Map** or the ribbon icon; its tab is called Exo-Map. The plan is dated November 2026 and
the Map uses the real clock, so some states below appear on their own as time passes.

A rebuild (`bun run release:plugin`) puts back every note the Map changed.

## The three views

1. **Strategic** (key `1`). The mind map: the vision, the seven circles, the year goals of 2026,
   the projects and this week's tasks. Job shows P1 with "1 of 3 reached" and S2 overdue; Spiritual
   life says "Nothing planned". **Q4** and the month button swap projects and tasks for that
   period's commitments or rocks; P3 then shows "Nothing planned in Q4". **Fold to projects** and
   **Unfold all** fold the branches; each bead on a wire folds one.
2. **Operational** (key `2`). The quarter with its focus and commitments, the month's rocks, the
   week's tasks grouped by label with the done ones folded, and today. While the current week has
   no note (from 30 November on), the week shows the last week's tasks under "Week NN has no note
   yet".
3. **Delegated** (key `3`). Tickets held by others, by person, project or state. Two notices are
   there on purpose: the source `globex` was last read long ago (stale), and one line of
   `Plan/tracker/2026-11/mac.jsonl` is malformed and skipped. Every other row is drawn.

The **Blind spots** panel sits on the right of Strategic and Operational; on a narrow leaf it is the
closed "Blind spots" row at the top.

## Node pages

Click any node or row: a circle, a goal, a strategy, a commitment or rock, a project, a task. The
trail at the top shows the chain up to the circle; click a step, press `←` or `Backspace` to go
back. Try Job → P1 → Thesis → one of its tasks, then back.

## Task actions (the only writes)

- **Check**: the circle before a task. Its line gets `[x]` and today's completion date at once.
- **Add task** (`N`): writes to the last week's note.
- **Pull into week**: on the Thesis page, in its Inbox. Until this week has a note it refuses with
  "the current week ... has no note", and the row comes back. Copy `Journal/Weeks/2026-W48.md` to
  this week's name (for example `2026-W49.md`) and pull again: the line leaves
  `Projects/Thesis/INBOX.md` and stands under Thesis in the week.

## The other states

- **Empty**: in `Plan/Vision.md` change `plan: root` to `plan: none`. Strategic says "No plan yet"
  and names the conversation that fills it. Change it back.
- **Loading**: quit Obsidian with the Map open on Strategic and open it again. Grey placeholders in
  the shape of the last map appear briefly, and each node lands where its placeholder was.
- **Narrow**: drag the Map's pane narrower than 960 px (the panel becomes a row) and 640 px (the
  map becomes an outline, the bar wraps, rows grow to touch size).
- **Light and dark**: switch Obsidian's appearance with the Map open; it follows without reopening.

## Keyboard

`↓` `↑` (or `j` `k`) move between rows, `→` opens the row's page, `←` steps up to what it serves,
`Enter` opens, `Space` or `x` checks, `o` opens the source (a note at its line, a ticket in the
browser), `p` pulls into the week, `n` adds a task, `/` filters, `1` `2` `3` switch views,
`Backspace` goes back. The focused row is outlined.
