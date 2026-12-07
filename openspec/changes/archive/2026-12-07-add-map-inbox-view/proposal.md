# Proposal

## Why

Planning the week means looking at what waits in the inboxes, but the Map shows inboxes one project at a time: a count on each project node and a list on the project's page. About 165 tasks wait in 11 inboxes, and some of them never show up while the user plans: the Family to-dos from Notion, focus projects with nothing in the week, and `Plan/INBOX.md`, which belongs to no project. The decision to give inboxes their own view (option B) was taken on 2026-12-07 after comparing a mockup of both options on real data (https://claude.ai/artifact/JnQUHAYPHhv6prWgD2CuWw).

## What Changes

- The Map gains a fourth view, **Inbox**, after Delegated, opened by its tab and by the key `4`. It lists every open task of every inbox in one place.
- The Inbox view groups by circle (default), by project, or lists all tasks oldest first. It has the same filter as the other views.
- Grouped by circle or project, each project's inbox is one folded group, headed by name, status, count, the age of its oldest task, and a mark when the project has open tasks in the active week. `Plan/INBOX.md` is its own group, **Unsorted**, listed last.
- An opened group shows its first 8 tasks and folds the rest into one "N more" row, like the project page.
- Each row shows its text, ticket key, owner, due date (marked when overdue) and age. The existing actions work on it: pull into the week, check, open the source.
- The Operational view's active week gains one line: "N tasks wait in M inboxes", with a control that opens the Inbox view. It shows no inbox rows.
- The project node page and the Strategic view are unchanged. Inbox tasks are still not drawn as branches of the mind map.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `plan-map`: the Map tab lists four views. Adds requirements for the Inbox view, its grouping and rows, the inbox line on the Operational week, and its match with `exo plan tasks --place inbox`.

## Impact

- Code in `~/my/projects/exoglia`, package `plugin`: `src/map/state.ts` (a fourth view and the Inbox grouping in the saved state), `src/map/views.ts` (the Inbox view and the line on the week), `src/map/controller.ts` (tab, the key `4`, the grouping control), `src/map/rows.ts` (the inbox row's meta), `styles.css` if a row needs it.
- Core needs no new data: every open inbox task already reaches the plugin as a `Task` with `place: "inbox"`, its project, circle, age and ticket.
- Tests in `packages/plugin/test/map.test.ts` against the fixture vault.
- The change `add-map-week-navigation` changes the same files and is still being implemented. This change builds on top of it: the inbox line shows only on the active week, never on a past one.
- No note is written apart from the existing task actions. No CLI command, tracker or agent skill changes.
