// `exo confirm <proposal-id> [--no-sync]`: applies a batch parked by `exo log`.
//
// The only command that creates metrics and entities. Inside one locked section it reads the
// pending file, reloads the vault, turns the stored decisions into registry records and notes
// (in memory), rebuilds the registry with them and re-plans the stored batch. The re-plan must be
// fully resolved; then the notes, the registry records and the capture + events are written by
// ONE applyWrite (one commit). The pending file is removed only after that write succeeded.

import { existsSync } from "node:fs";
import {
  buildRegistry,
  fold,
  localDate,
  metricNotePath,
  proposeEntity,
  proposeMetric,
  renderMetricNote,
  validateAlias,
  validateCreated,
  validateEntity,
  type Located,
  type RegistryRecord,
  type Result,
} from "@exoglia/core";
import { countsPerMetric, planBatch, type Decision } from "../batch.ts";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { absPath, registryFilePath } from "../files.ts";
import { withLock } from "../lock.ts";
import { readPending, removePending } from "../pending.ts";
import { loadVault } from "../store.ts";
import { renderSyncLine, type SyncResult } from "../sync.ts";
import { renderApplied, renderDuplicate, renderLoggedSummary } from "../summary.ts";
import { applyWrite, newIds } from "../write.ts";
import { eventJson, metricLookup, syncJson } from "./log.ts";

const USAGE = "Usage: exo confirm <proposal-id> [--no-sync]";

function parseArgs(argv: string[]): { id?: string; noSync: boolean; help: boolean } {
  const o: { id?: string; noSync: boolean; help: boolean } = { noSync: false, help: false };
  for (const a of argv) {
    if (a === "--no-sync") o.noSync = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a.startsWith("-")) throw new UsageError(`exo confirm: unknown option ${JSON.stringify(a)}\n${USAGE}`);
    else if (o.id !== undefined) throw new UsageError(`exo confirm takes one proposal id\n${USAGE}`);
    else o.id = a;
  }
  return o;
}

