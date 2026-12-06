// The three task actions the CLI and the Map share (design decision 7): add a task, change its status,
// move it between the week and an inbox. Each plans its writes from the notes as they are now and
// returns the new texts; the host writes them (the CLI through note-write.ts, the plugin through
// Obsidian's atomic read-modify-write). Same inputs, same bytes, whoever writes.

import { isDate, weekRange } from "../time.ts";
import type { Problem } from "../types.ts";
import { DEFAULT_TASKS_HEADING, planProblem } from "./records.ts";
import { INBOX_LABEL, noteTaskLines, PLAN_INBOX } from "./build.ts";
import { addToWeek, removeTaskBlock, setTaskStatus, type TaskAction } from "./edit.ts";
import { appendToInbox, stampCreated } from "./edit-plan.ts";
import { isOpen, type Plan, type Project, type Task } from "./model.ts";

/** A note's current text, or null when it does not exist. */
export type NoteRead = (path: string) => string | null;
export type NoteWrite = { path: string; text: string; create: boolean };
export type TaskEdit = { ok: true; writes: NoteWrite[]; note: string; line?: string } | { ok: false; problem: Problem };

const fail = (code: string, message: string, file?: string, line?: number): TaskEdit => ({ ok: false, problem: planProblem("error", code, file, line, message) });

/** One line of text, trimmed; a problem when it is empty or spans lines. */
export function oneLineText(text: string, what: string): { ok: true; text: string } | { ok: false; problem: Problem } {
  const t = text.trim();
  if (t === "") return { ok: false, problem: planProblem("error", "empty", undefined, undefined, `${what} is empty`) };
  if (/[\r\n]/.test(t)) return { ok: false, problem: planProblem("error", "multiline", undefined, undefined, `${what} must be one line`) };
  return { ok: true, text: t };
}

/** The labels a task of a project or circle goes under in the week, and the one to create. */
export function weekLabels(project: Project | undefined, circle: string | null | undefined): { labels: string[]; create: string } {
  if (project) return { labels: [project.title, ...project.aliases], create: project.title };
  if (circle) return { labels: [circle], create: circle };
  return { labels: [INBOX_LABEL], create: INBOX_LABEL };
}

function inboxWrite(read: NoteRead, path: string, project: string | null, block: readonly string[], today: string): NoteWrite {
  const text = read(path);
  return { path, text: appendToInbox(text, project, block, today).text, create: text === null };
}

/** Finds a task's line again by its handle in the note as it is now; a `stale-handle` problem when the line changed. */
export function locateTask(plan: Pick<Plan, "root">, read: NoteRead, t: Task): { ok: true; text: string; line: number; raw: string } | { ok: false; problem: Problem } {
  const text = read(t.path);
  if (text === null) return { ok: false, problem: planProblem("error", "gone", t.path, undefined, `${t.path} no longer exists`) };
  const lines = noteTaskLines(t.path, text, t.place === "inbox" ? "inbox" : "week", plan.root?.tasksHeading);
  const hit = lines.find((l) => l.handle === t.handle);
  if (hit === undefined)
    return { ok: false, problem: planProblem("error", "stale-handle", undefined, undefined, `the line of "${t.text}" changed in ${t.path} since it was read; nothing changed. List the tasks again`) };
  return { ok: true, text, line: hit.line, raw: hit.raw };
}

export type AddTask = {
  text: string;
  project?: Project;
  circle?: string;
  /** To the project's inbox, or `Plan/INBOX.md` without a project. */
  inbox?: boolean;
  /** On today: `[scheduled:: today]`. */
  day?: boolean;
  /** On a day of the active week from today on: `[scheduled:: <date>]`. */
  on?: string;
  due?: string;
  owner?: string;
};

