// `exo entity merge|unmerge|rename|set`: maintain the entities of a metric with registry records.
//
//   merge <metric> "<from>" "<into>"      one `merge` record: from now on <from> and every name of
//                                         it resolve to <into>; events keep their lines and show
//                                         under <into>'s canonical name
//   unmerge <metric> "<from>"             one `merge-removed` record: <from> is separate again
//   rename <metric> "<old>" "<new>"       a new declaration <new> with the description and facets
//                                         of <old>, plus a merge of <old> into it
//   set <metric> "<name>" [description="..."] [<facet>=<value>...]
//                                         a new declaration of the same entity with the changed
//                                         description and facets (`<key>=` with no value clears it)
//
// Names resolve EXACTLY (canonical names, aliases, names of merged entities); a name that does not
// resolve writes nothing and the error lists the closest entities. Registry records only, plus
// the capture of --text; one write, under the same lock and sync rules as exo log.

import {
  buildEntity,
  buildMerge,
  buildMergeRemoved,
  buildRegistry,
  canonicalEntityName,
  checkEntityFacets,
  entityRecordIds,
  entityWinnerId,
  fold,
  hasLetterOrDigit,
  mergeRecordIds,
  mergeWouldCycle,
  proposeEntity,
  type EntityDef,
  type EntityRecord,
  type Located,
  type MetricDef,
  type Registry,
  type RegistryRecord,
} from "@exoglia/core";
import { closestNames } from "../batch.ts";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { entityOrThrow, metricOrThrow, must, parseRegistryArgs, quote, runRegistryWrite, type WriteEnv } from "../registry-write.ts";
import { renderSyncLine } from "../sync.ts";
import { idAfter, idsAfter, warnIfNotCommitted } from "../write.ts";
import { syncJson } from "./log.ts";

export const USAGE = `Usage: exo entity merge <metric> "<from>" "<into>" [--text "<user message>"] [--no-sync]
       exo entity unmerge <metric> "<from>" [--text "<user message>"] [--no-sync]
       exo entity rename <metric> "<old>" "<new>" [--text "<user message>"] [--no-sync]
       exo entity set <metric> "<name>" [description="..."] [<facet>=<value>...] [--text "<user message>"] [--no-sync]

  merge    <from> becomes <into>: its name, aliases and events show under <into> (events are not
           rewritten); prints how many events moved
  unmerge  withdraws the merge of <from>: it is an entity of its own again
  rename   declares <new> with the description and facets of <old> and merges <old> into it;
           both names resolve to <new>
  set      redeclares the entity with a new description and facets; <key>= with no value clears
           it; facets must be listed in the metric note's facets
  --text "<message>"  the user's message; stored as a capture that the records reference`;

function kindOf(def: MetricDef, command: string): string {
  if (def.entity === null) throw new UsageError(`entity ${command}: metric ${def.metric} has no entities (its note names no entity). Nothing written.`, { code: "no-entity-kind" });
  return def.entity;
}

/** Rejects a name that resolves under the metric to an entity of another kind. */
function sameKindOrThrow(reg: Registry, metric: string, kind: string, name: string, command: string): void {
  const any = reg.resolveEntity(metric, name);
  if (any.kind === "exact" && any.target.kind !== kind)
    throw new UsageError(`entity ${command}: ${JSON.stringify(name)} is a ${any.target.kind}, not a ${kind}; entities of different kinds cannot be merged. Nothing written.`, {
      code: "kind-mismatch",
    });
}

function located(env: WriteEnv, records: RegistryRecord[]): Located<RegistryRecord>[] {
  return [...env.vault.registryRecords, ...records.map((record, i) => ({ record, file: `Metrics/registry/${env.writer}.jsonl`, line: 1_000_000 + i }))];
}

function withRecords(env: WriteEnv, records: RegistryRecord[]): Registry {
  return buildRegistry({ notes: env.vault.files.notes, records: located(env, records) });
}

