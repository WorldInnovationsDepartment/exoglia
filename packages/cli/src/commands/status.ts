// `exo status [--period week|month]`: progress against every goal of the current period.
// Read-only: no lock, no writer id, no writes.

import { computeStatus, localDate, renderStatus, type StatusPeriod } from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { loadVault } from "../store.ts";

export const HELP = `Usage: exo status [--period week|month] [--json]

Progress against every goal of the current period (default week), for the current local day.
  --period P  week (default) or month
  --json      {"status":"ok","period":...,"label":...,"start":...,"end":...,"goals":[...]}`;

export async function run(ctx: Context, argv: string[]): Promise<number> {
  let period: string = "week";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--help" || a === "-h") {
      ctx.print(HELP);
      return 0;
    } else if (a === "--period") {
      const v = argv[++i];
      if (v === undefined) throw new UsageError("--period needs week or month");
      period = v;
    } else if (a.startsWith("--period=")) period = a.slice("--period=".length);
    else if (a.startsWith("-")) throw new UsageError(`unknown option ${a} for exo status`);
    else throw new UsageError(`exo status takes no arguments, got "${a}"`);
  }
  if (period !== "week" && period !== "month") {
    throw new UsageError(`--period must be week or month, got "${period}"`);
  }

  const vault = loadVault(ctx.root);
  for (const p of vault.problems) ctx.warn(`warning: ${p.message} (skipped; run \`exo check\` for details)`);
  const today = localDate(ctx.now().toISOString(), await ctx.defaultTz());
  const report = computeStatus({
    events: vault.log.events,
    metrics: [...vault.registry.metrics],
    period: period as StatusPeriod,
    today,
  });
  if (ctx.json) ctx.printJson({ status: "ok", ...report });
  else ctx.print(renderStatus(report));
  return 0;
}
