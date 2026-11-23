import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EnvironmentError } from "../src/errors.ts";
import {
  acquireLock,
  lockDirFor,
  parseOwner,
  readOwnerLine,
  releaseLock,
  withLock,
} from "../src/lock.ts";
import { cleanupTemps, deadPid, HELPERS, spawnHelper, tempDir, waitFor } from "./helpers/repo.ts";

afterAll(cleanupTemps);
// Real git runs and subprocesses: well above bun's 5 s default.
setDefaultTimeout(30_000);

function gitDirFixture(): { gitDir: string; lock: string } {
  const gitDir = tempDir("exo-lock-");
  return { gitDir, lock: lockDirFor(gitDir) };
}

/** Creates a lock directory with the given owner line (or no owner file when null). */
function plantLock(lock: string, ownerLine: string | null, mtimeAgoSec = 0): void {
  mkdirSync(lock);
  if (ownerLine !== null) writeFileSync(join(lock, "owner"), `${ownerLine}\n`);
  if (mtimeAgoSec > 0) {
    const t = Date.now() / 1000 - mtimeAgoSec;
    utimesSync(lock, t, t);
  }
}

const nowEpoch = () => Math.floor(Date.now() / 1000);

describe("owner line", () => {
  test("parses like sync.sh", () => {
    expect(parseOwner("123 1700000000 sync.sh")).toEqual({ line: "123 1700000000 sync.sh", valid: true, pid: 123, epoch: 1700000000, name: "sync.sh" });
    expect(parseOwner("123 1700000000").valid).toBe(true);
    expect(parseOwner("0123 1700000000 exo").valid).toBe(false); // pid must start with 1-9
    expect(parseOwner("abc 1700000000 exo").valid).toBe(false);
    expect(parseOwner("123 x exo").valid).toBe(false);
    expect(parseOwner("").valid).toBe(false);
  });

  test("written as '<pid> <epoch> exo' with a trailing newline, removed on release", async () => {
    const { gitDir, lock } = gitDirFixture();
    const before = nowEpoch();
    const h = await acquireLock({ gitDir });
    const raw = readFileSync(join(lock, "owner"), "utf8");
    expect(raw).toMatch(/^\d+ \d+ exo\n$/);
    const o = parseOwner(raw.trim());
    expect(o.pid).toBe(process.pid);
    expect(o.epoch).toBeGreaterThanOrEqual(before);
    releaseLock(h);
    expect(existsSync(lock)).toBe(false);
  });

  test("release leaves a lock alone whose owner line is no longer ours", async () => {
    const { gitDir, lock } = gitDirFixture();
    const h = await acquireLock({ gitDir });
    writeFileSync(join(lock, "owner"), "99999 1700000000 sync.sh\n");
    releaseLock(h);
    expect(readOwnerLine(lock)).toBe("99999 1700000000 sync.sh");
  });
});

