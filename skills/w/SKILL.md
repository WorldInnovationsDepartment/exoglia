---
name: w
description: Add one or more tasks to the week, in the user's words, through the exo CLI. "/w write the introduction", "/w Studies: write the introduction", "/w Exoglia: map zoom; Initech: roadmap security by 11.12". Each line becomes a task in the active weekly note under the project or circle they name, or under Inbox when they name none. Use for /w, "for the week:", "into the week:", "a task for the week", "add to the week", "this week:". For a task on a day use /d; for the whole weekly plan, /plan-week.
triggers: ["/w", "for the week:", "into the week:", "a task for the week", "add to the week", "add to the week", "this week:"]
---

# /w: a task for the week

They say what goes into the week; you write it with one command per task and reply with what the tool
wrote. No questions unless the tool refuses. The rules of the `plan` skill hold here.

Run from the vault root:

```text
cd ~/knowledge_base && bun Metrics/tools/exo.js <command>
```

Below, `exo` stands for that prefix. Exit 0 is done, 1 a rejected input (relay the message), 2 an
environment problem (relay it; never repair git or the vault yourself).

## Which week

The active weekly note: the current week's, or next week's from Friday once `exo week new` has made
it. On a weekend after planning, a task added here goes into the new week, as they expect. If the tool
answers that the current week has no note, relay it: `exo week new` makes it (only on their word).

## From their message to commands

1. **One task per line.** Split on new lines, list bullets and `;`. Never split on commas: «buy
   bread, milk» is one task.
2. **The project or circle is theirs.** A prefix before a colon or a dash («Studies: …», «Exoglia — …»),
   or words like «in Studies», «for Exoglia», «with Initech», names it: pass it as they wrote it with
   `--project <name>` (or `--circle <name>` for a circle of life such as Health or Key relationships);
   the tool resolves aliases and Ukrainian case forms. Without one, add no project: the task goes
   under Inbox. Never infer a project from what the task is about.
3. **The text is theirs**, minus the prefix and the date words: no translation, no rewording, no
   capitalisation changes.
4. **A deadline they state** («by Friday», «by 11.12», «by Friday») becomes `--due <YYYY-MM-DD>`,
   worked out from today in Europe/Kyiv (run `date` if unsure). A day to do it on («on Thursday») is
   not a deadline: that task belongs to /d, so add it with `--on <date>` as /d does.
5. **Someone else's task** («Marko: the indexes by Friday») gets `--owner <name>`; say that no ticket
   was created («no ticket created; say if you need one»). Tickets only on their request, as the `plan`
   skill says.

```text
/w Studies: write the introduction
→ exo task add "write the introduction" --project Studies

/w Exoglia: map zoom shortcuts
   buy a present for mum by 11.12
→ exo task add "map zoom shortcuts" --project Exoglia
→ exo task add "buy a present for mum" --due 2026-12-11
```

Run the commands one after another; a refused one does not stop the rest.

## The reply

One line per task, the tool's own line, in their language when they wrote in Ukrainian:

```text
Added to 2026-W50: Studies · write the introduction; Inbox · buy a present for mum (by Dec 11).
```

- **Two projects match**, or the name matches none: the tool lists the candidates. Name them, add
  nothing for that line, and ask which one. Everything else in the message is still added.
- **Exit 2 "notes are edited on the Mac"** (a clone that is not a note editor): add nothing and
  reply «tasks are not added here: this clone does not edit notes».

exo leaves note edits uncommitted; the next sync takes them. Commit or push only when they ask.
