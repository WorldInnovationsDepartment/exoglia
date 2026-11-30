// `exo alias add <metric> "<alias>" "<entity or metric>"` and `exo alias rm <metric> "<alias>"
// ["<entity or metric>"]`: teach a name or withdraw a learned one, from a terminal or an agent.
//
// `add` appends one `alias` record (minted after every alias record of the same name and target,
// so it is in effect on every clone); when the name named several targets, learned aliases of it
// to the others are withdrawn in the same write. `rm` appends one `alias-removed` per learned
// alias of that name in effect. Registry records only, plus the capture of --text; one write.

import { aliasRecordIds, fold, hasLetterOrDigit, validateAlias, validateAliasRemoved, type LearnedAlias, type RegistryRecord } from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { metricOrThrow, must, parseRegistryArgs, quote, runRegistryWrite, type RegistryChange, type WriteEnv } from "../registry-write.ts";
import { closestNames } from "../batch.ts";
import { renderSyncLine } from "../sync.ts";
import { warnIfNotCommitted, idAfter, idsAfter } from "../write.ts";
import { syncJson } from "./log.ts";

export const USAGE = `Usage: exo alias add <metric> "<alias>" "<entity or metric>" [--text "<user message>"] [--no-sync]
       exo alias rm <metric> "<alias>" ["<entity or metric>"] [--text "<user message>"] [--no-sync]

  add   from now on "<alias>" resolves to the entity of <metric> (or to <metric> itself when the
        target names the metric): one alias record in this writer's registry file
  rm    withdraws the learned alias "<alias>" of <metric> (only the one to the given target, when
        a target is given): the name no longer resolves through it
  --text "<message>"  the user's message; stored as a capture that the records reference`;

type Target = { metric: string; entity_kind?: string; name?: string };

function describe(t: Target & { alias: string }): string {
  return t.entity_kind !== undefined ? `${quote(t.alias)} = ${quote(t.name ?? "")} (${t.metric} ${t.entity_kind})` : `${quote(t.alias)} = ${t.metric}`;
}

/** The target of `add`/`rm`: an entity of the metric that the text names exactly, else the metric itself. */
function resolveTarget(env: WriteEnv, metric: string, text: string): Target {
  const reg = env.vault.registry;
  const def = metricOrThrow(reg, metric, "alias");
  if (def.entity !== null) {
    const r = reg.resolveEntity(metric, text, def.entity);
    if (r.kind === "exact") return { metric, entity_kind: def.entity, name: r.target.name };
  }
  const m = reg.resolveMetric(text);
  if (m.kind === "exact" && m.target.metric === metric) return { metric };
  if (def.entity !== null)
    throw new UsageError(`alias: ${JSON.stringify(text)} is neither a known ${def.entity} of ${metric} nor the metric itself; closest: ${closestNames(reg, metric, text, def.entity)}. Nothing written.`, {
      code: "unknown-entity",
    });
  throw new UsageError(`alias: ${JSON.stringify(text)} does not name metric ${metric}, which has no entities; give ${metric} as the target. Nothing written.`, { code: "unknown-target" });
}

const isTargetOf = (t: Target) => (l: LearnedAlias) =>
  t.entity_kind !== undefined && t.name !== undefined
    ? l.metric === t.metric && l.entity_kind === t.entity_kind && l.name !== undefined && fold(l.name) === fold(t.name)
    : l.metric === t.metric && l.entity_kind === undefined;

function removedRecord(env: WriteEnv, id: string, l: { alias: string; metric: string; entity_kind?: string | undefined; name?: string | undefined }): RegistryRecord {
  const rec: Record<string, unknown> = { kind: "alias-removed", id, recorded_at: env.now.toISOString(), src: env.writer, alias: l.alias, metric: l.metric };
  if (l.entity_kind !== undefined && l.name !== undefined) {
    rec.entity_kind = l.entity_kind;
    rec.name = l.name;
  }
  if (env.capture !== undefined) rec.capture = env.capture;
  return must(validateAliasRemoved(rec), "alias-removed record");
}

