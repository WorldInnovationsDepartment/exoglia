// `exo week new [--dry-run]`: creates the weekly note that follows the active one, with the open
// tasks of the active week carried over, and marks the copied lines carried (`[>]`) in the active
// note (docs/plan.md "exo week new"). Never overwrites a note; never commits.

import { daysBetween, isoWeek, MAX_DAYS_AHEAD, MAX_REPORT_LINES, newWeekNote, nextIsoWeek, reportWeek, weekFacts, weekRange, writeReport } from "@exoglia/core";
import { readFileSync } from "node:fs";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { editNotes } from "../note-write.ts";
import { loadPlan, parseArgs } from "../plan-cli.ts";
import { readNote, WEEKLY_TEMPLATE, WEEKS_DIR } from "../plan-files.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const HELP = `Usage: exo week new [--dry-run] [--json]
       exo week report --facts [--week <yyyy-Www>] [--json]
       exo week report --write [--week <yyyy-Www>] [--replace] [--text "<lines>"]   (or the text on stdin)

exo week report: the Sunday accountability report. Its week is the one of the latest Sunday on or
before today, so a run that starts on Monday after sleep reports on the week that just ended.
--facts returns the facts of the week as JSON (or text); --write puts at most ${MAX_REPORT_LINES} lines into a section
"## Accountability · Www" at the end of that week's note, and refuses a second report for the
week unless --replace is given.

Creates the weekly note that follows the active one (or the current week's, when weeks were
skipped) from ${WEEKLY_TEMPLATE}, starting with its method line, with every open task of the active
week copied under its label, a heading for each focus or active project that has no task, and
under every project label a folded callout that embeds the project's inbox. In the active note,
the copied lines are marked carried ([>]); nothing else in it changes. A note that exists is never
overwritten, and the next week's note is made at most ${MAX_DAYS_AHEAD} days before that week starts.
From then on it is the active note: tasks added, moved, tagged or traced go into it, while the
ending week keeps its done lines, its review and its report.
--dry-run prints the note and writes nothing.`;

export async function run(ctx: Context, argv: string[]): Promise<number> {
  if (argv[0] === "--help" || argv[0] === "-h") {
    ctx.print(HELP);
    return 0;
  }
  if (argv[0] === undefined) throw new UsageError("a subcommand is needed: exo week new or exo week report (exo week --help)");
  if (argv[0] === "report") return report(ctx, argv.slice(1));
  if (argv[0] !== "new") throw new UsageError(`unknown subcommand "${argv[0]}" for exo week; run exo week --help`);
  const a = parseArgs(argv.slice(1), { flags: ["dry-run"], command: "week new" });
  if (a.positional.length > 0) throw new UsageError(`week new takes no arguments, got "${a.positional[0]}"`);
  const dryRun = a.flags.has("dry-run");
  const { plan } = await loadPlan(ctx);
  const activePath = plan.weeks.active;
  const active = plan.weeks.notes.find((n) => n.path === activePath);
  if (activePath === null || active?.period == null) throw new UsageError("there is no active weekly note to carry tasks from", { code: "no-week" });
  if (plan.weeks.ahead) throw new UsageError(`${activePath} already exists and is the active note; nothing written`, { code: "exists" });
  let next = nextIsoWeek(isoWeek(active.period.end));
  if (next < plan.weeks.current) next = plan.weeks.current;
  const path = `${WEEKS_DIR}/${next}.md`;
  if (existsSync(join(ctx.root, ...path.split("/")))) throw new UsageError(`${path} already exists; nothing written`, { code: "exists" });
  // Carrying marks the active week's tasks [>]; doing that while the week is still young would empty it.
  const starts = weekRange(next).start;
  const ahead = daysBetween(plan.today, starts);
  if (ahead > MAX_DAYS_AHEAD)
    throw new UsageError(
      `${next} starts on ${starts}, ${ahead} days from now; the next week's note is made at most ${MAX_DAYS_AHEAD} days before it starts (from Friday). Nothing written.`,
      { code: "too-early" },
    );
  const template = existsSync(join(ctx.root, ...WEEKLY_TEMPLATE.split("/"))) ? readNote(ctx.root, WEEKLY_TEMPLATE) : null;

  const { result, written } = await editNotes(
    ctx,
    (tx) => {
      const activeText = tx.read(activePath);
      if (activeText === null) throw new UsageError(`${activePath} no longer exists`);
      const r = newWeekNote({ plan, activePath, activeText, template });
      if (!r.ok) throw new UsageError(r.problem.message, { code: r.problem.code });
      tx.create(path, r.week.text);
      tx.write(activePath, r.week.carry.edit.text);
      return r.week;
    },
    { dryRun },
  );

  if (ctx.json) {
    ctx.printJson({ status: "ok", dryRun, path, from: activePath, carried: result.carried, emptyLabels: result.emptyLabels, embeds: result.embeds, written, ...(dryRun ? { text: result.text } : {}) });
    return 0;
  }
  if (dryRun) {
    ctx.stdout.write(result.text);
    ctx.warn(`dry run: would create ${path} with ${result.carried} task line(s) carried from ${activePath}; nothing written`);
    return 0;
  }
  ctx.print(`Created ${path}: ${result.carried} task line(s) carried from ${activePath} and marked [>] there.`);
  if (result.emptyLabels.length > 0) ctx.print(`Headings for projects in flight without a task: ${result.emptyLabels.join(", ")}.`);
  if (result.embeds.length > 0) ctx.print(`Inboxes embedded under: ${result.embeds.join(", ")}.`);
  ctx.print(`Changed ${written.join(", ")}; not committed (the next sync picks it up).`);
  return 0;
}