/** Live events of `metric` whose canonical entity differs between two registries. */
function movedEvents(env: WriteEnv, before: Registry, after: Registry, metric: string, kind: string): number {
  let n = 0;
  for (const e of env.vault.log.events) {
    if (e.metric !== metric) continue;
    const v = e.attrs[kind];
    if (typeof v !== "string") continue;
    if (before.canonicalEntity(metric, v, kind)?.name !== after.canonicalEntity(metric, v, kind)?.name) n++;
  }
  return n;
}

function eventsUnder(env: WriteEnv, reg: Registry, metric: string, kind: string, name: string): number {
  let n = 0;
  for (const e of env.vault.log.events) {
    if (e.metric !== metric) continue;
    const v = e.attrs[kind];
    if (typeof v === "string" && fold(reg.canonicalEntity(metric, v, kind)?.name ?? "") === fold(name)) n++;
  }
  return n;
}

const capOf = (env: WriteEnv) => (env.capture === undefined ? {} : { capture: env.capture });

// ---------------------------------------------------------------------------------------------

type MergeResult = { metric: string; entity_kind: string; from: string; into: string; end: string; moved: number; events: number; unchanged?: boolean };

function merge(env: WriteEnv, metric: string, fromText: string, intoText: string) {
  const reg = env.vault.registry;
  const def = metricOrThrow(reg, metric, "entity merge");
  const kind = kindOf(def, "merge");
  sameKindOrThrow(reg, metric, kind, fromText, "merge");
  sameKindOrThrow(reg, metric, kind, intoText, "merge");
  const fromLive = entityOrThrow(reg, metric, kind, fromText, "entity merge", "source");
  const intoLive = entityOrThrow(reg, metric, kind, intoText, "entity merge", "target");
  // A declared name (also one already merged away) is merged itself; any other name stands for
  // the entity it resolves to.
  const from = reg.entity(metric, kind, fromText)?.name ?? fromLive.name;
  const into = reg.entity(metric, kind, intoText)?.name ?? intoLive.name;
  const cycle = mergeWouldCycle(reg, { metric, entity_kind: kind, from, into });
  if (cycle !== null)
    throw new UsageError(`entity merge: merging ${quote(from)} into ${quote(into)} would close a cycle (${cycle.map(quote).join(" -> ")}). Nothing written.`, { code: "merge-cycle" });
  const current = reg.merges.find((m) => m.metric === metric && m.entity_kind === kind && fold(m.from) === fold(from));
  if (current !== undefined && fold(current.into) === fold(into)) {
    const result: MergeResult = { metric, entity_kind: kind, from, into, end: intoLive.name, moved: 0, events: eventsUnder(env, reg, metric, kind, intoLive.name), unchanged: true };
    return { records: [], message: "", result };
  }
  const rec = must(
    buildMerge({ id: idsAfter(env.now, mergeRecordIds(env.vault.registryRecords, { metric, entity_kind: kind, from }))(), recorded_at: env.now.toISOString(), src: env.writer, metric, entity_kind: kind, from, into, ...capOf(env) }),
    "merge record",
  );
  const after = withRecords(env, [rec]);
  const end = after.canonicalEntity(metric, into, kind)?.name ?? into;
  const result: MergeResult = { metric, entity_kind: kind, from, into, end, moved: movedEvents(env, reg, after, metric, kind), events: eventsUnder(env, after, metric, kind, end) };
  return { records: [rec], message: `metrics: merge ${JSON.stringify(from)} into ${JSON.stringify(into)} (${metric})`, result };
}

