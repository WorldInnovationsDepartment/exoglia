// Commit exo's own files and sync with the upstream. Call it while holding the clone lock
// (lock.ts withLock); it never takes the lock itself.
//
//   1. git add -- <paths>                         (new files included)
//   2. git commit --only -m <message> -- <paths>  (the user's staged work is never swept in)
//   3. unless no-sync / EXO_NO_SYNC=1 / no upstream:
//      fetch; tracked tree clean -> git rebase <upstream>, else git merge --no-edit <upstream>;
//      push; when the push is rejected because the remote moved: fetch, integrate, push again,
//      up to three retries.
//   On a rebase/merge conflict: abort, keep the commit local, report. Never --autostash,
//   stash, reset --hard, clean or force push.
//
// Index hygiene: while another process holds `.git/index.lock`, git add / git commit are
// retried with backoff for about 10 s (EXO_INDEX_LOCK_TIMEOUT seconds). When the commit fails
// for good (pre-commit hook, lock never released), the index entries of exactly exo's paths are
// reset to HEAD's (`git reset -q -- <paths>`; new files leave the index again), so nothing of
// exo's is left staged; the user's other staged work and every work-tree file are untouched.
// The result is `commit-rejected` with git's / the hook's full output in `detail`.
//
// Merge with staged changes: `git merge` refuses any non-fast-forward merge while the index
// differs from HEAD, even for unrelated paths. In that case (and only then) the merge is done
// with plumbing that never touches the user's index or work-tree entries: `git merge-tree
// --write-tree` computes the result without touching anything (a conflict leaves nothing to
// abort), `git commit-tree` records the merge commit, `git read-tree -m -u HEAD <merge>` moves
// index and work tree with checkout semantics (local changes to paths the merge does not
// touch are kept; overlapping ones make it refuse before changing anything), then
// `git update-ref` moves the branch.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { runGit, networkTimeoutMs, type GitResult } from "./git.ts";

export type SyncReason =
  | "no-sync" // --no-sync or EXO_NO_SYNC=1: committed only
  | "no-upstream" // no upstream configured (or detached HEAD): committed only
  | "offline" // fetch or push failed or timed out on the network
  | "conflict" // rebase/merge conflicted; aborted, commit kept local
  | "dirty-overlap" // local uncommitted edits overlap incoming changes; merge not started
  | "push-rejected" // push rejected (remote kept moving after 3 retries, or a remote hook refused)
  | "commit-rejected" // git add/commit failed (pre-commit hook, index locked); files stay on disk, nothing left staged
  | "nothing-to-commit" // the paths had no changes
  | "operation-in-progress" // a rebase/merge/cherry-pick was already in progress; nothing committed
  | "integrate-failed"; // rebase/merge failed for another reason; aborted, commit kept local

export interface SyncResult {
  /** A commit was created by this call. */
  committed: boolean;
  /** Hash of exo's commit as it ends up (after a rebase it is the rebased commit), or null. */
  commit: string | null;
  /** HEAD after the call. */
  head: string | null;
  /** The upstream now contains HEAD (pushed, or nothing to push). */
  pushed: boolean;
  /** null = fully synced; otherwise why the work stays local. */
  reason: SyncReason | null;
  /** Human-readable detail (git's own message where relevant). */
  detail: string;
  /** Conflicted paths for `conflict`. */
  conflicts: string[];
  /** How the remote changes were integrated on the last attempt. */
  integration: "none" | "fast-forward" | "rebase" | "merge";
  /** Push attempts made. */
  pushAttempts: number;
}

