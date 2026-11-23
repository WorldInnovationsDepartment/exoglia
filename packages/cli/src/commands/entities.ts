// `exo entities [--metric <id>]`: lists declared entities. Read-only: no lock, no writer id,
// no writes.

import { formatMarkdownTable } from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { loadVault } from "../store.ts";

export const HELP = `Usage: exo entities [--metric <id>] [--json]

Lists entities (exercises, books, foods) with their kind, tags and aliases.
  --metric ID  only the entities of one declared metric
  --json       {"status":"ok","entities":[...]}`;

export async function run(ctx: Context, argv: string[]): Promise<number> {
  let metric: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--help" || a === "-h") {
      ctx.print(HELP);
      return 0;
    } else if (a === "--metric") {
      const v = argv[++i];
      if (v === undefined || v === "") throw new UsageError("--metric needs a metric id");
      metric = v;
    } else if (a.startsWith("--metric=")) {
      metric = a.slice("--metric=".length);
      if (metric === "") throw new UsageError("--metric needs a metric id");
    } else if (a.startsWith("-")) throw new UsageError(`unknown option ${a} for exo entities`);
    else throw new UsageError(`exo entities takes no arguments, got "${a}"`);
  }

  const vault = loadVault(ctx.root);
  for (const p of vault.problems) ctx.warn(`warning: ${p.message} (skipped; run \`exo check\` for details)`);
  if (metric !== undefined && !vault.registry.metric(metric)) {
    throw new UsageError(`unknown metric "${metric}"; run exo metrics to list the declared ones`);
  }
  for (const p of vault.registry.problems) ctx.warn(`warning: ${p.message}`);
  const entities = metric === undefined ? [...vault.registry.entities] : vault.registry.entitiesOf(metric);
  if (ctx.json) {
    ctx.printJson({ status: "ok", entities });
    return 0;
  }
  const rows = entities.map((e) => [e.metric, e.kind, e.name, e.tags.join(", "), e.aliases.join(", ")]);
  ctx.print(formatMarkdownTable(["metric", "kind", "name", "tags", "aliases"], rows));
  return 0;
}
