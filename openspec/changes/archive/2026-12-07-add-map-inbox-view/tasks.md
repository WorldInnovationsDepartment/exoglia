# Tasks

> Code lives in `~/my/projects/exoglia`, outside this vault. Tasks marked **(user)** are done by the user: anything inside `.obsidian/` and every approval. Tests run with `bun test` from the repository root against the fixture vault `fixtures/vault-plan`, which already holds inboxes for Garden, Thesis and Hobbies and two lines in `Plan/INBOX.md`.

## 1. Prerequisites

- [x] 1.1 **(user)** Give the go-ahead to edit the exoglia repository in this apply session. Verify that the answer is written under this task.
  - 2026-12-07: the user ran `/openspec-apply-change` on this change, whose code lives in the exoglia repository; taken as the go-ahead.
- [x] 1.2 Check that `add-map-week-navigation` is finished (its tasks done and its code committed), because it changes `views.ts`, `controller.ts` and `state.ts` too. If it is not, stop and tell the user. Verify by `openspec list` and a clean `git status` for those files in exoglia.
  - 2026-12-07: its code was written and tested (17/19) but uncommitted; its last two tasks are checks by eye. The user chose to commit it first: branch `map-week-navigation`, commit `8e110c8` (map and core plan tests: 296 pass). The Inbox view builds on that branch; the two checks by eye stay open in that change.

## 2. State and navigation

- [x] 2.1 Add `"inbox"` to `VIEWS` and `inboxBy: "circle" | "project" | "age"` (default `"circle"`) to `MapState`, `defaultState` and `parseState` (design, decisions 1 and 3). Verify with unit tests that an unknown `inboxBy` parses to `"circle"` and that a state saved on the Inbox view grouped by project parses back unchanged (scenario "Reopened on the Inbox view").
  - 2026-12-07: `INBOX_BY` and `inboxBy` in `state.ts`; tests in `unit.test.ts`, describe "Map state: the Inbox view", 2 pass.
- [x] 2.2 Add the Inbox tab after Delegated, labelled with the count of open inbox tasks (decision 8), and bind the key `4`. Verify with a plugin test that the tab and `4` both open the Inbox view and that the tab names the count of the fixture's open inbox tasks.
  - 2026-12-07: the tab is built with a count span that `render` fills; key `4` in `onKey`. Test "2.2 the Inbox tab and the key 4 …" in `map.test.ts`, describe "Inbox view (add-map-inbox-view)".

## 3. The Inbox view

- [x] 3.1 Draw the view in `views.ts` from `plan.tasks` filtered by `place === "inbox"` and `isOpen(status)` (decision 2), with the region head, read notices, the skeleton while the plan loads, and the empty state that offers the Add task form. Verify with plugin tests for "All inboxes in one place" on the fixture and "Every inbox empty" on a vault with emptied inboxes.
  - 2026-12-07: `inbox(c)` and `inboxTasks(p)` in `views.ts`, dispatched from `controller.ts`. Tests "3.1 all inboxes in one place …" (9 tasks in 5 inboxes on the fixture; the empty state on a copy with every inbox emptied).
- [x] 3.2 Add the toolbar with the "Group by" control (Circle, Project, Oldest first) and wire it in `controller.ts` like `data-by`. Verify with a plugin test that each button sets `inboxBy`, redraws, and leaves the Delegated `by` unchanged.
  - 2026-12-07: `data-inbox-by` buttons, handled beside `data-by`. Test "3.2 …".
