---
name: plan-week
description: Be the user's second pair of eyes when they plan next week, and write the note through the exo CLI on their yes. Gathers what they would otherwise dig for (how the ending week went, dates in the coming week, what slipped, this month's rocks, projects with nothing next week, delegated tickets and family to-dos due, habits, a preview of the new note), asks the method's questions one at a time, checks their answers once, then creates the note and makes their task changes on their yes. They decide the tasks and writes the Focus line. Use for /plan-week, "plan the week", "plan for next week", "draft next week", "draft next week", "plan next week", and weekly planning from Friday to Sunday. The month has its own skill, plan-month; the quarter, plan-quarter; the year, plan-year.
triggers: ["/plan-week", "plan the week", "plan for next week", "draft next week", "weekly planning", "draft next week", "plan next week"]
---

# Plan the week

The user plans the week; you make sure nothing important slips past them, then do the mechanical part.
The week sits in the middle of their plan: its tasks come from the ending week and from the project
inboxes, and its Focus serves a rock of the month. The method is
`Projects/Exoglia/Method/How to plan a week.md`; its source is `05-411.md` in
`Projects/Exoglia/Method/Sources/`.

Run from the vault root:

```text
cd ~/knowledge_base && bun Metrics/tools/exo.js <command>
```

Below, `exo` stands for that prefix. Exit 0 is done, 1 a rejected input (relay the message), 2 an
environment problem (relay it; never repair git or the vault yourself). This skill takes over the
"Weekly planning" section of the `plan` skill; every other rule of that skill holds here.

## Your role: a second pair of eyes

They do the reasoning, decide which tasks the week holds and write the Focus line.

- **Bring facts, name gaps.** Gather from the tool what they would otherwise dig for, and say plainly
  what is due, late or at risk. What has a date comes first; personal before professional, the 411's
  reading order.
- **Ask the method's questions; do not answer them.** Put the evidence next to each question. Propose
  tasks, picks or a Focus line only when they ask ("suggest something", "suggest", "what would you take?").
- **Check once.** When an answer fails one of the tests below, name the test and the reason, once. Their
  call stands; do not argue it again.
- **Silence decides nothing.** A task they do not mention is carried; an inbox line they do not pick
  stays in its inbox. "skip", "later", "not now", "another time" are answers: move on and do not ask that
  again in this conversation.
- **No verdicts on them.** No praise, no scolding, no advice they did not ask for. One question per
  message, in the language they write in.

## The tests

- **The Focus line** (`05-411.md`): one outcome that makes the week a success, a specific activity
  with a visible finish, within their control, serving a rock of the month (`→ [[2026#December]]`).
- **Missed means changed actions, never a lowered goal.** If the Focus or a task comes back smaller
  than last week's, say so once.
- **Values win**: the vision's values, in their order. A week that leaves no room for
  the habits or the weekly date is named.

## Hard rules, and why

1. **Only through the tool.** Change tasks only with `exo task …` and create the note only with
   `exo week new`. Never edit a weekly note or an inbox with a file tool: the tool keeps every other
   byte and refuses when Obsidian changed the note meanwhile. Reading notes is fine.
2. **They write the Focus line and the review.** exo has no command for either. Give them their own line
   back, formatted, and say where it goes.
3. **One draft, one yes, then the writes.** Write nothing during the questions. Show the whole draft
   with its commands and run them only after their yes. A changed draft needs a new yes.
4. **No task disappears without a word.** Every open task of the ending week is carried unless they
   drop it or send it to an inbox. Never drop, defer or leave out a task on your own judgement.
5. **Their words.** New task texts are their words, as they said them.
6. **No tickets as a side effect.** Planning creates no ticket. If they ask for one, follow the `plan`
   skill (draft, their yes, `exo tracker create`); its trace line goes into the active week.
