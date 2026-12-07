// The per-clone lock shared with the vault's sync.sh. Protocol (docs/operations.md "Locking and sync";
// sync.sh is the reference implementation, keep the two identical):
//
//   lock dir   <git-dir>/exo.lock.d, taken with a plain atomic mkdir
//   owner      <lock>/owner = "<pid> <epoch-seconds-at-acquire> <name>\n"   (name: exo)
//   release    only when the owner line is still ours: remove owner, then rmdir
//   stale      age >= EXO_LOCK_STALE_SECONDS (default 600) AND owner pid not running;
//              owner pid == our pid counts as not running (recycled pid);
//              no readable owner => not running, age from the dir mtime, floor 60 s
//   break      rename lock -> lock.stale.<mypid>; re-read owner; if it changed, rename
//              back (only when lock does not exist) and retry; else delete and retry
//   wait       up to EXO_LOCK_TIMEOUT seconds (default 60), polling every 100-250 ms
//
// In-process: concurrent withLock calls on the same lock are queued, and a withLock nested
// inside another for the same lock runs directly (AsyncLocalStorage), so a command that
// calls a helper which also locks does not deadlock on itself.

import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { EnvironmentError } from "./errors.ts";

export const LOCK_DIR_NAME = "exo.lock.d";
export const LOCK_OWNER_NAME = "exo";
const DEFAULT_TIMEOUT_S = 60;
const DEFAULT_STALE_S = 600;
const OWNERLESS_FLOOR_S = 60;