async function report(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["facts", "write", "replace"], values: ["week", "text"], command: "week report" });
  if (a.flags.has("facts") === a.flags.has("write") || a.positional.length > 0)
    throw new UsageError('usage: exo week report --facts | --write [--week <yyyy-Www>] [--replace] [--text "<lines>"]');
  const { plan } = await loadPlan(ctx);
  const week = a.values.get("week") ?? reportWeek(plan.today);
  if (!/^\d{4}-W\d{2}$/.test(week)) throw new UsageError(`--week ${week}: expected an ISO week like 2026-W49`);
  const note = plan.weeks.notes.find((n) => n.period?.week === week && n.period.style === "iso") ?? null;
  if (note === null) throw new UsageError(`${week} has no weekly note in ${WEEKS_DIR}`, { code: "no-week" });
  if (a.flags.has("facts")) {
    const facts = weekFacts(plan, week, note.path, readNote(ctx.root, note.path));
    if (ctx.json) ctx.printJson({ status: "ok", ...facts });
    else {
      ctx.print(`${week} (${facts.start} to ${facts.end}): ${facts.tasks.done} of ${facts.tasks.total} tasks done, ${facts.tasks.open} open, ${facts.tasks.carried} carried`);
      ctx.print(`Focus: ${facts.focus.text ?? "not written"}${facts.focus.done === null ? "" : facts.focus.done ? " (done)" : " (not done)"}`);
      ctx.print(`Review: ${facts.review.done ? `${facts.review.answers.filter((x) => x.answer).length} of ${facts.review.answers.length} answered` : "not done"}`);
      for (const t of facts.scheduledPassed) ctx.print(`day passed: ${t.text} (${t.scheduled}, ${t.days} day(s))`);
      for (const t of facts.carriedLong) ctx.print(`carried ${Math.floor(t.days / 7)} weeks: ${t.text}`);
      for (const b of [...facts.blindSpots, ...facts.delegatedAttention]) ctx.print(`blind spot: ${b.message}`);
      for (const c of facts.conflicts) ctx.print(`conflict: ${c.key} (${c.source}), the tracker won`);
      for (const w of facts.refusedWrites) ctx.print(`not sent: ${w.key} (${w.source}): ${w.reason ?? "refused"}`);
      for (const d of facts.delegatedTicked) ctx.print(`ticked while open: ${d.key} ${d.text} (${d.assignee ?? "unassigned"}, ${d.state})`);
      if (facts.report !== null) ctx.print(`The report is written.`);
    }
    return 0;
  }
  const text = a.values.get("text") ?? readFileSync(0, "utf8");
  let exists = false;
  const { written } = await editNotes(ctx, (tx) => {
    const cur = tx.read(note.path);
    if (cur === null) throw new UsageError(`${note.path} no longer exists`);
    const r = writeReport(cur, week, text, a.flags.has("replace"));
    if (!r.ok) {
      if (r.code === "report-exists") {
        exists = true;
        return;
      }
      throw new UsageError(r.message, { code: r.code });
    }
    tx.write(note.path, r.edit.text);
  });
  if (ctx.json) ctx.printJson({ status: exists ? "exists" : "ok", week, note: note.path, written });
  else if (exists) ctx.print(`${week} already holds its report (## Accountability · ${week.slice(5)} in ${note.path}); nothing written.`);
  else ctx.print(`Report written to ${note.path} under ## Accountability · ${week.slice(5)}; not committed (the next sync picks it up).`);
  return 0;
}