function must<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`exo confirm built an invalid ${what}: ${r.problems.map((p) => p.message).join("; ")}`);
  return r.value;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    ctx.print(USAGE);
    return 0;
  }
  if (args.id === undefined) throw new UsageError(`exo confirm needs the proposal id printed by exo log\n${USAGE}`);
  const proposal = args.id;
  const writer = await ctx.writerId();

  type Out =
    | { kind: "duplicate"; count: number; dedupe: string | undefined }
    | { kind: "logged"; sync: SyncResult; applied: Decision[]; plan: ReturnType<typeof planBatch> };

  const out = await withLock(ctx, async (): Promise<Out> => {
    const now = ctx.now();
    const p = readPending(ctx.gitDir, proposal, now); // UsageError: malformed, unknown, expired
    const vault = loadVault(ctx.root);
    const newId = newIds(ctx);
    const captureId = newId();
    const recordedAt = now.toISOString();
    const stale: string[] = [];

    // 1. New metric notes (and their creation records).
    const notes: { path: string; text: string }[] = [];
    const records: RegistryRecord[] = [];
    const applied: Decision[] = [];
    for (const d of p.decisions) {
      if (d.kind !== "create_metric") continue;
      const again = proposeMetric(vault.registry, d.input);
      if (!again.ok) {
        stale.push(`metric ${d.metric} can no longer be created: ${again.problems.map((x) => x.message).join("; ")}`);
        continue;
      }
      if (JSON.stringify(again.value) !== JSON.stringify(d.def)) {
        stale.push(`the proposed declaration of ${d.metric} no longer matches what the registry would propose`);
        continue;
      }
      const path = metricNotePath(d.metric);
      if (existsSync(absPath(ctx, path))) {
        stale.push(`${path} already exists`);
        continue;
      }
      notes.push({ path, text: renderMetricNote(d.def, localDate(recordedAt, p.tz)) });
      records.push(
        must(validateCreated({ kind: "created", id: newId(), recorded_at: recordedAt, src: writer, what: "metric", metric: d.metric, proposal, capture: captureId }), "created record"),
      );
      applied.push(d);
    }
    const withNotes = notes.length === 0 ? vault.registry : buildRegistry({ notes: [...vault.files.notes, ...notes], records: vault.registryRecords });

    // 2. New entities and learned aliases.
    for (const d of p.decisions) {
      if (d.kind === "create_entity") {
        const again = proposeEntity(withNotes, { metric: d.metric, entity_kind: d.entity_kind, name: d.from, suggest: { tags: d.tags, aliases: d.aliases } });
        if (!again.ok || again.value.name !== d.name) {
          stale.push(
            `${d.entity_kind} "${d.name}" under ${d.metric} can no longer be created${again.ok ? "" : `: ${again.problems.map((x) => x.message).join("; ")}`}`,
          );
          continue;
        }
        records.push(
          must(
            validateEntity({ kind: "entity", id: newId(), recorded_at: recordedAt, src: writer, metric: d.metric, entity_kind: d.entity_kind, name: d.name, tags: d.tags, aliases: d.aliases, capture: captureId }),
            "entity record",
          ),
        );
        records.push(
          must(
            validateCreated({ kind: "created", id: newId(), recorded_at: recordedAt, src: writer, what: "entity", metric: d.metric, entity_kind: d.entity_kind, name: d.name, proposal, capture: captureId }),
            "created record",
          ),
        );
        applied.push(d);
      } else if (d.kind === "alias") {
        if (d.entity_kind !== undefined && d.name !== undefined) {
          if (!withNotes.entity(d.metric, d.entity_kind, d.name)) {
            stale.push(`${d.entity_kind} "${d.name}" of ${d.metric} no longer exists`);
            continue;
          }
          const r = withNotes.resolveEntity(d.metric, d.alias, d.entity_kind);
          if (r.kind === "exact") {
            if (fold(r.target.name) !== fold(d.name)) stale.push(`"${d.alias}" now names "${r.target.name}", not "${d.name}"`);
            continue; // already known: nothing to learn
          }
        } else {
          if (!withNotes.metric(d.metric)) {
            stale.push(`metric ${d.metric} no longer exists`);
            continue;
          }
          const r = withNotes.resolveMetric(d.alias);
          if (r.kind === "exact") {
            if (r.target.metric !== d.metric) stale.push(`"${d.alias}" now names ${r.target.metric}, not ${d.metric}`);
            continue;
          }
        }
        const rec: Record<string, unknown> = { kind: "alias", id: newId(), recorded_at: recordedAt, src: writer, alias: d.alias, metric: d.metric };
        if (d.entity_kind !== undefined && d.name !== undefined) {
          rec.entity_kind = d.entity_kind;
          rec.name = d.name;
        }
        rec.capture = captureId;
        records.push(must(validateAlias(rec), "alias record"));
        applied.push(d);
      }
    }

    // 3. Rebuild the registry with everything and re-plan the stored batch against it.
    const regFile = registryFilePath(writer);
    const located: Located<RegistryRecord>[] = records.map((record, i) => ({ record, file: regFile, line: 1_000_000 + i }));
    const allRecords = [...vault.registryRecords, ...located];
    const allNotes = [...vault.files.notes, ...notes];
    const registry = buildRegistry({ notes: allNotes, records: allRecords });
    const plan = planBatch({
      batch: p.batch,
      vault: { log: vault.log, registry, registryRecords: allRecords, files: { notes: allNotes } },
      writer,
      defaultTz: p.tz,
      now,
      eventNow: new Date(p.event_now),
      newId,
      captureId,
    });

    if (plan.outcome === "duplicate") {
      removePending(ctx.gitDir, proposal);
      return { kind: "duplicate", count: plan.skipped.length, dedupe: p.batch.dedupe };
    }
    if (plan.outcome === "error") stale.push(...plan.errors.map((e) => e.message));
    if (plan.outcome === "pending") stale.push(...plan.decisions.map((d) => `still unresolved: ${d.kind} for events ${d.events.join(", ")}`));
    if (stale.length > 0 || plan.outcome !== "logged" || plan.capture === null)
      throw new UsageError(
        `proposal ${proposal} can no longer be applied because the registry changed since it was made:\n- ${stale.join("\n- ")}\nNothing written. Resend the batch with exo log.`,
        { code: "stale-proposal" },
      );

    const res = await applyWrite(ctx, {
      writer,
      notes,
      registryRecords: records,
      logRecords: [plan.capture, ...plan.records],
      message: `metrics: confirm ${proposal}, log ${countsPerMetric(plan.records)} (capture ${plan.capture.id})`,
      noSync: args.noSync,
    });
    removePending(ctx.gitDir, proposal);
    return { kind: "logged", sync: res.sync, applied, plan };
  });

  if (out.kind === "duplicate") {
    const message = renderDuplicate(out.count, out.dedupe);
    if (ctx.json) ctx.printJson({ status: "duplicate", message });
    else ctx.print(message);
    return 0;
  }

  const plan = out.plan;
  const capture = plan.capture?.id ?? "";
  const summary = renderLoggedSummary({
    capture,
    events: plan.records,
    metricOf: metricLookup(plan),
    skipped: plan.skipped.length,
    extra: out.applied.map(renderApplied),
    syncLine: renderSyncLine(out.sync),
  });
  if (ctx.json)
    ctx.printJson({
      status: "logged",
      proposal,
      capture,
      events: plan.records.map((e) => eventJson(e, e.id)),
      skipped_duplicates: plan.skipped.length,
      applied: out.applied.map(renderApplied),
      summary,
      sync: syncJson(out.sync),
    });
  else ctx.print(summary);
  return 0;
}