function unmerge(env: WriteEnv, metric: string, fromText: string) {
  const reg = env.vault.registry;
  const def = metricOrThrow(reg, metric, "entity unmerge");
  const kind = kindOf(def, "unmerge");
  const decl = reg.entity(metric, kind, fromText);
  if (decl === undefined)
    throw new UsageError(`entity unmerge: ${JSON.stringify(fromText)} is not a declared ${kind} of ${metric}; closest: ${closestNames(reg, metric, fromText, kind)}. Nothing written.`, {
      code: "unknown-entity",
    });
  const m = reg.merges.find((x) => x.metric === metric && x.entity_kind === kind && fold(x.from) === fold(decl.name));
  if (m === undefined) throw new UsageError(`entity unmerge: ${quote(decl.name)} is not merged into another ${kind}. Nothing written.`, { code: "not-merged" });
  const rec = must(
    buildMergeRemoved({
      id: idsAfter(env.now, mergeRecordIds(env.vault.registryRecords, { metric, entity_kind: kind, from: decl.name }))(),
      recorded_at: env.now.toISOString(),
      src: env.writer,
      metric,
      entity_kind: kind,
      from: decl.name,
      into: m.into,
      ...capOf(env),
    }),
    "merge-removed record",
  );
  const after = withRecords(env, [rec]);
  return {
    records: [rec],
    message: `metrics: unmerge ${JSON.stringify(decl.name)} from ${JSON.stringify(m.into)} (${metric})`,
    result: { metric, entity_kind: kind, from: decl.name, into: m.into, moved: movedEvents(env, reg, after, metric, kind), events: eventsUnder(env, after, metric, kind, decl.name) },
  };
}

function rename(env: WriteEnv, metric: string, oldText: string, newText: string) {
  const reg = env.vault.registry;
  const def = metricOrThrow(reg, metric, "entity rename");
  const kind = kindOf(def, "rename");
  const old = entityOrThrow(reg, metric, kind, oldText, "entity rename", "entity");
  const name = canonicalEntityName(newText);
  if (!hasLetterOrDigit(name)) throw new UsageError(`entity rename: the new name ${JSON.stringify(newText)} has no letter or digit. Nothing written.`, { code: "bad-name" });
  if (fold(name) === fold(old.name)) throw new UsageError(`entity rename: ${quote(old.name)} already has that name. Nothing written.`, { code: "same-name" });
  const r = reg.resolveEntity(metric, name);
  const ownName = r.kind === "exact" && r.target.kind === kind && fold(r.target.name) === fold(old.name);
  if (!ownName && (r.kind === "exact" || (r.kind === "close" && r.ambiguous))) {
    const owner = r.kind === "exact" ? quote(r.target.name) : [r.best, ...r.others].map((c) => quote(c.target.name)).join(" and ");
    throw new UsageError(`entity rename: ${JSON.stringify(name)} already names ${owner}; merge into it with exo entity merge instead. Nothing written.`, { code: "name-taken" });
  }
  if (!ownName) {
    const p = proposeEntity(reg, { metric, entity_kind: kind, name, suggest: {}, ignoreLookAlikeOf: old.name });
    if (!p.ok) throw new UsageError(`entity rename: cannot declare ${JSON.stringify(name)}: ${p.problems.map((x) => x.message).join("; ")}. Nothing written.`, { code: p.problems[0]?.code ?? "bad-name" });
  }
  const cycle = mergeWouldCycle(reg, { metric, entity_kind: kind, from: old.name, into: name });
  if (cycle !== null) throw new UsageError(`entity rename: would close a cycle of merges (${cycle.map(quote).join(" -> ")}). Nothing written.`, { code: "merge-cycle" });
  const hasFacets = Object.keys(old.facets).length > 0;
  const ent = must(
    buildEntity({
      id: idAfter(env.newId, env.now, entityRecordIds(env.vault.registryRecords, { metric, entity_kind: kind, name })),
      recorded_at: env.now.toISOString(),
      src: env.writer,
      metric,
      entity_kind: kind,
      name,
      ...(old.description === null ? {} : { description: old.description }),
      ...(hasFacets ? { facets: old.facets } : { tags: old.tags }),
      aliases: [],
      ...replacesOf(env, { metric, entity_kind: kind, name }),
      ...capOf(env),
    }),
    "entity record",
  );
  const mergeRec = must(
    buildMerge({
      id: idsAfter(env.now, [...mergeRecordIds(env.vault.registryRecords, { metric, entity_kind: kind, from: old.name }), ent.id])(),
      recorded_at: env.now.toISOString(),
      src: env.writer,
      metric,
      entity_kind: kind,
      from: old.name,
      into: name,
      ...capOf(env),
    }),
    "merge record",
  );
  const after = withRecords(env, [ent, mergeRec]);
  return {
    records: [ent, mergeRec],
    message: `metrics: rename ${JSON.stringify(old.name)} to ${JSON.stringify(name)} (${metric})`,
    result: { metric, entity_kind: kind, from: old.name, to: name, events: eventsUnder(env, after, metric, kind, name) },
  };
}