type Named = Target & { alias: string };
type AddResult = { kind: "added" | "already"; alias: string; target: Target; forgotten: Named[] };

function add(env: WriteEnv, metric: string, aliasText: string, targetText: string): RegistryChange<AddResult> {
  const alias = aliasText.trim();
  if (!hasLetterOrDigit(alias)) throw new UsageError(`alias: ${JSON.stringify(aliasText)} has no letter or digit. Nothing written.`);
  const reg = env.vault.registry;
  const target = resolveTarget(env, metric, targetText);
  const scopeEntity = target.entity_kind !== undefined;
  const r = scopeEntity ? reg.resolveEntity(metric, alias, target.entity_kind) : reg.resolveMetric(alias);
  const nameOf = (x: unknown): string => (scopeEntity ? (x as { name: string }).name : (x as { metric: string }).metric);
  const same = (x: unknown) => (scopeEntity ? fold(nameOf(x)) === fold(target.name ?? "") : nameOf(x) === target.metric);
  const forget: LearnedAlias[] = [];
  if (r.kind === "exact") {
    if (same(r.target)) return { records: [], message: "", result: { kind: "already", alias, target, forgotten: [] } };
    const learned = reg.learnedAliases.find((l) => fold(l.alias) === fold(alias) && (scopeEntity ? l.metric === metric && l.entity_kind === target.entity_kind : l.entity_kind === undefined));
    throw new UsageError(
      `alias: ${JSON.stringify(alias)} already means ${scopeEntity ? quote(nameOf(r.target)) : nameOf(r.target)}${
        learned !== undefined ? `; withdraw that first with exo alias rm ${learned.metric} ${JSON.stringify(learned.alias)}` : " (a declared name or alias, or a merged entity; see exo entities)"
      }. Nothing written.`,
      { code: "alias-taken" },
    );
  }
  if (r.kind === "close" && r.ambiguous) {
    const all = [r.best, ...r.others].map((c) => c.target);
    if (!all.some(same)) throw new UsageError(`alias: ${JSON.stringify(alias)} already names ${all.map((x) => quote(nameOf(x))).join(" and ")}. Nothing written.`, { code: "alias-taken" });
    // The name names several targets: the new alias decides, learned aliases to the others go.
    for (const l of reg.learnedAliases)
      if (fold(l.alias) === fold(alias) && (scopeEntity ? l.metric === metric && l.entity_kind === target.entity_kind : l.entity_kind === undefined) && !isTargetOf(target)(l)) forget.push(l);
  }
  const t = target.entity_kind !== undefined && target.name !== undefined ? { entity_kind: target.entity_kind, name: target.name } : {};
  const records: RegistryRecord[] = [
    must(
      validateAlias({
        kind: "alias",
        id: idAfter(env.newId, env.now, aliasRecordIds(env.vault.registryRecords, { alias, metric, ...t })),
        recorded_at: env.now.toISOString(),
        src: env.writer,
        alias,
        metric,
        ...t,
        ...(env.capture === undefined ? {} : { capture: env.capture }),
      }),
      "alias record",
    ),
  ];
  const nextId = idsAfter(env.now, forget.map((l) => l.id));
  for (const l of forget) records.push(removedRecord(env, nextId(), l));
  return {
    records,
    message: `metrics: alias ${JSON.stringify(alias)} = ${target.name !== undefined ? JSON.stringify(target.name) : metric}`,
    result: { kind: "added", alias, target, forgotten: forget.map((l) => ({ alias: l.alias, metric: l.metric, ...(l.entity_kind !== undefined && l.name !== undefined ? { entity_kind: l.entity_kind, name: l.name } : {}) })) },
  };
}

