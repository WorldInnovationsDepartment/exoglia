// `exo task`: add a task, change its status, move it between the week and an inbox, apply the move
// tags, and import task lines from notes outside the plan (docs/plan.md "Tasks").
//
//   exo task add "<text>" [--project <p> | --circle <c>] [--inbox] [--day | --on <date>] [--due <date>] [--owner <name>]
//   exo task done|start|drop|reopen <handle | part of the text>
//   exo task move <handle | part of the text> --inbox | --week | --project <p>
//   exo task sweep [--dry-run]
//   exo task import <note> --to inbox|week|roadmap [--project <p>] [--section <heading>]
//                   [--match <text>]... [--line <n>]... [--dated] [--drop] [--dry-run]
//
// Every command edits notes on a note-editing clone only, through note-write.ts, and never commits.

import {
  locateTask,
  planAddTask,
  planTaskMove,
  planTaskStatus,
  type TaskEdit,
  weekLabels,
  addToSection,
  addToWeek,
  appendReport,
  appendToInbox,
  INBOX_LABEL,
  isDate,
  isOpen,
  MIGRATION_REPORT,
  noteTaskLines,
  PLAN_INBOX,
  removeTaskBlock,
  removeTaskBlocks,
  selectImport,
  spliceLines,
  stampCreated,
  sweepTags,
  taskLineAfter,
  weekPeriod,
  type Plan,
  type Project,
  type Task,
  type TaskAction,
} from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { editNotes, type NoteTx } from "../note-write.ts";
import { findCircle, findProject, findTask, loadPlan, parseArgs } from "../plan-cli.ts";
import { WEEKS_DIR } from "../plan-files.ts";

export const HELP = `Usage: exo task <subcommand> [--json]

  exo task add "<text>" [--project <p> | --circle <c>] [--inbox] [--day | --on <date>] [--due <date>] [--owner <name>]
      appends a task to the active weekly note under the project's or circle's label (created when
      missing), or under Inbox; --inbox appends to the project's inbox, or Plan/INBOX.md without a
      project; --day puts it on today ([scheduled:: today]), --on on another day of the active week
  exo task done|start|drop|reopen <handle | part of the text>
  exo task move <handle | part of the text> --inbox | --week | --project <p>
      --inbox and --week move a task between the week and its project's inbox; --project moves it,
      from the week or any inbox, to the end of that project's inbox
  exo task sweep [--dry-run]
      applies the tags #i/#inbox, #w/#week and #d/#day on the task lines of the active week and the
      inboxes, and removes them
  exo task import <note> --to inbox|week|roadmap [--project <p>] [--section <heading>]
                  [--match <text>]... [--line <n>]... [--dated] [--drop] [--dry-run]
      moves unchecked task lines (with their subtasks) out of a note outside the plan; from a past
      weekly note it copies them instead; --drop marks them dropped where they stand; every import
      is recorded in Plan/Migration.md

A handle is what exo plan tasks prints (@xxxxxxx). A part of the text that matches several tasks
changes nothing and lists them. Notes are edited on a note-editing clone only and never committed.`;

const ACTIONS: Record<string, TaskAction> = { done: "done", start: "start", drop: "drop", reopen: "reopen" };

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const sub = argv[0];
  if (sub === "--help" || sub === "-h") {
    ctx.print(HELP);
    return 0;
  }
  if (sub === undefined) throw new UsageError("a subcommand is needed: exo task add, done, start, drop, reopen, move, sweep or import (exo task --help)");
  const rest = argv.slice(1);
  if (sub === "add") return add(ctx, rest);
  if (sub === "move") return move(ctx, rest);
  if (sub === "sweep") return sweep(ctx, rest);
  if (sub === "import") return importLines(ctx, rest);
  const action = ACTIONS[sub];
  if (action !== undefined) return change(ctx, action, rest);
  throw new UsageError(`unknown subcommand "${sub}" for exo task; run exo task --help`);
}

function oneLine(text: string, what: string): string {
  const t = text.trim();
  if (t === "") throw new UsageError(`${what} is empty`);
  if (/[\r\n]/.test(t)) throw new UsageError(`${what} must be one line`);
  return t;
}

