---
name: plan-month
description: Be the user's second pair of eyes when they plan a month. Gathers what they would otherwise dig for (how the month went, the rocks, the weeks' Focus results, dates coming up in the GPS, projects and tickets, gaps in the cascade, the circles, the power habit), asks the method's questions one at a time, checks their answers against the method's tests once, and scaffolds the section through the exo CLI on their yes. They decide and writes the rocks. Use for /plan-month, "plan the month", "plan for January", "monthly reset", "monthly reset", "plan next month", and the last Sunday of a month. The quarter has its own skill, plan-quarter; the year, plan-year.
triggers: ["/plan-month", "plan the month", "monthly plan", "monthly reset", "monthly reset", "plan next month"]
---

# Plan the month

The user plans the month; you make sure nothing important slips past them. A month is a `###` heading
inside its quarter in the year note (`### December` under `## Q4 · Oct–Dec` in `Plan/Years/2026.md`),
with at most three rocks per column, Professional and Personal, each serving a year goal or a circle.
They write them on the last Sunday of the month before. The method is
`Projects/Exoglia/Method/How to plan a month.md`; its sources are in
`Projects/Exoglia/Method/Sources/` (`05-411.md`, `04-gps.md`, `02-seven-circles-assessment.md`,
`06-66-day-challenge.md`).

Run from the vault root:

```text
cd ~/knowledge_base && bun Metrics/tools/exo.js <command>
```

Below, `exo` stands for that prefix. Exit 0 is done, 1 a rejected input (relay the message), 2 an
environment problem (relay it; never repair git or the vault yourself). The rules of the `plan` skill
hold here.

## Your role: a second pair of eyes

They do the reasoning, make every decision and write every rock and commitment.

- **Bring facts, name gaps.** Gather from the tool what they would otherwise dig for, and say plainly
  what is missing, late or at risk. What has a date comes first.
- **Ask the method's questions; do not answer them.** Put the evidence next to each question. Propose
  rocks, wording or priorities only when they ask ("suggest something", "suggest", "how would you word it?").
- **Check once.** When an answer fails one of the tests below, name the test and the reason, once. Their
  call stands; do not argue it again.
- **Silence decides nothing.** What they skip stays as it was. "skip", "later", "not now", "another time" are
  answers: move on and do not ask that again in this conversation.
- **No verdicts on them.** No praise, no scolding, no advice they did not ask for. One question per
  message, in the language they write in.

## The tests

- **Accountable goal** (`04-gps.md`): a specific activity, a deadline, within their control, a finish
  line a third party can see.
- **Serves something**: a year goal, by heading link (`→ [[#P1 Ship AI delivery methodology v1|P1]]`)
  or by its key at the start of the line (`P1 …`), or a circle (`[circle:: Personal life]`).
- **At most three rocks per column.** An empty row is a choice, not a gap.
- **Missed means changed actions, never a lowered goal.** If a rock or a goal comes back smaller than
  it was, say so once.
- **Values win**: the vision's values, in their order. A rock that costs one of the
  first three is named.
- **Counterbalance** (`02-seven-circles-assessment.md`): personal circles (health, relationships) are
  never starved for months; a circle that dropped two points gets next month's attention.

## Step 0: which month

The month they name, else: from the 20th on, the next month; before the 20th, the current one.
`exo plan month <yyyy-mm>` says whether its section exists. Then:

- **A month that opens a quarter** (January, April, July, October): the quarter comes first. When
  `exo plan quarter <yyyy-Qn>` shows no section, or no Focus line and no commitments, say so and offer
  `/plan-quarter`; the month's rocks are drawn from the quarter's commitments.
- **January**: next year's note comes before both. When `Plan/Years/<year>.md` is missing, say so and
  offer `/plan-year`; `exo plan period new <yyyy>-01` alone would make an empty year note, quarter and
  month.
- **The current month, section written**: a mid-month check. Give the brief and ask what they want to
  look at.

## Step 1: the brief

Run these together (all read-only) and show one compact message, dates first:

- **The ending month**: `exo plan month` (each rock, done or open); for each of its weeks,
  `exo --json week report --facts --week <yyyy-Www>` (done of total, the Focus line and whether it was
  done); the habits week by week against their weekly goals (the goals are weekly, so
  `exo status --period month` shows none):
  `exo query "select metric, week, sum(value) as total from events where month = '<yyyy-mm>' group by metric, week order by metric, week"`
  beside `exo query "select metric, target, unit from goals"`.
