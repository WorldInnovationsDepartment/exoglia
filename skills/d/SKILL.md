---
name: d
description: Put one or more tasks on a day of the week, in the user's words, through the exo CLI. "/d call the dean's office" is for today; "/d tomorrow: pick up the parcel", "/d on Thursday: Studies — send the theses" go on that day. Each line becomes a task in the active weekly note with the day in `scheduled`, so it shows in that day's daily note. Use for /d, "for today:", "for tomorrow:", "for Thursday:", "today I need to", "for today", "on Thursday". For a task with no day use /w; for the whole weekly plan, /plan-week.
triggers: ["/d", "for today:", "for tomorrow:", "for Thursday:", "today I need to", "tomorrow I need to", "for today", "for tomorrow", "on Thursday"]
---

# /d: a task for a day

They say what to do and, when it is not today, on which day; you write it with one command per task
and reply with what the tool wrote. No questions unless the tool refuses. The rules of the `plan`
skill hold here.

Run from the vault root:

```text
cd ~/knowledge_base && bun Metrics/tools/exo.js <command>
```

Below, `exo` stands for that prefix. Exit 0 is done, 1 a rejected input (relay the message), 2 an
environment problem (relay it; never repair git or the vault yourself).

## Which day

- **No day word**: today, `--day`.
- **A day word** («tomorrow», «the day after tomorrow», «on Thursday», «on Friday», «tomorrow», «on Thursday», «12.12»):
  `--on <YYYY-MM-DD>`, worked out from today in Europe/Kyiv (run `date` if unsure). A weekday means
  the next one from today, today included. Say the date in the reply, so a wrong guess is seen at once.
- The day must fall in the active week, from today to its Sunday (from Friday, once next week's note
  exists, to next Sunday). For a later day the tool refuses: add nothing for that line and offer the
  two ways, one question: the project's inbox with that date as the deadline (`--inbox --due <date>`),
  or /d again once that week's note exists.

## From their message to commands

1. **One task per line.** Split on new lines, list bullets and `;`. Never split on commas.
2. **The project or circle is theirs.** A prefix («Studies: …», «Exoglia — …») or words like «in Studies», «for
   Exoglia» name it: `--project <name>` as they wrote it (`--circle <name>` for a circle of life). Without
   one, add no project. Never infer a project from what the task is about.
3. **The text is theirs**, minus the prefix and the day words.
4. **A deadline** as well as a day («on Thursday, due Friday») adds `--due <date>`.

```text
/d call the dean's office
→ exo task add "call the dean's office" --day

/d on Thursday: Studies — send the theses
   tomorrow: pick up the parcel
→ exo task add "send the theses" --project Studies --on 2026-12-10
→ exo task add "pick up the parcel" --on 2026-12-08
```

Run the commands one after another; a refused one does not stop the rest.

## The reply

One line per task, with the day:

```text
For today: call the dean's office. For Thursday, Dec 10: Studies · send the theses. For tomorrow, Dec 8: pick up the parcel.
```

- **Two projects match**, or the name matches none: the tool lists the candidates. Name them, add
  nothing for that line, and ask which one.
- **Exit 2 "notes are edited on the Mac"** (a clone that is not a note editor): add nothing and
  reply «tasks are not added here: this clone does not edit notes».

exo leaves note edits uncommitted; the next sync takes them. Commit or push only when they ask.
