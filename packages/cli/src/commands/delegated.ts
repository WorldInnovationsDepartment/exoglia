// `exo plan delegated` (docs/plan.md "Delegated work"): open delegated tickets and tasks, grouped by
// person, project or state type, attention items first, with the age of each tracker source.

import { DELEGATED_BY, type DelegatedBy, delegatedGroups, formatMarkdownTable, type Plan } from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { loadPlan, parseArgs } from "../plan-cli.ts";


/** One line per source: when it was last read in full, flagged when stale (over 24 hours). */
export function sourceAges(plan: Plan): string {
  if (plan.tracker.sources.length === 0) return "Tracker data: no source declared.";
  return `Tracker data: ${plan.tracker.sources.map((s) => (s.lastPull === null ? `${s.source} never read` : `${s.source} read ${s.hours} h ago${s.stale ? " (STALE)" : ""}`)).join(", ")}.`;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["attention"], values: ["by"], command: "plan delegated" });
  if (a.positional.length > 0) throw new UsageError("plan delegated takes no arguments");
  const by = (a.values.get("by") ?? "person") as DelegatedBy;
  if (!DELEGATED_BY.includes(by)) throw new UsageError(`--by must be one of ${DELEGATED_BY.join(", ")}`);
  const { plan, sources } = await loadPlan(ctx);
  const groups = delegatedGroups(plan, sources.people, by, a.flags.has("attention"));
  if (ctx.json) {
    ctx.printJson({ status: "ok", by, attention: a.flags.has("attention"), sources: plan.tracker.sources, groups });
    return 0;
  }
  ctx.print(sourceAges(plan));
  if (groups.length === 0) {
    ctx.print(a.flags.has("attention") ? "Nothing delegated needs attention." : "Nothing is delegated.");
    return 0;
  }
  for (const { group, count, items: g } of groups) {
    ctx.print("");
    ctx.print(`${group} (${count})`);
    ctx.print(
      formatMarkdownTable(
        ["key", "title", by === "person" ? "project" : "person", "state", "days", "due", "attention"],
        g.map((i) => [i.key ?? "task", i.title, by === "person" ? i.project : i.person.name, i.state, i.days, i.due, i.signals.join(", ") || null]),
      ),
    );
  }
  return 0;
}
