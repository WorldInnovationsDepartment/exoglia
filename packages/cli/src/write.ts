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
// fails, no event is written; if the event append fails, the registry lines of this call are
// taken back (the file is truncated to its size before them). applyWrite runs assertWritableRepo() again as a backstop before
// its first write, and refuses a new metric note whose path git ignores (it could never be
// committed). A file-system error while writing is an EnvironmentError (`write-failed`, exit 2).
//
// Every commit takes along what earlier writes left uncommitted (an interrupted run, a commit
// rejected by a hook or a held index.lock):
//   - every file under Metrics/events/ and Metrics/registry/ that is untracked or modified, has
//     a valid name for its place (`events/<YYYY-MM>/<writer>.jsonl`, `registry/<writer>.jsonl`)
//     AND is what an interrupted exo write leaves: new lines at the end (HEAD's bytes are a
//     prefix, newline repair allowed), every one of them passing the pre-commit hook's checks for
//     appended lines (checker.ts). Any other dirty log file (a hand-edited committed line, an
//     invalid uncommitted line, a conflict copy, a placeholder) is left exactly as it is, not
//     staged, and named in a warning on stderr; it never blocks the commit of exo's own records.
//     The files the current call writes are always part of its commit.
//   - a metric note `Metrics/<metric id>.md`, untracked and not ignored, for a metric that the
//     written records or the records in those files reference, when no tracked note already
//     defines that metric (made by hand in Obsidian, or left by an interrupted `exo confirm`).
//     Drafts and copies under other names are never included, and a tracked note with
//     uncommitted edits is the user's work in progress and is never included.
// A plan with nothing new to write still commits such leftovers when there are any.

import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createUlidFactory, isMetricId, parseMetricNote, serializeRecords, ulidTime, type LogRecord, type RegistryRecord } from "@exoglia/core";
import { appendBatch } from "./append.ts";
import { WRITER_ID_RE, type Context } from "./context.ts";
import { EnvironmentError } from "./errors.ts";
import { absPath, eventFilePath, MONTH_DIR_RE, registryFilePath } from "./files.ts";
import { checkNotes, checkStagedChange } from "./checker.ts";
import { blobBytes, runGit } from "./git.ts";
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
   * Further vault-relative paths included in the commit: `plan.commitPaths`, event and registry
   * files left uncommitted by earlier writes, and untracked metric notes the records reference.
   */
  alsoCommitted: string[];
  /** Dirty event/registry files left out of the commit because they are not leftovers of an exo write. */
  leftOut: { path: string; reason: string }[];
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

/**
 * The next id of `newId`, unless that would not sort after every id in `after` (another clone's
 * clock is ahead): then an id minted after them (`idsAfter`). For records that only take effect
 * when they are the newest of their kind (an `alias` against `alias-removed`, a re-declared
 * `entity`).
 */