/** `replaces` for a declaration of an entity name that already has declarations. */
function replacesOf(env: WriteEnv, e: { metric: string; entity_kind: string; name: string }): { replaces?: string } {
  const id = entityWinnerId(env.vault.registryRecords, e);
  return id === undefined ? {} : { replaces: id };
}

/** The winning declaration record of a live entity. */
function winnerRecord(env: WriteEnv, e: EntityDef): EntityRecord | undefined {
  let best: EntityRecord | undefined;
  for (const l of env.vault.registryRecords) {
    const r = l.record;
    if (r.kind === "entity" && r.metric === e.metric && r.entity_kind === e.kind && fold(r.name) === fold(e.name) && (best === undefined || r.id > best.id)) best = r;
  }
  return best;
}

function set(env: WriteEnv, metric: string, nameText: string, pairs: readonly string[]) {
  const reg = env.vault.registry;
  const def = metricOrThrow(reg, metric, "entity set");
  const kind = kindOf(def, "set");
  const e = entityOrThrow(reg, metric, kind, nameText, "entity set", "entity");
  if (pairs.length === 0) throw new UsageError(`entity set needs at least one description="..." or <facet>=<value>\n${USAGE}`);
  let description = e.description;
  const facets: Record<string, string> = { ...e.facets };
  const given: Record<string, string> = {};
  const seen = new Set<string>();
  for (const p of pairs) {
    const eq = p.indexOf("=");
    if (eq <= 0) throw new UsageError(`entity set: ${JSON.stringify(p)} is not key=value\n${USAGE}`);
    const key = p.slice(0, eq).trim();
    const value = p.slice(eq + 1).trim();
    if (seen.has(key)) throw new UsageError(`entity set: ${key} is given more than once`);
    seen.add(key);
    if (key === "description") description = value === "" ? null : value;
    else if (value === "") delete facets[key];
    else {
      facets[key] = value;
      given[key] = value;
    }
  }
  const problems = checkEntityFacets(def, given);
  for (const k of seen) if (k !== "description" && !(k in given) && !(def.facets ?? []).includes(k)) problems.push(...checkEntityFacets(def, { [k]: "x" }));
  if (problems.length > 0) throw new UsageError(`entity set: ${problems.map((p) => p.message).join("; ")}. Nothing written.`, { code: problems[0]!.code });
  const winner = winnerRecord(env, e);
  const sameFacets = JSON.stringify(Object.entries(facets).sort()) === JSON.stringify(Object.entries(e.facets).sort());
  if (description === e.description && sameFacets) throw new UsageError(`entity set: nothing to change; ${quote(e.name)} already has these values`, { code: "nothing-to-change" });
  const hasFacets = Object.keys(facets).length > 0;
  const rec = must(
    buildEntity({
      id: idAfter(env.newId, env.now, entityRecordIds(env.vault.registryRecords, { metric, entity_kind: kind, name: e.name })),
      recorded_at: env.now.toISOString(),
      src: env.writer,
      metric,
      entity_kind: kind,
      name: winner?.name ?? e.name,
      ...(description === null ? {} : { description }),
      ...(hasFacets ? { facets } : { tags: winner?.tags ?? [] }),
      aliases: winner?.aliases ?? [],
      ...(winner === undefined ? {} : { replaces: winner.id }),
      ...capOf(env),
    }),
    "entity record",
  );
  return {
    records: [rec],
    message: `metrics: redeclare ${JSON.stringify(e.name)} (${metric})`,
    result: { metric, entity_kind: kind, name: e.name, description, facets },
  };
}

// ---------------------------------------------------------------------------------------------

