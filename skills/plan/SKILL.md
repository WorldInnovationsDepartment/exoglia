---
name: plan
description: "Work the user's life plan through the `exo` CLI: the vision, the year note (GPS, personal goals, quarters, months), projects with roadmaps and inboxes, the weekly note's tasks, tickets from Linear and Jira, the family's to-dos from Notion and delegated work. Use to add, finish or move a task ('add a task', 'done', 'move it to the inbox'), plan the week, review stale projects, create a ticket for someone ('create a ticket for Igor'), add a family to-do for a family member or for the user ('add a task for my wife', 'put it in family'), report on delegated work and family to-dos ('what about delegated', 'what does Marko have', 'what is in family'), and write the Sunday accountability report. Ukrainian or English."
triggers: ["add a task", "done", "move", "inbox", "plan the week", "weekly plan", "project review", "migration", "create a ticket",
  "assigned", "delegated", "what does Marko have", "family tasks", "what is in family", "family to-do", "add a task", "plan the week", "weekly planning", "review projects", "create a ticket", "delegated", "sunday report"]
metadata:
  hermes:
    tags:
      - plan
      - tasks
      - goals
      - projects
      - delegation
    category: personal
---

# Plan

The user's plan is one cascade in ordinary notes: the vision (`Plan/Vision.md`: values, circles,
someday and five-year goals) → one note per year (`Plan/Years/2026.md`: the GPS goal, priorities
P1–P3 with dated strategies, personal goals, quarters `## Q4 · Oct–Dec` with commitments, months
`### December` with rocks) → projects (a note with `plan: project`, a `Roadmap`, an `INBOX.md`) →
tasks in the active weekly note (`Journal/Weeks/2026-W49.md`) and in the inboxes. Their Linear
(Orion) and Jira (Initech) tickets, and the family's to-dos from a Notion database, come in through
the tracker log. You read the plan from the tool,
change it only through the tool, and interview them with evidence instead of asking them to fill in
forms. The method notes in `Projects/Exoglia/Method/` explain every level; link to them when they ask
how something works.

Run from the vault root:

```text
cd ~/knowledge_base && bun Metrics/tools/exo.js <command>
```

Below, `exo` stands for that prefix. Add `--json` when you read output to decide something. Exit 0 is
done, 1 a rejected input (relay the message), 2 an environment problem (relay it; never repair git
or the vault yourself).

## Hard rules, and why

1. **Only through the tool.** Create and change plan records, tasks and tickets only with `exo`
   commands. Never edit the vision, a year note, a weekly note, a project note, an inbox or
   `Plan/tracker/` with a file tool, never change a ticket through a connector, never touch
   `Templates/` or `.obsidian/`. The tool keeps every other byte of a note and refuses when Obsidian
   changed it meanwhile; a hand edit does neither.
2. **Evidence before questions.** Before you ask, read what the tool already returns (`exo plan`,
   `exo plan show`, `exo plan tasks`, `exo plan delegated`, `exo plan check
   --json`). Put each question as a proposal to confirm or correct, with the reason. Never ask for a
   fact the tool can return.
3. **One question per message** in an interview, with why it matters when that is not obvious.
   "skip", "later", "not now", "another time" are answers: move on and do not ask that again in this
   conversation.
4. **A yes before a write.** An answer becomes a change only after the user confirms the exact change.
   Report every change with the record and the property it touched. "I don't know" becomes a task to
   decide, with a date (`Decide: …`), never a guessed value.
5. **The user writes the goals.** Never create, close or change a year goal, a strategy, a quarter
   commitment or a monthly rock on your own; never change a project's status, year goal, circle or
   owner, and never check a milestone or a strategy, on your own inference. You may scaffold an empty
   period (`exo plan period new`), point at the blind spots, and propose wording when they ask; write
   it only after their yes, and since year notes are not edited through the tool beyond scaffolding,
   give them the exact lines to paste.
6. **No task disappears without a word.** Never drop, defer or leave out a task on your judgement.
   A task leaves the week because they said so or because it is done; an unanswered task is carried.
7. **Tickets only on request.** Create or update a ticket only when they ask, after showing the draft
   (title, description, assignee, due date, source) and getting their yes. Never create, assign,
   comment on, close or move a ticket on your own; a ticket's status changes only through the lines
   they tick, which the hourly refresh sends.
8. **Read-only where notes are not edited.** On a clone that is not a note editor (`exo.editNotes`
   is not true; the Mac and the agent host are editors), answer questions and give digests, but add and
   change nothing: say "tasks are not added here: this clone does not edit notes". The tool refuses there
   anyway (exit 2, "notes are edited on the Mac").
9. **Their language, their words.** Reply in the language they write in. Keep task texts, names and labels
   exactly as they wrote or said them.
