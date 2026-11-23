// `exo metrics`: lists every declared metric. Read-only: no lock, no writer id, no writes.

import { formatMarkdownTable } from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { loadVault } from "../store.ts";

export const HELP = `Usage: exo metrics [--json]

Lists every metric: id, title, type, unit, aggregation, entity key, aliases and goals.
  --json      {"status":"ok","metrics":[...]}`;

export async function run(ctx: Context, argv: string[]): Promise<number> {
  for (const a of argv) {
    if (a === "--help" || a === "-h") {
      ctx.print(HELP);
      return 0;
    }
    throw new UsageError(a.startsWith("-") ? `unknown option ${a} for exo metrics` : `exo metrics takes no arguments, got "${a}"`);
  }
  const vault = loadVault(ctx.root);
  for (const p of vault.problems) ctx.warn(`warning: ${p.message} (skipped; run \`exo check\` for details)`);
  for (const p of vault.registry.problems) ctx.warn(`warning: ${p.message}`);
  const metrics = [...vault.registry.metrics];
  if (ctx.json) {
    ctx.printJson({ status: "ok", metrics });
    return 0;
  }
  const columns = ["metric", "title", "type", "unit", "agg", "entity", "aliases", "goal_week", "goal_month"];
  const rows = metrics.map((m) => [m.metric, m.title, m.value_type, m.unit, m.agg, m.entity, m.aliases.join(", "), m.goal_week, m.goal_month]);
  ctx.print(formatMarkdownTable(columns, rows));
  return 0;
}