// Problems a planner reports with a code the CLI never printed: the message is the whole error.
const PLAIN = new Set(["usage", "empty", "multiline", "gone"]);

/** Writes a planned edit inside the transaction, or throws its problem as a usage error. */
function applyEdit(tx: NoteTx, r: TaskEdit): Extract<TaskEdit, { ok: true }> {
  if (!r.ok) throw new UsageError(r.problem.message, PLAIN.has(r.problem.code) ? undefined : { code: r.problem.code });
  for (const w of r.writes) {
    if (w.create) tx.create(w.path, w.text);
    else tx.write(w.path, w.text);
  }
  return r;
}

function done(ctx: Context, payload: Record<string, unknown>, line: string, written: string[]): void {
  if (ctx.json) ctx.printJson({ status: "ok", written, ...payload });
  else {
    ctx.print(line);
    if (written.length > 0) ctx.print(`Changed ${written.join(", ")}; not committed (the next sync picks it up).`);
  }
}

function writeInbox(tx: NoteTx, path: string, project: string | null, block: readonly string[], today?: string): void {
  const text = tx.read(path);
  const next = appendToInbox(text, project, block, today).text;
  if (text === null) tx.create(path, next);
  else tx.write(path, next);
}

function needWeek(plan: Plan): string {
  const week = plan.weeks.active;
  if (week === null || !(plan.weeks.currentHasNote || plan.weeks.ahead))
    throw new UsageError(`the current week ${plan.weeks.current} has no note; create it with exo week new`, { code: "no-week" });
  return week;
}

async function add(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["inbox", "day"], values: ["project", "circle", "due", "owner", "on"], command: "task add" });
  if (a.positional.length !== 1) throw new UsageError('usage: exo task add "<text>" [--project <p> | --circle <c>] [--inbox] [--day | --on <date>] [--due <date>] [--owner <name>]');
  const text = oneLine(a.positional[0]!, "the task");
  if (a.values.has("project") && a.values.has("circle")) throw new UsageError("name a project or a circle, not both");
  const due = a.values.get("due");
  if (due !== undefined && !isDate(due)) throw new UsageError(`--due ${due}: expected a real date YYYY-MM-DD; nothing changed`, { code: "bad-date" });
  const owner = a.values.has("owner") ? oneLine(a.values.get("owner")!, "--owner") : undefined;
  const { plan, today } = await loadPlan(ctx);
  const project = a.values.has("project") ? findProject(plan, a.values.get("project")!) : undefined;
  const circle = a.values.has("circle") ? findCircle(plan, a.values.get("circle")!) : undefined;
  const input = { text, project, circle, inbox: a.flags.has("inbox"), day: a.flags.has("day"), on: a.values.get("on"), due, owner };
  let planned: Extract<TaskEdit, { ok: true }> | undefined;
  const { written } = await editNotes(ctx, (tx) => {
    planned = applyEdit(tx, planAddTask(plan, (p) => tx.read(p), input, today));
  });
  const line = planned!.line!;
  if (input.inbox) {
    done(ctx, { task: text, project: project?.title ?? null, place: "inbox", note: planned!.note, line }, `Added to ${planned!.note}: ${text}`, written);
    return 0;
  }
  const { create } = weekLabels(project, circle);
  const note = plan.weeks.ahead ? " (next week's note)" : plan.weeks.currentHasNote ? "" : ` (the current week ${plan.weeks.current} has no note yet)`;
  done(ctx, { task: text, project: project?.title ?? null, circle: circle ?? null, place: "week", note: planned!.note, line }, `Added to ${plan.weeks.activeWeek ?? planned!.note} under ${create}: ${text}${note}`, written);
  return 0;
}