export function idAfter(newId: () => string, now: Date, after: readonly string[]): string {
  const id = newId();
  return after.every((x) => x < id) ? id : idsAfter(now, after)();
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

/** Adds the metric ids one record references (`metric`, and `event.metric` of a supersede). */
function addReferenced(out: Set<string>, r: unknown): void {
  if (r && typeof r === "object") {
    const m = (r as { metric?: unknown }).metric;
    if (typeof m === "string") out.add(m);
    const ev = (r as { event?: unknown }).event;
    if (ev && typeof ev === "object" && typeof (ev as { metric?: unknown }).metric === "string") out.add((ev as { metric: string }).metric);
  }
}

const LITERAL = { GIT_LITERAL_PATHSPECS: "1" };
const EVENT_FILE_RE = /^Metrics\/events\/([^/]+)\/([^/]+)\.jsonl$/;
const REGISTRY_FILE_RE = /^Metrics\/registry\/([^/]+)\.jsonl$/;

/** A valid name for an event or registry file: `events/<YYYY-MM>/<writer>.jsonl`, `registry/<writer>.jsonl`. */
export function isLogFilePath(p: string): boolean {
  const e = EVENT_FILE_RE.exec(p);
  if (e) return MONTH_DIR_RE.test(e[1]!) && WRITER_ID_RE.test(e[2]!);
  const r = REGISTRY_FILE_RE.exec(p);
  return r !== null && WRITER_ID_RE.test(r[1]!);
}

function nulList(out: string): string[] {
  return out.split("\0").filter(Boolean);
}

/**
 * Event and registry files with uncommitted changes (untracked, modified or staged) that have a
 * valid name for their place and are regular files on disk. Sorted.
 */
export async function uncommittedLogFiles(ctx: Pick<Context, "root">): Promise<string[]> {
  const dirs = ["Metrics/events", "Metrics/registry"];
  const [others, modified, staged] = await Promise.all([
    runGit(ctx.root, ["ls-files", "-z", "--others", "--exclude-standard", "--", ...dirs], { env: LITERAL }),
    runGit(ctx.root, ["ls-files", "-z", "--modified", "--", ...dirs], { env: LITERAL }),
    runGit(ctx.root, ["diff", "--cached", "--name-only", "-z", "--", ...dirs], { env: LITERAL }),
  ]);
  const found = new Set<string>();
  for (const r of [others, modified, staged]) if (r.code === 0) for (const p of nulList(r.stdout)) found.add(p);
  return [...found]
    .filter((p) => {
      if (!isLogFilePath(p)) return false;
      try {
        return lstatSync(absPath(ctx, p)).isFile();
      } catch {
        return false; // deleted: an append-only file is never committed as removed
      }
    })
    .sort();
}

/** Top-level metric notes on disk (the notes the pre-commit hook declares metrics from). */
function notesOnDisk(ctx: Pick<Context, "root">): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(absPath(ctx, "Metrics")).sort();
  } catch {
    return out;
  }
  for (const n of names) {
    if (!n.endsWith(".md")) continue;
    const path = `Metrics/${n}`;
    try {
      if (lstatSync(absPath(ctx, path)).isFile()) out.push({ path, text: readFileSync(absPath(ctx, path), "utf8") });
    } catch {
      /* gone */
    }
  }
  return out;
}

/**
 * Splits dirty event/registry files into real leftovers of an interrupted exo write and the rest.
 * A leftover only adds lines at the end (untracked, or HEAD's bytes are a prefix of the file,
 * allowing the newline repair) and every added line passes the checks the pre-commit hook
 * applies to appended lines (checker.ts checkStagedChange). Anything else (an edited or removed
 * committed line, an invalid uncommitted line) is never committed by exo.
 */
async function screenLeftovers(ctx: Pick<Context, "root">, paths: readonly string[]): Promise<{ take: string[]; leftOut: { path: string; reason: string }[] }> {
  const take: string[] = [];
  const leftOut: { path: string; reason: string }[] = [];
  if (paths.length === 0) return { take, leftOut };
  const declared = checkNotes(notesOnDisk(ctx)).declared;
  for (const p of paths) {
    let working: Uint8Array;
    try {
      working = new Uint8Array(readFileSync(absPath(ctx, p)));
    } catch {
      continue;
    }
    const h = await blobBytes(ctx.root, `HEAD:${p}`);
    const head = typeof h === "string" ? undefined : h;
    const errors = checkStagedChange(p, head, working, declared).filter((f) => f.severity === "error");
    if (errors.length === 0) {
      take.push(p);
      continue;
    }
    const e = errors[0]!;
    const at = e.line === undefined ? "" : ` at line ${e.line}`;
    leftOut.push({
      path: p,
      reason:
        e.code === "not-append-only"
          ? `a committed line was changed or removed (line ${e.line ?? "?"})`
          : `an uncommitted line is not valid (${e.code}${at})`,
    });
  }
  return { take, leftOut };
}

/** The stderr warning for a dirty log file exo left out of its commit. */
export function renderLeftOut(f: { path: string; reason: string }): string {
  return (
    `exo: warning: ${f.path} was not committed and is left as it is (not staged): ${f.reason}. ` +
    `Look at it with git diff -- ${f.path}; a changed committed line is restored with git checkout -- ${f.path}; ` +
    `an invalid uncommitted line is removed by hand (docs/operations.md "When something goes wrong").`
  );
}

/** Metric ids referenced by the records in these event/registry files. */
function metricsInFiles(ctx: Pick<Context, "root">, paths: readonly string[], out: Set<string>): void {
  for (const p of paths) {
    let text: string;
    try {
      text = readFileSync(absPath(ctx, p), "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      try {
        addReferenced(out, JSON.parse(line));
      } catch {
        /* a malformed line references nothing */
      }
    }
  }
}