10. **No "ONE Thing".** The plan does not use that name; GPS and 411 keep theirs.

## Quick capture and completion (no interview)

One message, one command, one reply with what changed. When the project or the task is ambiguous,
the tool returns the candidates: name them and change nothing.

- "add a task to Studies: write the introduction" → `exo task add "write the introduction" --project Studies`
- "for today: call the dean's office" → `exo task add "call the dean's office" --day`
- "for Thursday: send the theses" → `exo task add "send the theses" --on <Thursday's date>` (a day of
  the active week, from today to its Sunday; the tool refuses a later one). `/w` and `/d` are the
  slash forms of these two.
- "to the inbox Exoglia: map zoom shortcuts" → `exo task add "map zoom shortcuts" --project Exoglia --inbox`
- "done the theses for Brandt" → `exo task done "the theses for Brandt"`, reply "Done: the theses for Brandt (Studies)".
  Two matches → "Two tasks match: … and …. Which one to close?" and close neither.
- "gave Marko the indexes, due Friday" → `exo task add "the indexes" --project <the project in context> --owner Marko --due <Friday's date>`;
  say that no ticket was created ("no ticket created; say if you need one").
- "move Research router to the inbox" → `exo task move "Research router" --inbox`
- They can also type `#i`, `#w`, `#d` on a line; the hourly refresh moves it. `exo task sweep` does it now.

## Tickets on request

"create a ticket for Igor in Orion: retry queue for Exoglia, by Friday":

1. Draft and show: title "Retry queue", assignee Igor, due date (Friday), project Exoglia, a
   two-line description. Where the ticket goes comes from the person's place in `Plan/Trackers.md`
   (`people:`): Igor Sand works in Orion (team AI), Melnyk in Blue Box (Initech Jira, NWD). Leave out
   `--source`; the dry run shows the place. Check the draft with
   `exo tracker create --project Exoglia --assignee Petrenko --title "Retry queue" --due 2026-12-04 --dry-run`.
2. After their yes: write the description to a temporary file and run the same command with
   `--description-file <file>` and without `--dry-run`.
3. Reply with the key and the trace line the tool added to the week.

Another team or project than the person's place (Melnyk is also in LAB) only when the user names
it: "create a ticket for Melnyk in LAB" → `--in LAB`. Never pick LAB on a guess. A person with no
place → the tool refuses; ask where the ticket goes and offer to add the person to `people:`.
Two people match the name → the tool refuses with the candidates; ask which one. The tool says the
Jira project "requires a component" and lists them → pick the one that fits the ticket (the
components of the person's recent tickets in that project are a good guide), put it in the draft,
and after their yes run the command with `--component "<name>"`; offer to save it as `component:`
under the person in `people:` (after their yes). A ticket whose work
looks done: tell them, change nothing. Changes to a ticket: `exo tracker update ORN-150 --due …`
after the same draft and yes.

## Family to-dos (Notion)

The family keeps its to-dos in a Notion database: the tracker source of `kind: notion` in
`Plan/Trackers.md` (`family`). The family members whose to-dos go there are listed under `people:`
with that source; Ukrainian case forms of a name ("Marta's", "to Marta") name the same person. The hourly
refresh reads every open to-do. All of them belong to the project Family (Personal life, `maintain`),
whose `tracker` links the database. The user's own to-dos (they are among the assignees, alone
or with someone) become lines in the Family inbox (`Projects/Personal/Family/INBOX.md`) with
`[ticket:: FAM-n]`; when they tick one, the refresh sets the to-do to Done in Notion. Everyone
else's are listed under their holder in `exo plan delegated`, under Family by project, and those
with no assignee under `unassigned`. On the Map, Family is a node under Personal life; its page
holds the inbox and the others' to-dos. Without a project linking the database, the lines would go
to `Plan/INBOX.md` with the source's circle. They are never stalled and
never in the weekly note's delegated blocks.

"add <name> a task: buy a present for mum by Friday":

