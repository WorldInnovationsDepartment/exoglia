// `exo query "<sql>" [--limit N]`: read-only SQL over the resolved views. Takes no lock, needs
// no writer id and writes nothing.
//
// The query itself runs in a child process of this same program (EXO_QUERY_WORKER=1) that the
// parent supervises: sql.js runs synchronously and cannot be interrupted from inside, so the time
// and output limits are enforced from outside by killing the child. The parent buffers the child's
// output and prints it only after the child finished within both limits.

import { DEFAULT_ROW_LIMIT, formatMarkdownTable, rowsToObjects, runQuery } from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { loadVault, openDb, readerWarning } from "../store.ts";
import { planRowsIfNamed } from "../plan-cli.ts";

/** Default and environment names of the supervision limits. */
export const DEFAULT_TIMEOUT_SECONDS = 10;
export const DEFAULT_MAX_OUTPUT_BYTES = 10_000_000;
/** SQLite hard heap limit set inside the worker, so one enormous value fails fast ("out of memory"). */
export const WORKER_HEAP_LIMIT_BYTES = 128 * 1024 * 1024;

export const HELP = `Usage: exo query "<sql>" [--limit N] [--timeout S] [--json]

Runs one SELECT (or WITH ... SELECT) statement over the views events, captures, metrics,
entities and goals. Anything that writes, attaches or changes settings is rejected.
  --limit N   most rows to return (positive integer, default ${DEFAULT_ROW_LIMIT}); a truncated result says so
  --timeout S seconds before the query is stopped (positive number, default ${DEFAULT_TIMEOUT_SECONDS}, or EXO_QUERY_TIMEOUT)
              output over ${DEFAULT_MAX_OUTPUT_BYTES} bytes (or EXO_QUERY_MAX_BYTES) is stopped too; nothing partial is printed
  --json      {"status":"ok","columns":[...],"rows":[{...}],"truncated":bool}`;

/** One stderr line per skipped line / unreadable file, so stdout stays parseable. */
function reportProblems(ctx: Context, problems: readonly { code: string; message: string }[]): void {
  for (const p of problems) ctx.warn(readerWarning(p));
}

function parseLimit(raw: string): number {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new UsageError(`--limit must be a positive integer, got "${raw}"`);
  }
  return Number(raw);
}

const MAX_TIMER_MS = 2 ** 31 - 1;

export function parseTimeout(raw: string, source: string): number {
  const n = /^(\d+(\.\d*)?|\.\d+)$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) {
    throw new UsageError(`${source} must be a positive number of seconds, got "${raw}"`);
  }
  return n;
}

export function parseMaxBytes(raw: string): number {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new UsageError(`EXO_QUERY_MAX_BYTES must be a positive integer, got "${raw}"`);
  }
  return Number(raw);
}

/** Seconds added to the query's time limit before the watchdog acts, so the parent's own timer goes first. */
const WATCHDOG_MARGIN_SECONDS = 2;
/** Names the supervising parent's pid for the worker (watchdog: kill the worker once it is orphaned). */
export const PARENT_PID_ENV = "EXO_QUERY_PARENT_PID";

/**
 * The watchdog, plain POSIX sh. Arguments: $1 worker pid, $2 supervising parent pid (may be empty),
 * $3 seconds until the deadline, $4 vault root (unused: only makes the helper identifiable in `ps`).
 * It is spawned by the worker, so its own parent is the worker. Every second it checks, in this order:
 *  1. its own parent is still the worker; otherwise the worker is gone (and this pid may already
 *     belong to anything): exit without touching any process;
 *  2. the deadline has passed, or the worker's parent is no longer the supervisor (orphaned): then
 *     re-check 1 and only then kill -9 the worker, which is by that check still its own parent.
 */
export const WATCHDOG_SCRIPT = `ppid() { set -- $(ps -o ppid= -p "$1" 2>/dev/null); echo "\${1:-0}"; }
w=$1; p=$2; end=$(( $(date +%s) + $3 ))
while :; do
  [ "$(ppid $$)" = "$w" ] || exit 0
  if [ "$(date +%s)" -ge "$end" ] || { [ -n "$p" ] && [ "$(ppid "$w")" != "$p" ]; }; then
    [ "$(ppid $$)" = "$w" ] && kill -9 "$w" 2>/dev/null
    exit 0
  fi
  sleep 1
done`;

