// Runs git. Arguments are always an array (never a shell string). Every run gets
// GIT_TERMINAL_PROMPT=0 and a no-op editor so git can never wait for a human.
//
// Network operations (fetch, push) get a timeout (default 30 s, EXO_GIT_TIMEOUT seconds).
// git is started in its own process group so that a timeout kills the whole group,
// including transport helpers (ssh, git-remote-https) that would otherwise keep the
// output pipes open and hang the caller.

import { spawn, type ChildProcess } from "node:child_process";
import { EnvironmentError } from "./errors.ts";

export interface GitResult {
  /** Exit code; -1 when git was killed (timeout or signal) or could not be started. */
  code: number;
  stdout: string;
  stderr: string;
  /** True when the run was killed because it exceeded its timeout. */
  timedOut: boolean;
}

export interface GitOptions {
  /** Network operation: apply the network timeout. */
  network?: boolean;
  /** Explicit timeout in milliseconds (overrides the network default). 0 = none. */
  timeoutMs?: number;
  /** Extra environment variables for this run. */
  env?: Record<string, string | undefined>;
  /** Text written to git's stdin. */
  input?: string;
}

const DEFAULT_NETWORK_TIMEOUT_S = 30;

/** Network timeout in ms from EXO_GIT_TIMEOUT (seconds), default 30 s. */
export function networkTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.EXO_GIT_TIMEOUT;
  if (raw !== undefined && /^\d+(\.\d+)?$/.test(raw.trim())) {
    const s = Number(raw.trim());
    if (s > 0) return Math.round(s * 1000);
  }
  return DEFAULT_NETWORK_TIMEOUT_S * 1000;
}

/** The environment every git run gets. */
export function gitEnv(extra?: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_EDITOR = ":";
  env.GIT_SEQUENCE_EDITOR = ":";
  env.GIT_MERGE_AUTOEDIT = "no";
  env.GIT_ASKPASS = env.GIT_ASKPASS ?? "";
  // ssh must never ask for a password or host-key confirmation on the terminal.
  if (env.GIT_SSH_COMMAND === undefined && env.GIT_SSH === undefined) {
    env.GIT_SSH_COMMAND = "ssh -o BatchMode=yes";
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
  }
  return env;
}

// Children still running, killed (whole process group) if this process exits early,
// e.g. from the lock's SIGINT/SIGTERM handler.
const running = new Set<ChildProcess>();
let exitHookInstalled = false;

function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* already gone */
    }
  }
}

function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.on("exit", () => {
    // SIGTERM lets git remove its own lock files (index.lock) on the way out.
    for (const c of running) killGroup(c, "SIGTERM");
  });
}

/** Runs `git <args>` in `cwd`. Never throws for a non-zero exit; see `gitOk`. */
export function runGit(cwd: string, args: readonly string[], opts: GitOptions = {}): Promise<GitResult> {
  installExitHook();
  const timeoutMs = opts.timeoutMs ?? (opts.network ? networkTimeoutMs() : 0);
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn("git", [...args], {
        cwd,
        env: gitEnv(opts.env),
        stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
        detached: true, // own process group, so a timeout can kill git and its helpers
      });
    } catch (e) {
      resolve({ code: -1, stdout: "", stderr: `cannot run git: ${String(e)}`, timedOut: false });
      return;
    }
    running.add(child);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      running.delete(child);
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        timedOut,
      });
    };
    child.stdout?.on("data", (d: Buffer) => out.push(d));
    child.stderr?.on("data", (d: Buffer) => err.push(d));
    child.on("error", (e) => {
      err.push(Buffer.from(`cannot run git: ${String(e)}\n`));
      finish(-1);
    });
    child.on("close", (code) => finish(code ?? -1));
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        killGroup(child, "SIGTERM");
        // Escalate, and do not wait for pipes a stray grandchild might still hold open.
        setTimeout(() => {
          killGroup(child, "SIGKILL");
          setTimeout(() => finish(-1), 200);
        }, 1000);
      }, timeoutMs);
    }
    if (opts.input !== undefined && child.stdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(opts.input);
    }
  });
}

/** Runs git and throws an EnvironmentError on a non-zero exit. Returns trimmed stdout. */
export async function gitOk(cwd: string, args: readonly string[], opts: GitOptions = {}): Promise<string> {
  const r = await runGit(cwd, args, opts);
  if (r.code !== 0) {
    const why = r.timedOut ? "timed out" : `exited ${r.code}`;
    throw new EnvironmentError(`git ${args.join(" ")} ${why}: ${r.stderr.trim() || r.stdout.trim()}`, {
      code: "git-failed",
    });
  }
  return r.stdout.replace(/\n+$/, "");
}

/** The bytes of a git object (`git cat-file blob <spec>`, e.g. `HEAD:<path>`), or git's error text. */
export async function blobBytes(cwd: string, spec: string): Promise<Uint8Array | string> {
  const p = Bun.spawn(["git", "cat-file", "blob", spec], { cwd, env: gitEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) return err.trim() || `git cat-file exited ${code}`;
  return new Uint8Array(out);
}
