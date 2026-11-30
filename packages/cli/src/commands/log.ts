// `exo log [--dry-run] [--no-sync]`: the one way data enters the log.
//
// Reads one JSON batch on stdin, validates its shape, then inside ONE locked section loads the
// vault, plans the batch (resolution, hints, units, ranges, sessions, dedupe) and either writes
// the capture, every event and the registry records its hints teach (aliases, new entities) with
// one applyWrite and commits (`logged`), parks it for `exo confirm` because it needs a new metric
// (`pending`), or writes nothing (`unresolved`, `dry_run`, `duplicate`, `error`).
// `exo log` never writes a metric note; only `exo confirm` creates a metric.
//
// Parked proposals of the same request (same `dedupe`; without one, identical content):
// - in progress (an `exo confirm` started applying it and was interrupted): logging the batch
//   completes that proposal by running the routine of `exo confirm` itself (applyProposal), with
//   its fixed capture id and original time; it then is done. Whichever command the caller
//   retries with, every crash point converges the same way.
// - only parked (a question nobody answered): with the same `dedupe` (a redelivered message) the
//   existing proposal is returned when it still asks the same; without a `dedupe` an identical
//   batch is a NEW request (the same sentence dictated again): it gets a fresh proposal, or, when
//   its names now resolve, is logged at the current time under a new capture; the old proposal
//   is removed. A proposal superseded by a logged batch with the same `dedupe` is marked done.
// Every commit also takes along what earlier writes left uncommitted (write.ts).

import type { EventRecord } from "@exoglia/core";
import {
  countsPerMetric,
  parseBatchJson,
  planBatch,
  type Batch,
  type BatchError,
  type BatchPlan,
  type Decision,
  type Forgotten,
  type Learned,
  type PlannedEvent,
  type Unresolved,
} from "../batch.ts";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { withLock } from "../lock.ts";
import { findMatching, markDone, PENDING_TTL_MS, PENDING_VERSION, removePending, writePending, type PendingBatch } from "../pending.ts";
import { applyProposal, printConfirmOut, type ConfirmOut } from "./confirm.ts";
import { loadVault, type Vault } from "../store.ts";
import { renderSyncLine, type SyncResult } from "../sync.ts";
import { renderDecision, renderDuplicate, renderErrors, renderLearned, renderLoggedSummary, renderPendingMessage, renderUnresolvedMessage } from "../summary.ts";
import { applyWrite, assertWritableRepo, newIds, warnIfNotCommitted } from "../write.ts";

const USAGE = `Usage: exo log [--dry-run] [--no-sync] < batch.json

Reads one JSON batch on stdin: {"text": "...", "dedupe"?: "...", "tz"?: "...", "events": [...]}.
See the README section "exo log" for the batch format and outcomes.`;

/** Reads all of stdin and decodes it as strict UTF-8; null when the bytes are not valid UTF-8. */
async function readStdin(): Promise<string | null> {
  const bytes = await Bun.stdin.bytes();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Shared output (also used by `exo confirm`)

export function eventJson(e: EventRecord | PlannedEvent, id: string | null): Record<string, unknown> {
  const o: Record<string, unknown> = { id, metric: e.metric, date: e.date, ts: e.ts };
  if (e.value !== undefined) o.value = e.value;
  o.attrs = e.attrs;
  return o;
}

export function syncJson(s: SyncResult): { pushed: boolean; reason: string | null; detail: string } {
  return { pushed: s.pushed, reason: s.reason, detail: s.detail };
}

export function decisionJson(d: Decision): Record<string, unknown> {
  return { ...d, question: renderDecision(d) };
}

/** `learned` (aliases), `created` (entities) and `forgotten` (withdrawn aliases) of a logged batch. */
export function learnedJson(learned: readonly Learned[], forgotten: readonly Forgotten[]): { learned: unknown[]; created: unknown[]; forgotten: unknown[] } {
  const out = { learned: [] as unknown[], created: [] as unknown[], forgotten: forgotten.map((f) => ({ ...f })) };
  for (const l of learned) {
    if (l.kind === "alias")
      out.learned.push({ alias: l.alias, metric: l.metric, ...(l.entity_kind === undefined ? {} : { entity_kind: l.entity_kind, name: l.name }), events: l.events });
    else
      out.created.push({ metric: l.metric, entity_kind: l.entity_kind, name: l.name, description: l.description ?? null, facets: l.facets ?? {}, aliases: l.aliases, events: l.events });
  }
  return out;
}

/** The JSON form of an `unresolved` answer. */
export function unresolvedJson(u: Unresolved): Record<string, unknown> {
  return { ...u };
}

/** Prints every problem; exit 1. */
export function reportErrors(ctx: Context, errors: readonly BatchError[]): number {
  if (ctx.json) ctx.printJson({ status: "error", errors });
  else ctx.warn(renderErrors(errors));
  return 1;
}

/** Batch-level problems first, then by event number (stable within an event). */
export function sortErrors(errors: readonly BatchError[]): BatchError[] {
  return errors
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.event ?? 0) - (b.e.event ?? 0) || a.i - b.i)
    .map((x) => x.e);
}

