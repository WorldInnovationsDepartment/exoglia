import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { appendBatch } from "../src/append.ts";
import { createContext } from "../src/context.ts";
import { withLock } from "../src/lock.ts";
import { commitAndSync, renderSyncLine, type SyncResult } from "../src/sync.ts";
import {
  bPush,
  cleanupTemps,
  git,
  gitOut,
  makeFixture,
  read,
  remoteHead,
  tempDir,
  write,
  type Fixture,
} from "./helpers/repo.ts";

afterAll(cleanupTemps);
// Real git runs and subprocesses: well above bun's 5 s default.
setDefaultTimeout(30_000);

const EV = "Metrics/events/2026-11/alice.jsonl";

/** What an exo write does: locked append + commitAndSync in clone A. */
async function exoWrite(
  fx: Fixture,
  opts: { file?: string; line?: string; noSync?: boolean; env?: NodeJS.ProcessEnv } = {},
): Promise<SyncResult> {
  const file = opts.file ?? EV;
  const ctx = { root: fx.a, gitDir: fx.aGitDir, ...(opts.env ? { env: opts.env } : {}) };
  return withLock(ctx, async () => {
    appendBatch(join(fx.a, file), `${opts.line ?? JSON.stringify({ kind: "capture", n: Math.random() })}\n`);
    return commitAndSync(ctx, { paths: [file], message: "metrics: test", ...(opts.noSync ? { noSync: true } : {}) });
  });
}

function filesIn(clone: string, commit: string): string[] {
  return gitOut(clone, ["show", "--name-only", "--format=", commit]).split("\n").filter(Boolean);
}

function remoteContains(fx: Fixture, commit: string): boolean {
  return git(fx.remote, ["merge-base", "--is-ancestor", commit, "main"], true).code === 0;
}

function noOperationInProgress(gitDir: string): void {
  for (const f of ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD"]) {
    expect(existsSync(join(gitDir, f))).toBe(false);
  }
}

function noConflictMarkers(clone: string): void {
  const r = git(clone, ["grep", "-n", "-E", "^(<<<<<<<|>>>>>>>)( |$)"], true);
  expect(r.stdout).toBe("");
}