export interface SyncContext {
  readonly root: string;
  readonly gitDir: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface CommitAndSyncOptions {
  /** Vault-relative paths of exo's files. */
  paths: string[];
  /** Commit message, e.g. "metrics: log 3 events". */
  message: string;
  /** --no-sync: commit only. */
  noSync?: boolean;
}

export const MAX_PUSH_RETRIES = 3;

/** The one-line outcome the README prescribes. */
export function renderSyncLine(r: Pick<SyncResult, "reason">): string {
  if (r.reason === null) return "Synced.";
  if (r.reason === "nothing-to-commit") return "Nothing to commit.";
  return `Stored locally; push pending (${r.reason}).`;
}

const LITERAL = { GIT_LITERAL_PATHSPECS: "1" };

function firstLine(s: string): string {
  return s.trim().split("\n").filter(Boolean).slice(-3).join(" | ");
}

function gitMessage(r: GitResult): string {
  if (r.timedOut) return "timed out";
  return firstLine(r.stderr) || firstLine(r.stdout) || `exit ${r.code}`;
}

/** git's whole output (stderr, then stdout), for `commit-rejected`: the hook's own words. */
function fullMessage(r: GitResult): string {
  if (r.timedOut) return "timed out";
  const s = [r.stderr.trim(), r.stdout.trim()].filter(Boolean).join("\n");
  const text = s || `exit ${r.code}`;
  return text.length > 4000 ? `${text.slice(0, 4000)}…` : text;
}

const DEFAULT_INDEX_LOCK_WAIT_S = 10;

/**
 * How long a git add/commit waits for another process's `index.lock` (ms): about 10 s, or
 * EXO_INDEX_LOCK_TIMEOUT seconds (meant for tests).
 */
export function indexLockWaitMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.EXO_INDEX_LOCK_TIMEOUT;
  if (raw !== undefined && /^\d+(\.\d+)?$/.test(raw.trim())) return Math.round(Number(raw.trim()) * 1000);
  return DEFAULT_INDEX_LOCK_WAIT_S * 1000;
}