export interface LockContext {
  readonly gitDir: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface LockOptions {
  /** Seconds to wait (default EXO_LOCK_TIMEOUT, else 60). */
  timeoutSec?: number;
  /** Stale age threshold in seconds (default EXO_LOCK_STALE_SECONDS, else 600). */
  staleSec?: number;
  /** Owner name written into the owner line (default "exo"). */
  name?: string;
  /** Called once when the lock is busy and we start waiting. */
  onWait?: (holder: LockOwner) => void;
  /** Called when a stale lock is broken. */
  onBreak?: (stale: LockOwner) => void;
}

export interface LockOwner {
  /** Raw owner line without the trailing newline ("" when missing/unreadable). */
  line: string;
  valid: boolean;
  pid?: number;
  epoch?: number;
  name?: string;
}

export interface LockHandle {
  readonly dir: string;
  readonly line: string;
  released: boolean;
}

export function lockDirFor(gitDir: string): string {
  return join(gitDir, LOCK_DIR_NAME);
}

function isUint(s: string | undefined): s is string {
  return s !== undefined && /^[0-9]+$/.test(s);
}

/** Parses an owner line exactly like sync.sh's parse_owner. */
export function parseOwner(line: string): LockOwner {
  const fields = line.trim().split(/[ \t]+/);
  let pid = fields[0];
  const epoch = fields[1];
  const name = fields.slice(2).join(" ") || undefined;
  if (pid === undefined || !/^[1-9]/.test(pid)) pid = undefined;
  if (isUint(pid) && isUint(epoch)) {
    return { line, valid: true, pid: Number(pid), epoch: Number(epoch), ...(name ? { name } : {}) };
  }
  return { line, valid: false };
}

/** Reads `<lock>/owner`; "" when missing or unreadable (trailing newlines stripped like `$(cat)`). */
export function readOwnerLine(dir: string): string {
  try {
    return readFileSync(join(dir, "owner"), "utf8").replace(/\n+$/, "");
  } catch {
    return "";
  }
}

export function readLockOwner(dir: string): LockOwner {
  return parseOwner(readOwnerLine(dir));
}

/** kill -0 semantics; our own pid counts as not running (recycled pid). */
export function ownerRunning(owner: LockOwner): boolean {
  if (!owner.valid || owner.pid === undefined) return false;
  if (owner.pid === process.pid) return false;
  try {
    process.kill(owner.pid, 0);
    return true;
  } catch (e) {
    // EPERM: the process exists but belongs to someone else.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function epochNow(): number {
  return Math.floor(Date.now() / 1000);
}

/** True when the lock is old enough to be stale (age >= stale; ownerless: mtime, 60 s floor). */
export function lockOld(dir: string, owner: LockOwner, staleSec: number): boolean {
  if (owner.valid && owner.epoch !== undefined) {
    return epochNow() - owner.epoch >= staleSec;
  }
  let mtimeMs: number;
  try {
    mtimeMs = statSync(dir).mtimeMs;
  } catch {
    return false; // vanished; the next mkdir attempt will tell
  }
  const threshold = Math.max(staleSec, OWNERLESS_FLOOR_S);
  return (Date.now() - mtimeMs) / 1000 >= threshold;
}

export function describeOwner(owner: LockOwner): string {
  if (owner.valid && owner.pid !== undefined && owner.epoch !== undefined) {
    const since = new Date(owner.epoch * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    return `pid ${owner.pid} (${owner.name ?? "unknown"}) since ${since}`;
  }
  return "pid unknown (no readable owner file) since unknown";
}

function settingSec(env: NodeJS.ProcessEnv, key: string, dflt: number): number {
  const v = env[key];
  return isUint(v?.trim()) ? Number(v!.trim()) : dflt;
}

/**
 * Breaks a stale lock. Returns true to retry acquiring at once, false to wait first.
 * `seen` is the owner line observed when the lock was judged stale.
 */
export function breakStale(dir: string, seen: string, onBreak?: (o: LockOwner) => void): boolean {
  const tomb = `${dir}.stale.${process.pid}`;
  rmSync(tomb, { recursive: true, force: true });
  try {
    renameSync(dir, tomb);
  } catch {
    return !existsSync(dir); // someone else broke or released it first
  }
  const nowLine = readOwnerLine(tomb);
  if (nowLine !== seen) {
    // We moved a lock that someone took after we looked: put it back.
    if (!existsSync(dir)) {
      try {
        renameSync(tomb, dir);
        return true;
      } catch {
        /* fall through */
      }
    }
    process.stderr.write(`exo: warning: moved a live lock (${nowLine}) to ${tomb} and could not restore it\n`);
    return false;
  }
  rmSync(tomb, { recursive: true, force: true });
  onBreak?.(parseOwner(seen));
  return true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Acquires the lock (waiting, breaking stale locks). Throws EnvironmentError on timeout. */
export async function acquireLock(ctx: LockContext, opts: LockOptions = {}): Promise<LockHandle> {
  const env = ctx.env ?? process.env;
  const timeoutSec = opts.timeoutSec ?? settingSec(env, "EXO_LOCK_TIMEOUT", DEFAULT_TIMEOUT_S);
  const staleSec = opts.staleSec ?? settingSec(env, "EXO_LOCK_STALE_SECONDS", DEFAULT_STALE_S);
  const name = opts.name ?? LOCK_OWNER_NAME;
  const dir = lockDirFor(ctx.gitDir);
  const deadline = Date.now() + timeoutSec * 1000;
  let announced = false;
  let polls = 0;
  for (;;) {
    let made = false;
    try {
      mkdirSync(dir); // plain, non-recursive: atomic
      made = true;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        throw new EnvironmentError(`cannot create lock ${dir}: ${(e as Error).message}`, { code: "lock-error" });
      }
    }
    if (made) {
      const line = `${process.pid} ${epochNow()} ${name}`;
      try {
        writeFileSync(join(dir, "owner"), `${line}\n`);
        return { dir, line, released: false };
      } catch (e) {
        if (existsSync(dir)) {
          try {
            rmdirSync(dir);
          } catch {
            /* ignore */
          }
          throw new EnvironmentError(`cannot write ${join(dir, "owner")}: ${(e as Error).message}`, {
            code: "lock-error",
          });
        }
        continue; // our fresh dir was moved away by a racing breaker; retry
      }
    }
    const line = readOwnerLine(dir);
    const owner = parseOwner(line);
    if (!ownerRunning(owner) && lockOld(dir, owner, staleSec)) {
      if (breakStale(dir, line, opts.onBreak)) continue;
    }
    if (Date.now() >= deadline) {
      const holder = readLockOwner(dir);
      throw new EnvironmentError(
        `Lock ${dir} is held by ${describeOwner(holder)}; gave up after ${timeoutSec}s ` +
          `(EXO_LOCK_TIMEOUT). Try again later; if no exo or sync.sh is running, the lock is ` +
          `removed automatically once it is ${staleSec}s old.`,
        {
          code: "lock-timeout",
          details: {
            lock: dir,
            holder: holder.valid ? { pid: holder.pid, name: holder.name ?? null, since: holder.epoch } : null,
          },
        },
      );
    }
    // Announce once; skip a first look that fell between mkdir and the owner write.
    if (!announced && (owner.valid || polls >= 1)) {
      announced = true;
      opts.onWait?.(owner);
    }
    polls++;
    const wait = 100 + Math.floor(Math.random() * 151);
    await sleep(Math.min(wait, Math.max(0, deadline - Date.now()) + 1));
  }
}

/** Releases the lock if (and only if) the owner line is still ours. Idempotent. */
export function releaseLock(handle: LockHandle): void {
  if (handle.released) return;
  handle.released = true;
  const cur = readOwnerLine(handle.dir);
  if (cur !== "" && cur !== handle.line) {
    process.stderr.write(`exo: warning: lock ${handle.dir} now belongs to '${cur}'; not removing it\n`);
    return;
  }
  try {
    unlinkSync(join(handle.dir, "owner"));
  } catch {
    /* already gone */
  }
  try {
    rmdirSync(handle.dir);
  } catch {
    process.stderr.write(`exo: warning: could not remove lock ${handle.dir}\n`);
  }
}

// ---------------------------------------------------------------- signals ----

const held = new Set<LockHandle>();
let signalsInstalled = false;
const SIGNALS: Array<[NodeJS.Signals, number]> = [
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
];
const signalHandlers = new Map<NodeJS.Signals, () => void>();

function releaseAllHeld(): void {
  for (const h of held) releaseLock(h);
  held.clear();
}

function installSignalHandlers(): void {
  if (signalsInstalled) return;
  signalsInstalled = true;
  for (const [sig, code] of SIGNALS) {
    const h = () => {
      releaseAllHeld();
      process.exit(code);
    };
    signalHandlers.set(sig, h);
    process.on(sig, h);
  }
  process.on("exit", releaseAllHeld);
}

function removeSignalHandlers(): void {
  if (!signalsInstalled || held.size > 0) return;
  signalsInstalled = false;
  for (const [sig, h] of signalHandlers) process.off(sig, h);
  signalHandlers.clear();
  process.off("exit", releaseAllHeld);
}

// ------------------------------------------------------------- withLock ----

const insideLock = new AsyncLocalStorage<Set<string>>();
const queues = new Map<string, Promise<unknown>>();

/**
 * Runs `fn` while holding the clone's lock. The lock is released when `fn` returns or throws,
 * and on SIGINT/SIGTERM/SIGHUP (the process then exits 130/143/129).
 */
export async function withLock<T>(ctx: LockContext, fn: () => Promise<T> | T, opts: LockOptions = {}): Promise<T> {
  const dir = lockDirFor(ctx.gitDir);
  const outer = insideLock.getStore();
  if (outer?.has(dir)) return await fn(); // nested in our own critical section

  // Serialise concurrent callers in this process before touching the directory.
  const prev = queues.get(dir) ?? Promise.resolve();
  let done!: () => void;
  const mine = new Promise<void>((r) => (done = r));
  const tail = prev.then(() => mine);
  queues.set(dir, tail);
  try {
    await prev;
    installSignalHandlers();
    let handle: LockHandle;
    try {
      handle = await acquireLock(ctx, opts);
    } catch (e) {
      removeSignalHandlers();
      throw e;
    }
    held.add(handle);
    try {
      const store = new Set(outer ?? []);
      store.add(dir);
      return await insideLock.run(store, async () => await fn());
    } finally {
      held.delete(handle);
      releaseLock(handle);
      removeSignalHandlers();
    }
  } finally {
    done();
    if (queues.get(dir) === tail) queues.delete(dir);
  }
}
