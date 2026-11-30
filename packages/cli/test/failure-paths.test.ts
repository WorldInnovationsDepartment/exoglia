// Failure paths of the write pipeline: interrupted `exo confirm` (resumable, idempotent), the
// pre-write repository check, index hygiene after a rejected or contended commit.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupTemps, write } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);
// Several CLI runs per test, some of them killed mid-write.
setDefaultTimeout(60_000);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";
const REGISTRY = "Metrics/registry/mac.jsonl";

const gitDirOf = (v: TestVault) => v.git(["rev-parse", "--absolute-git-dir"]);
const pendingFiles = (v: TestVault): string[] => {
  const d = join(gitDirOf(v), "exo", "pending");
  return existsSync(d) ? readdirSync(d).filter((f) => !f.endsWith(".done.json")).sort() : []; // live proposals (not the records of completed ones)
};
const commits = (v: TestVault) => Number(v.git(["rev-list", "--count", "HEAD"]));
const proposalOf = (stdout: string) => /proposal (\w{26})/.exec(stdout)?.[1] ?? "";
const log = (v: TestVault, batch: unknown, env?: Record<string, string>) => v.exo(["log"], { stdin: JSON.stringify(batch), ...(env ? { env } : {}) });
const ULID = /\b[0-9A-HJKMNP-TV-Z]{26}\b/g;
/** After a crash the lock stays behind with a dead pid; let the next run break it at once. */
const AFTER_CRASH = { EXO_LOCK_STALE_SECONDS: "0" };

function seedEntities(v: TestVault, names: string[]): void {
  const lines = names.map((name, i) =>
    JSON.stringify({ kind: "entity", id: `01KA${String(i + 1).padStart(22, "0")}`, recorded_at: "2026-11-01T00:00:00.000Z", src: "seed", metric: "gym.set", entity_kind: "exercise", name, tags: [], aliases: [] }),
  );
  v.write("Metrics/registry/seed.jsonl", `${lines.join("\n")}\n`);
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", "seed entities"]);
}

interface Kind {
  name: string;
  setup: (v: TestVault) => void;
  batch: unknown;
  note?: string;
}

