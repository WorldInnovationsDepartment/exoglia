// The one write pipeline. Every command that changes the vault builds a WritePlan and calls
// applyWrite() while holding the clone lock:
//
//   await withLock(ctx, async () => {
//     await assertWritableRepo(ctx);             // refuse before reading or writing anything
//     const vault = loadVault(ctx.root);        // fresh state, under the lock
//     ...build records against `vault`...
//     return applyWrite(ctx, plan);
//   });
//
// Order: new metric notes, then the registry file, then the event file (the capture and all of
// its events go in with ONE append), then commit and sync. If anything before the event append
// fails, no event is written. applyWrite runs assertWritableRepo() again as a backstop before
// its first write.
//
// Metric notes that the written records reference and that exist on disk but are untracked in
// git (created by hand in Obsidian, or left by an interrupted `exo confirm`) are committed with
// the records, so the other clone never receives events for a metric it cannot find. A tracked
// note with uncommitted edits is the user's work in progress and is never included.

import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createUlidFactory, parseMetricNote, serializeRecords, ulidTime, type LogRecord, type RegistryRecord } from "@exoglia/core";
import { appendBatch } from "./append.ts";
import type { Context } from "./context.ts";
import { EnvironmentError } from "./errors.ts";
import { absPath, eventFilePath, listMetricsFiles, registryFilePath } from "./files.ts";
import { runGit } from "./git.ts";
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
  /**
   * Vault-relative paths written earlier (by an interrupted run of the same operation) that
   * must go into this commit as well. They are committed, never written. With these, a plan
   * may have nothing new to write.
   */
  commitPaths?: string[];
}

export interface WriteResult {
  /** Vault-relative paths written by this call (and committed unless `sync.committed` is false). */
  paths: string[];
  /**
   * Further vault-relative paths included in the commit: `plan.commitPaths` and untracked
   * metric notes referenced by the records.
   */
  alsoCommitted: string[];
  sync: SyncResult;
}

/** A ULID factory on the context's clock (`EXO_NOW` aware), monotonic within the process. */
export function newIds(ctx: Pick<Context, "now">): () => string {
  return createUlidFactory({ now: () => ctx.now().getTime() });
}

/**
 * A ULID factory whose ids sort after every id in `after`. A record that cancels another (an
 * `alias-removed`, a later `supersede`) only takes effect when its id is greater, and ids minted by
 * two processes in the same millisecond are unordered: when the clock `now` has not moved past
 * the newest of `after`, ids are minted from the millisecond after it.
 */
export function idsAfter(now: Date, after: Iterable<string>): () => string {
  let floor = 0;
  for (const id of after) floor = Math.max(floor, ulidTime(id) + 1);
  return createUlidFactory({ now: () => Math.max(now.getTime(), floor) });
}

function assertLockHeld(ctx: Pick<Context, "gitDir">): void {
  const owner = readLockOwner(lockDirFor(ctx.gitDir));
  if (!owner.valid || owner.pid !== process.pid) {
    throw new Error("applyWrite must be called inside withLock(ctx, …)");
  }
}

function realOrSelf(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

const IN_PROGRESS: Array<[string, string, string]> = [
  ["rebase-merge", "a rebase", "git rebase --continue or git rebase --abort"],
  ["rebase-apply", "a rebase (or git am)", "git rebase --continue / --abort (or git am --continue / --abort)"],
  ["MERGE_HEAD", "a merge", "git commit (after resolving) or git merge --abort"],
  ["CHERRY_PICK_HEAD", "a cherry-pick", "git cherry-pick --continue or git cherry-pick --abort"],
  ["REVERT_HEAD", "a revert", "git revert --continue or git revert --abort"],
];

/**
 * The pre-write check every writing command runs right after taking the lock, before reading or
 * writing anything else (applyWrite runs it again before its first write). Throws an
 * EnvironmentError (exit 2) when the repository cannot take a commit safely:
 *
 *   vault-not-toplevel     the vault root is not the top level of its git work tree
 *   detached-head          HEAD is not on a branch
 *   operation-in-progress  a rebase, merge, cherry-pick or revert is in progress
 *   unmerged-index         the index has unmerged entries
 *
 * Reading commands never call it.
 */
export async function assertWritableRepo(ctx: Pick<Context, "root" | "gitDir">): Promise<void> {
  await checkRepo(ctx, false);
}

/** Lock owner line under which the last full check passed (see applyWrite's backstop). */
let checkedUnder: string | null = null;

/** `<root>/.git` points at `gitDir` (the usual layouts: a .git directory, or a gitdir: file). */
function dotGitIsGitDir(root: string, gitDir: string): boolean {
  const dotGit = join(root, ".git");
  let st;
  try {
    st = statSync(dotGit);
  } catch {
    return false;
  }
  if (st.isDirectory()) return realOrSelf(dotGit) === realOrSelf(gitDir);
  try {
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, "utf8"));
    return m !== null && realOrSelf(resolve(root, m[1]!)) === realOrSelf(gitDir);
  } catch {
    return false;
  }
}

