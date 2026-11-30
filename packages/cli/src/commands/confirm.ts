// `exo confirm <proposal-id> [--no-sync]`: applies a batch parked by `exo log`.
//
// The only command that creates metrics (entities and aliases are taught by the hints of exo log
// itself). Inside one locked section it reads the pending file, reloads the vault, turns the
// stored metric proposals into notes and `created` records (in memory), rebuilds the registry
// with the notes and re-plans the stored batch: entity names under a new metric become entities
// of it, and the batch's hints are applied as exo log applies them. The re-plan must be fully
// resolved; then the notes, the registry records and the capture + events are written by ONE
// applyWrite (one commit).
//
// Resumable and idempotent, keyed by the proposal: the capture id is fixed in the pending file
// (minted by `exo log`), and each attempt first looks at what an earlier, interrupted attempt
// left on disk and does only what is missing. A capture with that id in the log means the
// events went in: nothing is appended, the leftovers are committed. A note at the metric's path
// that parses to the proposed definition counts as written (a different one makes the proposal
// stale). A `created` record with this proposal id is not appended again; an entity or alias an
// earlier attempt wrote already resolves, so the re-plan does not teach it again. Everything left uncommitted goes into
// this attempt's single commit. Before its first write the proposal is marked in progress
// (`applying` in the pending file, written durably); only then may an `exo log` of the same
// request complete it, by running this same routine (applyProposal). Once everything is on disk
// and committed the pending file is replaced by a "done" record kept until the proposal's
// original expiry, so a repeated confirm (a redelivered "yes") answers "Already logged … (capture
// <id>)" with exit 0 instead of "unknown".
//
// Events already in the log are not an error: when every event of the batch is there (under this
// capture, or under another one: the batch was resent with exo log, or arrived from the other
// clone), confirm commits whatever is still uncommitted, closes the proposal and reports the
// batch as already logged (exit 0), as a redelivered exo log does.
//
// Records whose effect depends on sorting after existing ones get ids minted after them (see
// learnedRecords in batch.ts), so a clone whose clock is behind still decides.

import { existsSync, readFileSync } from "node:fs";
import {
  aliasRecordIds,
  buildRegistry,
  entityRecordIds,
  fold,
  isUlid,
  localDate,
  metricNotePath,
  parseMetricNote,
  proposeEntity,
  proposeMetric,
  renderNewMetricNote,
  validateAlias,
  validateAliasRemoved,
  validateCreated,
  validateEntity,
  type CreatedRecord,
  type EventRecord,
  type LearnedAlias,
  type Located,
  type MetricDef,
  type RegistryRecord,
  type Result,
} from "@exoglia/core";
import { countsPerMetric, planBatch, type Decision, type Forgotten, type Learned } from "../batch.ts";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { absPath, registryFilePath } from "../files.ts";
import { withLock } from "../lock.ts";
import { isDone, markDone, readProposal, removePending, writePending, type PendingBatch } from "../pending.ts";
import { loadVault } from "../store.ts";
import { renderSyncLine, type SyncResult } from "../sync.ts";
import { renderApplied, renderDuplicate, renderLearned, renderLoggedSummary } from "../summary.ts";
import { applyWrite, assertWritableRepo, newIds, warnIfNotCommitted } from "../write.ts";
import { eventJson, learnedJson, metricLookup, syncJson } from "./log.ts";

const USAGE = "Usage: exo confirm <proposal-id> [--no-sync]";

function parseArgs(argv: string[]): { id?: string; noSync: boolean; help: boolean } {
  const o: { id?: string; noSync: boolean; help: boolean } = { noSync: false, help: false };
  for (const a of argv) {
    if (a === "--no-sync") o.noSync = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a.startsWith("-")) throw new UsageError(`confirm: unknown option ${JSON.stringify(a)}\n${USAGE}`);
    else if (o.id !== undefined) throw new UsageError(`confirm takes one proposal id\n${USAGE}`);
    else o.id = a;
  }
  return o;
}

function must<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`exo confirm built an invalid ${what}: ${r.problems.map((p) => p.message).join("; ")}`);
  return r.value;
}

/** Same metric definition, key order aside. */
function sameDef(a: MetricDef, b: MetricDef): boolean {
  const canon = (d: MetricDef) => JSON.stringify(Object.keys(d).sort().map((k) => [k, (d as Record<string, unknown>)[k]]));
  return canon(a) === canon(b);
}