export function metricLookup(plan: BatchPlan) {
  return (m: string) => plan.defs.get(m);
}

// ---------------------------------------------------------------------------------------------

function parseArgs(argv: string[]): { dryRun: boolean; noSync: boolean; help: boolean } {
  const o = { dryRun: false, noSync: false, help: false };
  for (const a of argv) {
    if (a === "--dry-run") o.dryRun = true;
    else if (a === "--no-sync") o.noSync = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new UsageError(`log: unknown argument ${JSON.stringify(a)}\n${USAGE}`);
  }
  return o;
}

/** Among in-progress proposals: the one whose capture already has records in the vault, else the newest. */
function chooseInProgress(parked: readonly PendingBatch[], vault: Vault): PendingBatch | undefined {
  const inProgress = parked.filter((p) => p.applying !== undefined);
  const used = new Set<string>();
  for (const l of vault.registryRecords) if (l.record.capture !== undefined) used.add(l.record.capture);
  for (const l of vault.eventRecords) if (l.record.kind === "capture") used.add(l.record.id);
  return inProgress.find((p) => p.capture !== undefined && used.has(p.capture)) ?? inProgress[inProgress.length - 1];
}

/**
 * Parks the batch. A message redelivered with the same `dedupe` gets back its live proposal
 * when that still asks exactly the same; any other matching proposal is void and removed (with
 * the same `dedupe`: the message was resent with corrections or the vault moved on; without one:
 * the same sentence dictated again is a new request).
 */