describe("mutual exclusion and release", () => {
  test(
    "8 processes x 12 read-increment-write critical sections: the count is exact",
    async () => {
      const { gitDir, lock } = gitDirFixture();
      const counter = join(gitDir, "counter");
      writeFileSync(counter, "0");
      const procs = Array.from({ length: 8 }, () =>
        spawnHelper("worker.ts", ["counter", JSON.stringify({ gitDir, file: counter, iterations: 12, delayMs: 5 })]),
      );
      const codes = await Promise.all(procs.map((p) => p.exited));
      expect(codes).toEqual(Array(8).fill(0));
      expect(readFileSync(counter, "utf8")).toBe("96");
      expect(existsSync(lock)).toBe(false);
    },
    60_000,
  );

  test("concurrent withLock calls inside one process are serialised; nesting does not deadlock", async () => {
    const { gitDir, lock } = gitDirFixture();
    let inside = 0;
    let maxInside = 0;
    const order: number[] = [];
    await Promise.all(
      [1, 2, 3, 4].map((n) =>
        withLock({ gitDir }, async () => {
          inside++;
          maxInside = Math.max(maxInside, inside);
          await Bun.sleep(10);
          await withLock({ gitDir }, async () => order.push(n)); // nested: runs directly
          inside--;
        }),
      ),
    );
    expect(maxInside).toBe(1);
    expect(order.sort()).toEqual([1, 2, 3, 4]);
    expect(existsSync(lock)).toBe(false);
  });

  test("released after success and after a thrown error", async () => {
    const { gitDir, lock } = gitDirFixture();
    const v = await withLock({ gitDir }, async () => {
      expect(existsSync(lock)).toBe(true);
      return 42;
    });
    expect(v).toBe(42);
    expect(existsSync(lock)).toBe(false);
    await expect(
      withLock({ gitDir }, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(existsSync(lock)).toBe(false);
    // A synchronous throw too.
    await expect(
      withLock({ gitDir }, () => {
        throw new Error("sync boom");
      }),
    ).rejects.toThrow("sync boom");
    expect(existsSync(lock)).toBe(false);
  });

  test("a subprocess whose critical section throws releases the lock", async () => {
    const { gitDir, lock } = gitDirFixture();
    const p = spawnHelper("worker.ts", ["hold", JSON.stringify({ gitDir, holdMs: 50, throwAfter: true })]);
    expect(await p.exited).not.toBe(0);
    expect(existsSync(lock)).toBe(false);
  });

  for (const [sig, code] of [
    ["SIGTERM", 143],
    ["SIGINT", 130],
  ] as const) {
    test(`released when the holding process is killed with ${sig}`, async () => {
      const { gitDir, lock } = gitDirFixture();
      const p = spawnHelper("worker.ts", ["hold", JSON.stringify({ gitDir, holdMs: 30_000 })]);
      await waitFor(() => readOwnerLine(lock).endsWith(" exo"));
      expect(parseOwner(readOwnerLine(lock)).pid).toBe(p.pid);
      p.kill(sig);
      expect(await p.exited).toBe(code);
      expect(existsSync(lock)).toBe(false);
    });
  }

  test("a waiter takes over as soon as the holder is killed", async () => {
    const { gitDir, lock } = gitDirFixture();
    const holder = spawnHelper("worker.ts", ["hold", JSON.stringify({ gitDir, holdMs: 30_000 })]);
    await waitFor(() => existsSync(join(lock, "owner")));
    const t0 = Date.now();
    setTimeout(() => holder.kill("SIGTERM"), 300);
    await withLock({ gitDir }, async () => {}, { timeoutSec: 10 });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
    expect(await holder.exited).toBe(143);
  });
});

describe("stale lock rules (EXO_LOCK_STALE_SECONDS)", () => {
  const env = { EXO_LOCK_STALE_SECONDS: "2", EXO_LOCK_TIMEOUT: "1" };

  test("dead pid and old: broken", async () => {
    const { gitDir, lock } = gitDirFixture();
    plantLock(lock, `${deadPid()} ${nowEpoch() - 10} exo`);
    let broken = "";
    await withLock({ gitDir, env }, async () => {
      expect(parseOwner(readOwnerLine(lock)).pid).toBe(process.pid);
    }, { onBreak: (o) => (broken = o.line) });
    expect(broken).toMatch(/ exo$/);
    expect(existsSync(lock)).toBe(false);
    expect(readdirSync(gitDir).filter((n) => n.includes("stale"))).toEqual([]);
  });

  test("an owner pid equal to our own pid counts as not running (recycled pid)", async () => {
    const { gitDir, lock } = gitDirFixture();
    plantLock(lock, `${process.pid} ${nowEpoch() - 10} sync.sh`);
    await withLock({ gitDir, env }, async () => {});
    expect(existsSync(lock)).toBe(false);
  });

  test("dead pid but young: not broken, times out", async () => {
    const { gitDir, lock } = gitDirFixture();
    const line = `${deadPid()} ${nowEpoch()} exo`;
    plantLock(lock, line);
    await expect(withLock({ gitDir, env: { ...env, EXO_LOCK_STALE_SECONDS: "600" } }, async () => {})).rejects.toThrow(EnvironmentError);
    expect(readOwnerLine(lock)).toBe(line);
  });

  test("live pid with an ancient epoch: not broken", async () => {
    const { gitDir, lock } = gitDirFixture();
    const sleeper = Bun.spawn(["sleep", "30"]);
    try {
      const line = `${sleeper.pid} 1000000000 sync.sh`;
      plantLock(lock, line);
      await expect(withLock({ gitDir, env }, async () => {})).rejects.toThrow(/held by pid \d+ \(sync\.sh\) since 2001-09-09T01:46:40Z/);
      expect(readOwnerLine(lock)).toBe(line);
    } finally {
      sleeper.kill();
    }
  });

  test("no owner file and fresh: not broken (could be between mkdir and owner write)", async () => {
    const { gitDir, lock } = gitDirFixture();
    plantLock(lock, null);
    // Even a stale threshold of 0 s does not break it: the floor for ownerless locks is 60 s.
    await expect(withLock({ gitDir, env: { ...env, EXO_LOCK_STALE_SECONDS: "0" } }, async () => {})).rejects.toThrow(
      /pid unknown \(no readable owner file\)/,
    );
    expect(existsSync(lock)).toBe(true);
  });

  test("no owner file and an old mtime: broken", async () => {
    const { gitDir, lock } = gitDirFixture();
    plantLock(lock, null, 3600);
    await withLock({ gitDir, env }, async () => {});
    expect(existsSync(lock)).toBe(false);
  });

  test("an unparsable owner line is treated like a missing one", async () => {
    const { gitDir, lock } = gitDirFixture();
    plantLock(lock, "garbage", 3600);
    await withLock({ gitDir, env }, async () => {});
    expect(existsSync(lock)).toBe(false);
  });
});

describe("timeout", () => {
  test("names the holder and exits 2 through main.ts (text and --json)", async () => {
    const dir = tempDir("exo-lockmain-");
    Bun.spawnSync(["git", "init", "-q", dir]);
    mkdirSync(join(dir, "Metrics"));
    const gitDir = join(dir, ".git");
    const sleeper = Bun.spawn(["sleep", "30"]);
    try {
      plantLock(lockDirFor(gitDir), `${sleeper.pid} ${nowEpoch()} sync.sh`);
      const env = { ...process.env, EXO_LOCK_TIMEOUT: "1" };
      const t0 = Date.now();
      const r = Bun.spawnSync(["bun", join(HELPERS, "main-with-lock.ts"), "--vault", dir, "lock-probe"], { env });
      expect(Date.now() - t0).toBeLessThan(5000);
      expect(r.exitCode).toBe(2);
      const err = r.stderr.toString();
      expect(err).toContain(`held by pid ${sleeper.pid} (sync.sh) since `);
      expect(err).toContain("gave up after 1s");

      const j = Bun.spawnSync(["bun", join(HELPERS, "main-with-lock.ts"), "--json", "--vault", dir, "lock-probe"], { env });
      expect(j.exitCode).toBe(2);
      const obj = JSON.parse(j.stdout.toString());
      expect(obj.status).toBe("error");
      expect(obj.code).toBe("lock-timeout");
      expect(obj.details.holder).toEqual({ pid: sleeper.pid, name: "sync.sh", since: expect.any(Number) });

      // Once the holder is gone and the lock released, the same command succeeds.
      sleeper.kill();
      await sleeper.exited;
      Bun.spawnSync(["rm", "-rf", lockDirFor(gitDir)]);
      const ok = Bun.spawnSync(["bun", join(HELPERS, "main-with-lock.ts"), "--vault", dir, "lock-probe"], { env });
      expect(ok.exitCode).toBe(0);
      expect(ok.stdout.toString()).toContain("locked and released");
    } finally {
      sleeper.kill();
    }
  });
});