/** `exo task add`: the line, and where it goes (the week under its label, or an inbox). */
export function planAddTask(plan: Plan, read: NoteRead, input: AddTask, today: string): TaskEdit {
  const text = oneLineText(input.text, "the task");
  if (!text.ok) return { ok: false, problem: text.problem };
  if (input.project !== undefined && input.circle !== undefined) return fail("usage", "name a project or a circle, not both");
  if (input.due !== undefined && !isDate(input.due)) return fail("bad-date", `--due ${input.due}: expected a real date YYYY-MM-DD; nothing changed`);
  let scheduled: string | undefined = input.day ? today : undefined;
  if (input.on !== undefined) {
    if (input.day) return fail("usage", "--day and --on name the same thing; give one");
    if (input.inbox) return fail("usage", "--on puts a task on a day of the week; an inbox line has no day (use --due)");
    if (!isDate(input.on)) return fail("bad-date", `--on ${input.on}: expected a real date YYYY-MM-DD; nothing changed`);
    if (input.on < today) return fail("bad-date", `--on ${input.on} is in the past (today is ${today}); nothing changed`);
    const week = plan.weeks.activeWeek;
    if (week !== null && input.on > weekRange(week).end)
      return fail("bad-date", `--on ${input.on} is after ${week}, which ends on ${weekRange(week).end}; add it once that week's note exists, or give it --due; nothing changed`);
    scheduled = input.on;
  }
  let owner: string | undefined;
  if (input.owner !== undefined) {
    const o = oneLineText(input.owner, "--owner");
    if (!o.ok) return { ok: false, problem: o.problem };
    owner = o.text;
  }
  const fields = [
    ...(owner ? [`[owner:: ${owner}]`] : []),
    `[created:: ${today}]`,
    ...(input.due ? [`[due:: ${input.due}]`] : []),
    ...(scheduled ? [`[scheduled:: ${scheduled}]`] : []),
  ];
  const line = `- [ ] ${text.text} ${fields.join(" ")}`;
  if (input.inbox) {
    if (input.circle !== undefined) return fail("usage", "--inbox takes a project, or nothing for Plan/INBOX.md");
    const path = input.project?.inbox ?? PLAN_INBOX;
    return { ok: true, writes: [inboxWrite(read, path, input.project?.title ?? null, [line], today)], note: path, line };
  }
  const week = plan.weeks.active;
  if (week === null) return fail("no-week", "there is no weekly note for this week; create it with exo week new");
  const note = read(week);
  if (note === null) return fail("gone", `${week} no longer exists`);
  const { labels, create } = weekLabels(input.project, input.circle);
  const r = addToWeek(note, { heading: plan.root?.tasksHeading ?? DEFAULT_TASKS_HEADING, labels, create, block: [line] }, week);
  if (!r.ok) return { ok: false, problem: r.problem };
  return { ok: true, writes: [{ path: week, text: r.edit.text, create: false }], note: week, line };
}

/** `exo task done|start|drop|reopen`: the task's line with its new box and date fields. */
export function planTaskStatus(plan: Plan, read: NoteRead, t: Task, action: TaskAction, today: string): TaskEdit {
  if (action === "reopen" && isOpen(t.status)) return fail("usage", `"${t.text}" is already open`);
  if (action !== "reopen" && !isOpen(t.status)) return fail("usage", `"${t.text}" is ${t.status}; reopen it first`);
  const at = locateTask(plan, read, t);
  if (!at.ok) return at;
  const r = setTaskStatus(at.text, at.line, at.raw, action, today, t.path);
  if (!r.ok) return { ok: false, problem: r.problem };
  return { ok: true, writes: [{ path: t.path, text: r.edit.text, create: false }], note: t.path };
}

/**
 * `exo task move --week | --inbox`: the task and its subtasks leave their note and go to the end of
 * the week under the project's label, or to the project's inbox. Two writes: the source first.
 */
export function planTaskMove(plan: Plan, read: NoteRead, t: Task, to: "week" | "inbox", today: string): TaskEdit {
  if (t.parent !== null) return fail("usage", `"${t.text}" is a subtask; move its parent task instead`);
  if (to === "inbox" && t.place !== "week") return fail("usage", `"${t.text}" is not in the week`);
  if (to === "week" && t.place !== "inbox") return fail("usage", `"${t.text}" is not in an inbox`);
  const project = t.projectPath === null ? undefined : plan.projects.find((p) => p.path === t.projectPath);
  let target: string;
  if (to === "inbox") target = project?.inbox ?? PLAN_INBOX;
  else {
    if (plan.weeks.active === null || !(plan.weeks.currentHasNote || plan.weeks.ahead))
      return fail("no-week", `the current week ${plan.weeks.current} has no note; create it with exo week new`);
    target = plan.weeks.active;
  }
  const at = locateTask(plan, read, t);
  if (!at.ok) return at;
  const removed = removeTaskBlock(at.text, at.line, at.raw, t.path);
  if (!removed.ok) return { ok: false, problem: removed.problem };
  const block = [...removed.block!];
  block[0] = stampCreated(block[0]!.replace(/^[ \t]+/, ""), t.ageFrom ?? today);
  const source: NoteWrite = { path: t.path, text: removed.edit.text, create: false };
  if (to === "inbox") return { ok: true, writes: [source, inboxWrite((p) => (p === t.path ? source.text : read(p)), target, project?.title ?? null, block, today)], note: target };
  const targetText = target === t.path ? source.text : read(target);
  if (targetText === null) return fail("gone", `${target} no longer exists`);
  const { labels, create } = weekLabels(project, t.circle);
  const r = addToWeek(targetText, { heading: plan.root?.tasksHeading ?? DEFAULT_TASKS_HEADING, labels, create, block }, target);
  if (!r.ok) return { ok: false, problem: r.problem };
  return { ok: true, writes: [source, { path: target, text: r.edit.text, create: false }], note: target };
}