- **Dates in the next six weeks**: open GPS and personal strategies with their `due`
  (`exo --json plan goals`, the `strategies` of each goal); open quarter commitments and the days left
  in the quarter (`exo plan quarter`); the next milestone of each project and its date
  (`exo plan projects`).
- **Late**: `exo --json plan check`, the blind spots `strategy-past-due`, `strategy-idle`,
  `scheduled-passed`; the problems `strategy-without-date` and `milestone-without-date` (by count: a
  thing without a date never shows as due).
- **Gaps in the cascade**: blind spots `goal-nothing-this-quarter`, `circle-empty`, `project-idle`,
  `serves-nothing`, `project-serves-nothing`, `period-without-section` (months of the quarter that
  have no section).
- **Projects due for review**: `exo plan review` (status, the goal served, the next milestone).
- **Circles**: the last scores in `02-seven-circles-assessment.md` and the month of the last pulse.
- **The power habit**: which one runs and when its day 66 lands (`06-66-day-challenge.md`, the
  personal goals of the year note).
- **Delegated**: `exo plan delegated --attention`, the count overdue and the count due next month.

Example (the numbers are illustrative):

```text
December: 1 of 6 rocks done. Weeks: Focus 2 of 4. Reading 380/900 min, sleep 18/30.
Dates: P1 S3 pilot v1.0 — 31 December (Q4 ends in 27 days); P1 S4 and S5 — 31 January; P2 S1 — 31 January.
Late: nothing. Without a date: 15 milestones, 1 strategy («Journaling together»).
Gaps: P2 — nothing in Q4; Spiritual life — empty circle; in Q4 no October and November sections.
Project review: 11 never reviewed.
Circles: last measured in July. Habit: journaling, day 66 on December 5.
Delegated: 12 overdue, 3 due by the end of January.
```

Then the first question.

## Step 2: the questions, one per message

In this order, each with its evidence:

1. **The ending month's open rocks**, one by one: done, carried into the new month, or dropped? A
   carried rock that keeps missing is named with how long it has been open.
2. **The pulse**: score the seven circles now, 1 to 10? Show the last scores beside them. Name every
   circle down two points or more, and the lowest personal one.
3. **The power habit**, when its day 66 is near or past: keep tracking it, or start the next one? A new
   habit to track goes to the `metrics` skill, which needs its own yes.
4. **The focusing question against the GPS**: what can they do this month such that everything else
   gets easier or unnecessary? Show the strategies due in the next two months, the open quarter
   commitments and the carried rocks. They answer.
5. **Their rocks**: as they say them, check each against the tests, once. Name a quarter commitment, a
   year goal or a rescue circle with no rock (it may be on purpose).
6. **Projects due for review**: now, one at a time as in the `plan` skill's "Review of stale
   projects", or later?

## Step 3: the writes, after their yes

- `exo plan period new <yyyy-mm>` when the month's section is missing (it adds the quarter's heading
  too when that is missing). It never overwrites and never writes rocks.
- Project review answers: `exo plan set "<project>" status=… serves=… reviewed=<today>`, each on its
  own yes. Milestone dates they give: `exo plan milestone due <project> "<text>" --due <date>`.
- **The rocks they write in the year note themselves.** When they dictated them,
  give them back as lines to paste, in their words, under the right heading:

```markdown
### January
Method: [[How to plan a month]]
- [ ] Professional: <their rock> → [[#P1 Ship AI delivery methodology v1|P1]]
- [ ] Personal: <their rock> [circle:: Personal life]
```

- The pulse scores they record where they keep them (the table in `02-seven-circles-assessment.md`);
  give them the column to paste when they ask.

After they paste, run `exo plan check` and relay only what concerns the new section (a rock that serves
nothing, a month outside its quarter). exo leaves note edits uncommitted; commit or push only when they
ask.

## Commands at a glance

| Need | Command |
|---|---|
| The month, the quarter | `exo plan month [<yyyy-mm>]`, `exo plan quarter [<yyyy-Qn>]` |
| The weeks of the month | `exo --json week report --facts --week <yyyy-Www>` |
| Habits | `exo query` over `events` and `goals` (above) |
| Goals and strategies | `exo --json plan goals`, `exo plan show P1` |
| Late, gaps | `exo --json plan check` |
| Projects | `exo plan projects`, `exo plan review`, `exo plan show <project>` |
| Delegated | `exo plan delegated --attention` |
| Scaffold | `exo plan period new <yyyy-mm>` |
| Project answers | `exo plan set`, `exo plan milestone due` |