function park(ctx: Context, writer: string, batch: Batch, plan: BatchPlan, now: Date, newId: () => string, parked: readonly PendingBatch[]): PendingBatch {
  if (batch.dedupe !== undefined) {
    const batchJson = JSON.stringify(batch);
    const decisionsJson = JSON.stringify(plan.decisions);
    for (const old of parked) {
      if (old.writer === writer && JSON.stringify(old.batch) === batchJson && JSON.stringify(old.decisions) === decisionsJson) return old;
    }
  }
  for (const old of parked) removePending(ctx.gitDir, old.proposal);
  const p: PendingBatch = {
    version: PENDING_VERSION,
    proposal: newId(),
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + PENDING_TTL_MS).toISOString(),
    writer,
    tz: plan.tz,
    event_now: now.toISOString(),
    dedupe: batch.dedupe ?? null,
    batch,
    decisions: plan.decisions,
    capture: newId(),
  };
  writePending(ctx.gitDir, p);
  return p;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    ctx.print(USAGE);
    return 0;
  }
  // The writer id comes first: a clone without one is refused before anything else (exit 2).
  const writer = await ctx.writerId();

  const input = await readStdin();
  if (input === null) {
    return reportErrors(ctx, [
      { event: null, field: null, code: "invalid-utf8", message: "standard input is not valid UTF-8; send the batch as UTF-8 text. Nothing written." },
    ]);
  }
  const parsed = parseBatchJson(input);
  if (!parsed.ok) {
    // Still plan the well-formed events (read-only, under the lock) so EVERY problem is listed.
    const partial = parsed.partial;
    if (partial === undefined) return reportErrors(ctx, parsed.errors);
    const tz = partial.batch.tz ?? (await ctx.defaultTz());
    const more = await withLock(ctx, () => {
      const vault = loadVault(ctx.root);
      const now = ctx.now();
      return planBatch({ batch: partial.batch, vault, writer, defaultTz: tz, now, newId: newIds(ctx), exclude: partial.invalid }).errors;
    });
    return reportErrors(ctx, sortErrors([...parsed.errors, ...more]));
  }
  const batch = parsed.batch;
  const defaultTz = batch.tz ?? (await ctx.defaultTz());

  type Out =
    | { kind: "plan"; plan: BatchPlan }
    | { kind: "pending"; plan: BatchPlan; pending: PendingBatch }
    | { kind: "logged"; plan: BatchPlan; sync: SyncResult }
    | { kind: "completed"; proposal: string; out: ConfirmOut };

  const out: Out = await withLock(ctx, async (): Promise<Out> => {
    if (!args.dryRun) await assertWritableRepo(ctx); // refuse before reading or writing anything
    const now = ctx.now();
    const parked = args.dryRun ? [] : findMatching(ctx.gitDir, batch, now);
    // An interrupted `exo confirm` of this same request: finish it with confirm's own routine.
    const inProgress = chooseInProgress(parked, loadVault(ctx.root));
    if (inProgress !== undefined) {
      try {
        const done = await applyProposal(ctx, inProgress, writer, args.noSync);
        for (const p of parked) if (p.proposal !== inProgress.proposal) removePending(ctx.gitDir, p.proposal);
        return { kind: "completed", proposal: inProgress.proposal, out: done };
      } catch (e) {
        // The registry changed under the interrupted proposal (another clone): it can no longer
        // be finished. Drop it and treat the batch as a new request below (no resend loop).
        if (!(e instanceof UsageError) || e.code !== "stale-proposal") throw e;
        removePending(ctx.gitDir, inProgress.proposal);
        parked.splice(parked.indexOf(inProgress), 1);
      }
    }
    const vault = loadVault(ctx.root);
    const newId = newIds(ctx);
    const plan = planBatch({ batch, vault, writer, defaultTz, now, newId });
    if (plan.outcome === "error" || plan.outcome === "unresolved" || args.dryRun) return { kind: "plan", plan };
    if (plan.outcome === "duplicate") {
      // Nothing new; still commit what earlier writes left uncommitted. A proposal parked for
      // this message is answered: the events are in the log.
      const res = await applyWrite(ctx, {
        writer,
        logRecords: [],
        registryRecords: [],
        notes: [],
        message: "metrics: commit records left uncommitted by an earlier write",
        noSync: args.noSync,
      });
      if (res.sync.committed || res.sync.reason === "nothing-to-commit") for (const p of parked) removePending(ctx.gitDir, p.proposal);
      warnIfNotCommitted(ctx, res.sync);
      return { kind: "plan", plan };
    }
    if (plan.outcome === "pending") return { kind: "pending", plan, pending: park(ctx, writer, batch, plan, now, newId, parked) };
    const capture = plan.capture;
    if (capture === null) throw new Error("planner returned logged without a capture");
    const res = await applyWrite(ctx, {
      writer,
      logRecords: [capture, ...plan.records],
      registryRecords: plan.registryRecords,
      notes: [],
      message: `metrics: log ${countsPerMetric(plan.records)} (capture ${capture.id})`,
      noSync: args.noSync,
    });
    if (res.sync.committed || res.sync.reason === "nothing-to-commit") {
      // A question parked for this message is answered by this log: with the same dedupe it is
      // the same message (its confirm now says "already logged"); without one it is just stale.
      for (const p of parked) {
        if (batch.dedupe !== undefined) markDone(ctx.gitDir, p, capture.id, plan.records.length, now);
        else removePending(ctx.gitDir, p.proposal);
      }
    }
    return { kind: "logged", plan, sync: res.sync };
  });

  if (out.kind === "completed") return printConfirmOut(ctx, out.out, out.proposal);

  const plan = out.plan;
  const lookup = metricLookup(plan);

  if (plan.outcome === "error") return reportErrors(ctx, plan.errors);

  if (plan.outcome === "unresolved") {
    const message = renderUnresolvedMessage(plan.unresolved, args.dryRun);
    if (ctx.json) ctx.printJson({ status: "unresolved", ...(args.dryRun ? { dry_run: true } : {}), unresolved: plan.unresolved.map(unresolvedJson), message });
    else ctx.print(message);
    return 0;
  }

  if (plan.outcome === "duplicate") {
    const message = renderDuplicate(plan.skipped.length, batch.dedupe);
    if (ctx.json) ctx.printJson({ status: "duplicate", message });
    else ctx.print(message);
    return 0;
  }

  if (out.kind === "pending" || (out.kind === "plan" && plan.outcome === "pending")) {
    const pending = out.kind === "pending" ? out.pending : null;
    const message = renderPendingMessage(pending?.proposal ?? null, plan.decisions);
    if (ctx.json)
      ctx.printJson({
        status: "pending",
        proposal: pending?.proposal ?? null,
        expires_at: pending?.expires_at ?? null,
        ...(pending === null ? { dry_run: true } : {}),
        decisions: plan.decisions.map(decisionJson),
        message,
      });
    else ctx.print(message);
    return 0;
  }

  if (out.kind === "plan") {
    // Dry run of a batch that would be logged.
    const summary = renderLoggedSummary({ capture: null, events: plan.events, metricOf: lookup, skipped: plan.skipped.length, extra: renderLearned(plan.learned) });
    if (ctx.json)
      ctx.printJson({
        status: "dry_run",
        capture: null,
        events: plan.events.map((e) => eventJson(e, null)),
        skipped_duplicates: plan.skipped.length,
        ...learnedJson(plan.learned, []),
        summary,
      });
    else ctx.print(summary);
    return 0;
  }

  // Logged.
  warnIfNotCommitted(ctx, out.sync);
  const capture = plan.capture?.id ?? "";
  const summary = renderLoggedSummary({
    capture,
    events: plan.records,
    metricOf: lookup,
    skipped: plan.skipped.length,
    extra: renderLearned(plan.learned, plan.forgotten),
    syncLine: renderSyncLine(out.sync),
  });
  if (ctx.json)
    ctx.printJson({
      status: "logged",
      capture,
      events: plan.records.map((e) => eventJson(e, e.id)),
      skipped_duplicates: plan.skipped.length,
      ...learnedJson(plan.learned, plan.forgotten),
      summary,
      sync: syncJson(out.sync),
    });
  else ctx.print(summary);
  return 0;
}