async function change(ctx: Context, action: TaskAction, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { command: `task ${action}` });
  if (a.positional.length !== 1) throw new UsageError(`usage: exo task ${action} <handle | part of the text>`);
  const { plan, today } = await loadPlan(ctx);
  const among = action === "reopen" ? (t: Task) => t.status === "done" || t.status === "dropped" : (t: Task) => isOpen(t.status);
  const t = findTask(plan, a.positional[0]!, among);
  if (action === "reopen" && isOpen(t.status)) throw new UsageError(`"${t.text}" is already open`);
  if (action !== "reopen" && !isOpen(t.status)) throw new UsageError(`"${t.text}" is ${t.status}; reopen it first`);
  const { written } = await editNotes(ctx, (tx) => {
    applyEdit(tx, planTaskStatus(plan, (p) => tx.read(p), t, action, today));
  });
  const verb = { done: "Done", start: "Started", drop: "Dropped", reopen: "Reopened", carry: "Carried" }[action];
  done(ctx, { action, task: t.text, project: t.project, path: t.path }, `${verb}: ${t.text}${t.project ? ` (${t.project})` : t.circle ? ` (${t.circle})` : ""}`, written);
  return 0;
}

const MOVE_USAGE = "usage: exo task move <handle | part of the text> --inbox | --week | --project <p>";

async function move(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["inbox", "week"], values: ["project"], command: "task move" });
  if (a.positional.length !== 1) throw new UsageError(MOVE_USAGE);
  if (a.values.has("project")) {
    if (a.flags.has("week")) throw new UsageError("--project moves a task into that project's inbox; it does not take --week");
    return moveToProject(ctx, a.positional[0]!, a.values.get("project")!);
  }
  if (a.flags.has("inbox") === a.flags.has("week")) throw new UsageError(MOVE_USAGE);
  const { plan, today } = await loadPlan(ctx);
  const toInbox = a.flags.has("inbox");
  const t = findTask(plan, a.positional[0]!, (x) => isOpen(x.status) && x.place === (toInbox ? "week" : "inbox") && x.parent === null);
  if (t.parent !== null) throw new UsageError(`"${t.text}" is a subtask; move its parent task instead`);
  if (toInbox && t.place !== "week") throw new UsageError(`"${t.text}" is not in the week`);
  if (!toInbox && t.place !== "inbox") throw new UsageError(`"${t.text}" is not in an inbox`);
  const project = t.projectPath === null ? undefined : plan.projects.find((p) => p.path === t.projectPath);
  if (!toInbox) needWeek(plan);
  const target = toInbox ? (project?.inbox ?? PLAN_INBOX) : plan.weeks.active!;
  const { written } = await editNotes(ctx, (tx) => {
    applyEdit(tx, planTaskMove(plan, (p) => tx.read(p), t, toInbox ? "inbox" : "week", today));
  });
  done(ctx, { task: t.text, project: project?.title ?? null, to: toInbox ? "inbox" : "week", note: target }, `Moved to ${toInbox ? target : `the week (${plan.weeks.activeWeek})`}: ${t.text}`, written);
  return 0;
}

/** `--project <p>`: an open task of the week or of any inbox, with its subtasks, to the end of that project's inbox. */
async function moveToProject(ctx: Context, query: string, name: string): Promise<number> {
  const { plan, today } = await loadPlan(ctx);
  const project = findProject(plan, name);
  const t = findTask(plan, query, (x) => isOpen(x.status) && x.place !== "history" && x.parent === null);
  if (t.parent !== null) throw new UsageError(`"${t.text}" is a subtask; move its parent task instead`);
  if (t.place === "history") throw new UsageError(`"${t.text}" is in a past weekly note, which is history`);
  if (t.path === project.inbox) throw new UsageError(`"${t.text}" is already in the inbox of ${project.title}`, { code: "already-there" });
  const { written } = await editNotes(ctx, (tx) => {
    const at = locateTask(plan, (p) => tx.read(p), t);
    if (!at.ok) throw new UsageError(at.problem.message, PLAIN.has(at.problem.code) ? undefined : { code: at.problem.code });
    const removed = removeTaskBlock(at.text, at.line, at.raw, t.path);
    if (!removed.ok) throw new UsageError(removed.problem.message, { code: removed.problem.code });
    const block = [...removed.block!];
    block[0] = stampCreated(block[0]!.replace(/^[ \t]+/, ""), t.ageFrom ?? today);
    tx.write(t.path, removed.edit.text);
    writeInbox(tx, project.inbox, project.title, block, today);
  });
  done(ctx, { task: t.text, project: project.title, to: "inbox", note: project.inbox }, `Moved to ${project.inbox} (${project.title}): ${t.text}`, written);
  return 0;
}