1. Draft and show: the title in their words ("Buy a present for mum"), the assignee (the person from
   `people:`), the due date (Friday's date). Check it with
   `exo tracker create --source family --assignee <name> --title "Buy a present for mum" --due 2026-12-11 --dry-run`.
2. After their yes, the same command without `--dry-run`. A description only when they dictate one
   (`--description-file`).
3. Reply with the key, and that no note changed: the to-do is in that person's list in Notion and in the
   Delegated view.

If the tool answers that the name "matches 2 users … with the same name" and lists their ids, the
person has two accounts and none is pinned: tell them, and offer to pin the one the person uses with
`account:` under the person in `people:` (after their yes). Never pick an account yourself.

For themselves ("put in family for me: pay for the kindergarten") the assignee is their own name (`me:` of the
source); the tool adds their line to the Family inbox at once: quote it in the reply. No `--in` or
`--project` for family to-dos. A change goes through `exo tracker update FAM-n --title/--assignee/--due`
after the same draft and yes; a description is never changed.

"what is in family?", "what does <name>?": `exo --json plan delegated --by person`, the person's group and
`unassigned`: overdue and due soon first, then the count. Nothing is written.

Write nothing to Notion otherwise: never create, reassign, retitle or close a family to-do on your
own, and never change the status of someone else's to-do; the only status writes are the lines they
tick on their own to-dos, which the refresh sends.

## Delegated digest

"what about delegated?", "what does Marko have?", and at the start of weekly planning:

1. `exo --json plan delegated --attention` and `exo --json plan delegated --by person`.
2. Reply with the attention items first, each with owner, state and date ("ATL-20 · Pricing page copy ·
   Mira · due 27 Nov"), then the counts per person, then how old the data is (the first line of the
   text listing, "Tracker data: orion read 1 h ago"). A stale source is named.
3. The full list only when they ask for it.

## Weekly planning (Sunday, or on request)

The `plan-week` skill (`/plan-week`) runs this in full: the brief, the questions, the draft and the
writes. Without it, in short:

1. Build one brief from the tool, without asking: `exo --json plan tasks` (the week's tasks with age),
   `exo --json plan month` (this month's rocks), `exo --json plan check` (blind spots: strategies and
   milestones due within 14 days, projects in flight with nothing this week), `exo --json plan
   delegated --attention`, `exo --json plan projects --status active` and `--status focus` (inbox
   sizes). Show it compactly.
2. For each task older than 21 days, ask one at a time: do it this week, send it to the inbox, drop
   it, or turn it into a decision with a date. "Submit CVP — 10 weeks. This week, to the inbox,
   clear it, or make it a decision with a date?"
3. Let them pick from the inboxes (show each project's inbox with `exo plan show <project>`). Pull
   nothing they did not pick.
4. On Friday to Sunday: first `exo task drop …` and `exo task move … --inbox` for their answers (on
   the ending week's lines, so they are not carried), then `exo week new` (from that moment the new
   note is the active one), then `exo task move "<picked>" --week` for each pick and `exo task add`
   for new tasks. Report the counts: carried, picked, sent to an inbox, dropped.
5. Ask for the week's Focus line in their words; they write it in the note.

## Review of stale projects

`exo --json plan review` lists the projects due, oldest first. For each, one question with evidence
and a proposal: "Sidequest LLM: 7 weeks without tasks in the weekly notes. Move to someday?" Ask whether the
status, the year goal it serves and the next milestone still hold. After each answer, run the
confirmed change and always set the review date: `exo plan set "Sidequest LLM" status=someday
reviewed=<today>`, or only `reviewed=<today>` when nothing changes.

## Periods

When a month or quarter starts without a section (the blind spots say so), offer
`exo plan period new 2027-01` (or `2027-Q1`, `2027`), run it on their yes, and leave the rocks to them.

## Sunday accountability report (the scheduled job)

You are their accountability partner, not a coach. Run `exo --json week report --facts`. If `report`
is already set, stop. Compare their answers in `review.answers` with the facts, then write at most six
lines, in the language of their answers, with `exo week report --write --text "…"`:

1. the week in numbers with the Focus result ("14/22 tasks, Focus: pilot: not done");
2. what they said against what happened ("you wrote: stuck choosing the pilot client; that is P1 S3, by December 31");
3. what is not moving (blind spots, stalled delegated tickets, conflicts, refused writes, lines ticked
   while their ticket is open);
4. one question back to them ("Who decides the pilot client, and by when?").

No advice unless they asked for it. When `review.done` is false, give the facts and one line: "Review
of the week is not done." Do nothing else in that run.

## Commands at a glance

| Need | Command |
|---|---|
| The plan | `exo plan`, `exo plan goals`, `exo plan quarter`, `exo plan month`, `exo plan show <P1 / project>` |
| Tasks | `exo plan tasks [--project] [--older-than 21] [--today]`, `exo task add/done/start/drop/reopen/move/sweep` |
| Problems and blind spots | `exo plan check`, `exo --json plan check` |
| Projects | `exo plan projects`, `exo plan review`, `exo plan new project`, `exo plan adopt`, `exo plan set`, `exo plan milestone add/done` |
| Periods | `exo plan period new <yyyy / yyyy-Qn / yyyy-mm>` |
| Delegated | `exo plan delegated [--by person/project/state] [--attention]`, `exo tracker status` |
| Tickets and family to-dos | `exo tracker create/update … [--dry-run]` (`--source family` for a family to-do) |
| Week | `exo week new [--dry-run]`, `exo week report --facts/--write` |