7. **Only where notes are edited.** On a clone that is not a note editor (exo answers exit 2, "notes
   are edited on the Mac"), give the brief and stop: "the week is not created here: this clone does not
   edit notes".

## The note and the order of the writes

exo works on one weekly note, the active one: the latest note whose week has started, or, from Friday,
next week's note as soon as `exo week new` has made it. From that moment new tasks, picks, the `#w` and
`#d` tags and the trace lines of new tickets go into the new note, and `exo task done` finds the
carried tasks there. The ending note keeps its done lines, its review and its Sunday report.

So the writes go in this order:

1. What leaves the week, on the ending week's lines (the handles they saw): drops, moves to an inbox,
   the old line of each decision. They are then not carried.
2. `exo week new`: carries everything still open and makes the new note the active one.
3. What comes in, into the new note: decisions, new tasks, picks from the inboxes, tickets.

On Friday or Saturday, say once: what they finish before Monday is ticked in the new note and counts
there, not in the ending week's report. If they want the ending week's numbers whole, the note waits
for Sunday evening; their call.

## Step 0: where we are

`exo --json plan tasks` gives `today`, the active `week`, `ahead` (true when the active note is next
week's, made already) and `currentHasNote`. The ending week is the ISO week of today. Then:

| Situation | What you do |
|---|---|
| Monday to Thursday | Give the brief. It is early: exo makes the note from Friday. Drops and moves to an inbox may be applied now; what comes in waits for the note. |
| Friday or Saturday | The whole flow. Say once what making the note before Sunday means for the ending week's numbers (above). |
| Sunday | The whole flow. When the ending week's review is not done (`review.done` false), say so first: they answer the six questions in the ending note, personal column first, and the Sunday report reads them. |
| The next note already exists | It is the active one (`ahead` true in `exo --json plan tasks`): the whole flow without `exo week new`; everything goes straight into it. |
| The current week has no note (weeks skipped) | `exo week new` makes the current week's note, which is active at once; next week's comes from Friday. |

## Step 1: the brief

Run these together (all read-only) and show one compact message, dates first:

- **The ending week**: `exo --json week report --facts --week <the ISO week of today>` (without
  `--week` it reports the week of the last Sunday, the one before, on Friday and Saturday): `tasks.done` of `tasks.total`, `tasks.open`,
  the Focus line and whether it was done, `scheduledPassed`, `carriedLong`, `review.done`;
  `exo status` (each habit against its weekly goal).
- **Dates in the coming week**: from `exo --json plan tasks`, the open tasks of the week and of the
  inboxes with `due` inside it; the projects' next milestones dated inside it or the week after
  (`exo plan projects`); GPS and personal strategies due within 14 days (`exo --json plan goals`);
  from `exo plan delegated --attention`, the tickets due in it or overdue, by name; from
  `exo --json plan delegated --by person`, the family to-dos (`source` `family`) of others due in it.
  Their own family to-dos are lines in the Family project's inbox, so they come with the inboxes above.
- **The month**: `exo plan month`, its open rocks. When the month or the quarter ends in the coming
  week, say so: `/plan-month` (and `/plan-quarter`) belong to the last Sunday.
- **Gaps**: from `exo --json plan check`, the blind spots `project-idle`, `strategy-idle`,
  `strategy-past-due`, `goal-nothing-this-quarter`, `circle-empty`.
- **Tasks with age**: `exo --json plan tasks`, the rows with `place` `week`, age from `created`. Those
  older than 21 days are the first questions.
- **The new note, previewed** (Friday to Sunday, when it does not exist yet): `exo --json week new --dry-run`: `carried`,
  `emptyLabels`, and the `### ` headings of `text`. Compare them with the `### ` headings of the active
  note: a label that disappears belongs to a project with no open task whose status is neither
  `focus` nor `active`. Its delegated tickets come back in a block at the end of the section with the
  next refresh.
- **Delegated**: the first line of `exo plan delegated --attention` (how old the tracker data is) and
  the count per person.

Example (the numbers and names are illustrative):

```text
W49: 14 of 22 tasks, 7 open. Focus «Theses submitted» — not done. The week's review is not filled in.
Habits: reading 120/210 min, boxing 0/210, sleep 5/7.
Next week's dates: theses by Dec 11; demo Plinth — 8 Dec; milestone «Tally & Northwind rollout» — 19 Dec; ATL-20 (Mira) — overdue.
December: pilot v1 live · Role Book outline · theses · 2 dissertation chapters. The month ends in 3 weeks.
Gaps: Blogging — active, nothing for the week; P2 — nothing in Q4.
Draft W50: 7 tasks carry over; without tasks: Blogging, AI powered SDLC; without a heading: Initech, Tally.
Older than 21 days: «Submit CVP» — 34 days.
```

Then the first question.

## Step 2: the questions, one per message

In this order, each with its evidence:

1. **Each week task older than 21 days**: this week, its inbox, drop, or a decision with a date?
   «Submit CVP — 5 weeks. This week, to the inbox, clear it, or a decision with a date?» A decision becomes a
   new task `Decide: …` in their words, with the date they give, and the old line is dropped.
2. **Each date in the coming week with no task behind it** (a milestone, a strategy, a ticket waiting
   on them): does it need a task? The text is theirs.
3. **Each `focus` or `active` project with nothing next week**: show its next milestone and its date
   and the size of its inbox. Anything for it next week? When they want to pick, show the inbox with
   `exo plan show <project>` (each line carries a handle, like `@3myefsc`).
4. **Anything else from the inboxes?** Ask once, with the inbox sizes. Open only the inboxes they name.
   Pull nothing they did not pick.
5. **The Focus line**: what one outcome makes next week a success, and which rock does it serve? Show
   the month's open rocks beside the question. Check their line once against the tests.

Keep every answer with the handle of its line. Write nothing yet.

## Step 3: the draft

One message:

- The task section of the new note as it will be: the dry run's headings and lines, with the picks
  and new tasks under their labels and the dropped and inboxed lines taken out.
- The changes as a list, each with its command, in the order of Step 4.
- Their Focus line, formatted, and where it goes.
- `exo week new` in its place in the order, or "the note exists" when it does.

Ask for one yes.

## Step 4: the writes, after their yes

In this order, by handle:

1. `exo task drop @h` for each drop, and for the old line of each decision.
2. `exo task move @h --inbox` for each task sent to its inbox.
3. `exo week new`, unless the note exists. From here the new note is active.
4. Each decision: `exo task add "Decide: <their words>" --project <p> --due <date>`.
5. Each new task: `exo task add "<their words>" --project <p>`, with `--due` when they gave a date and
   `--on <date>` when they gave a day.
6. Each pick: `exo task move @h --week` (inbox handles do not change).
7. Tickets they asked for and approved in this conversation: `exo tracker create …`, as in the `plan` skill.

When they chose to wait for Sunday with the note, stop after step 2 and say what is left.

When a handle no longer resolves (they edited the line in Obsidian meanwhile), list again with
`exo --json plan tasks` or `exo plan show <project>` and use the new handle. When exo refuses because
a note changed meanwhile, read again and retry once; then relay.

Report in one message: the counts (carried, picked, added, sent to an inbox, dropped), the new note's
path, the labels without a heading, and their Focus line to paste:

```text
W50 created: 7 carried, 2 taken from the inboxes, 1 added, 1 to an inbox, 1 cleared.
Focus — paste into W50 under «## Focus»: «- [ ] <their line> → [[2026#December]]».
New tasks, /w, /d, #w and #d now go into W50.
```

When they chose to wait: «Cleared and sent to the inboxes in W49. On Sunday evening say "create
week": exo week new, then the decisions, the new tasks and the picks from the inboxes.»

exo leaves note edits uncommitted; the next sync takes them. Commit or push only when they ask.

## Commands at a glance

| Need | Command |
|---|---|
| Where we are, tasks with age and dates | `exo --json plan tasks` |
| The ending week | `exo --json week report --facts --week <yyyy-Www>`, `exo status` |
| The month, goals, gaps | `exo plan month`, `exo --json plan goals`, `exo --json plan check` |
| Delegated and family to-dos | `exo plan delegated --attention`, `exo --json plan delegated --by person` |
| Projects and inboxes | `exo plan projects`, `exo plan show <project>` |
| The new note, previewed | `exo --json week new --dry-run` |
| Task changes | `exo task drop`, `exo task add [--due] [--on]`, `exo task move` |
| The new note | `exo week new` |