/** Starts the watchdog (worker only). Returns a function that stops it; never throws. */
export function startWatchdog(root: string, parentPid: string | undefined, timeoutSeconds: number): () => void {
  try {
    const seconds = Math.min(MAX_TIMER_MS, Math.ceil(timeoutSeconds) + WATCHDOG_MARGIN_SECONDS);
    const helper = Bun.spawn(["sh", "-c", WATCHDOG_SCRIPT, "exo-query-watchdog", String(process.pid), parentPid ?? "", String(seconds), root], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      detached: true, // own session: no signal aimed at the worker's group reaches it, and it holds none of our pipes
    });
    helper.unref();
    return () => {
      // The helper leads its own process group (setsid): this also takes its `sleep`. Skipped when
      // it has already exited, so a recycled pid is never signalled.
      if (helper.exitCode !== null || helper.signalCode !== null) return;
      try {
        process.kill(-helper.pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    };
  } catch {
    return () => {}; // no sh: the parent's timer still applies
  }
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const positional: string[] = [];
  let limit = DEFAULT_ROW_LIMIT;
  let timeoutRaw: string | undefined;
  let terminated = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (terminated) positional.push(a);
    else if (a === "--") terminated = true;
    else if (a === "--help" || a === "-h") {
      ctx.print(HELP);
      return 0;
    } else if (a === "--limit") {
      const v = argv[++i];
      if (v === undefined) throw new UsageError("--limit needs a number");
      limit = parseLimit(v);
    } else if (a.startsWith("--limit=")) limit = parseLimit(a.slice("--limit=".length));
    else if (a === "--timeout") {
      const v = argv[++i];
      if (v === undefined) throw new UsageError("--timeout needs a number of seconds");
      timeoutRaw = v;
    } else if (a.startsWith("--timeout=")) timeoutRaw = a.slice("--timeout=".length);
    else if (a.startsWith("-") && a !== "-") throw new UsageError(`unknown option ${a} for exo query`);
    else positional.push(a);
  }
  if (positional.length === 0) throw new UsageError(`query needs the SQL as its one argument\n\n${HELP}`);
  if (positional.length > 1) {
    throw new UsageError(`query takes exactly one argument (the SQL, quoted); got ${positional.length}`);
  }

  const worker = ctx.env.EXO_QUERY_WORKER === "1";
  const timeoutSeconds =
    timeoutRaw !== undefined
      ? parseTimeout(timeoutRaw, "--timeout")
      : ctx.env.EXO_QUERY_TIMEOUT
        ? parseTimeout(ctx.env.EXO_QUERY_TIMEOUT, "EXO_QUERY_TIMEOUT")
        : DEFAULT_TIMEOUT_SECONDS;
  const maxBytes = ctx.env.EXO_QUERY_MAX_BYTES ? parseMaxBytes(ctx.env.EXO_QUERY_MAX_BYTES) : DEFAULT_MAX_OUTPUT_BYTES;
  if (!worker) return supervise(ctx, "query", argv, timeoutSeconds, maxBytes);

  const stopWatchdog = startWatchdog(ctx.root, ctx.env[PARENT_PID_ENV], timeoutSeconds);
  try {
    return await runWorker(ctx, positional[0]!, limit);
  } finally {
    stopWatchdog();
  }
}

async function runWorker(ctx: Context, sql: string, limit: number): Promise<number> {
  const vault = loadVault(ctx.root);
  reportProblems(ctx, vault.problems);
  const db = await openDb(vault, await planRowsIfNamed(ctx, sql));
  try {
    // The tool may configure the connection; the validator only restricts the user's SQL. Not a
    // write, so allowed under query_only. A larger allocation fails with "out of memory".
    db.exec(`pragma hard_heap_limit = ${WORKER_HEAP_LIMIT_BYTES}`);
    const r = runQuery(db, sql, { limit });
    if (!r.ok) {
      const message = r.problems.map((p) => p.message).join("\n");
      if (ctx.json) ctx.printJson({ status: "error", code: r.problems[0]?.code ?? "error", message });
      else ctx.warn(`exo: ${message}`);
      return 1;
    }
    const { columns, rows, truncated } = r.value;
    if (ctx.json) ctx.printJson({ status: "ok", columns, rows: rowsToObjects(columns, rows), truncated });
    else ctx.print(formatMarkdownTable(columns, rows, truncated));
    return 0;
  } finally {
    db.close();
  }
}

/**
 * Parent side: runs this same program again as the worker (same executable and script, so it works
 * from source and from the single-file bundle) for `command` (`query`, `panel`), kills it on timeout
 * or too much output, and relays its output and exit code only when it finished within both limits.
 */
export async function supervise(ctx: Context, command: string, argv: string[], timeoutSeconds: number, maxBytes: number): Promise<number> {
  const script = process.argv[1];
  const args = [process.execPath, ...(script ? [script] : []), "--vault", ctx.root, ...(ctx.json ? ["--json"] : []), command, ...argv];
  const proc = Bun.spawn(args, {
    cwd: process.cwd(),
    env: { ...ctx.env, EXO_QUERY_WORKER: "1", [PARENT_PID_ENV]: String(process.pid) },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  let stopped: "timeout" | "output" | undefined;
  const stop = async (why: "timeout" | "output"): Promise<void> => {
    if (stopped) return;
    stopped = why;
    proc.kill("SIGKILL");
  };
  const timer = setTimeout(() => void stop("timeout"), Math.min(MAX_TIMER_MS, Math.ceil(timeoutSeconds * 1000)));
  // Do not leave the worker behind when the parent is told to stop.
  const onSignal = (sig: NodeJS.Signals): void => {
    proc.kill("SIGKILL");
    process.exit(sig === "SIGINT" ? 130 : 143);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const collect = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array[]> => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of stream) {
      total += chunk.byteLength;
      if (total > maxBytes) {
        await stop("output");
        break;
      }
      chunks.push(chunk);
    }
    return chunks;
  };

  let out: Uint8Array[];
  let err: Uint8Array[];
  try {
    [out, err] = await Promise.all([collect(proc.stdout), collect(proc.stderr)]);
    await proc.exited; // SIGKILL is not catchable; this returns once the process is gone
  } finally {
    clearTimeout(timer);
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }

  const fail = (code: string, message: string): number => {
    if (ctx.json) ctx.printJson({ status: "error", code, message });
    else ctx.warn(`exo: ${message}`);
    return 1;
  };
  if (stopped === "timeout") {
    return fail("query-timeout", `query exceeded the time limit of ${timeoutSeconds} s and was stopped`);
  }
  if (stopped === "output") return fail("query-output-limit", `query output exceeded ${maxBytes} bytes and was stopped`);

  const text = (chunks: Uint8Array[]): string => Buffer.concat(chunks).toString("utf8");
  const stderrText = text(err);
  const stdoutText = text(out);
  if (stderrText) ctx.stderr.write(stderrText);
  if (stdoutText) ctx.stdout.write(stdoutText);
  if (proc.exitCode === null) {
    ctx.warn(`exo: the query process ended unexpectedly (${proc.signalCode ?? "unknown signal"})`);
    return 2;
  }
  return proc.exitCode;
}
