# Design

## Context

See proposal.md for the motivation and specs/plan-family-todos/spec.md for the behaviour. The tracker machinery of `add-life-map` is built and running hourly for Linear (`orion`) and Jira (`initech`). What a third kind meets in the code (exoglia):

- The trackers note is parsed by `readTrackers` in `packages/core/src/plan/records.ts`. `TRACKER_KINDS` is `["linear","jira"]`, and kind-specific fields are checked by hand-written branches.
- A source is reached through the client interface in `packages/cli/src/tracker/client.ts` (`me`, `watched`, `byKeys`, `target`, `setState`, `users`, `create`, `update`). Four places choose between the two kinds with an if/else that sends anything that isn't Linear to Jira: `baseUrl` and `makeClient` in `client.ts`, `settingNames` and the variable filter in `credentials.ts`, and `placeFor` in `tracker-requests.ts`.
- A ticket key must match `^[A-Za-z][A-Za-z0-9_]*-\d+$` in the log validator, the `ticket` field of task lines, `exo check`, key sorting and prefix-clash handling. Keys are upper-cased for matching everywhere.
- "Own" is a snapshot whose `watch` holds `assigned`, or whose assignee is the pull's `me`. "Delegated" is open, watched and not own. Unassigned tickets are listed under "unassigned". A ticket has one `assignee`.
- The HTTP helper has a timeout but no retry. Its error detail reads only Jira's error shape.
- Tests reach fake trackers (`FakeLinear`, `FakeJira` in `packages/cli/test/helpers/fake-tracker.ts`) through `EXO_TRACKER_URL_<SOURCE>`, with `EXO_CREDENTIALS` pointing nowhere.
- The Notion database (read on 2026-12-04) has the properties `Task name` (title), `Status` (status: "Not started", "In progress", "Done" in the groups To-do, In progress and Complete), `Assign` (people) and `Due` (date). It has no ID property yet. The integration behind `FAMILY_NOTION_TOKEN` also sees other pages and databases of the family workspace.

## Goals / Non-Goals

**Goals:**
- Notion is a client like the other two. Everything above the client (the log, own lines, status sync, the write ceiling, listings, the Map, the report) works unchanged or through settings, not through Notion special cases.
- Every place that picks a kind becomes an exhaustive switch, so a fourth kind can never fall into Jira by accident.

**Non-Goals:**
- Reading page contents, comments or other databases of the family workspace (Goals, People).
- More than one assignee in the model.
- Linking a project to part of a Notion database. A project links to a whole `notion` source or to nothing (decision 12).
- Telegram capture of family to-dos: that belongs to the planned `add-task-intents` change.

## Decisions

1. **The source names its properties.** The declaration in `Plan/Trackers.md`:

   ```yaml
   - id: family
     kind: notion
     database: abcdefabcdefabcdefabcdefabcdef12
     me: Alex Morgan
     circle: Key relationships
     properties: { status: Status, assignees: Assign, due: Due, key: ID }
   ```

   The title property is found by its type, since a database has exactly one. The others are named, because a database can hold several date or people properties, and a rename in Notion should fail loudly rather than switch silently to another property. Alternative considered: detecting every property by type. Rejected because it is ambiguous as soon as a second date property is added. The circle is chosen with the user at setup (task 5.2).

2. **A Notion client, `packages/cli/src/tracker/notion.ts`, behind the existing interface.**
   - `me` resolves the declared name among the workspace's users. It falls back to the people seen on the database's pages when the integration may not list users.
   - `watched` queries the database for every to-do whose status is not in the group Complete, page by page. Each result is `assigned` when `me` is among its assignees and `watched` otherwise, so nothing above the client needs to know that Notion has no watching.
   - `byKeys` queries by the ID property's number. It is used only for to-dos that left the open list or that a line carries, which is a handful per run.
   - `target` reads the database's status groups and returns the single option of Complete or In progress, or no target with the reason.
   - `setState` patches the page's status.
   - `create` posts a page with title, assignee, due date and the description as paragraph blocks, then reads back its ID.
   - `update` changes title, assignee and due date. A description update is refused for this kind, because replacing page content is a different operation from Linear's and Jira's field update and nobody has asked for it.

   The snapshot maps as follows:
   - key: the ID's prefix and number
   - url: the page URL
   - title: the plain text, through `safeTitle`
   - state: the status option's name; type: from its group (decision 4)
   - author: the creator's name
   - due: the date part of `Due`, in `exo.tz` when it has a time
   - `created_at` and `updated_at`: Notion's created and last-edited times
   - `state_since`: null, since Notion has no state history. The existing rule then counts from the first snapshot or the last edit, which understates time in a state and never overstates it.
   - `part`: null; `watched`: true

3. **Keys come from Notion's ID property (`unique_id`) with the prefix `FAM`.** Notion numbers the existing pages when the property is added and every new page after that. `FAM-12` passes every key rule unchanged and is the number Nora sees in Notion. Alternatives considered:
   - A key made from the page id (`FAM-abcdefab`): rejected, because it isn't a number, breaks sorting and the key pattern, and is visible nowhere in Notion.
   - A text property filled in by the tool: rejected, because it writes to every page.

4. **Status groups map to types: To-do is `todo`, In progress is `started`, Complete is `done`.** Notion has no cancelled group, so a "Won't do" option in Complete is `done`, and the target rule (one option per group) then refuses to write until the trackers note names the option, as `done_state` already does for Linear. A group with another name fails the source, because Notion's three groups are fixed and a fourth would mean the API changed.

