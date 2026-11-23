// Lock interoperability with the reference implementation, test/sync-sh/sync.sh.
// Covers the spec scenarios "Scheduled sync holds the lock" and "Sync starts while the tool commits".

import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { lockDirFor, readOwnerLine } from "../src/lock.ts";
import type { SyncResult } from "../src/sync.ts";
import { bPush, cleanupTemps, git, gitOut, makeFixture, read, remoteHead, spawnHelper, waitFor, write } from "./helpers/repo.ts";

afterAll(cleanupTemps);

const EV = "Metrics/events/2026-11/alice.jsonl";

function remoteHas(remote: string, path: string): boolean {
  return git(remote, ["cat-file", "-e", `main:${path}`], true).code === 0;
}

describe("lock interop with sync.sh", () => {
  test(
    "while exo holds the lock, sync.sh waits for it and then completes; no index.lock errors",
    async () => {
      const fx = makeFixture({ withSyncSh: true });
      bPush(fx, "notes/c.md", "bob\n");
      write(join(fx.a, "notes/from-sync.md"), "committed by sync.sh\n");
      const lock = lockDirFor(fx.aGitDir);

      const exo = spawnHelper("worker.ts", [
        "commit",
        JSON.stringify({ root: fx.a, gitDir: fx.aGitDir, file: EV, line: '{"from":"exo"}', message: "metrics: interop", holdMs: 2500 }),
      ]);
      await waitFor(() => readOwnerLine(lock).endsWith(" exo"));
      const exoPid = exo.pid;

      const sync = Bun.spawn(["bash", join(fx.a, "sync.sh")], { stdout: "pipe", stderr: "pipe", env: process.env });
      const [exoCode, syncCode] = await Promise.all([exo.exited, sync.exited]);
      const exoOut = await new Response(exo.stdout).text();
      const exoErr = await new Response(exo.stderr).text();
      const syncOut = (await new Response(sync.stdout).text()) + (await new Response(sync.stderr).text());

      expect(exoCode).toBe(0);
      expect(syncCode).toBe(0);
      expect(syncOut).toContain(`sync: waiting for lock held by pid ${exoPid} (exo) since `);
      expect(syncOut).toContain("sync: ok ");
      const result = JSON.parse(exoOut.split("\n")[1]!) as SyncResult;
      expect(result.reason).toBeNull();
      for (const out of [exoOut, exoErr, syncOut]) expect(out).not.toContain("index.lock");
      expect(remoteHas(fx.remote, EV)).toBe(true);
      expect(remoteHas(fx.remote, "notes/from-sync.md")).toBe(true);
      expect(remoteHead(fx)).toBe(gitOut(fx.a, ["rev-parse", "HEAD"]));
      expect(existsSync(lock)).toBe(false);
    },
    60_000,
  );

  test(
    "while sync.sh holds the lock (slow pre-commit hook), exo waits for it and then completes",
    async () => {
      const fx = makeFixture({ withSyncSh: true });
      bPush(fx, "notes/c.md", "bob\n");
      write(join(fx.a, "notes/from-sync.md"), "committed by sync.sh\n");
      const lock = lockDirFor(fx.aGitDir);
      // The first commit (sync.sh's) is slow; later ones (exo's) are not.
      const marker = join(fx.dir, "slow-once");
      write(marker, "");
      const hook = join(fx.aGitDir, "hooks", "pre-commit");
      write(hook, `#!/bin/sh\nif [ -e "${marker}" ]; then rm -f "${marker}"; sleep 3; fi\nexit 0\n`);
      chmodSync(hook, 0o755);

      const sync = Bun.spawn(["bash", join(fx.a, "sync.sh")], { stdout: "pipe", stderr: "pipe", env: process.env });
      await waitFor(() => readOwnerLine(lock).endsWith(" sync.sh"));
      const syncPid = sync.pid;
      const t0 = Date.now();
      const exo = spawnHelper("worker.ts", [
        "commit",
        JSON.stringify({ root: fx.a, gitDir: fx.aGitDir, file: EV, line: '{"from":"exo"}', message: "metrics: interop" }),
      ]);
      const [exoCode, syncCode] = await Promise.all([exo.exited, sync.exited]);
      const exoOut = await new Response(exo.stdout).text();
      const exoErr = await new Response(exo.stderr).text();
      const syncOut = (await new Response(sync.stdout).text()) + (await new Response(sync.stderr).text());

      expect(syncCode).toBe(0);
      expect(syncOut).toContain("sync: ok ");
      expect(exoCode).toBe(0);
      expect(exoOut).toMatch(new RegExp(`^waiting ${syncPid} \\d+ sync\\.sh$`, "m"));
      expect(Date.now() - t0).toBeGreaterThan(1500);
      const lines = exoOut.trim().split("\n");
      const result = JSON.parse(lines[lines.length - 2]!) as SyncResult;
      expect(result.reason).toBeNull();
      expect(lines[lines.length - 1]).toBe("Synced.");
      for (const out of [exoOut, exoErr, syncOut]) expect(out).not.toContain("index.lock");
      expect(remoteHas(fx.remote, EV)).toBe(true);
      expect(remoteHas(fx.remote, "notes/from-sync.md")).toBe(true);
      expect(read(join(fx.a, EV))).toBe('{"from":"exo"}\n');
      expect(existsSync(lock)).toBe(false);
    },
    60_000,
  );
});