/**
 * The checks. Everything is read from the file system except the unmerged-entries check (one
 * git run) and the top-level check in unusual layouts. `backstop`: applyWrite's re-check; the
 * git run is skipped when a full check already passed under the lock we still hold.
 */
async function checkRepo(ctx: Pick<Context, "root" | "gitDir">, backstop: boolean): Promise<void> {
  if (!dotGitIsGitDir(ctx.root, ctx.gitDir)) {
    const top = await runGit(ctx.root, ["rev-parse", "--show-toplevel"]);
    const topPath = top.code === 0 ? top.stdout.trim() : "";
    if (!topPath) {
      throw new EnvironmentError(`${ctx.root} is not inside a git work tree; refusing to write. Nothing written.`, { code: "vault-not-toplevel" });
    }
    if (realOrSelf(topPath) !== realOrSelf(ctx.root)) {
      throw new EnvironmentError(
        `the vault ${ctx.root} is not the top level of its git repository (${topPath}); refusing to write a second Metrics/ tree there. ` +
          `Nothing written. Run exo from the repository's top level, or pass --vault ${topPath}`,
        { code: "vault-not-toplevel" },
      );
    }
  }
  let onBranch: boolean;
  try {
    onBranch = readFileSync(join(ctx.gitDir, "HEAD"), "utf8").startsWith("ref:");
  } catch {
    onBranch = (await runGit(ctx.root, ["symbolic-ref", "-q", "HEAD"])).code === 0;
  }
  if (!onBranch) {
    throw new EnvironmentError(
      "HEAD is detached (not on a branch); a commit made now would be lost from the branch. Nothing written. " +
        "Check out the branch first, e.g. git switch main, then run exo again",
      { code: "detached-head" },
    );
  }
  for (const [file, what, how] of IN_PROGRESS) {
    if (existsSync(join(ctx.gitDir, file))) {
      throw new EnvironmentError(
        `${what} is in progress in this clone (${file} in ${ctx.gitDir}); refusing to write into it. Nothing written. ` +
          `Finish or abort it first (${how}), then run exo again`,
        { code: "operation-in-progress" },
      );
    }
  }
  const owner = readLockOwner(lockDirFor(ctx.gitDir));
  const lockKey = owner.valid && owner.pid === process.pid ? owner.line : null;
  if (backstop && lockKey !== null && checkedUnder === lockKey) return;
  const unmerged = await runGit(ctx.root, ["ls-files", "-u", "-z"]);
  if (unmerged.code !== 0 || unmerged.stdout !== "") {
    const files = [...new Set(unmerged.stdout.split("\0").filter(Boolean).map((l) => l.split("\t").slice(1).join("\t")))];
    throw new EnvironmentError(
      `the index has unmerged entries${files.length ? ` (${files.join(", ")})` : ""}; refusing to write. Nothing written. ` +
        "Resolve them and git add the files (or git restore --staged them), then run exo again",
      { code: "unmerged-index" },
    );
  }
  checkedUnder = lockKey;
}

