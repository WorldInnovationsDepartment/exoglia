# Proposal

## Why

The user and Nora keep the family's to-dos in a Notion database, "To-dos", in a family workspace of its own. On 2026-12-04 it held 41 to-dos: 27 open and 14 done. Of the open ones, 6 are the user's, 13 are Nora's, 5 are assigned to both of them and 3 to nobody. None of it reaches the plan: the weekly note, the inboxes, the Map and the Sunday report see only Linear and Jira, so the personal circles look empty on the Map while the family's work sits in a list the plan never reads. The user asked on 2026-12-04 to bring these to-dos in, and answered how they should be treated.

## What Changes

- **A third tracker kind, `notion`, and a source `family`.** `Plan/Trackers.md` declares the To-dos database, the properties that hold its title, status, assignees and due date, the user's own name in that workspace, and the circle the to-dos serve. The token stays in `~/.config/exo/credentials` (`FAMILY_NOTION_TOKEN`).
- **Every open to-do is read, every hour, by the refresh that already reads Linear and Jira.** Notion has no "watching", and this database is the family's one shared list, so all of it is followed. To-dos are recorded in the tracker log like tickets: title, status, due date, who holds it. Page contents, comments and e-mail addresses are never stored.
- **Each to-do has a short key.** the user adds Notion's ID property with the prefix `FAM` to the database, so a to-do is named `FAM-12` in the notes, as a ticket is named `AI-150`.
- **The user's to-dos become his task lines.** A to-do assigned to him, alone or together with Nora, is added once to `Plan/INBOX.md` with its key and the family circle. He brings it into the week with `#w`. Ticking it sets its status to Done in Notion at the next refresh; a change made in Notion comes back to the line.
- **Nora's to-dos are shown, not sent.** They appear under Nora in the Map's Delegated view and in `exo plan delegated`, with their due dates. They are never marked stalled, since family to-dos do not move through states like tickets, and they are not copied into the weekly note's delegated block.
- **To-dos held by nobody are shown as unowned.** They are listed under "Unassigned" in the Delegated view and the listing, as unassigned tickets already are, so they do not land on the user silently.
- **A project can hold the family to-dos** (added 2026-12-05). A project whose `tracker` property links the To-dos database holds every to-do of the source: the user's new to-dos go to its inbox instead of `Plan/INBOX.md`, and Nora's and unassigned ones are listed under it. The vault gets the project Family, in Personal life, with status `maintain`, so the family list is one node on the Map with its inbox and to-dos on its page.
- **New to-dos on request.** When the user asks ("add a task for Nora …"), an agent runs `exo tracker create` with the source `family`, and the to-do is created in Notion for him or for Nora.
- **The rules of the other trackers hold.** At most 10 writes per run, every write recorded, dry runs, a source without its token skipped and named, a failed read that stops no other source.

The user's decision of 2026-12-05: everything from Notion is the Family project under Personal life, with status `maintain`.

The user's decisions of 2026-12-04: the vault may store titles, status, due dates and who holds each to-do; Nora's to-dos are shown under her; shared ones are his and unassigned ones are listed as unowned; a tick sets Done in Notion and to-dos are created only on his request.

## Capabilities

### New Capabilities

- `plan-family-todos`: the family to-dos source: the `notion` tracker kind and its declaration, what is read and how a to-do is keyed and recorded, which to-dos are the user's, Nora's or nobody's and where each kind appears, the writes back to Notion and the creation of to-dos on request.

### Modified Capabilities

None. The tracker rules this change builds on (`plan-delegation`, `plan-schedule`, `plan-map`, `plan-agent-skill`) are defined by the change `add-life-map`, which is not yet archived; their requirements apply to the new source unchanged except where `plan-family-todos` says otherwise. `add-life-map` is archived first.

## Impact

- **Code (exoglia):** a Notion client beside the Linear and Jira clients in `packages/cli/src/tracker/`; the source declaration and its validation in `packages/core/src/plan/`; the own, delegated and unowned rules and the stalled signal per source; `exo tracker pull`, `create` and the refresh; a retry on Notion's rate limit; a fake Notion server for the tests; a Notion database link in a project's `tracker` property. The Map reads the tracker log and needs no change beyond the source's settings.
- **Agent skill:** the plan skill learns family to-dos: creating one for the user or Nora on request, and reading Nora's list.
- **Vault:** `Plan/Trackers.md` gains the `family` source and Nora as a person, after the user's yes. `Plan/INBOX.md` receives the user's open family to-dos at the first refresh. The tracker log gains the source's records. On 2026-12-05 the project Family is created and the user's open family lines move from `Plan/INBOX.md` to its inbox.
- **Notion:** the database is shared with the integration behind `FAMILY_NOTION_TOKEN` (done on 2026-12-04) and gains an ID property with the prefix `FAM` (the user). The integration reads and writes only the To-dos database, through the Notion API version `2022-06-28`.
- **README:** the trackers section names the third kind and its setup.