/**
 * Untracked (not ignored) notes `Metrics/<metric>.md` for the given metrics that define exactly
 * that metric, when no tracked note already defines it.
 */
async function untrackedNotesFor(ctx: Pick<Context, "root">, metrics: Set<string>, exclude: Set<string>): Promise<string[]> {
  const candidates: string[] = [];
  for (const m of [...metrics].sort()) {
    if (!isMetricId(m)) continue;
    const path = `Metrics/${m}.md`;
    if (exclude.has(path)) continue;
    let text: string;
    try {
      if (!lstatSync(absPath(ctx, path)).isFile()) continue;
      text = readFileSync(absPath(ctx, path), "utf8");
    } catch {
      continue;
    }
    const p = parseMetricNote(path, text);
    if (p.kind === "metric" && p.def.metric === m) candidates.push(path);
  }
  if (candidates.length === 0) return [];
  const r = await runGit(ctx.root, ["ls-files", "-z", "--others", "--exclude-standard", "--", ...candidates], { env: LITERAL });
  if (r.code !== 0) return [];
  const untracked = new Set(nulList(r.stdout));
  const adopt = candidates.filter((c) => untracked.has(c));
  if (adopt.length === 0) return [];
  // Metrics already defined by a tracked note (under any file name): such a note wins, and an
  // untracked second definition is a draft or a copy.
  const tracked = await runGit(ctx.root, ["ls-files", "-z", "--", "Metrics"], { env: LITERAL });
  const definedByTracked = new Set<string>();
  if (tracked.code === 0) {
    for (const p of nulList(tracked.stdout)) {
      if (!/^Metrics\/[^/]+\.md$/.test(p)) continue;
      try {
        const n = parseMetricNote(p, readFileSync(absPath(ctx, p), "utf8"));
        if (n.kind === "metric") definedByTracked.add(n.def.metric);
      } catch {
        /* deleted or unreadable: defines nothing */
      }
    }
  }
  return adopt.filter((c) => !definedByTracked.has(c.slice("Metrics/".length, -".md".length)));
}

/**
 * Refuses (EnvironmentError `note-ignored`) when git ignores one of these note paths: git add
 * would refuse it, so the write could never be committed.
 */
async function assertNotesNotIgnored(ctx: Pick<Context, "root">, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  const r = await runGit(ctx.root, ["check-ignore", "-v", "-z", "--stdin"], { input: `${paths.join("\0")}\0` });
  if (r.code !== 0) return; // 1: none ignored; anything else: let git add report it
  // -z -v: <source> NUL <line> NUL <pattern> NUL <path> NUL per path.
  const f = r.stdout.split("\0");
  for (let i = 0; i + 3 < f.length; i += 4) {
    const [source, line, pattern, path] = [f[i]!, f[i + 1]!, f[i + 2]!, f[i + 3]!];
    if (path === "" || pattern === "" || pattern.startsWith("!")) continue;
    throw new EnvironmentError(
      `the metric note ${path} is ignored by git (pattern ${JSON.stringify(pattern)} in ${source}:${line}), so exo could never commit it. Nothing written. ` +
        `Change that rule, or add the line "!${path}" after it, then run the command again`,
      { code: "note-ignored" },
    );
  }
}

/** A Node/Bun file-system error (has an errno code such as EACCES). */
function fsErrorCode(e: unknown): string | undefined {
  const code = e instanceof Error ? (e as NodeJS.ErrnoException).code : undefined;
  return typeof code === "string" && /^E[A-Z0-9]+$/.test(code) ? code : undefined;
}

/** Restores a file to its size before this call's append (removes it when the append created it). */
function rollBack(before: { abs: string; size: number | null }): void {
  try {
    if (before.size === null) rmSync(before.abs, { force: true });
    else truncateSync(before.abs, before.size);
  } catch {
    /* best effort: the lines stay as an uncommitted leftover */
  }
}

/** Runs one write step; a file-system failure becomes a one-line EnvironmentError (exit 2). */
function writeStep<T>(what: string, f: () => T): T {
  try {
    return f();
  } catch (e) {
    const code = fsErrorCode(e);
    if (code === undefined) throw e;
    const msg = ((e as Error).message || code).replace(/\s+/g, " ").trim();
    const reason = msg.startsWith(code) ? msg : `${code}: ${msg}`;
    throw new EnvironmentError(`could not write ${what} (${reason}). Nothing was committed; fix the cause and run the command again`, {
      code: "write-failed",
      cause: e,
    });
  }
}

