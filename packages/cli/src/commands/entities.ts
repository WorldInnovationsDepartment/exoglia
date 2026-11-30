// `exo entities [--metric <id>]`: lists declared entities. Read-only: no lock, no writer id,
// no writes.

import { formatMarkdownTable } from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { loadVault, readerWarning } from "../store.ts";

export const HELP = `Usage: exo entities [--metric <id>] [--json]

Lists entities (exercises, books) with their kind, description, facets, tags and every other
name that resolves to them (aliases, learned aliases, names of entities merged into them).
Entities merged into another are not listed on their own.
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
    else throw new UsageError(`entities takes no arguments, got "${a}"`);
  }

  const vault = loadVault(ctx.root);
  for (const p of vault.problems) ctx.warn(readerWarning(p));
  if (metric !== undefined && !vault.registry.metric(metric)) {
    throw new UsageError(`unknown metric "${metric}"; run exo metrics to list the declared ones`);
  }
  for (const p of vault.registry.problems) ctx.warn(`warning: ${p.message}`);
  const entities = metric === undefined ? [...vault.registry.entities] : vault.registry.entitiesOf(metric);
  if (ctx.json) {
    ctx.printJson({
      status: "ok",
      entities: entities.map((e) => ({
        metric: e.metric,
        kind: e.kind,
        name: e.name,
        description: e.description,
        facets: e.facets,
        tags: e.tags,
        aliases: e.aliases,
        src: e.src,
        recorded_at: e.recorded_at,
      })),
    });
    return 0;
  }
  const rows = entities.map((e) => [
    e.metric,
    e.kind,
    e.name,
    e.description ?? "",
    Object.entries(e.facets)
      .map(([k, v]) => `${k}=${v}`)
      .join(", "),
    e.tags.join(", "),
    e.aliases.join(", "),
  ]);
  ctx.print(formatMarkdownTable(["metric", "kind", "name", "description", "facets", "tags", "aliases"], rows));
  return 0;
}
