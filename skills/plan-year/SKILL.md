---
name: plan-year
description: Be the user's second pair of eyes when they plan a year or renew their GPS. Gathers what they would otherwise dig for (where every priority, strategy and personal goal stands, five-year goals with nothing under them, gaps in the cascade of quarters, months and weeks, the circles, the values, projects serving nothing, dates already fixed next year), walks the method's order (values, circles, someday and five-year goals, the year's goal, priorities and strategies, personal goals, time off) one question at a time, checks their answers against the method's tests once, and scaffolds the note through the exo CLI on their yes. They decide and writes every goal. Use for /plan-year, "plan the year", "plan for 2027", "yearly plan", "new GPS", "year review", "plan the year", "year review", "renew the GPS", in December and in July. The quarter has its own skill, plan-quarter; the month, plan-month.
triggers: ["/plan-year", "plan the year", "yearly plan", "new GPS", "year review", "plan the year", "year review", "renew the GPS"]
---

# Plan the year

The user plans the year; you make sure nothing important slips past them. One note per calendar year,
`Plan/Years/<year>.md`: `## GPS` with one `**Goal:**` line taken from the five-year goal above it, up to
three priorities (`### P1 … [circle:: …]`, dominoes in order) with up to five dated strategies each,
then `## Personal` with personal goals (circle and date) and their strategies, then the quarters and
months. Above the year sits `Plan/Vision.md`: values, circles, someday and five-year goals. They write
next year's note in December; their GPS is a rolling twelve months, renewed each July. The method is
`Projects/Exoglia/Method/How to plan a year.md` and `How to set goals.md`; its sources are in
`Projects/Exoglia/Method/Sources/` (`01-core-values.md`, `02-seven-circles-assessment.md`,
`03-goal-setting-to-the-now.md`, `04-gps.md`).

Run from the vault root:

```text
cd ~/knowledge_base && bun Metrics/tools/exo.js <command>
```

Below, `exo` stands for that prefix. Exit 0 is done, 1 a rejected input (relay the message), 2 an
environment problem (relay it; never repair git or the vault yourself). The rules of the `plan` skill
hold here.

## Your role: a second pair of eyes

They do the reasoning, make every decision and write every goal, priority and strategy.

- **Bring facts, name gaps.** Gather from the tool what they would otherwise dig for, and say plainly
  what is missing, late or at risk. What has a date comes first.
- **Ask the method's questions; do not answer them.** Put the evidence next to each question. Propose
  goals, priorities, strategies or wording only when they ask ("suggest something", "suggest", "how would you
  word it?").
- **Check once.** When an answer fails one of the tests below, name the test and the reason, once. Their
  call stands; do not argue it again.
- **Silence decides nothing.** What they skip stays as it was. "skip", "later", "not now", "another time" are
  answers: move on and do not ask that again in this conversation.
- **No verdicts on them.** No praise, no scolding, no advice they did not ask for. One question per
  message, in the language they write in. The year takes more than one sitting: say where you stopped,
  and the next run picks up from what the notes already hold.

## The tests

- **Accountable goal** (`04-gps.md`): a specific activity, a deadline, within their control, a finish
  line a third party can see. When a goal depends on others (revenue owned by the CEO), ask which part
  is their finish line.
- **The cascade**: the year's goal comes from a five-year goal, each priority from the year's goal,
  each strategy moves its priority. Read bottom-up: each level should make the one above it easier or
  unnecessary.
- **Limits**: at most three priorities, in domino order; at most five strategies each, each with a
  `[due:: …]` date; every personal goal with a circle and a date.
- **Missed means changed actions, never a lowered goal.** If a goal comes back smaller than it was, say
  so once.
- **Values win**: the vision's values, in their order (or the ones they name this year).
  A goal that costs one of the first three is named.
- **Counterbalance** (`02-seven-circles-assessment.md`): go deep on one or two circles, keep the
  others above the line; personal circles (health, relationships) are never starved for months.

## Step 0: what kind of run

- **December**: next year's note. Check whether `Plan/Years/<year+1>.md` exists.
- **July**: the GPS renewal, a new twelve-month goal from the five-year goal.
- **Any other time**: a year review. Give the brief and ask what they want to look at.

**The GPS and the calendar year differ.** Their GPS runs August to July and sits in the year note where
it was written; each goal keeps its own date, so in January the old GPS still shows. In December, ask
them (do not decide): does the new note carry no GPS until the July renewal, or do they write a new one
now? Say what each means: with the first, the Q1 and Q2 commitments serve the running GPS; with the
second, the running priorities need a decision each (carried, done, dropped).

## Step 1: the brief

Run these together (all read-only) and show one compact message, dates first:

- **Where the year stands**: `exo plan goals` and `exo --json plan goals` (each priority and personal
  goal with its strategies, done of total, dates); `exo plan show P1` (and P2, P3) for what serves
  each: commitments, rocks, projects.
- **Late and undated**: from `exo --json plan check`, the blind spots `strategy-past-due` and
  `strategy-idle`, the problems `strategy-without-date` and `milestone-without-date`; open strategies
  dated after the year ends.
- **The cascade**: five-year goals with no year goal or personal goal in their circle; year goals with
  no project; circles with no goal and no project (`circle-empty`); quarters and months of the year
  without a section (`exo plan quarter <yyyy-Qn>` for each); weeks without a note in
  `Journal/Weeks/`.
- **The weeks**, on request: the Focus results since the GPS started,
  `exo --json week report --facts --week <yyyy-Www>` per week.
- **Projects**: `exo plan projects` and `exo plan review`: what serves nothing, what was never
  reviewed, what is `someday` or `maintain` and might be ready to move.
- **Circles and values**: the scores of the last full assessment and pulse in
  `02-seven-circles-assessment.md` with their month; the values in `Plan/Vision.md`.
- **Dates already fixed in the year to come**: five-year and personal goal dates, strategies dated
  into it.

Example (the numbers are illustrative):

```text
GPS (Aug 2026 → Jul 2027): P1 2/5 (S3 pilot — 31 Dec), P2 0/5 (all on 2027), P3 3/5 (defence by Mar 31 2027).
Personal: travel 1/4, Personal ≥8 1/2 («Journaling together» no date), stand-up 1/5.
Five-year goals with nothing this year: 300 people in the network, a boxing tournament, my own songs.
Circles: full assessment in July, no pulses since; Spiritual life — neither a goal nor a project.
Cascade: in Q4 no October and November sections; P2 — no project; 11 projects never reviewed.
Already in 2027: P1 S4/S5 and P2 S1 — 31 Jan; Studies defended — 31 Mar; London by Jun 30; Bali by Oct 31.
```

Then the first question.

## Step 2: the questions, in the method's order, one per message

1. **Each priority and personal goal**: where does it stand, in their words, and what do they take from
   it? Done, carried (as is), or dropped? A goal coming back smaller is named once.
2. **Values** (`01-core-values.md`): still the same five, in the same order?
3. **The seven circles** (`02-seven-circles-assessment.md`): score each, 1 to 10. Show the last
   scores; name the drops of two or more and the lowest personal circle. Which circle is primary this
   year, which is the rescue circle, which idle on purpose?
4. **Someday and five-year goals** (`Plan/Vision.md`): still true? Any to add, drop or re-date?
5. **The year's goal**: based on the five-year goal, what can they do this year such that everything
   else gets easier or unnecessary? (And the GPS timing question of Step 0, in December.)
6. **Priorities and strategies**: up to three, in domino order, up to five dated strategies each. Check
   each against the tests, once; name a five-year goal with nothing under it this year (on purpose?).
7. **Personal goals**: each with a circle, a date and its strategies; the same checks.
8. **Time off first** (`README.md` of the sources: "Block time off FIRST"): holidays, trips and fixed
   dates (a defence, a move) go on the calendar before the rest. They place them; read their calendar only
   when they ask and a calendar connector is there.
9. **Share**: who should hear the someday and five-year goals, the people they affect? Their move; just
   ask.
10. **Q1 and January**: plan them now with `/plan-quarter` and `/plan-month`, or later?

## Step 3: the writes, after their yes

- `exo plan period new <yyyy>` for next year's note when it is missing (it writes the GPS heading with
  an empty `**Goal:**` line and `## Personal`, nothing else). It never overwrites.
- Project changes they decided: `exo plan set "<project>" status=… serves=… reviewed=<today>`, each on
  its own yes. A project that ended gets `status=done` through `exo plan set`, on their yes; its note
  stays where it is, and you never delete a project.
- **Goals, priorities and strategies they write themselves**, in the year note and in `Plan/Vision.md`.
  When they dictated them, give them back as lines to paste, in their words:

```markdown
## GPS
**Goal:** <their goal>

### P1 <their priority> [circle:: Business]
- [ ] S1 <their strategy> [due:: 2027-03-31]

## Personal
### <their personal goal> [circle:: Key relationships] [due:: 2027-12-31]
- [ ] <their strategy> [due:: 2027-06-30]
```

- The circle scores they record where they keep them (the table in `02-seven-circles-assessment.md`).

After they paste, run `exo plan check` and relay only what concerns the year (a fourth priority, a sixth
strategy, a strategy without a date or past it). exo leaves note edits uncommitted; commit or push only
when they ask.

## Commands at a glance

| Need | Command |
|---|---|
| Goals and strategies | `exo plan goals`, `exo --json plan goals`, `exo plan show P1` |
| The outline | `exo plan` |
| Quarters, months, weeks | `exo plan quarter <yyyy-Qn>`, `exo plan month <yyyy-mm>`, `exo --json week report --facts --week <yyyy-Www>` |
| Late, gaps | `exo --json plan check` |
| Projects | `exo plan projects`, `exo plan review`, `exo plan show <project>` |
| Scaffold | `exo plan period new <yyyy>` |
| Project answers | `exo plan set` |