// TEST-ONLY crash injection. When EXO_TEST_FAIL_AFTER names a step (`notes`, `registry` or
// `events`), applyWrite kills its own process with SIGKILL right after that step, with no
// cleanup at all (the lock stays behind, nothing is committed), to simulate a crash or a power
// loss mid-write. Used only by the failure-path tests; never set it in real use.
function testFailAfter(step: "notes" | "registry" | "events"): void {
  if (process.env.EXO_TEST_FAIL_AFTER === step) process.kill(process.pid, "SIGKILL");
}

/** Metric ids the records reference. */
function referencedMetrics(plan: WritePlan): Set<string> {
  const out = new Set<string>();
  const add = (r: unknown) => {
    if (r && typeof r === "object") {
      const m = (r as { metric?: unknown }).metric;
      if (typeof m === "string") out.add(m);
      const ev = (r as { event?: unknown }).event;
      if (ev && typeof ev === "object" && typeof (ev as { metric?: unknown }).metric === "string") out.add((ev as { metric: string }).metric);
    }
  };
  for (const r of plan.logRecords) add(r);
  for (const r of plan.registryRecords) add(r);
  return out;
}

/** Notes defining the referenced metrics that are on disk but untracked (and not ignored). */
async function untrackedNotesFor(ctx: Pick<Context, "root">, metrics: Set<string>, exclude: Set<string>): Promise<string[]> {
  if (metrics.size === 0) return [];
  const candidates: string[] = [];
  for (const n of listMetricsFiles(ctx.root).notes) {
    if (exclude.has(n.path)) continue;
    const p = parseMetricNote(n.path, n.text);
    if (p.kind === "metric" && metrics.has(p.def.metric)) candidates.push(n.path);
  }
  if (candidates.length === 0) return [];
  const r = await runGit(ctx.root, ["ls-files", "-z", "--others", "--exclude-standard", "--", ...candidates], { env: { GIT_LITERAL_PATHSPECS: "1" } });
  if (r.code !== 0) return [];
  const untracked = new Set(r.stdout.split("\0").filter(Boolean));
  return candidates.filter((c) => untracked.has(c));
}

/** Writes the plan and commits it. Must be called while holding the clone lock. */
export async function applyWrite(ctx: Context, plan: WritePlan): Promise<WriteResult> {
  assertLockHeld(ctx);
  const extra = [...new Set(plan.commitPaths ?? [])];
  if (plan.logRecords.length === 0 && plan.registryRecords.length === 0 && plan.notes.length === 0 && extra.length === 0) {
    throw new Error("applyWrite: nothing to write");
  }
  await checkRepo(ctx, true); // backstop
  const paths: string[] = [];

  for (const note of plan.notes) {
    const abs = absPath(ctx, note.path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, note.text, { flag: "wx" }); // never overwrite an existing note
    paths.push(note.path);
  }
  testFailAfter("notes");
  if (plan.registryRecords.length > 0) {
    const rel = registryFilePath(plan.writer);
    appendBatch(absPath(ctx, rel), serializeRecords(plan.registryRecords));
    paths.push(rel);
  }
  testFailAfter("registry");
  if (plan.logRecords.length > 0) {
    const rel = eventFilePath(plan.writer, ctx.now());
    appendBatch(absPath(ctx, rel), serializeRecords(plan.logRecords));
    paths.push(rel);
  }
  testFailAfter("events");

  const written = new Set(paths);
  const notesToAdopt = await untrackedNotesFor(ctx, referencedMetrics(plan), new Set([...written, ...extra]));
  const alsoCommitted = [...extra, ...notesToAdopt].filter((p) => !written.has(p));
  checkedUnder = null;
  const sync = await commitAndSync(ctx, { paths: [...paths, ...alsoCommitted], message: plan.message, noSync: plan.noSync });
  return { paths, alsoCommitted, sync };
}

/**
 * Prints the reason on stderr when the write is on disk but was not committed (a pre-commit hook
 * refused it, or the index stayed locked). stdout and the exit code are not affected.
 */
export function warnIfNotCommitted(ctx: Pick<Context, "warn">, sync: SyncResult): void {
  if (sync.reason !== "commit-rejected") return;
  ctx.warn(`exo: warning: the records are stored in the vault but NOT committed; they will go into a later commit.\n${sync.detail}`);
}
