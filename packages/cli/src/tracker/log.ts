// Writing the tracker log (docs/plan.md "Tracker log"): one append per source under the clone lock, then
// a commit that holds only tracker log files (the lines just written and valid lines an interrupted
// write left uncommitted), synced like metric events. Note edits are never part of it.

import { existsSync, lstatSync, readFileSync, statSync, truncateSync, rmSync } from "node:fs";
import {
  isTrackerLogPath,
  parseTrackerLog,
  serializeTrackerRecord,
  TRACKER_DIR,
  trackerLogPath,
  type TrackerRecord,
  validateTrackerRecord,
} from "@exoglia/core";
import { EnvironmentError } from "../errors.ts";
import { appendBatch } from "../append.ts";
import type { Context } from "../context.ts";
import { absPath } from "../files.ts";
import { blobBytes, runGit } from "../git.ts";
import { commitAndSync, type SyncResult } from "../sync.ts";
import { newIds } from "../write.ts";

/** The month directory of the log for an instant (UTC). */
export function trackerMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** Records without their log fields, as builders produce them. */
export type Unstamped = Omit<TrackerRecord, "id" | "recorded_at" | "src"> & Record<string, unknown>;

/** Gives records their id, time and writer, in order. */
export function stamp(ctx: Pick<Context, "now">, writer: string, records: readonly Unstamped[]): TrackerRecord[] {
  const id = newIds(ctx);
  const at = ctx.now().toISOString();
  return records.map((r) => ({ ...r, id: id(), recorded_at: at, src: writer }) as unknown as TrackerRecord);
}

/** Appends records in one write; returns the vault path. Call under the clone lock. */
export function appendTracker(ctx: Context, writer: string, records: readonly TrackerRecord[]): { path: string; undo: () => void } {
  const rel = trackerLogPath(trackerMonth(ctx.now()), writer);
  const abs = absPath(ctx, rel);
  // Nothing invalid reaches the file: a bad record would stay there uncommitted.
  for (const r of records) {
    const v = validateTrackerRecord(JSON.parse(serializeTrackerRecord(r)));
    if (!v.ok) throw new EnvironmentError(`refusing to log ${(r as { key?: string }).key ?? r.kind}: ${v.problems.map((p) => p.message).join("; ")}; nothing appended`, { code: "invalid-record" });
  }
  const before = existsSync(abs) ? statSync(abs).size : null;
  appendBatch(abs, records.map(serializeTrackerRecord).join("\n") + "\n");
  return {
    path: rel,
    undo: () => {
      try {
        if (before === null) rmSync(abs, { force: true });
        else truncateSync(abs, before);
      } catch {
        /* the lines stay as an uncommitted leftover */
      }
    },
  };
}

const LITERAL = { GIT_LITERAL_PATHSPECS: "1" };

/**
 * Tracker log files with uncommitted changes that only append valid lines to what HEAD holds. Files
 * whose committed lines changed are left out (and named), never committed.
 */
export async function trackerLeftovers(ctx: Pick<Context, "root">): Promise<{ take: string[]; leftOut: string[] }> {
  const [others, modified] = await Promise.all([
    runGit(ctx.root, ["ls-files", "-z", "--others", "--exclude-standard", "--", TRACKER_DIR], { env: LITERAL }),
    runGit(ctx.root, ["ls-files", "-z", "--modified", "--", TRACKER_DIR], { env: LITERAL }),
  ]);
  const found = new Set<string>();
  for (const r of [others, modified]) if (r.code === 0) for (const p of r.stdout.split("\0").filter(Boolean)) found.add(p);
  const take: string[] = [];
  const leftOut: string[] = [];
  for (const p of [...found].sort()) {
    if (!isTrackerLogPath(p)) continue;
    try {
      if (!lstatSync(absPath(ctx, p)).isFile()) continue;
    } catch {
      continue;
    }
    const working = readFileSync(absPath(ctx, p), "utf8");
    const h = await blobBytes(ctx.root, `HEAD:${p}`);
    const head = typeof h === "string" ? "" : new TextDecoder().decode(h);
    const tail = working.startsWith(head) ? working.slice(head.length).replace(/^\n/, "") : null;
    if (tail === null || parseTrackerLog(tail, p).problems.length > 0) leftOut.push(p);
    else take.push(p);
  }
  return { take, leftOut };
}

/** Commits tracker log files only, then syncs. Call under the clone lock. */
export async function commitTracker(ctx: Context, written: readonly string[], message: string, noSync = false): Promise<{ sync: SyncResult | null; leftOut: string[] }> {
  const { take, leftOut } = await trackerLeftovers(ctx);
  for (const p of leftOut) ctx.warn(`warning: ${p}: a committed line was changed or an uncommitted line is not valid; it is not committed (exo check names the line)`);
  const paths = [...new Set([...written.filter((p) => !leftOut.includes(p)), ...take])];
  if (paths.length === 0) return { sync: null, leftOut };
  return { sync: await commitAndSync(ctx, { paths, message, noSync }), leftOut };
}