describe("commitAndSync", () => {
  test("clean tree, remote unchanged: commits and pushes; the other clone can pull it", async () => {
    const fx = makeFixture();
    const r = await exoWrite(fx, { line: '{"hello":1}' });
    expect(r.reason).toBeNull();
    expect(r.committed).toBe(true);
    expect(r.pushed).toBe(true);
    expect(renderSyncLine(r)).toBe("Synced.");
    expect(remoteHead(fx)).toBe(r.commit!);
    expect(filesIn(fx.a, r.commit!)).toEqual([EV]);
    expect(gitOut(fx.a, ["log", "-1", "--format=%s"])).toBe("metrics: test");
    git(fx.b, ["pull", "-q", "--rebase"]);
    expect(read(join(fx.b, EV))).toBe('{"hello":1}\n');
  });

  test("clean tree, remote moved: rebases and pushes; both commits on the remote; history linear", async () => {
    const fx = makeFixture();
    const bCommit = bPush(fx, "notes/c.md", "bob's c\n");
    const r = await exoWrite(fx);
    expect(r.reason).toBeNull();
    expect(r.integration).toBe("rebase");
    expect(remoteContains(fx, bCommit)).toBe(true);
    expect(remoteHead(fx)).toBe(r.commit!);
    expect(gitOut(fx.remote, ["rev-list", "--merges", "main"])).toBe("");
    expect(read(join(fx.a, "notes/c.md"))).toBe("bob's c\n");
  });

  test("push rejected because the remote moved between fetch and push: fetch, rebase, push again", async () => {
    const fx = makeFixture();
    // pre-push hook in A: the first time, bob pushes a commit just before A's push lands.
    const marker = join(fx.dir, "moved-once");
    const hook = join(fx.aGitDir, "hooks", "pre-push");
    write(
      hook,
      `#!/bin/bash
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
[ -e "${marker}" ] && exit 0
touch "${marker}"
cd "${fx.b}" && echo moved >> notes/c.md && git commit -qam "bob: race" && git pull -q --rebase && git push -q
exit 0
`,
    );
    chmodSync(hook, 0o755);
    const r = await exoWrite(fx);
    expect(r.reason).toBeNull();
    expect(r.pushAttempts).toBe(2);
    expect(r.integration).toBe("rebase");
    expect(remoteHead(fx)).toBe(r.commit!);
    expect(gitOut(fx.remote, ["log", "-1", "--format=%s", "main~1"])).toBe("bob: race");
    expect(gitOut(fx.remote, ["rev-list", "--merges", "main"])).toBe("");
  });

  test("dirty tree with a staged file: user's edits survive byte for byte, staged file stays staged and out of exo's commit, remote merged", async () => {
    const fx = makeFixture();
    const bCommit = bPush(fx, "shared.md", "line one\nline two (bob)\nline three\n");
    // Unrelated local state in A.
    const modified = "note a\nlocal unstaged edit\n";
    const untracked = "brand new, untracked\n";
    const stagedContent = "note b\nstaged by the user\n";
    write(join(fx.a, "notes/a.md"), modified);
    write(join(fx.a, "notes/untracked.md"), untracked);
    write(join(fx.a, "notes/b.md"), stagedContent);
    git(fx.a, ["add", "notes/b.md"]);
    // Make the staged blob differ from the work tree too (staged then edited further).
    write(join(fx.a, "notes/b.md"), `${stagedContent}and unstaged on top\n`);

    const r = await exoWrite(fx);
    expect(r.reason).toBeNull();
    expect(r.integration).toBe("merge");
    // User's state.
    expect(read(join(fx.a, "notes/a.md"))).toBe(modified);
    expect(read(join(fx.a, "notes/untracked.md"))).toBe(untracked);
    expect(read(join(fx.a, "notes/b.md"))).toBe(`${stagedContent}and unstaged on top\n`);
    expect(gitOut(fx.a, ["diff", "--cached", "--name-only"])).toBe("notes/b.md");
    expect(gitOut(fx.a, ["show", ":notes/b.md"])).toBe(stagedContent.trimEnd());
    expect(gitOut(fx.a, ["diff", "--name-only"]).split("\n").sort()).toEqual(["notes/a.md", "notes/b.md"]);
    expect(gitOut(fx.a, ["ls-files", "--others", "--exclude-standard"])).toBe("notes/untracked.md");
    // exo's commit has only its own file; the remote's commit was merged and pushed.
    expect(filesIn(fx.a, r.commit!)).toEqual([EV]);
    expect(remoteContains(fx, r.commit!)).toBe(true);
    expect(remoteContains(fx, bCommit)).toBe(true);
    expect(remoteHead(fx)).toBe(gitOut(fx.a, ["rev-parse", "HEAD"]));
    expect(read(join(fx.a, "shared.md"))).toBe("line one\nline two (bob)\nline three\n");
    noOperationInProgress(fx.aGitDir);
  });

  test("dirty tree without staged changes: plain git merge, unstaged and untracked edits survive", async () => {
    const fx = makeFixture();
    const bCommit = bPush(fx, "shared.md", "line one\nline two (bob)\nline three\n");
    write(join(fx.a, "notes/a.md"), "edited\n");
    write(join(fx.a, "loose.txt"), "untracked\n");
    const r = await exoWrite(fx);
    expect(r.reason).toBeNull();
    expect(r.integration).toBe("merge");
    expect(read(join(fx.a, "notes/a.md"))).toBe("edited\n");
    expect(read(join(fx.a, "loose.txt"))).toBe("untracked\n");
    expect(gitOut(fx.a, ["diff", "--cached", "--name-only"])).toBe("");
    expect(remoteContains(fx, r.commit!)).toBe(true);
    expect(remoteContains(fx, bCommit)).toBe(true);
    expect(gitOut(fx.a, ["log", "-1", "--format=%P"]).split(" ").length).toBe(2); // a merge commit
  });

  test("conflict on the rebase path (clean tree): aborted, commit kept local, nothing pushed", async () => {
    const fx = makeFixture();
    write(join(fx.a, "shared.md"), "line one\nline two (alice)\nline three\n");
    git(fx.a, ["commit", "-qam", "alice: shared"]);
    const bCommit = bPush(fx, "shared.md", "line one\nline two (bob)\nline three\n");
    const r = await exoWrite(fx);
    expect(r.reason).toBe("conflict");
    expect(r.integration).toBe("rebase");
    expect(r.conflicts).toEqual(["shared.md"]);
    expect(r.committed).toBe(true);
    expect(r.pushed).toBe(false);
    expect(renderSyncLine(r)).toBe("Stored locally; push pending (conflict).");
    noOperationInProgress(fx.aGitDir);
    noConflictMarkers(fx.a);
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(r.commit!);
    expect(gitOut(fx.a, ["status", "--porcelain"])).toBe("");
    expect(remoteHead(fx)).toBe(bCommit);
    expect(read(join(fx.a, "shared.md"))).toBe("line one\nline two (alice)\nline three\n");
  });

  test("conflict on the merge path (dirty tree): aborted, user's edit intact, commit kept local", async () => {
    const fx = makeFixture();
    write(join(fx.a, "shared.md"), "line one\nline two (alice)\nline three\n");
    git(fx.a, ["commit", "-qam", "alice: shared"]);
    const bCommit = bPush(fx, "shared.md", "line one\nline two (bob)\nline three\n");
    write(join(fx.a, "notes/a.md"), "unrelated unstaged edit\n");
    const r = await exoWrite(fx);
    expect(r.reason).toBe("conflict");
    expect(r.integration).toBe("merge");
    expect(r.conflicts).toEqual(["shared.md"]);
    noOperationInProgress(fx.aGitDir);
    noConflictMarkers(fx.a);
    expect(read(join(fx.a, "notes/a.md"))).toBe("unrelated unstaged edit\n");
    expect(gitOut(fx.a, ["status", "--porcelain"])).toBe("M notes/a.md");
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(r.commit!);
    expect(remoteHead(fx)).toBe(bCommit);
  });

  test("conflict on the merge path with a staged file: nothing touched, commit kept local", async () => {
    const fx = makeFixture();
    write(join(fx.a, "shared.md"), "line one\nline two (alice)\nline three\n");
    git(fx.a, ["commit", "-qam", "alice: shared"]);
    const bCommit = bPush(fx, "shared.md", "line one\nline two (bob)\nline three\n");
    write(join(fx.a, "notes/b.md"), "staged\n");
    git(fx.a, ["add", "notes/b.md"]);
    const r = await exoWrite(fx);
    expect(r.reason).toBe("conflict");
    expect(r.conflicts).toEqual(["shared.md"]);
    noOperationInProgress(fx.aGitDir);
    noConflictMarkers(fx.a);
    expect(gitOut(fx.a, ["status", "--porcelain"])).toBe("M  notes/b.md");
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(r.commit!);
    expect(remoteHead(fx)).toBe(bCommit);
  });

  test("dirty overlap: an uncommitted edit to a file the remote changed; merge not started, edit untouched", async () => {
    const fx = makeFixture();
    const bCommit = bPush(fx, "shared.md", "line one\nline two (bob)\nline three\n");
    const mine = "line one\nline two\nline three\nmy local unsaved thought\n";
    write(join(fx.a, "shared.md"), mine);
    const r = await exoWrite(fx);
    expect(r.reason).toBe("dirty-overlap");
    expect(r.committed).toBe(true);
    expect(r.pushed).toBe(false);
    expect(read(join(fx.a, "shared.md"))).toBe(mine);
    noOperationInProgress(fx.aGitDir);
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(r.commit!);
    expect(remoteHead(fx)).toBe(bCommit);
  });

  test("dirty overlap with a staged file as well: nothing touched", async () => {
    const fx = makeFixture();
    bPush(fx, "shared.md", "line one\nline two (bob)\nline three\n");
    write(join(fx.a, "shared.md"), "mine\n");
    write(join(fx.a, "notes/b.md"), "staged\n");
    git(fx.a, ["add", "notes/b.md"]);
    const r = await exoWrite(fx);
    expect(r.reason).toBe("dirty-overlap");
    expect(read(join(fx.a, "shared.md"))).toBe("mine\n");
    expect(gitOut(fx.a, ["status", "--porcelain"]).split("\n").sort()).toEqual([" M shared.md", "M  notes/b.md"]);
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(r.commit!);
  });

  test("push rejected on every attempt (remote keeps moving): gives up after 3 retries, commit kept", async () => {
    const fx = makeFixture();
    const hook = join(fx.aGitDir, "hooks", "pre-push");
    write(
      hook,
      `#!/bin/bash
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
cd "${fx.b}" && echo "move $$" >> notes/c.md && git commit -qam "bob: keeps moving" && git pull -q --rebase && git push -q
exit 0
`,
    );
    chmodSync(hook, 0o755);
    const r = await exoWrite(fx);
    expect(r.reason).toBe("push-rejected");
    expect(r.pushAttempts).toBe(4);
    expect(r.committed).toBe(true);
    expect(remoteContains(fx, r.commit!)).toBe(false);
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(r.commit!);
    expect(gitOut(fx.remote, ["rev-list", "--count", "main"])).toBe("5"); // seed + 4 moves
    expect(renderSyncLine(r)).toBe("Stored locally; push pending (push-rejected).");
  });

  test("a remote hook that declines the push: push-rejected without pointless retries", async () => {
    const fx = makeFixture();
    const hook = join(fx.remote, "hooks", "pre-receive");
    write(hook, "#!/bin/sh\necho 'declined by policy' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    const r = await exoWrite(fx);
    expect(r.reason).toBe("push-rejected");
    expect(r.pushAttempts).toBe(1);
    expect(r.detail).toContain("declined");
  });

  test("no upstream configured: commit only", async () => {
    const fx = makeFixture();
    git(fx.a, ["branch", "--unset-upstream"]);
    const before = remoteHead(fx);
    const r = await exoWrite(fx);
    expect(r.reason).toBe("no-upstream");
    expect(r.committed).toBe(true);
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(r.commit!);
    expect(remoteHead(fx)).toBe(before);
    expect(renderSyncLine(r)).toBe("Stored locally; push pending (no-upstream).");
  });

  test("--no-sync and EXO_NO_SYNC=1: commit only", async () => {
    const fx = makeFixture();
    const before = remoteHead(fx);
    const r1 = await exoWrite(fx, { noSync: true });
    expect(r1.reason).toBe("no-sync");
    expect(r1.committed).toBe(true);
    const r2 = await exoWrite(fx, { env: { ...process.env, EXO_NO_SYNC: "1" } });
    expect(r2.reason).toBe("no-sync");
    expect(gitOut(fx.a, ["rev-list", "--count", "HEAD"])).toBe("3");
    expect(remoteHead(fx)).toBe(before);
    // The next synced write pushes everything that was pending.
    const r3 = await exoWrite(fx);
    expect(r3.reason).toBeNull();
    expect(remoteContains(fx, r1.commit!)).toBe(true);
    expect(remoteContains(fx, r2.commit!)).toBe(true);
  });

  test("remote missing: offline, commit kept", async () => {
    const fx = makeFixture();
    git(fx.a, ["remote", "set-url", "origin", join(fx.dir, "does-not-exist.git")]);
    const r = await exoWrite(fx);
    expect(r.reason).toBe("offline");
    expect(r.committed).toBe(true);
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(r.commit!);
    expect(renderSyncLine(r)).toBe("Stored locally; push pending (offline).");
  });

  test("remote unreachable (hangs): offline within the timeout, no stray processes keep it waiting", async () => {
    const fx = makeFixture();
    // A remote helper that never answers, standing in for a dead network.
    const bin = tempDir("exo-bin-");
    write(join(bin, "git-remote-exohang"), "#!/bin/sh\nsleep 120\n");
    chmodSync(join(bin, "git-remote-exohang"), 0o755);
    const oldPath = process.env.PATH;
    process.env.PATH = `${bin}:${oldPath}`;
    try {
      git(fx.a, ["remote", "set-url", "origin", "exohang::nowhere"]);
      const t0 = Date.now();
      const r = await exoWrite(fx, { env: { ...process.env, EXO_GIT_TIMEOUT: "2" } });
      const elapsed = Date.now() - t0;
      expect(r.reason).toBe("offline");
      expect(r.detail).toContain("timed out");
      expect(r.committed).toBe(true);
      expect(elapsed).toBeLessThan(6000);
      expect(elapsed).toBeGreaterThanOrEqual(2000);
      const ps = Bun.spawnSync(["pgrep", "-f", "git-remote-exohang"]);
      expect(ps.stdout.toString().trim()).toBe("");
    } finally {
      process.env.PATH = oldPath;
    }
  });

  test("a brand-new file in a new directory is committed", async () => {
    const fx = makeFixture();
    const file = "Metrics/events/2026-12/alice.jsonl";
    const r = await exoWrite(fx, { file });
    expect(r.reason).toBeNull();
    expect(filesIn(fx.a, r.commit!)).toEqual([file]);
    expect(git(fx.remote, ["cat-file", "-e", `main:${file}`], true).code).toBe(0);
  });

  test("a file name with spaces and non-ASCII characters is committed literally", async () => {
    const fx = makeFixture();
    const file = "Metrics/registry/nóte [x]*.jsonl";
    const r = await exoWrite(fx, { file });
    expect(r.reason).toBeNull();
    expect(gitOut(fx.a, ["-c", "core.quotePath=false", "show", "--name-only", "--format=", r.commit!])).toBe(file);
  });

  test("a pre-commit hook that exits 1: commit-rejected, appended content still on disk", async () => {
    const fx = makeFixture();
    const hook = join(fx.aGitDir, "hooks", "pre-commit");
    write(hook, "#!/bin/sh\necho 'check failed: bad line' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    const head = gitOut(fx.a, ["rev-parse", "HEAD"]);
    const r = await exoWrite(fx, { line: '{"kept":true}' });
    expect(r.reason).toBe("commit-rejected");
    expect(r.committed).toBe(false);
    expect(r.commit).toBeNull();
    expect(r.detail).toContain("check failed: bad line");
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(head);
    expect(read(join(fx.a, EV))).toBe('{"kept":true}\n');
    expect(renderSyncLine(r)).toBe("Stored locally; push pending (commit-rejected).");
  });

  test("a rejected commit leaves nothing of exo's staged: tracked file back to HEAD's entry, new file out of the index, user's staged file and work tree untouched", async () => {
    const fx = makeFixture();
    const tracked = "Metrics/events/2026-11/.gitkeep";
    const hook = join(fx.aGitDir, "hooks", "pre-commit");
    write(hook, "#!/bin/sh\necho 'pre-commit: no' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    write(join(fx.a, "notes/b.md"), "user staged this\n");
    git(fx.a, ["add", "notes/b.md"]);
    const indexBefore = gitOut(fx.a, ["ls-files", "-s"]);
    const ctx = { root: fx.a, gitDir: fx.aGitDir };
    const r = await withLock(ctx, async () => {
      appendBatch(join(fx.a, EV), '{"new":true}\n');
      appendBatch(join(fx.a, tracked), '{"tracked":true}\n');
      return commitAndSync(ctx, { paths: [EV, tracked], message: "metrics: test" });
    });
    expect(r.reason).toBe("commit-rejected");
    expect(r.detail).toContain("pre-commit: no");
    expect(gitOut(fx.a, ["diff", "--cached", "--name-only"])).toBe("notes/b.md");
    expect(gitOut(fx.a, ["ls-files", "-s"])).toBe(indexBefore);
    expect(read(join(fx.a, EV))).toBe('{"new":true}\n');
    expect(read(join(fx.a, tracked))).toBe('{"tracked":true}\n');
    expect(read(join(fx.a, "notes/b.md"))).toBe("user staged this\n");
  });

  test("a foreign index.lock held briefly is waited for; one held for good ends in commit-rejected with nothing staged", async () => {
    const fx = makeFixture();
    const lock = join(fx.aGitDir, "index.lock");
    write(lock, "");
    setTimeout(() => rmSync(lock, { force: true }), 1500);
    const ok = await exoWrite(fx, { noSync: true });
    expect(ok.committed).toBe(true);
    expect(ok.reason).toBe("no-sync");

    write(lock, "");
    const head = gitOut(fx.a, ["rev-parse", "HEAD"]);
    const r = await exoWrite(fx, { noSync: true, env: { ...process.env, EXO_INDEX_LOCK_TIMEOUT: "1" } });
    rmSync(lock, { force: true });
    expect(r.reason).toBe("commit-rejected");
    expect(r.detail).toContain("index.lock");
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(head);
    expect(gitOut(fx.a, ["diff", "--cached", "--name-only"])).toBe("");
  });

  test("nothing to commit", async () => {
    const fx = makeFixture();
    const ctx = { root: fx.a, gitDir: fx.aGitDir };
    const r = await withLock(ctx, () => commitAndSync(ctx, { paths: ["notes/a.md"], message: "metrics: nothing" }));
    expect(r.reason).toBe("nothing-to-commit");
    expect(r.committed).toBe(false);
  });

  test("an operation already in progress: nothing committed, nothing touched", async () => {
    const fx = makeFixture();
    write(join(fx.a, "shared.md"), "line one\nline two (alice)\nline three\n");
    git(fx.a, ["commit", "-qam", "alice"]);
    bPush(fx, "shared.md", "line one\nline two (bob)\nline three\n");
    git(fx.a, ["fetch", "-q"]);
    git(fx.a, ["merge", "origin/main"], true); // leaves a conflicted merge in progress
    expect(existsSync(join(fx.aGitDir, "MERGE_HEAD"))).toBe(true);
    const head = gitOut(fx.a, ["rev-parse", "HEAD"]);
    const r = await exoWrite(fx);
    expect(r.reason).toBe("operation-in-progress");
    expect(r.committed).toBe(false);
    expect(gitOut(fx.a, ["rev-parse", "HEAD"])).toBe(head);
    expect(existsSync(join(fx.aGitDir, "MERGE_HEAD"))).toBe(true);
  });

  test("rebase.autoStash / merge.autoStash in the user's config are not honoured", async () => {
    const fx = makeFixture();
    git(fx.a, ["config", "rebase.autoStash", "true"]);
    git(fx.a, ["config", "merge.autoStash", "true"]);
    bPush(fx, "shared.md", "line one\nline two (bob)\nline three\n");
    write(join(fx.a, "shared.md"), "overlapping local edit\n");
    const r = await exoWrite(fx);
    expect(r.reason).toBe("dirty-overlap");
    expect(read(join(fx.a, "shared.md"))).toBe("overlapping local edit\n");
    expect(gitOut(fx.a, ["stash", "list"])).toBe("");
  });

  test("separate git dir (the Mac layout): context, lock and sync all use the external git dir", async () => {
    const fx = makeFixture({ separateGitDir: true });
    expect(fx.aGitDir).toBe(realpathSync(join(fx.dir, "A-gitdir")));
    expect(readFileSync(join(fx.a, ".git"), "utf8")).toStartWith("gitdir: ");
    bPush(fx, "notes/c.md", "bob\n");
    const ctx = await createContext({ cwd: join(fx.a, "notes") });
    expect(ctx.root).toBe(realpathSync(fx.a));
    expect(ctx.gitDir).toBe(gitOut(fx.a, ["rev-parse", "--absolute-git-dir"]));
    let lockSeen = false;
    const r = await withLock(ctx, async () => {
      lockSeen = existsSync(join(ctx.gitDir, "exo.lock.d", "owner"));
      expect(existsSync(join(fx.a, ".git", "exo.lock.d"))).toBe(false);
      appendBatch(join(ctx.root, EV), '{"mac":1}\n');
      return commitAndSync(ctx, { paths: [EV], message: "metrics: mac" });
    });
    expect(lockSeen).toBe(true);
    expect(existsSync(join(ctx.gitDir, "exo.lock.d"))).toBe(false);
    expect(r.reason).toBeNull();
    expect(remoteHead(fx)).toBe(r.commit!);
  });
});

describe("renderSyncLine", () => {
  test("prints the README's two forms", () => {
    expect(renderSyncLine({ reason: null })).toBe("Synced.");
    expect(renderSyncLine({ reason: "offline" })).toBe("Stored locally; push pending (offline).");
  });
});