- [x] 3.3 Group by circle and by project, with `inOrder` on `c.order.circle` and `c.order.project` and then by size, and Unsorted last for tasks without a project (decisions 3 and 4). Verify with plugin tests for "Family under its circle" (with a fixture project in its circle), "Unsorted inbox" and "Labelled line in the plan inbox" (add a labelled line to the fixture's `Plan/INBOX.md` if none exists, and check that existing tests still pass).
  - 2026-12-07: `inboxGroups` and the circle sections; a project whose circle is not in the vision goes under "No circle". The labelled line is added to the test's vault copy, not the fixture, so the other tests keep their data. Test "3.3 …".
- [x] 3.4 Draw each project's group as a folded `foldRow` keyed `inboxv:<path>`, with a header showing name, status chip, count, "oldest Nd", and the "this week" glyph and label. Opened, it shows 8 rows and a nested "N more" fold row (decisions 6 and 7). Verify with plugin tests for "Large inbox opened" (a fixture inbox with more than 8 lines, added if none exists) and "Focus project idle this week", and that opening a group here does not open the project page's "N more" row.
  - 2026-12-07: `inboxGroup`; 8 top-level tasks (each with its subtasks), then `inboxv-more:<path>`. The fixture has no inbox over 8, so the test appends 10 lines to Choir's inbox in its copy. Test "3.4 …".
- [x] 3.5 List all inbox tasks for "Oldest first", sorted by `ageDays` descending with unknown ages last, each row naming its project. Verify with a plugin test for scenario "Oldest first".
  - 2026-12-07: test "3.5 oldest first …" on the fixture's nine tasks.
- [x] 3.6 Apply the filter through `matches` on text, ticket key, project and owner, and draw matching groups open without saving that. Verify with a plugin test for "Filtered by ticket" and that clearing the filter restores the saved folds.
  - 2026-12-07: groups with a match are drawn open with `data-auto`, and `onToggle` does not save such an opening. Test "3.6 …".

## 4. Rows and actions

- [x] 4.1 Draw rows with `taskRow(…, { pull: true })` and meta for ticket key, owner, due (with the overdue glyph and label when past today) and age. Verify with a plugin test for "Overdue in an inbox" and that a row carries `data-pull`, `data-check` and `data-src`.
  - 2026-12-07: `inboxMeta` and `inboxRow` reuse `taskRow` with `pull: true`. Test "4.1 …".
- [x] 4.2 Check that pull, check and open source work from this view through the existing controller paths, and that a pulled row leaves at once and comes back with a message when the write fails. Verify with plugin tests for "Pulled from the Inbox view" (the fixture line leaves its `INBOX.md` and stands under its project's label in the active week) and for a failed write.
  - 2026-12-07: no controller change was needed. Test "4.2 …": the written notes equal those of `exo task move --week`, and a failed write brings the row back with "Not saved: EPERM".
- [x] 4.3 Keyboard: `j`/`k` move between groups and rows, `l`/`h` or Enter open and close a group, `p` pulls, `x` checks, `o` opens the source. Verify with a plugin test that walks the view without a pointer (spec "Keyboard operation").
  - 2026-12-07: the existing row navigation works unchanged. Test "4.3 walked from the keyboard …" (4, ↓ to Choir, → opens it, ↓, p pulls).

## 5. The Operational line

- [x] 5.1 Add the line "N tasks wait in M inboxes" with an "Open Inbox" button to the active week's level, hidden when another week is shown (decision 5). Verify with plugin tests for "Planning the week" and "Past week".
  - 2026-12-07: drawn only in the active week's branch of `operational`, so a stepped-to week never shows it. Test "5.1 …".

## 6. Same data, phone, docs

- [x] 6.1 Add a test that builds the plan from `fixtures/vault-plan`, runs `exo plan tasks --place inbox --json` on the same vault, and compares the tasks and per-project counts with the Inbox view's (scenario "Inbox view" of "Same data as the command line"). Verify that it passes.
  - 2026-12-07: test "6.1 the same tasks and counts as `exo plan tasks --place inbox`".
- [x] 6.2 Check the view at 390 px wide: tabs and toolbar wrap, rows take two lines, and the page does not scroll sideways. Verify with the existing narrow-layout test harness, or a headless test like those in `headless.test.ts`.
  - 2026-12-07: test "6.2 at 390 px …" in the headless harness; the toolbar wraps by the existing `.toolbar` rule. Real wrapping on the iPhone is checked in 7.2.
- [x] 6.3 Update the README's description of the Map to name four views and the Inbox view. Add one line to the vault note `Projects/Exoglia/Method/Inboxes and tags.md` saying that the Map's Inbox view shows every inbox, and that `4` opens it. Verify by reading both texts back.
  - 2026-12-07: README (four views, `1`-`4`, the Inbox view, its CLI comparison) and one sentence in `Projects/Exoglia/Method/Inboxes and tags.md`.
- [x] 6.4 Run `bun test` and the type check for the whole workspace. Verify that both pass.
  - 2026-12-07: type check passes. Core and plugin: 749 pass, 0 fail (with the fold fix `536b47f`). CLI and root: 1527 pass, 1 fail, a 5-second timeout. One full run timed out in the Notion test "reopened in Notion", which passes alone. The second run timed out in `fix.test.ts` "usage errors write nothing", which also times out on `main` before this change and passes with `--timeout 60000`: a slow test that was already there, not caused by this change, and left for its own fix.

## 7. Release

- [x] 7.1 Build the plugin and copy it into the vault's `.obsidian/plugins/exo-dashboards/` the way the earlier Map changes were released. Verify that `main.js` in the vault holds the Inbox view.
  - 2026-12-07: `bun run release:plugin`, then copied `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/exo-dashboards/` on the user's request ("install pls"); `data.json` untouched. The vault's `main.js` is byte-identical to the build and holds the Inbox view. The previous three files are backed up in the session scratchpad.
- [x] 7.2 **(user)** Reload the plugin in Obsidian on the Mac and on the iPhone, open the Inbox view, find Family's 11 to-dos under Personal life, and pull one into the week. Write the outcome under this task.
  - 2026-12-07: first try: the groups would not open (a redraw when the scrollbar appeared dropped the open); fixed in `536b47f` and reinstalled. The user: "works now".

## Workflow follow-up

- Archive the change after the user's check in 7.2, so the `plan-map` spec takes the new requirements.