async function sweep(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["dry-run"], command: "task sweep" });
  if (a.positional.length > 0) throw new UsageError("task sweep takes no arguments");
  const { plan, today } = await loadPlan(ctx);
  const res = await runSweep(ctx, plan, today, a.flags.has("dry-run"));
  if (ctx.json) {
    ctx.printJson({ status: "ok", dryRun: a.flags.has("dry-run"), applied: res.applied, refused: res.refused, written: res.written });
    return 0;
  }
  for (const x of res.applied) ctx.print(`#${x.tag === "inbox" ? "i" : x.tag === "week" ? "w" : "d"} ${x.text} → ${x.to}`);
  for (const x of res.refused) ctx.print(`kept #${x.tag === "inbox" ? "i" : x.tag === "week" ? "w" : "d"} on ${x.text} (${x.from}): ${x.reason}`);
  if (res.applied.length === 0 && res.refused.length === 0) ctx.print("Nothing to sweep.");
  else if (res.written.length > 0) ctx.print(`Changed ${res.written.join(", ")}; not committed (the next sync picks it up).`);
  else if (a.flags.has("dry-run")) ctx.print("Dry run: nothing written.");
  return 0;
}

/** The sweep inside a note transaction; used by `exo task sweep` and the refresh. */
export async function runSweep(ctx: Context, plan: Plan, today: string, dryRun: boolean) {
  const paths = new Set<string>();
  for (const t of plan.tasks) if (t.place !== "history" && t.tags.length > 0) paths.add(t.path);
  if (paths.size === 0) return { applied: [], refused: [], written: [] as string[] };
  for (const p of plan.projects) paths.add(p.inbox);
  paths.add(PLAN_INBOX);
  if (plan.weeks.active) paths.add(plan.weeks.active);
  const { result, written } = await editNotes(
    ctx,
    (tx) => {
      const texts = new Map<string, string>();
      for (const p of paths) {
        const t = tx.read(p);
        if (t !== null) texts.set(p, t);
      }
      const r = sweepTags(plan, texts, today);
      for (const [p, text] of r.texts) {
        if (texts.has(p)) tx.write(p, text);
        else tx.create(p, text);
      }
      return r;
    },
    { dryRun },
  );
  return { applied: result.applied, refused: result.refused, written };
}

// --- import --------------------------------------------------------------------------------------

/** `--match a --match b` and `--line 3 --line 7`: repeated options, taken out before parseArgs. */
function takeRepeated(argv: string[], names: string[]): { rest: string[]; values: Map<string, string[]> } {
  const values = new Map<string, string[]>(names.map((n) => [n, []]));
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (m && names.includes(m[1]!)) {
      const v = m[2] ?? argv[++i];
      if (v === undefined || v === "") throw new UsageError(`--${m[1]} needs a value`);
      values.get(m[1]!)!.push(v);
      continue;
    }
    rest.push(a);
  }
  return { rest, values };
}

