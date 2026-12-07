// The write path for notes (docs/plan.md "How the tool edits notes"). Plan commands that change a note:
//
//   1. refuse unless this clone is a note editor (`git config --local exo.editNotes true`);
//   2. take the clone lock shared with sync.sh and refuse in an unsafe repository, as every write does;
//   3. read the notes, compute the new texts with core's pure edit functions;
//   4. check that every note is still what was read, then write each by a temporary file and a rename;
//   5. if a note changed in between (Obsidian saved it), start again once from the new content.
//
// Nothing is committed: an edited note is an ordinary change in the working tree, picked up by the
// next sync like the user's own typing. When one of several files cannot be written, the files
// already written are put back, so a move either happens whole or not at all.

import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Context } from "./context.ts";
import { EnvironmentError, UsageError } from "./errors.ts";
import { readUtf8 } from "./files.ts";
import { runGit } from "./git.ts";
import { withLock } from "./lock.ts";
import { assertWritableRepo } from "./write.ts";

export const NOT_EDITOR_MESSAGE =
  "this clone does not edit notes (git config --local exo.editNotes is not true): notes are edited on the Mac for now. Nothing written.";

export async function isNoteEditor(ctx: Pick<Context, "root">): Promise<boolean> {
  const r = await runGit(ctx.root, ["config", "--local", "--get", "exo.editNotes"]);
  return r.code === 0 && r.stdout.trim().toLowerCase() === "true";
}

export async function assertNoteEditor(ctx: Pick<Context, "root">): Promise<void> {
  if (!(await isNoteEditor(ctx))) throw new EnvironmentError(NOT_EDITOR_MESSAGE, { code: "not-note-editor" });
}

/** What a transaction may do: read notes and stage their new text. */
export interface NoteTx {
  /** Current text of a note, or null when it does not exist. */
  read(path: string): string | null;
  /** Stages new text for a note that was read in this transaction. */
  write(path: string, text: string): void;
  /** Stages a new note; refused at commit time if a file appeared at the path. */
  create(path: string, text: string): void;
  /** Stages the removal of a note that was read in this transaction (the second half of a move). */
  remove(path: string): void;
}

type Staged = { path: string; before: string | null; after: string | null };

function abs(ctx: Pick<Context, "root">, rel: string): string {
  return join(ctx.root, ...rel.split("/"));
}

function current(ctx: Pick<Context, "root">, rel: string): string | null {
  const p = abs(ctx, rel);
  if (!existsSync(p)) return null;
  return readUtf8(p).text;
}

/** TEST-ONLY: called between computing the edits and writing them (simulates Obsidian saving). */
let beforeWriteHook: ((attempt: number) => void) | null = null;
export function setBeforeWriteHookForTests(h: ((attempt: number) => void) | null): void {
  beforeWriteHook = h;
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${process.pid}.${Date.now()}.exo-tmp`);
  let mode: number | null = null;
  try {
    mode = statSync(path).mode & 0o777;
  } catch {
    /* new file */
  }
  writeFileSync(tmp, text);
  if (mode !== null) chmodSync(tmp, mode);
  try {
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Runs `fn` to compute note edits and writes them. `fn` must be pure apart from `tx`: it is run a
 * second time from fresh content when a note changed under it. Returns `fn`'s result from the run
 * that was written. Throws UsageError from `fn` unchanged (nothing written).
 */
export async function editNotes<T>(ctx: Context, fn: (tx: NoteTx) => T, opts: { dryRun?: boolean } = {}): Promise<{ result: T; written: string[] }> {
  if (!opts.dryRun) await assertNoteEditor(ctx);
  const attempt = (): { result: T; staged: Staged[]; reads: Map<string, string | null> } => {
    const reads = new Map<string, string | null>();
    const staged = new Map<string, Staged>();
    const tx: NoteTx = {
      read(path) {
        if (!reads.has(path)) reads.set(path, current(ctx, path));
        const st = staged.get(path);
        return st !== undefined ? st.after : reads.get(path)!;
      },
      write(path, text) {
        if (!reads.has(path)) throw new Error(`note-write: ${path} was not read before being written`);
        staged.set(path, { path, before: reads.get(path)!, after: text });
      },
      create(path, text) {
        if (!reads.has(path)) reads.set(path, current(ctx, path));
        if (reads.get(path) !== null) throw new UsageError(`${path} already exists; nothing written`, { code: "exists" });
        staged.set(path, { path, before: null, after: text });
      },
      remove(path) {
        if (!reads.has(path)) reads.set(path, current(ctx, path));
        if (reads.get(path) === null) throw new UsageError(`${path} does not exist`, { code: "no-note" });
        staged.set(path, { path, before: reads.get(path)!, after: null });
      },
    };
    const result = fn(tx);
    return { result, staged: [...staged.values()].filter((s) => s.before !== s.after), reads };
  };

  if (opts.dryRun) {
    const a = attempt();
    return { result: a.result, written: [] };
  }

  return await withLock(ctx, async () => {
    await assertWritableRepo(ctx);
    for (let n = 0; n < 2; n++) {
      const a = attempt();
      beforeWriteHook?.(n);
      const changed = [...a.reads.entries()].filter(([p, t]) => current(ctx, p) !== t).map(([p]) => p);
      if (changed.length > 0) {
        if (n === 0) continue;
        throw new EnvironmentError(`${changed.join(", ")} kept changing while the edit was made; nothing written. Run the command again`, {
          code: "note-changed",
        });
      }
      const done: Staged[] = [];
      try {
        // New and changed notes first, removals last: a move never loses the note.
        for (const s of [...a.staged].sort((x, y) => (x.after === null ? 1 : 0) - (y.after === null ? 1 : 0))) {
          if (s.after === null) rmSync(abs(ctx, s.path));
          else writeAtomic(abs(ctx, s.path), s.after);
          done.push(s);
        }
      } catch (e) {
        for (const s of done.reverse()) {
          try {
            if (s.before === null) rmSync(abs(ctx, s.path), { force: true });
            else writeAtomic(abs(ctx, s.path), s.before);
          } catch {
            /* reported below */
          }
        }
        throw new EnvironmentError(`could not write ${a.staged[done.length]?.path ?? "a note"}: ${e instanceof Error ? e.message : String(e)}; nothing was changed`, {
          code: "write-failed",
          cause: e,
        });
      }
      return { result: a.result, written: a.staged.map((s) => s.path) };
    }
    throw new Error("unreachable");
  });
}