export type ConfirmOut =
  | { kind: "duplicate"; count: number; dedupe: string | undefined; sync: SyncResult | null; capture?: string }
  | {
      kind: "logged";
      sync: SyncResult;
      applied: Decision[];
      learned: Learned[];
      forgotten: Forgotten[];
      capture: string;
      events: EventRecord[];
      skipped: number;
      metricOf: (m: string) => MetricDef | undefined;
    };

/**
 * Applies a parked proposal: the routine of `exo confirm`, also run by `exo log` to complete a
 * proposal that is in progress. Call it inside withLock, after assertWritableRepo. Resumable (see
 * the module comment); marks the proposal in progress before its first write and done once
 * everything is committed. Throws UsageError `stale-proposal` when it can no longer be applied.
 */
export async function applyProposal(ctx: Context, p: PendingBatch, writer: string, noSync: boolean): Promise<ConfirmOut> {
  const proposal = p.proposal;
  const now = ctx.now();
  const newId = newIds(ctx);
  if (p.capture === undefined || !isUlid(p.capture)) {
    // A pending file from an older version: fix the capture id now, before anything is written,
    // so every attempt of this proposal uses the same one.
    p.capture = newId();
    writePending(ctx.gitDir, p);
  }
  const captureId = p.capture;
  const vault = loadVault(ctx.root);
  const recordedAt = now.toISOString();
  const stale: string[] = [];

  // What an earlier, interrupted attempt of this proposal already put on disk. The write order
  // is notes, registry, events (each registry and event append is one write), so a capture
  // in the log means everything was written and only the commit can be missing.
  const regFile = registryFilePath(writer);
  // `created` records of this proposal, or of an earlier proposal for the same message whose
  // capture id this one inherited (exo log).
  const createdHere = vault.registryRecords.filter(
    (l) => l.record.kind === "created" && (l.record.proposal === proposal || l.record.capture === captureId),
  );
  const ofCapture = vault.registryRecords.filter((l) => l.record.kind !== "created" && l.record.capture === captureId);
  const commitPaths = new Set<string>([...createdHere, ...ofCapture].map((l) => l.file));
  const createdFor = (metric: string) =>
    createdHere.some((l) => {
      const r = l.record as CreatedRecord;
      return r.what === "metric" && r.metric === metric;
    });
  // Only a new metric is confirmed. A file parked by an older version may also hold questions
  // about entities and aliases; the re-plan below returns those names as unresolved, which makes
  // the proposal stale (the batch is sent again and resolved with hints).
  const metricDecisions = p.decisions.filter((d) => d.kind === "create_metric");
  /** What this capture's registry records taught (for the summary of a resumed attempt). */
  const learnedOf = (): Learned[] =>
    ofCapture.flatMap((l): Learned[] => {
      const r = l.record;
      if (r.kind === "alias")
        return [{ kind: "alias", events: [], alias: r.alias, metric: r.metric, ...(r.entity_kind !== undefined && r.name !== undefined ? { entity_kind: r.entity_kind, name: r.name } : {}) }];
      if (r.kind === "entity")
        return [
          {
            kind: "entity",
            events: [],
            metric: r.metric,
            entity_kind: r.entity_kind,
            name: r.name,
            from: r.name,
            aliases: [...r.aliases],
            tags: [...r.tags],
            ...(r.description === undefined ? {} : { description: r.description }),
            ...(r.facets === undefined ? {} : { facets: r.facets }),
          },
        ];
      return [];
    });
  const forgottenOf = (): Forgotten[] =>
    ofCapture.flatMap((l): Forgotten[] => {
      const r = l.record;
      return r.kind === "alias-removed" ? [{ alias: r.alias, metric: r.metric, ...(r.entity_kind !== undefined && r.name !== undefined ? { entity_kind: r.entity_kind, name: r.name } : {}) }] : [];
    });

  const captureLoc = vault.eventRecords.find((l) => l.record.kind === "capture" && l.record.id === captureId);
  if (captureLoc !== undefined) {
    commitPaths.add(captureLoc.file);
    const events: EventRecord[] = [];
    for (const l of vault.eventRecords) {
      if (l.record.kind === "event" && l.record.capture === captureId) {
        events.push(l.record);
        commitPaths.add(l.file);
      }
    }
    const applied: Decision[] = [];
    for (const d of metricDecisions) {
      if (existsSync(absPath(ctx, metricNotePath(d.metric)))) commitPaths.add(metricNotePath(d.metric));
      if (createdFor(d.metric)) applied.push(d);
    }
    const res = await applyWrite(ctx, {
      writer,
      notes: [],
      registryRecords: [],
      logRecords: [],
      commitPaths: [...commitPaths],
      message: `metrics: confirm ${proposal}, log ${countsPerMetric(events)} (capture ${captureId})`,
      noSync: noSync,
    });
    if (res.sync.committed || res.sync.reason === "nothing-to-commit") markDone(ctx.gitDir, p, captureId, events.length, now);
    return { kind: "logged", sync: res.sync, applied, learned: learnedOf(), forgotten: forgottenOf(), capture: captureId, events, skipped: 0, metricOf: (m) => vault.registry.metric(m) };
  }

  // 1. New metric notes (and their creation records).
  const notes: { path: string; text: string }[] = [];
  const records: RegistryRecord[] = [];
  const applied: Decision[] = [];
  for (const d of metricDecisions) {
    const path = metricNotePath(d.metric);
    const abs = absPath(ctx, path);
    if (existsSync(abs)) {
      // Written by an earlier attempt (or by hand) with exactly this definition: keep it.
      const parsed = parseMetricNote(path, readFileSync(abs, "utf8"));
      if (parsed.kind !== "metric" || !sameDef(parsed.def, d.def)) {
        stale.push(`${path} already exists`);
        continue;
      }
      commitPaths.add(path);
    } else {
      const again = proposeMetric(vault.registry, d.input);
      if (!again.ok) {
        stale.push(`metric ${d.metric} can no longer be created: ${again.problems.map((x) => x.message).join("; ")}`);
        continue;
      }
      if (JSON.stringify(again.value) !== JSON.stringify(d.def)) {
        stale.push(`the proposed declaration of ${d.metric} no longer matches what the registry would propose`);
        continue;
      }
      notes.push({ path, text: renderNewMetricNote(d.def, localDate(recordedAt, p.tz)) });
    }
    if (!createdFor(d.metric)) {
      records.push(
        must(validateCreated({ kind: "created", id: newId(), recorded_at: recordedAt, src: writer, what: "metric", metric: d.metric, proposal, capture: captureId }), "created record"),
      );
    }
    applied.push(d);
  }

  // 2. Re-plan the stored batch against the registry with the new notes. Entities named under
  // a new metric are created with it; the batch's hints are applied as in exo log.
  const allNotes = [...vault.files.notes, ...notes];
  const registry = notes.length === 0 ? vault.registry : buildRegistry({ notes: allNotes, records: vault.registryRecords });
  const plan = planBatch({
    batch: p.batch,
    vault: { log: vault.log, registry, registryRecords: vault.registryRecords, files: { notes: allNotes } },
    writer,
    defaultTz: p.tz,
    now,
    eventNow: new Date(p.event_now),
    newId,
    captureId,
    newMetrics: new Set(metricDecisions.map((d) => d.metric)),
    proposal,
  });

  if (plan.outcome === "duplicate") {
    // Every event is already in the log (under another capture). Not an error: commit what an
    // earlier attempt left uncommitted and finish the proposal.
    const res = await applyWrite(ctx, {
      writer,
      notes: [],
      registryRecords: [],
      logRecords: [],
      commitPaths: [...commitPaths],
      message: `metrics: confirm ${proposal}, already logged`,
      noSync: noSync,
    });
    // The capture the events are logged under (found through their dedupe keys).
    const keys = new Set(plan.skipped.map((n) => `${p.batch.dedupe}:${n}`));
    const other = vault.eventRecords.find((l) => l.record.kind === "event" && l.record.dedupe_key !== undefined && keys.has(l.record.dedupe_key));
    const otherCapture = other !== undefined && other.record.kind === "event" ? other.record.capture : undefined;
    if (res.sync.committed || res.sync.reason === "nothing-to-commit") {
      if (otherCapture !== undefined) markDone(ctx.gitDir, p, otherCapture, plan.skipped.length, now);
      else removePending(ctx.gitDir, proposal);
    }
    return { kind: "duplicate", count: plan.skipped.length, dedupe: p.batch.dedupe, sync: res.sync, ...(otherCapture === undefined ? {} : { capture: otherCapture }) };
  }
  if (plan.outcome === "error") stale.push(...plan.errors.map((e) => e.message));
  if (plan.outcome === "pending") stale.push(...plan.decisions.map((d) => `still unresolved: ${d.kind} for events ${d.events.join(", ")}`));
  if (plan.outcome === "unresolved") stale.push(...plan.unresolved.map((u) => `${u.kind} name ${JSON.stringify(u.name)} (events ${u.events.join(", ")}) does not resolve`));
  if (stale.length > 0 || plan.outcome !== "logged" || plan.capture === null)
    throw new UsageError(
      `proposal ${proposal} can no longer be applied because the registry changed since it was made:\n- ${stale.join("\n- ")}\nNothing written. Resend the batch with exo log.`,
      { code: "stale-proposal" },
    );

  // From here on the proposal is being applied: say so durably before the first write, so an
  // `exo log` of the same request completes it (instead of logging it a second time).
  if (p.applying === undefined) {
    p.applying = now.toISOString();
    writePending(ctx.gitDir, p);
  }
  const res = await applyWrite(ctx, {
    writer,
    notes,
    registryRecords: [...records, ...plan.registryRecords],
    logRecords: [plan.capture, ...plan.records],
    commitPaths: [...commitPaths],
    message: `metrics: confirm ${proposal}, log ${countsPerMetric(plan.records)} (capture ${plan.capture.id})`,
    noSync: noSync,
  });
  // Removed only once everything is on disk AND committed; after a rejected commit the next
  // confirm finds the capture and commits what is there.
  if (res.sync.committed || res.sync.reason === "nothing-to-commit") markDone(ctx.gitDir, p, plan.capture.id, plan.records.length, now);
  return {
    kind: "logged",
    sync: res.sync,
    applied,
    // An interrupted attempt that already appended the registry records taught them: report those.
    learned: ofCapture.length > 0 ? learnedOf() : plan.learned,
    forgotten: ofCapture.length > 0 ? forgottenOf() : plan.forgotten,
    capture: plan.capture.id,
    events: plan.records,
    skipped: plan.skipped.length,
    metricOf: metricLookup(plan),
  };
}