5. **One holder per to-do.** the user when he is among the assignees, otherwise the first assignee in alphabetical order, otherwise none. The log keeps its single `assignee`. Alternative considered: co-assignees in the model and the log. Rejected for 5 shared to-dos: it would touch the log schema, listings, the Map and the report, while the plan only needs to know who must act, and a shared to-do is the user's to act on.

6. **Attention rules become settings per source, with defaults by kind.** `stalled_days` (today global) and a new `weekly_block` can be set on a source. A `notion` source defaults to no stall and no weekly block; Linear and Jira keep today's behaviour. This keeps the family source quiet without a Notion special case in the delegation code, and leaves room for a future work database in Notion that wants both.

7. **Own lines carry the source's circle.** A line in `Plan/INBOX.md` has no project, so `[circle:: …]` is what places it on the Map; without it the line would show as serving nothing. The field already exists on task lines.

8. **Creation writes at once.** After `create`, the tool records the new to-do's snapshot right away, as it does after a status write. A to-do created for the user gets its inbox line in the same run, so the agent's confirmation can quote it. One created for Nora gets no line: it appears in the Delegated view from its snapshot.

9. **HTTP for Notion.**
   - The API version is pinned to `2022-06-28`, whose database query endpoint this design uses. Notion's `2025-09-03` version moves queries to data sources; moving to it is a later, separate step.
   - The Notion client spaces its requests by 350 ms (Notion allows about 3 per second) and retries a 429 after the `Retry-After` it is given, at most three times. Retries are added as an option of the HTTP helper, so Linear and Jira behave as before.
   - The error detail also reads Notion's `{code, message}`.

10. **Tests use a fake Notion and a made-up family.** `FakeNotion` joins `FakeLinear` and `FakeJira`. It serves a database schema with status groups and an ID property, a query with filters and pages of results, page creation and update, users with e-mail addresses (to prove they never reach the log), and failure modes for a missing property, a missing ID, 401 and 429. The plan fixture gains a third source, `home`, of kind `notion`, with made-up people. No real name or to-do enters the repository.

11. **A person's account can be pinned** (added 2026-12-04, after setup). The real workspace has two accounts named "Nora Vale", and her to-dos are split between them. The user chose not to merge them now and asked to pin her account in the trackers note. A person under `people:` may carry `account`, their user id in the source (for any kind, since Linear and Jira have ids too). Creating and reassigning use it among the users with the person's name. Without a pin, the error for several users with one name lists their ids. Views are unchanged: the holder is grouped by name, so both accounts show as one person. Alternatives considered:
   - Picking the account that last created a page: rejected, because it guesses and changes without notice.
   - Accepting an id in `--assignee`: rejected, because every request would need the id, while the note keeps it once.

12. **A project can hold a whole Notion source** (added 2026-12-05, the user: "all from notion is family project under personal life"). The Map shows inboxes only through projects, so lines in `Plan/INBOX.md` were on no project page, and Nora's to-dos sat under "No project". A project's `tracker` property may now hold the link of a `notion` source's database (`https://www.notion.so/…<database id>`, with or without dashes, with or without the workspace and a title in the path). Every to-do of that source then belongs to the project, ranked as a whole Linear workspace (the loosest link), so a closer link of another project still wins. The user's new own lines go to that project's inbox with no `[circle:: …]` field, since the project names the circle; others' to-dos are listed under the project in Delegated by project and on its page under "Held by others". Without such a project, decision 7 holds unchanged. Lines already in `Plan/INBOX.md` are moved once by `exo task move … --project Family`, keeping their `ticket` fields, so status sync is unaffected. Alternatives considered:
   - `project:` on the source: rejected, because `project` on a source already means a Jira project key.
   - Naming the source id (`tracker: family`): rejected, because every other entry of `tracker` is a link the user can open.

## Risks / Trade-offs

- **[The integration sees the whole family workspace]** → The tool reads only the declared database, and a test proves it. The setup task asks the user to limit the integration's access to the To-dos database in Notion, so a leaked token exposes only that list. The credentials file keeps its permission and location checks.
- **[Family to-do titles live in the vault's git history and on the agent host]** → Approved by the user on 2026-12-04. Page contents are never requested, since queries return properties only, and e-mail addresses are dropped before the log.
- **[Notion changes its API]** → The version is pinned. A changed answer fails the `family` pull, which names the source and stops no other source.
- **[Nora and the user edit the same to-do]** → The existing rule applies: the tracker wins, and the conflict is recorded and named in the Sunday report.
- **[The 14 done to-dos are not imported]** → Only open to-dos are followed, so the plan's history of the family list starts at the first pull. Nothing in the plan needs earlier history.
- **[The ID property is missing at the first pull]** → The source fails with the message to add it. The other sources are unaffected.

## Migration Plan

1. The user adds the ID property with the prefix `FAM` to the To-dos database and limits the integration to that database.
2. The code ships. `exo tracker pull --source family --dry-run` runs against the real database and shows what would be recorded.
3. With the user's yes, `Plan/Trackers.md` gains the `family` source, its circle, Nora Vale as a person whose to-dos go to `family`, and a line stating what may be stored.
4. A real pull, then `exo plan refresh`: the user's open family to-dos land in `Plan/INBOX.md`, and Nora's appear in the Delegated view.
5. (2026-12-05) With the user's yes, the project Family (`maintain`, circle Personal life) is created with `exo plan new project`, its `tracker` names the To-dos database, and the user's open family lines move from `Plan/INBOX.md` to its inbox with `exo task move … --project Family`.
6. Rollback: removing the source from the trackers note stops all reads and writes. The inbox lines stay as plain tasks whose `ticket` fields name a source that is no longer declared. Log lines stay, as the log is append-only.