function nothingCommitted(): SyncResult {
  return {
    committed: false,
    commit: null,
    head: null,
    pushed: false,
    reason: "nothing-to-commit",
    detail: "nothing to write and nothing left uncommitted",
    conflicts: [],
    integration: "none",
    pushAttempts: 0,
  };
}

/**
 * Writes the plan and commits it, together with whatever earlier writes left uncommitted (see the
 * module comment). Must be called while holding the clone lock. A plan with nothing to write
 * commits only those leftovers; with none either, nothing is run and the result is
 * `nothing-to-commit` with `committed: false`.
 */
export async function applyWrite(ctx: Context, plan: WritePlan): Promise<WriteResult> {
  assertLockHeld(ctx);
  const extra = [...new Set(plan.commitPaths ?? [])];
  await checkRepo(ctx, true); // backstop
  const isNote = (p: string) => /^Metrics\/[^/]+\.md$/.test(p);
  await assertNotesNotIgnored(ctx, [...plan.notes.map((n) => n.path), ...extra.filter(isNote)]);
  const paths: string[] = [];

  for (const note of plan.notes) {
    const abs = absPath(ctx, note.path);
    writeStep(note.path, () => {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, note.text, { flag: "wx" }); // never overwrite an existing note
    });
    paths.push(note.path);
  }
  testFailAfter("notes");
  let registryBefore: { abs: string; size: number | null } | null = null;
  if (plan.registryRecords.length > 0) {
    const rel = registryFilePath(plan.writer);
    const abs = absPath(ctx, rel);
    registryBefore = { abs, size: existsSync(abs) ? statSync(abs).size : null };
    writeStep(rel, () => appendBatch(abs, serializeRecords(plan.registryRecords)));
    paths.push(rel);
  }
  testFailAfter("registry");
  if (plan.logRecords.length > 0) {
    const rel = eventFilePath(plan.writer, ctx.now());
    try {
      writeStep(rel, () => appendBatch(absPath(ctx, rel), serializeRecords(plan.logRecords)));
    } catch (e) {
      // The events could not be appended: take back the registry lines this call appended, so
      // an alias or entity never stays behind without the events that taught it.
      if (registryBefore !== null) rollBack(registryBefore);
      throw e;
    }
    paths.push(rel);
  }
  testFailAfter("events");

  const written = new Set(paths);
  // Leftovers of earlier writes, and log files an earlier attempt of this operation wrote, are
  // taken along only when they merely append valid lines; files this call wrote always are.
  const dirty = (await uncommittedLogFiles(ctx)).filter((p) => !written.has(p));
  const toScreen = [...new Set([...dirty, ...extra.filter((p) => isLogFilePath(p) && !written.has(p))])];
  const { take, leftOut } = await screenLeftovers(ctx, toScreen);
  const refused = new Set(leftOut.map((f) => f.path));
  for (const f of leftOut) ctx.warn(renderLeftOut(f));
  const keptExtra = extra.filter((p) => !refused.has(p));
  const referenced = new Set<string>();
  for (const r of plan.logRecords) addReferenced(referenced, r);
  for (const r of plan.registryRecords) addReferenced(referenced, r);
  metricsInFiles(ctx, take, referenced);
  const notesToAdopt = await untrackedNotesFor(ctx, referenced, new Set([...written, ...keptExtra]));
  const alsoCommitted = [...new Set([...keptExtra, ...take, ...notesToAdopt])].filter((p) => !written.has(p));
  checkedUnder = null;
  if (paths.length === 0 && alsoCommitted.length === 0) return { paths, alsoCommitted, leftOut, sync: nothingCommitted() };
  const sync = await commitAndSync(ctx, { paths: [...paths, ...alsoCommitted], message: plan.message, noSync: plan.noSync });
  return { paths, alsoCommitted, leftOut, sync };
}

/**
 * Prints the reason on stderr when the write is on disk but was not committed (a pre-commit hook
 * refused it, or the index stayed locked). stdout and the exit code are not affected.
 */
export function warnIfNotCommitted(ctx: Pick<Context, "warn">, sync: SyncResult): void {
  if (sync.reason !== "commit-rejected") return;
  ctx.warn(`exo: warning: the records are stored in the vault but NOT committed; they will go into a later commit.\n${sync.detail}`);
}