function facetText(f: Readonly<Record<string, string>>): string {
  return Object.entries(f)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub === undefined) throw new UsageError(`entity needs a subcommand (merge, unmerge, rename or set)\n${USAGE}`);
  if (sub === "--help" || sub === "-h") {
    ctx.print(USAGE);
    return 0;
  }
  if (!["merge", "unmerge", "rename", "set"].includes(sub)) throw new UsageError(`entity: unknown subcommand ${JSON.stringify(sub)}\n${USAGE}`);
  const args = parseRegistryArgs(rest, USAGE, `entity ${sub}`);
  if (args.help) {
    ctx.print(USAGE);
    return 0;
  }
  const p = args.positional;
  const need = (n: number, what: string) => {
    if (sub === "set" ? p.length < n : p.length !== n) throw new UsageError(`entity ${sub} takes ${what}\n${USAGE}`);
  };

  if (sub === "merge") {
    need(3, `<metric> "<from>" "<into>"`);
    const out = await runRegistryWrite(ctx, args, (env) => merge(env, p[0]!, p[1]!, p[2]!));
    warnIfNotCommitted(ctx, out.sync);
    const r = out.result;
    if (ctx.json) ctx.printJson({ status: r.unchanged ? "unchanged" : "merged", ...r, capture: out.capture, sync: syncJson(out.sync) });
    else if (r.unchanged) ctx.print(`Nothing written: ${quote(r.from)} is already merged into ${quote(r.into)}.`);
    else
      ctx.print(
        [
          `Merged ${quote(r.from)} into ${quote(r.into)} (${r.metric} ${r.entity_kind}): ${r.moved} ${r.moved === 1 ? "event" : "events"} moved; ${r.events} ${r.events === 1 ? "event" : "events"} now show under ${quote(r.end)}.`,
          renderSyncLine(out.sync),
        ].join("\n"),
      );
    return 0;
  }
  if (sub === "unmerge") {
    need(2, `<metric> "<from>"`);
    const out = await runRegistryWrite(ctx, args, (env) => unmerge(env, p[0]!, p[1]!));
    warnIfNotCommitted(ctx, out.sync);
    const r = out.result;
    if (ctx.json) ctx.printJson({ status: "unmerged", ...r, capture: out.capture, sync: syncJson(out.sync) });
    else
      ctx.print(
        [`Unmerged ${quote(r.from)} from ${quote(r.into)} (${r.metric} ${r.entity_kind}): ${r.events} ${r.events === 1 ? "event shows" : "events show"} under ${quote(r.from)} again.`, renderSyncLine(out.sync)].join(
          "\n",
        ),
      );
    return 0;
  }
  if (sub === "rename") {
    need(3, `<metric> "<old>" "<new>"`);
    const out = await runRegistryWrite(ctx, args, (env) => rename(env, p[0]!, p[1]!, p[2]!));
    warnIfNotCommitted(ctx, out.sync);
    const r = out.result;
    if (ctx.json) ctx.printJson({ status: "renamed", ...r, capture: out.capture, sync: syncJson(out.sync) });
    else
      ctx.print(
        [`Renamed ${quote(r.from)} to ${quote(r.to)} (${r.metric} ${r.entity_kind}): both names resolve to ${quote(r.to)}; ${r.events} ${r.events === 1 ? "event shows" : "events show"} under it.`, renderSyncLine(out.sync)].join(
          "\n",
        ),
      );
    return 0;
  }
  need(3, `<metric> "<name>" [description="..."] [<facet>=<value>...]`);
  const out = await runRegistryWrite(ctx, args, (env) => set(env, p[0]!, p[1]!, p.slice(2)));
  warnIfNotCommitted(ctx, out.sync);
  const r = out.result;
  if (ctx.json) ctx.printJson({ status: "set", ...r, capture: out.capture, sync: syncJson(out.sync) });
  else
    ctx.print(
      [`Redeclared ${quote(r.name)} (${r.metric} ${r.entity_kind}): ${r.description === null ? "no description" : `description ${quote(r.description)}`}; facets ${facetText(r.facets) || "none"}.`, renderSyncLine(out.sync)].join(
        "\n",
      ),
    );
  return 0;
}
