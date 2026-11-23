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
import { loadVault, openDb } from "../store.ts";

/** Default and environment names of the supervision limits. */
export const DEFAULT_TIMEOUT_SECONDS = 10;
export const DEFAULT_MAX_OUTPUT_BYTES = 10_000_000;
/** SQLite hard heap limit set inside the worker, so one enormous value fails fast ("out of memory"). */
const WORKER_HEAP_LIMIT_BYTES = 128 * 1024 * 1024;

export const HELP = `Usage: exo query "<sql>" [--limit N] [--timeout S] [--json]

Runs one SELECT (or WITH ... SELECT) statement over the views events, captures, metrics,
entities and goals. Anything that writes, attaches or changes settings is rejected.
  --limit N   most rows to return (positive integer, default ${DEFAULT_ROW_LIMIT}); a truncated result says so
  --timeout S seconds before the query is stopped (positive number, default ${DEFAULT_TIMEOUT_SECONDS}, or EXO_QUERY_TIMEOUT)
              output over ${DEFAULT_MAX_OUTPUT_BYTES} bytes (or EXO_QUERY_MAX_BYTES) is stopped too; nothing partial is printed
  --json      {"status":"ok","columns":[...],"rows":[{...}],"truncated":bool}`;

/** One stderr line per skipped line / unreadable file, so stdout stays parseable. */
function reportProblems(ctx: Context, problems: readonly { message: string }[]): void {
  for (const p of problems) ctx.warn(`warning: ${p.message} (skipped; run \`exo check\` for details)`);
}

function parseLimit(raw: string): number {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new UsageError(`--limit must be a positive integer, got "${raw}"`);
  }
  return Number(raw);
}

const MAX_TIMER_MS = 2 ** 31 - 1;

function parseTimeout(raw: string, source: string): number {
  const n = /^(\d+(\.\d*)?|\.\d+)$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) {
    throw new UsageError(`${source} must be a positive number of seconds, got "${raw}"`);
  }
  return n;
}

function parseMaxBytes(raw: string): number {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new UsageError(`EXO_QUERY_MAX_BYTES must be a positive integer, got "${raw}"`);
  }
  return Number(raw);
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
  if (positional.length === 0) throw new UsageError(`exo query needs the SQL as its one argument\n\n${HELP}`);
  if (positional.length > 1) {
    throw new UsageError(`exo query takes exactly one argument (the SQL, quoted); got ${positional.length}`);
  }

  const worker = ctx.env.EXO_QUERY_WORKER === "1";
  const timeoutSeconds =
    timeoutRaw !== undefined
      ? parseTimeout(timeoutRaw, "--timeout")
      : ctx.env.EXO_QUERY_TIMEOUT
        ? parseTimeout(ctx.env.EXO_QUERY_TIMEOUT, "EXO_QUERY_TIMEOUT")
        : DEFAULT_TIMEOUT_SECONDS;
  const maxBytes = ctx.env.EXO_QUERY_MAX_BYTES ? parseMaxBytes(ctx.env.EXO_QUERY_MAX_BYTES) : DEFAULT_MAX_OUTPUT_BYTES;
  if (!worker) return supervise(ctx, argv, timeoutSeconds, maxBytes);

  const vault = loadVault(ctx.root);
  reportProblems(ctx, vault.problems);
  const db = await openDb(vault);
  try {
    // The tool may configure the connection; the validator only restricts the user's SQL. Not a
    // write, so allowed under query_only. A larger allocation fails with "out of memory".
    db.exec(`pragma hard_heap_limit = ${WORKER_HEAP_LIMIT_BYTES}`);
    const r = runQuery(db, positional[0]!, { limit });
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
 * from source and from the single-file bundle), kills it on timeout or too much output, and relays
 * its output and exit code only when it finished within both limits.
 */
async function supervise(ctx: Context, argv: string[], timeoutSeconds: number, maxBytes: number): Promise<number> {
  const script = process.argv[1];
  const args = [process.execPath, ...(script ? [script] : []), "--vault", ctx.root, ...(ctx.json ? ["--json"] : []), "query", ...argv];
  const proc = Bun.spawn(args, {
    cwd: process.cwd(),
    env: { ...ctx.env, EXO_QUERY_WORKER: "1" },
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
