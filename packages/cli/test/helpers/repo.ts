// Test fixtures: throwaway bare remotes and clones under os.tmpdir(), isolated from the
// developer's git configuration.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const CLI_DIR = resolve(import.meta.dir, "..", "..");
export const MAIN_TS = join(CLI_DIR, "src", "main.ts");
export const HELPERS = join(CLI_DIR, "test", "helpers");
export const SYNC_SH = resolve(CLI_DIR, "..", "..", "test", "sync-sh", "sync.sh");

// Isolation from the developer's git config. The directory is (re)created on demand and
// removed by cleanupTemps(), so no test file leaves it behind.
const isolation = join(tmpdir(), `exo-gitcfg-${process.pid}`);
const globalCfg = join(isolation, "gitconfig");
function ensureIsolation(): void {
  if (existsSync(globalCfg)) return;
  mkdirSync(isolation, { recursive: true });
  writeFileSync(globalCfg, "[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n");
}
ensureIsolation();
process.env.GIT_CONFIG_GLOBAL = globalCfg;
process.env.GIT_CONFIG_NOSYSTEM = "1";
for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "EXO_NOW", "EXO_NO_SYNC", "EXO_LOCK_TIMEOUT", "EXO_LOCK_STALE_SECONDS", "EXO_GIT_TIMEOUT"]) {
  delete process.env[k];
}

const temps: string[] = [];

/** A fresh temp directory, removed by `cleanupTemps()` (call it in afterAll). */
export function tempDir(prefix = "exo-test-"): string {
  ensureIsolation();
  const d = mkdtempSync(join(tmpdir(), prefix));
  temps.push(d);
  return d;
}

export function cleanupTemps(): void {
  templates.clear();
  rmSync(isolation, { recursive: true, force: true });
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
}

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs git synchronously; throws on a non-zero exit unless `allowFail`. */
export function git(cwd: string, args: string[], allowFail = false): Run {
  ensureIsolation();
  const r = Bun.spawnSync(["git", ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  const out = { code: r.exitCode ?? -1, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
  if (!allowFail && out.code !== 0) {
    throw new Error(`git ${args.join(" ")} in ${cwd} exited ${out.code}: ${out.stderr}`);
  }
  return out;
}

export function gitOut(cwd: string, args: string[]): string {
  return git(cwd, args).stdout.trim();
}

export function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export function read(path: string): string {
  return readFileSync(path, "utf8");
}

export function configure(clone: string, name: string): void {
  git(clone, ["config", "user.name", name]);
  git(clone, ["config", "user.email", `${name}@example.test`]);
}

export interface Fixture {
  dir: string;
  remote: string;
  a: string;
  b: string;
  /** Absolute git dir of clone A. */
  aGitDir: string;
}

/**
 * A bare remote seeded with a few files, and clones A and B with local identities.
 * `separateGitDir`: clone A keeps its git dir outside the work tree (the Mac layout).
 * `withSyncSh`: commit test/sync-sh/sync.sh at the top level (it locates the repo from itself).
 */
export function makeFixture(opts: { separateGitDir?: boolean; withSyncSh?: boolean } = {}): Fixture {
  // Building a fixture takes ~1 s of git runs; build one template per option set and copy it.
  const key = `${opts.separateGitDir ? 1 : 0}${opts.withSyncSh ? 1 : 0}`;
  let tpl = templates.get(key);
  if (!tpl) {
    tpl = buildFixture(opts);
    templates.set(key, tpl);
  }
  const dir = tempDir("exo-sync-");
  const cp = Bun.spawnSync(["cp", "-R", `${tpl.dir}/.`, dir]);
  if (cp.exitCode !== 0) throw new Error(`cp failed: ${cp.stderr.toString()}`);
  const real = realpathSync(dir);
  const tplReal = realpathSync(tpl.dir);
  // Absolute paths inside the copy (remote URLs, gitdir pointer, core.worktree) point at the template.
  const fix = (f: string) => {
    if (!existsSync(f) || statSync(f).isDirectory()) return;
    const t = readFileSync(f, "utf8").split(tplReal).join(real).split(tpl!.dir).join(real);
    writeFileSync(f, t);
  };
  for (const f of ["A/.git", "A/.git/config", "A-gitdir/config", "B/.git/config", "seed/.git/config"]) fix(join(dir, f));
  const a = join(real, "A");
  return { dir: real, remote: join(real, "remote.git"), a, b: join(real, "B"), aGitDir: gitOut(a, ["rev-parse", "--absolute-git-dir"]) };
}

const templates = new Map<string, Fixture>();

function buildFixture(opts: { separateGitDir?: boolean; withSyncSh?: boolean }): Fixture {
  const dir = tempDir("exo-tpl-");
  const remote = join(dir, "remote.git");
  git(dir, ["init", "-q", "--bare", "-b", "main", remote]);
  const seed = join(dir, "seed");
  git(dir, ["clone", "-q", remote, seed]);
  configure(seed, "seed");
  write(join(seed, "notes/a.md"), "note a\n");
  write(join(seed, "notes/b.md"), "note b\n");
  write(join(seed, "notes/c.md"), "note c\n");
  write(join(seed, "shared.md"), "line one\nline two\nline three\n");
  write(join(seed, "Metrics/events/2026-11/.gitkeep"), "");
  if (opts.withSyncSh) {
    write(join(seed, "sync.sh"), read(SYNC_SH));
    chmodSync(join(seed, "sync.sh"), 0o755);
  }
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-q", "-m", "seed"]);
  git(seed, ["push", "-q", "origin", "main"]);
  const a = join(dir, "A");
  const b = join(dir, "B");
  if (opts.separateGitDir) {
    git(dir, ["clone", "-q", `--separate-git-dir=${join(dir, "A-gitdir")}`, remote, a]);
  } else {
    git(dir, ["clone", "-q", remote, a]);
  }
  git(dir, ["clone", "-q", remote, b]);
  configure(a, "alice");
  configure(b, "bob");
  return { dir, remote, a, b, aGitDir: gitOut(a, ["rev-parse", "--absolute-git-dir"]) };
}

/** Commits `content` to `file` in clone B and pushes it. */
export function bPush(fx: Fixture, file: string, content: string): string {
  write(join(fx.b, file), content);
  git(fx.b, ["add", "--", file]);
  git(fx.b, ["commit", "-q", "-m", `bob: ${file}`]);
  git(fx.b, ["pull", "-q", "--rebase"]);
  git(fx.b, ["push", "-q"]);
  return gitOut(fx.b, ["rev-parse", "HEAD"]);
}

export function remoteHead(fx: Fixture): string {
  return gitOut(fx.remote, ["rev-parse", "main"]);
}

/** Spawns `bun <helper> ...args` and returns the process. */
export function spawnHelper(name: string, args: string[], env: Record<string, string | undefined> = {}) {
  return Bun.spawn(["bun", join(HELPERS, name), ...args], {
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
}

export async function waitFor(cond: () => boolean, timeoutMs = 10_000, stepMs = 20): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > end) throw new Error("waitFor: timed out");
    await Bun.sleep(stepMs);
  }
}

/** A pid that is certainly not running right now (a child that already exited). */
export function deadPid(): number {
  const p = Bun.spawnSync(["true"]);
  return p.pid;
}
