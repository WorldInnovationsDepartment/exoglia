// `exo query "<sql>" [--limit N]`: read-only SQL over the resolved views. Takes no lock, needs
// no writer id and writes nothing.

import { DEFAULT_ROW_LIMIT, formatMarkdownTable, rowsToObjects, runQuery } from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { loadVault, openDb } from "../store.ts";

export const HELP = `Usage: exo query "<sql>" [--limit N] [--json]

Runs one SELECT (or WITH ... SELECT) statement over the views events, captures, metrics,
entities and goals. Anything that writes, attaches or changes settings is rejected.
  --limit N   most rows to return (positive integer, default ${DEFAULT_ROW_LIMIT}); a truncated result says so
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

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const positional: string[] = [];
  let limit = DEFAULT_ROW_LIMIT;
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
    else if (a.startsWith("-") && a !== "-") throw new UsageError(`unknown option ${a} for exo query`);
    else positional.push(a);
  }
  if (positional.length === 0) throw new UsageError(`exo query needs the SQL as its one argument\n\n${HELP}`);
  if (positional.length > 1) {
    throw new UsageError(`exo query takes exactly one argument (the SQL, quoted); got ${positional.length}`);
  }

  const vault = loadVault(ctx.root);
  reportProblems(ctx, vault.problems);
  const db = await openDb(vault);
  try {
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