const KINDS: Kind[] = [
  {
    name: "create_metric",
    setup: () => {},
    batch: { text: "sparring 40 min", events: [{ name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring" } }] },
    note: "Metrics/sport.sparring.md",
  },
  {
    // A new metric whose entity is created with it on confirm (entity + created records).
    name: "create_metric with a new entity",
    setup: () => {},
    batch: { text: "climbing Red Arete 20 min", events: [{ name: "climbing", value: 20, unit: "min", suggest: { metric: "sport.climbing", entity: "route" }, attrs: { route: "Red Arete" } }] },
    note: "Metrics/sport.climbing.md",
  },
  {
    // A new metric and, in the same parked batch, a hint that teaches an alias (alias record on confirm).
    name: "create_metric with an alias hint",
    setup: (v) => seedEntities(v, ["bench press"]),
    batch: {
      text: "bech press 10x60; sparring 40 min",
      events: [
        { metric: "gym.set", attrs: { exercise: "bech press", reps: 10, kg: 60 }, same_as: "bench press" },
        { name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring" } },
      ],
    },
    note: "Metrics/sport.sparring.md",
  },
];

/** What a finished confirm leaves: per-file line kinds, captures, notes, status, pending. */
function outcome(v: TestVault, since: number) {
  const ev = v.lines(EVENTS);
  const reg = v.lines(REGISTRY);
  const regKeys = reg.map((r) => JSON.stringify({ ...r, id: undefined, recorded_at: undefined }));
  return {
    eventKinds: ev.map((l) => l.kind),
    captures: new Set(ev.filter((l) => l.kind === "capture").map((l) => l.id)).size,
    eventsCarryCapture: ev.filter((l) => l.kind === "event").every((l) => l.capture === ev[0]?.id),
    registryKinds: reg.map((r) => r.kind),
    duplicateRegistryRecords: regKeys.length - new Set(regKeys).size,
    registryCapture: reg.every((r) => r.capture === ev[0]?.id),
    status: v.git(["status", "--porcelain", "--untracked-files=all"]),
    newCommits: commits(v) - since,
    pending: pendingFiles(v),
    lock: existsSync(join(gitDirOf(v), "exo.lock.d")),
  };
}

/** Files exo's commits (since `since`) touched. */
function committedFiles(v: TestVault, since: number): string[] {
  const n = commits(v) - since;
  if (n <= 0) return [];
  return [...new Set(v.git(["log", `-${n}`, "--name-only", "--format="]).split("\n").filter(Boolean))].sort();
}

describe("exo confirm is resumable and idempotent", () => {
  for (const k of KINDS) {
    describe(k.name, () => {
      let reference: ReturnType<typeof outcome>;
      let referenceStdout = "";
      let referenceFiles: string[] = [];

      test("uninterrupted reference run", async () => {
        const v = makeVault();
        k.setup(v);
        const since = commits(v);
        const id = proposalOf((await log(v, k.batch)).stdout);
        expect(id).not.toBe("");
        const c = await v.exo(["confirm", id]);
        expect(c.stderr).toBe("");
        expect(c.code).toBe(0);
        reference = outcome(v, since);
        referenceStdout = c.stdout.replace(ULID, "<id>");
        referenceFiles = committedFiles(v, since);
        expect(reference.newCommits).toBe(1);
        expect(reference.captures).toBe(1);
        if (k.note) expect(v.exists(k.note)).toBe(true);
      });

      for (const point of ["notes", "registry", "events"]) {
        test(`killed after ${point}, then confirmed again: same final state as without the interruption`, async () => {
          const v = makeVault();
          k.setup(v);
          const since = commits(v);
          const id = proposalOf((await log(v, k.batch)).stdout);
          const pendingBefore = JSON.parse(readFileSync(join(gitDirOf(v), "exo", "pending", `${id}.json`), "utf8")) as { capture?: string };
          expect(pendingBefore.capture).toMatch(/^[0-9A-Z]{26}$/);

          const crashed = await v.exo(["confirm", id], { env: { EXO_TEST_FAIL_AFTER: point } });
          expect(crashed.code).not.toBe(0);
          expect(commits(v)).toBe(since); // nothing committed by the killed run
          expect(pendingFiles(v)).toEqual([`${id}.json`]);

          const again = await v.exo(["confirm", id], { env: AFTER_CRASH });
          expect(again.stderr).toBe("");
          expect(again.code).toBe(0);
          expect(again.stdout.replace(ULID, "<id>")).toBe(referenceStdout);
          const got = outcome(v, since);
          expect(got).toEqual(reference);
          expect(committedFiles(v, since)).toEqual(referenceFiles);
          if (k.note) expect(v.exists(k.note)).toBe(true);
          // The capture is the one fixed in the pending file.
          expect(v.lines(EVENTS)[0]?.id).toBe(pendingBefore.capture);

          const check = await v.exo(["check"]);
          expect(check.code).toBe(0);
        });
      }
    });
  }

  test("audit reproduction: an unwritable event directory fails the confirm; after fixing it the same proposal completes", async () => {
    const v = makeVault();
    const since = commits(v);
    const id = proposalOf((await log(v, { text: "sparring 40 min", events: [{ name: "sparring", value: 40, unit: "min" }] })).stdout);
    const dir = join(v.root, "Metrics/events/2026-11");
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o555);
    try {
      const failed = await v.exo(["confirm", id]);
      expect(failed.code).toBe(2);
    } finally {
      chmodSync(dir, 0o755);
    }
    expect(pendingFiles(v)).toEqual([`${id}.json`]);
    const again = await v.exo(["confirm", id]);
    expect(again.stderr).toBe("");
    expect(again.code).toBe(0);
    const got = outcome(v, since);
    expect(got.captures).toBe(1);
    expect(got.duplicateRegistryRecords).toBe(0);
    expect(got.registryKinds).toEqual(["created"]);
    expect(got.status).toBe("");
    expect(got.newCommits).toBe(1);
    expect(got.pending).toEqual([]);
    expect(committedFiles(v, since)).toEqual([EVENTS, "Metrics/misc.sparring.md", REGISTRY].sort());
    expect((await v.exo(["check"])).code).toBe(0);
  });

  test("a pending file written without a capture id (older version) gets one at first confirm, kept across attempts", async () => {
    const v = makeVault();
    const id = proposalOf((await log(v, KINDS[0]!.batch)).stdout);
    const path = join(gitDirOf(v), "exo", "pending", `${id}.json`);
    const legacy = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    delete legacy.capture;
    writeFileSync(path, `${JSON.stringify(legacy, null, 2)}\n`);

    const crashed = await v.exo(["confirm", id], { env: { EXO_TEST_FAIL_AFTER: "registry" } });
    expect(crashed.code).not.toBe(0);
    const minted = (JSON.parse(readFileSync(path, "utf8")) as { capture?: string }).capture;
    expect(minted).toMatch(/^[0-9A-Z]{26}$/);
    expect(v.lines(REGISTRY)[0]?.capture).toBe(minted);

    const again = await v.exo(["confirm", id], { env: AFTER_CRASH });
    expect(again.code).toBe(0);
    expect(v.lines(EVENTS)[0]).toMatchObject({ kind: "capture", id: minted });
    expect(v.lines(REGISTRY)).toHaveLength(1);
    expect(pendingFiles(v)).toEqual([]);
  });

  test("a note at the path with a DIFFERENT definition still makes the proposal stale", async () => {
    const v = makeVault();
    const id = proposalOf((await log(v, KINDS[0]!.batch)).stdout);
    v.write("Metrics/sport.sparring.md", '---\ntitle: "Sparring"\ntype: metric\nmetric: sport.sparring\nvalue_type: duration\nunit: min\nagg: sum\naliases: [spar]\n---\n');
    const r = await v.exo(["confirm", id]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Metrics/sport.sparring.md already exists");
    expect(v.exists(REGISTRY)).toBe(false);
    expect(v.exists(EVENTS)).toBe(false);
  });

  test("a rejected commit keeps the pending file; the next confirm commits what is on disk without appending again", async () => {
    const v = makeVault();
    const since = commits(v);
    const id = proposalOf((await log(v, KINDS[0]!.batch)).stdout);
    const hook = join(gitDirOf(v), "hooks", "pre-commit");
    write(hook, "#!/bin/sh\necho 'hook says no' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    const r = await v.exo(["confirm", id]);
    expect(r.code).toBe(0);
    expect(r.stdout).toEndWith("Stored locally; push pending (commit-rejected).\n");
    expect(r.stderr).toContain("hook says no");
    expect(v.git(["diff", "--cached", "--name-only"])).toBe("");
    expect(pendingFiles(v)).toEqual([`${id}.json`]);
    rmSync(hook);

    const again = await v.exo(["confirm", id]);
    expect(again.stderr).toBe("");
    expect(again.code).toBe(0);
    const got = outcome(v, since);
    expect(got.captures).toBe(1);
    expect(got.eventKinds).toEqual(["capture", "event"]);
    expect(got.registryKinds).toEqual(["created"]);
    expect(got.status).toBe("");
    expect(got.newCommits).toBe(1);
    expect(got.pending).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------

const BOXING = { text: "boxing 30 min", events: [{ name: "boxing", value: 30, unit: "min" }] };

/** The vault's files and HEAD, to prove nothing was written. */
function state(v: TestVault) {
  return {
    status: v.git(["status", "--porcelain", "--untracked-files=all"]),
    events: v.exists(EVENTS),
    registry: v.exists(REGISTRY),
  };
}

describe("refuse before writing when the repository cannot take a commit", () => {
  test("detached HEAD (audit reproduction): exit 2, nothing written, nothing lost after checking out main", async () => {
    const v = makeVault();
    const branchHead = v.git(["rev-parse", "main"]);
    v.git(["checkout", "-q", "--detach"]);
    const before = state(v);
    const r = await log(v, BOXING);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("HEAD is detached");
    expect(r.stderr).toContain("git switch main");
    expect(state(v)).toEqual(before);
    expect(v.git(["rev-parse", "HEAD"])).toBe(branchHead);
    v.git(["checkout", "-q", "main"]);
    expect((await log(v, BOXING)).code).toBe(0);
    expect(v.lines(EVENTS).filter((l) => l.kind === "event")).toHaveLength(1);
  });

  test("detached HEAD: undo, fix and confirm refuse too; the pending proposal is kept", async () => {
    const v = makeVault();
    expect((await log(v, BOXING)).code).toBe(0);
    const ev = v.lines(EVENTS).find((l) => l.kind === "event")!;
    const id = proposalOf((await log(v, KINDS[0]!.batch)).stdout);
    v.git(["checkout", "-q", "--detach"]);
    const before = state(v);
    for (const args of [["undo", "last"], ["fix", ev.id as string, "value=45"], ["confirm", id]]) {
      const r = await v.exo(args);
      expect([args, r.code]).toEqual([args, 2]);
      expect(r.stderr).toContain("HEAD is detached");
    }
    expect(state(v)).toEqual(before);
    expect(pendingFiles(v)).toEqual([`${id}.json`]);
  });

  test("a merge in progress: exit 2 naming the merge and how to get out", async () => {
    const v = makeVault();
    v.git(["checkout", "-q", "-b", "other"]);
    v.write("README.md", "other\n");
    v.git(["commit", "-qam", "other"]);
    v.git(["checkout", "-q", "main"]);
    v.write("README.md", "main\n");
    v.git(["commit", "-qam", "main"]);
    expect(() => v.git(["merge", "other"])).toThrow();
    const before = state(v);
    const r = await log(v, BOXING);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("a merge is in progress");
    expect(r.stderr).toContain("git merge --abort");
    expect(state(v)).toEqual(before);
  });

  test("a rebase in progress: exit 2", async () => {
    const v = makeVault();
    v.git(["checkout", "-q", "-b", "other"]);
    v.write("README.md", "other\n");
    v.git(["commit", "-qam", "other"]);
    v.git(["checkout", "-q", "main"]);
    v.write("README.md", "main\n");
    v.git(["commit", "-qam", "main"]);
    v.git(["checkout", "-q", "other"]);
    expect(() => v.git(["rebase", "main"])).toThrow();
    const before = state(v);
    const r = await log(v, BOXING);
    expect(r.code).toBe(2);
    // A stopped rebase also leaves HEAD detached; either message names the way out.
    expect(r.stderr).toMatch(/rebase is in progress|HEAD is detached/);
    expect(state(v)).toEqual(before);
  });

  test("a cherry-pick in progress: exit 2", async () => {
    const v = makeVault();
    v.git(["checkout", "-q", "-b", "other"]);
    v.write("README.md", "other\n");
    v.git(["commit", "-qam", "other"]);
    v.git(["checkout", "-q", "main"]);
    v.write("README.md", "main\n");
    v.git(["commit", "-qam", "main"]);
    expect(() => v.git(["cherry-pick", "other"])).toThrow();
    const r = await log(v, BOXING);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("a cherry-pick is in progress");
  });

  test("unmerged entries in the index without an operation in progress: exit 2", async () => {
    const v = makeVault();
    v.git(["checkout", "-q", "-b", "other"]);
    v.write("README.md", "other\n");
    v.git(["commit", "-qam", "other"]);
    v.git(["checkout", "-q", "main"]);
    v.write("README.md", "main\n");
    v.git(["commit", "-qam", "main"]);
    expect(() => v.git(["merge", "other"])).toThrow();
    const gd = gitDirOf(v);
    for (const f of ["MERGE_HEAD", "MERGE_MSG", "MERGE_MODE", "AUTO_MERGE"]) rmSync(join(gd, f), { force: true });
    const r = await log(v, BOXING);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("unmerged entries (README.md)");
    expect(v.exists(EVENTS)).toBe(false);
  });

  test("--vault below the top level: writing is refused (no second Metrics/ tree); reading still works", async () => {
    const v = makeVault();
    v.write("sample/Metrics/events/.gitkeep", "");
    v.git(["add", "-A"]);
    v.git(["commit", "-qm", "sample"]);
    const sub = join(v.root, "sample");
    const run = async (args: string[], stdin?: string) => {
      const p = Bun.spawn(["bun", join(import.meta.dir, "..", "src", "main.ts"), "--vault", sub, ...args], {
        env: { ...process.env, EXO_NOW: "2026-11-23T10:00:00.000Z", EXO_NO_SYNC: "1" },
        stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      return { stdout, stderr, code };
    };
    const before = state(v);
    const w = await run(["log"], JSON.stringify({ text: "x", events: [{ metric: "sport.boxing", value: 1 }] }));
    expect(w.code).toBe(2);
    expect(w.stderr).toContain("is not the top level of its git repository");
    expect(w.stderr).toContain(`--vault ${realpathSync(v.root)}`);
    expect(state(v)).toEqual(before);
    expect(existsSync(join(sub, "Metrics/events/2026-11"))).toBe(false);
    for (const args of [["status"], ["metrics"], ["entities"], ["query", "select count(*) as n from events"], ["check"]]) {
      const r = await run(args);
      expect([args, r.stderr]).not.toEqual([args, expect.stringContaining("top level")]);
      expect([args, r.code]).toEqual([args, 0]);
    }
  });
});

// ---------------------------------------------------------------------------------------------

describe("a rejected or contended commit leaves nothing behind in the index", () => {
  test("pre-commit hook fails: lines on disk, nothing of exo's staged, the user's staged file still staged, warning on stderr", async () => {
    const v = makeVault();
    const hook = join(gitDirOf(v), "hooks", "pre-commit");
    write(hook, "#!/bin/sh\necho 'lint: refusing this commit' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    v.write("staged.md", "user's staged work\n");
    v.git(["add", "staged.md"]);
    v.write("other.md", "user's other file\n");
    const head = v.git(["rev-parse", "HEAD"]);

    const r = await log(v, BOXING);
    expect(r.code).toBe(0);
    expect(r.stdout).toEndWith("Stored locally; push pending (commit-rejected).\n");
    expect(r.stderr).toContain("NOT committed");
    expect(r.stderr).toContain("lint: refusing this commit");
    expect(v.git(["rev-parse", "HEAD"])).toBe(head);
    expect(v.git(["diff", "--cached", "--name-only"])).toBe("staged.md");
    expect(v.lines(EVENTS).map((l) => l.kind)).toEqual(["capture", "event"]);
    expect(v.read("staged.md")).toBe("user's staged work\n");

    // The user's next ordinary commit (hook fixed) contains only the user's files.
    rmSync(hook);
    v.git(["add", "other.md"]);
    v.git(["commit", "-qm", "user"]);
    const files = v.git(["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean).sort();
    expect(files).toEqual(["other.md", "staged.md"]);
    expect(v.git(["status", "--porcelain"])).toBe("?? Metrics/events/2026-11/");
  });

  test("a foreign index.lock that disappears after two seconds: the log waits and is committed", async () => {
    const v = makeVault();
    const lock = join(gitDirOf(v), "index.lock");
    writeFileSync(lock, "");
    setTimeout(() => rmSync(lock, { force: true }), 2000);
    const started = Date.now();
    const r = await log(v, BOXING);
    expect(Date.now() - started).toBeGreaterThan(1500);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toEndWith("Stored locally; push pending (no-sync).\n");
    expect(v.git(["show", "--name-only", "--format=", "HEAD"])).toBe(EVENTS);
    expect(v.git(["status", "--porcelain"])).toBe("");
  });

  test("a foreign index.lock that never disappears: commit-rejected after the wait, nothing staged, lines on disk", async () => {
    const v = makeVault();
    const lock = join(gitDirOf(v), "index.lock");
    writeFileSync(lock, "");
    const head = v.git(["rev-parse", "HEAD"]);
    // About 10 s by default; shortened here to keep the suite fast.
    const r = await log(v, BOXING, { EXO_INDEX_LOCK_TIMEOUT: "2" });
    rmSync(lock, { force: true });
    expect(r.code).toBe(0);
    expect(r.stdout).toEndWith("Stored locally; push pending (commit-rejected).\n");
    expect(r.stderr).toContain("index.lock");
    expect(v.git(["rev-parse", "HEAD"])).toBe(head);
    expect(v.git(["diff", "--cached", "--name-only"])).toBe("");
    expect(v.lines(EVENTS).map((l) => l.kind)).toEqual(["capture", "event"]);
  });
});