/** git refused because another process holds the index lock. */
export function isIndexLocked(r: GitResult): boolean {
  return r.code !== 0 && /index\.lock'?:? File exists|Unable to create '[^']*index\.lock'/i.test(r.stderr);
}

/** Runs `op`, and while it fails on a foreign index.lock, waits with backoff and retries. */
async function retryOnIndexLock(op: () => Promise<GitResult>, waitMs: number): Promise<GitResult> {
  const end = Date.now() + waitMs;
  let delay = 100;
  for (;;) {
    const r = await op();
    if (!isIndexLocked(r)) return r;
    const left = end - Date.now();
    if (left <= 0) return r;
    await Bun.sleep(Math.min(delay, left));
    delay = Math.min(delay * 2, 1000);
  }
}

/**
 * Unstages exactly `paths` after a failed commit: each index entry goes back to HEAD's (a path
 * HEAD does not have is removed from the index). Nothing else in the index and no file in the
 * work tree is touched. Returns "" on success, else a sentence for the detail.
 */
async function restoreIndex(
  g: (args: string[], o?: Parameters<typeof runGit>[2]) => Promise<GitResult>,
  paths: string[],
  waitMs: number,
): Promise<string> {
  const staged = await g(["diff", "--cached", "--quiet", "--", ...paths], { env: LITERAL });
  if (staged.code === 0) return ""; // nothing of exo's is staged
  const r = await retryOnIndexLock(() => g(["reset", "-q", "--", ...paths], { env: LITERAL }), waitMs);
  return r.code === 0 ? "" : `\n(could not unstage exo's files: ${gitMessage(r)}; run git restore --staged -- ${paths.join(" ")})`;
}

const OPS = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"];

function opInProgress(gitDir: string): string | undefined {
  return OPS.find((f) => existsSync(join(gitDir, f)));
}

function rebaseInProgress(gitDir: string): boolean {
  return existsSync(join(gitDir, "rebase-merge")) || existsSync(join(gitDir, "rebase-apply"));
}

type Integrated =
  | { ok: true; how: SyncResult["integration"] }
  | { ok: false; reason: SyncReason; detail: string; conflicts: string[]; how: SyncResult["integration"] };

export async function commitAndSync(ctx: SyncContext, opts: CommitAndSyncOptions): Promise<SyncResult> {
  const env = ctx.env ?? process.env;
  const cwd = ctx.root;
  const g = (args: string[], o: Parameters<typeof runGit>[2] = {}) => runGit(cwd, args, o);
  const net = { timeoutMs: networkTimeoutMs(env) };
  const rev = async (ref: string) => {
    const r = await g(["rev-parse", "--verify", "-q", `${ref}^{commit}`]);
    return r.code === 0 ? r.stdout.trim() : null;
  };

  const result: SyncResult = {
    committed: false,
    commit: null,
    head: null,
    pushed: false,
    reason: null,
    detail: "",
    conflicts: [],
    integration: "none",
    pushAttempts: 0,
  };
  const done = async (reason: SyncReason | null, detail: string): Promise<SyncResult> => {
    result.reason = reason;
    result.detail = detail;
    result.head = await rev("HEAD");
    return result;
  };

  if (opts.paths.length === 0) throw new Error("commitAndSync: no paths");

  // ---- preflight: never commit into someone else's half-done operation
  const op = opInProgress(ctx.gitDir);
  if (op) {
    return done("operation-in-progress", `${op} present in ${ctx.gitDir}; finish or abort it by hand. Nothing committed.`);
  }
  const unmerged = await g(["ls-files", "-u"]);
  if (unmerged.stdout.trim()) {
    return done("operation-in-progress", "the index has unmerged entries; resolve them by hand. Nothing committed.");
  }

  // ---- 1. add, 2. commit --only
  // git commit --only leaves the real index alone when it fails; the git add before it does not,
  // so a failed commit unstages exo's paths again (restoreIndex).
  const lockWait = indexLockWaitMs(env);
  const add = await retryOnIndexLock(() => g(["add", "--", ...opts.paths], { env: LITERAL }), lockWait);
  if (add.code !== 0) {
    const restored = await restoreIndex(g, opts.paths, lockWait);
    return done("commit-rejected", `git add failed: ${fullMessage(add)}${restored}`);
  }
  const staged = await g(["diff", "--cached", "--quiet", "--", ...opts.paths], { env: LITERAL });
  if (staged.code === 0) return done("nothing-to-commit", "no changes in the given paths");
  const commit = await retryOnIndexLock(() => g(["commit", "--only", "-m", opts.message, "--", ...opts.paths], { env: LITERAL }), lockWait);
  if (commit.code !== 0) {
    const restored = await restoreIndex(g, opts.paths, lockWait);
    const why = isIndexLocked(commit) ? "the index stayed locked by another git process" : "pre-commit hook?";
    return done("commit-rejected", `git commit failed (${why}): ${fullMessage(commit)}${restored}`);
  }
  result.committed = true;
  result.commit = await rev("HEAD");

  // ---- 3. sync
  if (opts.noSync || env.EXO_NO_SYNC === "1") return done("no-sync", "commit only (--no-sync / EXO_NO_SYNC=1)");

  const branchR = await g(["symbolic-ref", "-q", "--short", "HEAD"]);
  if (branchR.code !== 0) return done("no-upstream", "HEAD is detached; commit only");
  const branch = branchR.stdout.trim();
  const remote = (await g(["config", "--get", `branch.${branch}.remote`])).stdout.trim();
  const mergeRef = (await g(["config", "--get", `branch.${branch}.merge`])).stdout.trim();
  const upR = await g(["rev-parse", "--symbolic-full-name", "@{upstream}"]);
  const upRef = upR.code === 0 ? upR.stdout.trim() : "";
  if (!remote || !mergeRef || !upRef) return done("no-upstream", `branch ${branch} has no upstream; commit only`);
  if (remote === ".") return done("no-upstream", `branch ${branch} tracks a local branch; commit only`);

  const fetch = async (): Promise<string | null> => {
    const r = await g(["fetch", "--quiet", remote], net);
    return r.code === 0 ? null : `fetch ${remote} failed: ${gitMessage(r)}`;
  };
  const isAncestor = async (a: string, b: string) => (await g(["merge-base", "--is-ancestor", a, b])).code === 0;

  let err = await fetch();
  if (err) return done("offline", err);

  for (let attempt = 0; ; attempt++) {
    const up = await rev(upRef);
    const head = await rev("HEAD");
    if (!head) return done("integrate-failed", "HEAD does not resolve");
    if (up && !(await isAncestor(up, head))) {
      const integ = await integrate(cwd, ctx.gitDir, upRef, g);
      result.integration = integ.how;
      if (!integ.ok) {
        result.conflicts = integ.conflicts;
        return done(integ.reason, integ.detail);
      }
      if (integ.how === "rebase" && result.commit) result.commit = await rev("HEAD");
    }
    const newHead = await rev("HEAD");
    if (up && newHead === up) {
      result.pushed = true;
      return done(null, "up to date");
    }
    result.pushAttempts++;
    const push = await g(["push", "--quiet", remote, `HEAD:${mergeRef}`], net);
    if (push.code === 0) {
      result.pushed = true;
      return done(null, attempt > 0 ? `pushed after ${attempt} retr${attempt === 1 ? "y" : "ies"}` : "pushed");
    }
    if (push.timedOut) return done("offline", `push to ${remote} timed out`);
    const pushMsg = gitMessage(push);
    err = await fetch();
    if (err) return done("offline", `push failed (${pushMsg}); ${err}`);
    const upNow = await rev(upRef);
    const moved = upNow !== null && !(await isAncestor(upNow, (await rev("HEAD"))!));
    if (!moved) return done("push-rejected", `push rejected: ${pushMsg}`);
    if (attempt >= MAX_PUSH_RETRIES) {
      return done("push-rejected", `remote kept moving; gave up after ${MAX_PUSH_RETRIES} retries: ${pushMsg}`);
    }
  }
}

async function conflictedFiles(g: (a: string[]) => Promise<GitResult>): Promise<string[]> {
  const r = await g(["diff", "--name-only", "--diff-filter=U", "-z"]);
  return r.stdout.split("\0").filter(Boolean);
}

async function integrate(
  _cwd: string,
  gitDir: string,
  upRef: string,
  g: (args: string[], o?: Parameters<typeof runGit>[2]) => Promise<GitResult>,
): Promise<Integrated> {
  const status = await g(["status", "--porcelain", "--untracked-files=no"]);
  const clean = status.code === 0 && status.stdout.trim() === "";

  if (clean) {
    const r = await g(["rebase", "--no-autostash", upRef]);
    if (r.code === 0) return { ok: true, how: "rebase" };
    if (rebaseInProgress(gitDir)) {
      const files = await conflictedFiles(g);
      const ab = await g(["rebase", "--abort"]);
      if (ab.code !== 0 || rebaseInProgress(gitDir)) {
        return {
          ok: false,
          how: "rebase",
          reason: "integrate-failed",
          conflicts: files,
          detail: `rebase stopped and git rebase --abort failed (${gitMessage(ab)}); the repository needs a human`,
        };
      }
      if (files.length > 0) {
        return {
          ok: false,
          how: "rebase",
          reason: "conflict",
          conflicts: files,
          detail: `conflict in ${files.join(", ")}; rebase aborted, commit kept local, nothing pushed`,
        };
      }
      return { ok: false, how: "rebase", reason: "integrate-failed", conflicts: [], detail: `rebase stopped (${gitMessage(r)}); aborted, commit kept local` };
    }
    const msg = gitMessage(r);
    return /would be overwritten/.test(r.stderr)
      ? { ok: false, how: "rebase", reason: "dirty-overlap", conflicts: [], detail: `rebase refused: ${msg}` }
      : { ok: false, how: "rebase", reason: "integrate-failed", conflicts: [], detail: `rebase failed: ${msg}` };
  }

  const r = await g(["merge", "--no-edit", "--no-autostash", "--ff", upRef]);
  if (r.code === 0) return { ok: true, how: "merge" };
  if (existsSync(join(gitDir, "MERGE_HEAD"))) {
    const files = await conflictedFiles(g);
    const ab = await g(["merge", "--abort"]);
    if (ab.code !== 0 || existsSync(join(gitDir, "MERGE_HEAD"))) {
      return {
        ok: false,
        how: "merge",
        reason: "integrate-failed",
        conflicts: files,
        detail: `merge stopped and git merge --abort failed (${gitMessage(ab)}); the repository needs a human`,
      };
    }
    return files.length > 0
      ? { ok: false, how: "merge", reason: "conflict", conflicts: files, detail: `conflict in ${files.join(", ")}; merge aborted, commit kept local, nothing pushed` }
      : { ok: false, how: "merge", reason: "integrate-failed", conflicts: [], detail: `merge stopped (${gitMessage(r)}); aborted, commit kept local` };
  }
  // The merge did not start. With staged changes in the index git refuses every real merge;
  // do it without touching the user's index/work-tree entries (see the module comment).
  const indexDirty = (await g(["diff", "--cached", "--quiet"])).code !== 0;
  if (indexDirty) return mergePreservingIndex(gitDir, upRef, g);
  const msg = gitMessage(r);
  return /would be overwritten/.test(r.stderr)
    ? { ok: false, how: "merge", reason: "dirty-overlap", conflicts: [], detail: `merge not started; local edits overlap incoming changes: ${msg}` }
    : { ok: false, how: "merge", reason: "integrate-failed", conflicts: [], detail: `merge failed: ${msg}` };
}

async function mergePreservingIndex(
  _gitDir: string,
  upRef: string,
  g: (args: string[], o?: Parameters<typeof runGit>[2]) => Promise<GitResult>,
): Promise<Integrated> {
  const head = (await g(["rev-parse", "--verify", "HEAD"])).stdout.trim();
  const up = (await g(["rev-parse", "--verify", `${upRef}^{commit}`])).stdout.trim();
  const mt = await g(["merge-tree", "--write-tree", "--name-only", "--no-messages", head, up]);
  if (mt.code === 1) {
    const lines = mt.stdout.split("\n");
    const files = [...new Set(lines.slice(1).filter(Boolean))];
    return {
      ok: false,
      how: "merge",
      reason: "conflict",
      conflicts: files,
      detail: `conflict in ${files.join(", ")}; merge not applied (nothing was changed), commit kept local, nothing pushed`,
    };
  }
  if (mt.code !== 0) {
    return { ok: false, how: "merge", reason: "integrate-failed", conflicts: [], detail: `git merge-tree failed: ${gitMessage(mt)}` };
  }
  const tree = mt.stdout.split("\n")[0]!.trim();
  const short = upRef.replace(/^refs\/remotes\//, "");
  const ct = await g(["commit-tree", tree, "-p", head, "-p", up, "-m", `Merge remote-tracking branch '${short}'`]);
  if (ct.code !== 0) {
    return { ok: false, how: "merge", reason: "integrate-failed", conflicts: [], detail: `git commit-tree failed: ${gitMessage(ct)}` };
  }
  const merge = ct.stdout.trim();
  await g(["update-index", "-q", "--refresh"]);
  const rt = await g(["read-tree", "-m", "-u", head, merge]);
  if (rt.code !== 0) {
    return {
      ok: false,
      how: "merge",
      reason: "dirty-overlap",
      conflicts: [],
      detail: `merge not applied; local edits overlap incoming changes: ${gitMessage(rt)}`,
    };
  }
  const ur = await g(["update-ref", "-m", `merge ${short}: exo (index-preserving merge)`, "HEAD", merge, head]);
  if (ur.code !== 0) {
    // The index and work tree already moved to the merge; HEAD did not. Try to move them back.
    await g(["read-tree", "-m", "-u", merge, head]);
    return { ok: false, how: "merge", reason: "integrate-failed", conflicts: [], detail: `git update-ref failed: ${gitMessage(ur)}` };
  }
  return { ok: true, how: "merge" };
}