/** Prints the result of applyProposal the way `exo confirm` does. */
export function printConfirmOut(ctx: Context, out: ConfirmOut, proposal: string): number {
  if (out.kind === "duplicate") {
    if (out.sync !== null) warnIfNotCommitted(ctx, out.sync);
    const message = renderDuplicate(out.count, out.dedupe, out.capture);
    if (ctx.json) ctx.printJson({ status: "duplicate", message, ...(out.capture === undefined ? {} : { capture: out.capture }) });
    else ctx.print(message);
    return 0;
  }

  warnIfNotCommitted(ctx, out.sync);
  const capture = out.capture;
  const summary = renderLoggedSummary({
    capture,
    events: out.events,
    metricOf: out.metricOf,
    skipped: out.skipped,
    extra: [...out.applied.map(renderApplied), ...renderLearned(out.learned, out.forgotten)],
    syncLine: renderSyncLine(out.sync),
  });
  if (ctx.json)
    ctx.printJson({
      status: "logged",
      proposal,
      capture,
      events: out.events.map((e) => eventJson(e, e.id)),
      skipped_duplicates: out.skipped,
      applied: out.applied.map(renderApplied),
      ...learnedJson(out.learned, out.forgotten),
      summary,
      sync: syncJson(out.sync),
    });
  else ctx.print(summary);
  return 0;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    ctx.print(USAGE);
    return 0;
  }
  if (args.id === undefined) throw new UsageError(`confirm needs the proposal id printed by exo log\n${USAGE}`);
  const proposal = args.id;
  const writer = await ctx.writerId();

  const out = await withLock(ctx, async (): Promise<ConfirmOut> => {
    await assertWritableRepo(ctx); // refuse before reading or writing anything
    const p = readProposal(ctx.gitDir, proposal, ctx.now()); // UsageError: malformed, unknown, expired
    // Completed earlier (a redelivered "yes"): say so, as a duplicate exo log does.
    if (isDone(p)) return { kind: "duplicate", count: p.events, dedupe: p.dedupe ?? undefined, sync: null, capture: p.capture };
    return applyProposal(ctx, p, writer, args.noSync);
  });
  return printConfirmOut(ctx, out, proposal);
}