function rm(env: WriteEnv, metric: string, aliasText: string, targetText: string | undefined) {
  const alias = aliasText.trim();
  const reg = env.vault.registry;
  const def = metricOrThrow(reg, metric, "alias");
  const target = targetText === undefined ? undefined : resolveTarget(env, metric, targetText);
  const hits = reg.learnedAliases.filter((l) => l.metric === metric && fold(l.alias) === fold(alias) && (target === undefined || isTargetOf(target)(l)));
  if (hits.length === 0) {
    const r = def.entity !== null ? reg.resolveEntity(metric, alias, def.entity) : reg.resolveMetric(alias);
    const why =
      r.kind === "exact"
        ? `it is not a learned alias: it is a declared name or alias, or the name of an entity merged into another (withdraw a merge with exo entity unmerge)`
        : `it is not an alias of ${metric}`;
    throw new UsageError(`alias: nothing to withdraw for ${JSON.stringify(alias)}${target === undefined ? "" : ` to ${target.name ?? target.metric}`}: ${why}. Nothing written.`, { code: "no-learned-alias" });
  }
  const records: RegistryRecord[] = [];
  const nextId = idsAfter(env.now, hits.flatMap((l) => aliasRecordIds(env.vault.registryRecords, l)));
  for (const l of hits) records.push(removedRecord(env, nextId(), l));
  const removed = hits.map((l) => ({ alias: l.alias, metric: l.metric, ...(l.entity_kind !== undefined && l.name !== undefined ? { entity_kind: l.entity_kind, name: l.name } : {}) }));
  return { records, message: `metrics: withdraw alias ${JSON.stringify(alias)} of ${metric}`, result: { removed } };
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub === undefined || sub === "--help" || sub === "-h") {
    if (sub === undefined) throw new UsageError(`alias needs a subcommand (add or rm)\n${USAGE}`);
    ctx.print(USAGE);
    return 0;
  }
  if (sub !== "add" && sub !== "rm") throw new UsageError(`alias: unknown subcommand ${JSON.stringify(sub)}\n${USAGE}`);
  const args = parseRegistryArgs(rest, USAGE, `alias ${sub}`);
  if (args.help) {
    ctx.print(USAGE);
    return 0;
  }
  const p = args.positional;
  if (sub === "add") {
    if (p.length !== 3) throw new UsageError(`alias add takes <metric> "<alias>" "<entity or metric>"\n${USAGE}`);
    const out = await runRegistryWrite(ctx, args, (env) => add(env, p[0]!, p[1]!, p[2]!));
    warnIfNotCommitted(ctx, out.sync);
    const r = out.result;
    if (ctx.json) {
      ctx.printJson({ status: r.kind === "already" ? "unchanged" : "ok", alias: r.alias, ...r.target, forgotten: r.forgotten, capture: out.capture, sync: syncJson(out.sync) });
      return 0;
    }
    if (r.kind === "already") ctx.print(`Nothing written: ${describe({ alias: r.alias, ...r.target })} already.`);
    else ctx.print([`Learned: ${describe({ alias: r.alias, ...r.target })}`, ...r.forgotten.map((f) => `Forgot: ${describe(f)}`), renderSyncLine(out.sync)].join("\n"));
    return 0;
  }
  if (p.length !== 2 && p.length !== 3) throw new UsageError(`alias rm takes <metric> "<alias>" ["<entity or metric>"]\n${USAGE}`);
  const out = await runRegistryWrite(ctx, args, (env) => rm(env, p[0]!, p[1]!, p[2]));
  warnIfNotCommitted(ctx, out.sync);
  if (ctx.json) {
    ctx.printJson({ status: "ok", removed: out.result.removed, capture: out.capture, sync: syncJson(out.sync) });
    return 0;
  }
  ctx.print([...out.result.removed.map((f) => `Forgot: ${describe(f)}`), renderSyncLine(out.sync)].join("\n"));
  return 0;
}