async function importLines(ctx: Context, argv: string[]): Promise<number> {
  const { rest, values } = takeRepeated(argv, ["match", "line"]);
  const a = parseArgs(rest, { flags: ["dated", "drop", "dry-run"], values: ["to", "project", "section"], command: "task import" });
  if (a.positional.length !== 1) throw new UsageError("usage: exo task import <note> --to inbox|week|roadmap [--project <p>] [--section <heading>] [--match <text>]... [--line <n>]... [--dated] [--drop]");
  const source = a.positional[0]!.replace(/^\.\//, "");
  const to = a.values.get("to");
  const drop = a.flags.has("drop");
  if (drop === (to !== undefined)) throw new UsageError("give --to inbox|week|roadmap, or --drop");
  if (to !== undefined && !["inbox", "week", "roadmap"].includes(to)) throw new UsageError("--to must be inbox, week or roadmap");
  const lines = values.get("line")!.map((l) => {
    const n = Number(l);
    if (!Number.isInteger(n) || n < 1) throw new UsageError(`--line ${l}: expected a line number`);
    return n;
  });
  const { plan, today } = await loadPlan(ctx);
  const project = a.values.has("project") ? findProject(plan, a.values.get("project")!) : undefined;
  if (to === "roadmap" && project === undefined) throw new UsageError("--to roadmap needs --project");
  const pastWeek = source.startsWith(`${WEEKS_DIR}/`) && source !== plan.weeks.active;
  if (pastWeek && drop) throw new UsageError("past weekly notes are history: their lines are never dropped there");
  const isPlace = plan.inboxes.some((i) => i.path === source) || source === plan.weeks.active;
  if (isPlace) throw new UsageError(`${source} is already a task place of the plan; use exo task move`);
  const target = to === "inbox" ? (project?.inbox ?? PLAN_INBOX) : to === "week" ? needWeek(plan) : to === "roadmap" ? project!.path : null;

  const { result, written } = await editNotes(
    ctx,
    (tx) => {
      const text = tx.read(source);
      if (text === null) throw new UsageError(`${source} does not exist`, { code: "no-note" });
      const sel = selectImport(text, { section: a.values.get("section"), match: values.get("match"), lines, dated: a.flags.has("dated") });
      if ("error" in sel) throw new UsageError(`${source}: ${sel.error}`);
      if (sel.items.length === 0) throw new UsageError(`no unchecked task line of ${source} matches; nothing changed`, { code: "nothing-to-import" });
      if (drop) {
        let next = text;
        // A dropped task takes its open subtasks with it, as a move does.
        for (const it of [...sel.items, ...sel.subtasks]) next = spliceLines(next, it.line, 1, [taskLineAfter(it.expect, "drop", today)!]).text;
        tx.write(source, next);
        const texts = [...sel.texts, ...sel.subtasks.map((x) => x.text)];
        addReport(tx, { date: today, action: "drop", source, lines: texts.length, dropped: texts });
        return { count: texts.length, texts };
      }
      // A copy from a past week is stamped with the Monday of that week; a move keeps `created` or gains today.
      const stampDate = pastWeek ? (weekPeriod(source)?.monday ?? today) : today;
      const blocks = sel.blocks.map((b) => [stampCreated(b[0]!, stampDate), ...b.slice(1)]);
      if (!pastWeek) {
        const r = removeTaskBlocks(text, sel.items, source);
        if (!r.ok) throw new UsageError(r.problem.message, { code: r.problem.code });
        tx.write(source, r.edit.text);
      }
      const flat = blocks.flat();
      if (to === "inbox") writeInbox(tx, target!, project?.title ?? null, flat, today);
      else if (to === "week") {
        const t = tx.read(target!)!;
        const { labels, create } = weekLabels(project, null);
        const r = addToWeek(t, { heading: plan.root?.tasksHeading ?? "Active Projects", labels, create, block: flat }, target!);
        if (!r.ok) throw new UsageError(r.problem.message);
        tx.write(target!, r.edit.text);
      } else {
        const t = tx.read(target!)!;
        // Milestones keep their lines as written (no created stamp), subtasks nested under them.
        const r = addToSection(t, "Roadmap", sel.blocks.flat(), target!);
        if (!r.ok) throw new UsageError(r.problem.message);
        tx.write(target!, r.edit.text);
      }
      addReport(tx, { date: today, action: pastWeek ? "copy" : "import", source, target: target!, lines: sel.items.length });
      return { count: sel.items.length, texts: sel.texts };
    },
    { dryRun: a.flags.has("dry-run") },
  );
  const verb = drop ? "Dropped" : pastWeek ? "Copied" : "Moved";
  done(
    ctx,
    { source, target, action: drop ? "drop" : pastWeek ? "copy" : "import", count: result.count, tasks: result.texts, dryRun: a.flags.has("dry-run") },
    `${a.flags.has("dry-run") ? "Would have " + verb.toLowerCase() : verb} ${result.count} task line(s) ${drop ? `in ${source}` : `from ${source} to ${target}`}.`,
    written,
  );
  return 0;
}

function addReport(tx: NoteTx, entry: Parameters<typeof appendReport>[1][number]): void {
  const text = tx.read(MIGRATION_REPORT);
  const next = appendReport(text, [entry]);
  if (text === null) tx.create(MIGRATION_REPORT, next);
  else tx.write(MIGRATION_REPORT, next);
}
