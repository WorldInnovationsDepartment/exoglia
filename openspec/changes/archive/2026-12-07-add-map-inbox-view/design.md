# Design

## Context

The code is in `~/my/projects/exoglia`, package `plugin`. The motivation is in proposal.md, and the behaviour to build is in `specs/plan-map/spec.md`. A mockup of the chosen option on real data is at https://claude.ai/artifact/JnQUHAYPHhv6prWgD2CuWw.

What the code does today, and why it matters here:

1. Every open inbox task is already in the plan model: `plan.tasks` holds a `Task` with `place: "inbox"`, `project`, `projectPath`, `circle`, `ageDays`, `due`, `owner` and `ticket`. That covers project inboxes and `Plan/INBOX.md`. A line of `Plan/INBOX.md` under a label resolves to that project or circle. `exo plan tasks --place inbox` lists exactly `plan.tasks` filtered by `place === "inbox"`, not `history`, and `isOpen(status)` (`cli/src/commands/plan.ts`, `tasks`).
2. `VIEWS` in `plugin/src/map/state.ts` is `["strategic", "operational", "delegated"]`. `MapState` is saved with the workspace, and `parseState` falls back to defaults for unknown values. The keys `1` to `3` switch views (`controller.ts`).
3. The Delegated view (`views.ts`, `delegated`) already has the parts this view needs: a toolbar with a "Group by" segmented control, `matches(c, …)` for the filter, `inOrder(…, c.order[kind], …)` for the order given on the Map, group headers with counts, and `foldRow` for folded groups and "N more" rows, whose open state lives in `c.state.opened`.
4. The project node page (`views.ts`, around line 966) draws an inbox as `taskRow(doc, t, [], { pull: true, … })`: 8 rows, then a `foldRow` keyed `inbox:<path>`. Pull, check and open source are wired through `data-pull`, `data-check` and `data-src` in `controller.ts`, and work on any row that carries them.
5. The change `add-map-week-navigation` is being implemented in the same files and adds a shown-week state to the Operational view.

## Goals / Non-Goals

**Goals:**
- One view that answers "what waits, where, and since when" and lets the user pull from it while planning.
- Reuse the Delegated view's toolbar, grouping, ordering and folding, and the project page's inbox rows. No new row type.
- No change to core or the CLI.

**Non-Goals:**
- Drawing inbox tasks on the Strategic mind map.
- Bulk actions (pull several, move between inboxes), editing a task's text, or reordering tasks inside an inbox.
- An inbox for a week other than the active one.

## Decisions

### 1. A fourth view, not a panel inside Operational

`VIEWS` becomes `["strategic", "operational", "delegated", "inbox"]`, with the key `4`. The user compared both options on his own data and chose the separate view. A panel inside the Operational view would push the week below 165 rows, and a separate view keeps each screen about one question. The Operational view keeps a single count line (Decision 5), so the inbox still sits one step away while planning.

### 2. The view reads `plan.tasks` through the same predicate as the CLI

The view takes `plan.tasks.filter(t => t.place === "inbox" && isOpen(t.status))`. `isOpen` already comes from `@exoglia/core`, so the view and `exo plan tasks --place inbox` cannot disagree. A test asserts it (spec "Same data as the command line").

Alternative considered: grouping inbox notes by file (`plan.inboxes`). Rejected. A labelled line of `Plan/INBOX.md` belongs to a project, and grouping by file would split that project's tasks over two groups.

### 3. Grouping is its own saved field

`MapState` gains `inboxBy: "circle" | "project" | "age"`, default `"circle"`. It does not reuse `by`, the Delegated grouping, so switching one view never changes the other. `parseState` validates it like `by`.

- **circle**: one section per circle, ordered by `inOrder(…, c.order.circle, …)` with circles in the vision's order. Inside a section, one group per project, ordered by `c.order.project` and then by size. A task with a circle and no project goes to Unsorted (Decision 4).
- **project**: one flat list of project groups, ordered by `c.order.project` and then by size.
- **age**: one flat list of rows, sorted by `ageDays` descending, with `null` last. Each row names its project in its meta.

### 4. Unsorted is every inbox task without a project

A task whose `projectPath` is null forms the group "Unsorted", listed after every other group in both grouped modes. In practice these are the unlabelled lines of `Plan/INBOX.md`. A circle-only label is rare there and would make a one-task group per circle, so those tasks join Unsorted too, and their row shows the circle.

### 5. The Operational line is a count only

On the active week only, the week level gets one line: "N tasks wait in M inboxes", with an "Open Inbox" button that sets `view: "inbox"`. M counts groups with at least one open task, Unsorted included. Once week navigation lands, the line is hidden when the shown week is not the active one.

### 6. Groups start folded, and their state lives where every fold lives

A project group is a `foldRow` keyed `inboxv:<project path>` (or `inboxv:unsorted`), and its open state is kept in `c.state.opened` like every other fold, so it is kept across restarts and devices (spec "Folds are kept"). The key differs from the project page's `inbox:<path>` so that opening a group here does not unfold the page's "N more" row. An opened group shows 8 rows, then a nested "N more" `foldRow` keyed `inboxv-more:<path>`. While the filter is not empty, every group that holds a match is drawn open, without changing the saved state.

### 7. The group header and the row reuse what exists

The header carries the project's name, a status chip, the count, "oldest Nd" from the largest `ageDays`, and a "this week" mark when the project has open `place: "week"` tasks. The mark is a glyph plus a text label, never colour alone. Rows use `taskRow(doc, t, meta, { pull: true, … })` as on the project page. The meta adds the ticket key, owner, due date (with the existing overdue glyph when `due < today`) and age. The filter matches text, ticket key, project and owner through `matches`.

### 8. The tab shows the waiting count

The Inbox tab label is "Inbox" followed by the total count of open inbox tasks. It is a plain number, read by assistive technology as part of the label.

## Risks / Trade-offs

- [Two in-flight changes touch `views.ts`, `controller.ts` and `state.ts`] → Implement after `add-map-week-navigation` is finished. Task 1 checks that.
- [165 rows in "oldest first" on the iPhone] → The list is plain rows, like Delegated's largest group. If it proves slow, cap it at the oldest 100 with a "N more" fold row. That is a layout choice and needs no spec change.
- [Most current tasks were imported on the same day, so "oldest first" shows little spread yet] → Ages will spread as new tasks arrive. The ordering is still right.
- [A fourth tab on a narrow screen] → The tab row already wraps. Check it at 390 px.

## Migration Plan

No data migration is needed. A saved state without `inboxBy` parses to `"circle"`, and a saved `view: "inbox"` read by an older plugin falls back to Strategic through `parseState`. To roll back, ship the previous plugin build. Nothing in the vault changes.
