// The Map's three task actions (spec "Task actions on the Map", design.md decision 17): check or
// uncheck, add, and pull from an inbox into the week. Each one runs the same core planner as the
// matching `exo task` command over the notes as they are now, then writes every changed note through
// Obsidian's atomic read-modify-write (`vault.process`), refusing when a note changed between the read
// and the write. A move writes its source first; when the target cannot be written the source is put
// back. Nothing else in the plugin writes.

import { type AddTask, type NoteRead, type Plan, planAddTask, planTaskMove, planTaskStatus, PLAN_INBOX, type Task, type TaskEdit } from "@exoglia/core";

/** The notes, through Obsidian. */
export interface NoteFiles {
  /** The note's text as it is now, or null when there is no such note. */
  read(path: string): Promise<string | null>;
  /** Obsidian's atomic read-modify-write: `fn` gets the text at the moment of writing. */
  process(path: string, fn: (text: string) => string): Promise<void>;
  create(path: string, text: string): Promise<void>;
}

export type ActionResult = { ok: true; note: string } | { ok: false; code: string; message: string };

class Changed extends Error {}

const noteName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

/** The words shown under a row when nothing was written. */
export function notSaved(r: Extract<ActionResult, { ok: false }>, path: string): string {
  if (r.code === "stale-handle" || r.code === "changed") return `Not saved: the line changed in ${noteName(path)} after the Map read it. Shown as it is now.`;
  if (r.code === "gone") return `Not saved: ${noteName(path)} no longer exists.`;
  return `Not saved: ${r.message}`;
}

/** Plans an edit over the notes as they are now and writes it. */
export async function runEdit(files: NoteFiles, paths: readonly (string | null)[], plan: (read: NoteRead) => TaskEdit): Promise<ActionResult> {
  const texts = new Map<string, string | null>();
  for (const p of new Set(paths.filter((x): x is string => x !== null))) {
    try {
      texts.set(p, await files.read(p));
    } catch (e) {
      return { ok: false, code: "read", message: `${p} could not be read: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  const r = plan((p) => (texts.has(p) ? texts.get(p)! : null));
  if (!r.ok) return { ok: false, code: r.problem.code, message: r.problem.message };
  const written: { path: string; before: string; after: string }[] = [];
  try {
    for (const w of r.writes) {
      const before = texts.get(w.path) ?? null;
      if (w.create || before === null) {
        await files.create(w.path, w.text);
        continue;
      }
      await files.process(w.path, (now) => {
        if (now !== before) throw new Changed(w.path);
        return w.text;
      });
      written.push({ path: w.path, before, after: w.text });
    }
  } catch (e) {
    // Put back what was written, newest first, unless someone changed it since.
    for (const w of written.reverse()) {
      try {
        await files.process(w.path, (now) => (now === w.after ? w.before : now));
      } catch {
        /* the note keeps the change; the message below still says nothing was saved for the action */
      }
    }
    if (e instanceof Changed) return { ok: false, code: "changed", message: `${e.message} changed after the Map read it` };
    return { ok: false, code: "write", message: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, note: r.note };
}

/** Check (done) or uncheck (reopen) a task, as `exo task done|reopen`. */
export function checkTask(files: NoteFiles, plan: Plan, t: Task, today: string): Promise<ActionResult> {
  return runEdit(files, [t.path], (read) => planTaskStatus(plan, read, t, t.status === "done" ? "reopen" : "done", today));
}

/** Pull a task from its inbox into the week, as `exo task move --week`. */
export function pullTask(files: NoteFiles, plan: Plan, t: Task, today: string): Promise<ActionResult> {
  return runEdit(files, [t.path, plan.weeks.active], (read) => planTaskMove(plan, read, t, "week", today));
}

/** Add a task to the week (or an inbox), as `exo task add`. */
export function addTask(files: NoteFiles, plan: Plan, input: AddTask, today: string): Promise<ActionResult> {
  const target = input.inbox ? (input.project?.inbox ?? PLAN_INBOX) : plan.weeks.active;
  return runEdit(files, [target], (read) => planAddTask(plan, read, input, today));
}
