// The one write pipeline. Every command that changes the vault builds a WritePlan and calls
// applyWrite() while holding the clone lock:
//
//   await withLock(ctx, async () => {
//     const vault = loadVault(ctx.root);        // fresh state, under the lock
//     ...build records against `vault`...
//     return applyWrite(ctx, plan);
//   });
//
// Order: new metric notes, then the registry file, then the event file (the capture and all of
// its events go in with ONE append), then commit and sync. If anything before the event append
// fails, no event is written.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createUlidFactory, serializeRecords, type LogRecord, type RegistryRecord } from "@exoglia/core";
import { appendBatch } from "./append.ts";
import type { Context } from "./context.ts";
import { absPath, eventFilePath, registryFilePath } from "./files.ts";
import { lockDirFor, readLockOwner } from "./lock.ts";
import { commitAndSync, type SyncResult } from "./sync.ts";

export interface WritePlan {
  /** Writer whose files receive the records: the clone's writer id, or `import-wetware`. */
  writer: string;
  /** Appended to `Metrics/events/<month of now>/<writer>.jsonl` in one write. */
  logRecords: LogRecord[];
  /** Appended to `Metrics/registry/<writer>.jsonl` in one write. */
  registryRecords: RegistryRecord[];
  /** New metric notes (vault-relative path and full text). A note that already exists is an error. */
  notes: { path: string; text: string }[];
  /** Commit message, e.g. `metrics: log 3 events (capture 01K…)`. */
  message: string;
  /** Commit only: no fetch, integrate or push. */
  noSync?: boolean;
}

export interface WriteResult {
  /** Vault-relative paths written and committed. */
  paths: string[];
  sync: SyncResult;
}

/** A ULID factory on the context's clock (`EXO_NOW` aware), monotonic within the process. */
export function newIds(ctx: Pick<Context, "now">): () => string {
  return createUlidFactory({ now: () => ctx.now().getTime() });
}

function assertLockHeld(ctx: Pick<Context, "gitDir">): void {
  const owner = readLockOwner(lockDirFor(ctx.gitDir));
  if (!owner.valid || owner.pid !== process.pid) {
    throw new Error("applyWrite must be called inside withLock(ctx, …)");
  }
}

/** Writes the plan and commits it. Must be called while holding the clone lock. */
export async function applyWrite(ctx: Context, plan: WritePlan): Promise<WriteResult> {
  assertLockHeld(ctx);
  if (plan.logRecords.length === 0 && plan.registryRecords.length === 0 && plan.notes.length === 0) {
    throw new Error("applyWrite: nothing to write");
  }
  const paths: string[] = [];

  for (const note of plan.notes) {
    const abs = absPath(ctx, note.path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, note.text, { flag: "wx" }); // never overwrite an existing note
    paths.push(note.path);
  }
  if (plan.registryRecords.length > 0) {
    const rel = registryFilePath(plan.writer);
    appendBatch(absPath(ctx, rel), serializeRecords(plan.registryRecords));
    paths.push(rel);
  }
  if (plan.logRecords.length > 0) {
    const rel = eventFilePath(plan.writer, ctx.now());
    appendBatch(absPath(ctx, rel), serializeRecords(plan.logRecords));
    paths.push(rel);
  }

  const sync = await commitAndSync(ctx, { paths, message: plan.message, noSync: plan.noSync });
  return { paths, sync };
}
