// `exo log [--dry-run] [--no-sync]`: the one way data enters the log.
//
// Reads one JSON batch on stdin, validates its shape, then inside ONE locked section loads the
// vault, plans the batch (resolution, units, ranges, sessions, dedupe) and either appends the
// capture and every event with one write and commits (`logged`), parks it for `exo confirm`
// (`pending`), or writes nothing (`dry_run`, `duplicate`, `error`).
// `exo log` never writes registry records or metric notes; only `exo confirm` creates things.
//
// A batch for which a proposal is parked (same `dedupe`, or identical content without one) is
// that proposal's batch: logging it completes the proposal. The events get the proposal's fixed
// capture id, so the `created`/`alias` records an interrupted `exo confirm` already wrote name a
// capture that exists, and the pending file is removed once the write is committed (a later
// `exo confirm` of it finds no such proposal). When that capture is already in the log (the
// interrupted confirm got as far as the events), nothing is appended: the leftovers are
// committed and the result is `duplicate`. Every commit also takes along what earlier writes left
// uncommitted (write.ts).

import { metricNotePath, type EventRecord } from "@exoglia/core";
import { existsSync } from "node:fs";
import { countsPerMetric, parseBatchJson, planBatch, type Batch, type BatchError, type BatchPlan, type Decision, type PlannedEvent } from "../batch.ts";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { withLock } from "../lock.ts";
import { absPath } from "../files.ts";
import { findMatching, PENDING_TTL_MS, PENDING_VERSION, removePending, writePending, type PendingBatch } from "../pending.ts";
import { loadVault, type Vault } from "../store.ts";
import { renderSyncLine, type SyncResult } from "../sync.ts";
import { renderDecision, renderDuplicate, renderErrors, renderLoggedSummary, renderPendingMessage } from "../summary.ts";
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

/**
 * The proposal a batch completes among the matching parked ones: the one whose capture already
 * has records in the vault (an interrupted confirm), else the newest.
 */
function chooseParked(parked: readonly PendingBatch[], vault: Vault): PendingBatch | undefined {
  const used = new Set<string>();
  for (const l of vault.registryRecords) if (l.record.capture !== undefined) used.add(l.record.capture);
  for (const l of vault.eventRecords) if (l.record.kind === "capture") used.add(l.record.id);
  return parked.find((p) => p.capture !== undefined && used.has(p.capture)) ?? parked[parked.length - 1];
}

/**
 * An earlier proposal still stands for this resend when every decision asked now is one of its
 * own, and each of its decisions not asked any more is a new metric whose note an interrupted
 * `exo confirm` of it already wrote (that confirm resumes from there).
 */
function stillStands(ctx: Context, old: PendingBatch, decisions: readonly Decision[]): boolean {
  const oldJson = new Set(old.decisions.map((d) => JSON.stringify(d)));
  const nowJson = new Set(decisions.map((d) => JSON.stringify(d)));
  for (const d of nowJson) if (!oldJson.has(d)) return false;
  return old.decisions.every((d) => nowJson.has(JSON.stringify(d)) || (d.kind === "create_metric" && existsSync(absPath(ctx, metricNotePath(d.metric)))));
}

/**
 * Parks the batch, or returns the live proposal that still stands for the same message
 * (redelivery). A matching proposal that no longer stands is void and removed; the new one keeps
 * its capture id, so records an interrupted confirm of it wrote still name the capture logged.
 */
function park(ctx: Context, writer: string, batch: Batch, plan: BatchPlan, now: Date, newId: () => string, parked: readonly PendingBatch[], vault: Vault): PendingBatch {
  const batchJson = JSON.stringify(batch);
  for (const old of parked) {
    if (old.writer === writer && JSON.stringify(old.batch) === batchJson && stillStands(ctx, old, plan.decisions)) return old;
  }
  const inherit = chooseParked(parked, vault)?.capture;
  // The same message resent with corrections (or the vault moved on): the old proposal is void.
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
    capture: inherit ?? newId(),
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
    | { kind: "already"; plan: BatchPlan; count: number; sync: SyncResult };

  const out: Out = await withLock(ctx, async (): Promise<Out> => {
    if (!args.dryRun) await assertWritableRepo(ctx); // refuse before reading or writing anything
    const vault = loadVault(ctx.root);
    const now = ctx.now();
    const newId = newIds(ctx);
    // A proposal parked for this batch: logging it completes the proposal (module comment).
    const parked = args.dryRun ? [] : findMatching(ctx.gitDir, batch, now);
    const target = chooseParked(parked, vault);
    const done = (sync: SyncResult) => {
      if (sync.committed || sync.reason === "nothing-to-commit") for (const p of parked) removePending(ctx.gitDir, p.proposal);
    };
    const leftovers = (message: string) =>
      applyWrite(ctx, { writer, logRecords: [], registryRecords: [], notes: [], message, noSync: args.noSync });
    if (target?.capture !== undefined && vault.eventRecords.some((l) => l.record.kind === "capture" && l.record.id === target.capture)) {
      // An interrupted confirm already appended this batch's capture and events.
      const count = vault.eventRecords.filter((l) => l.record.kind === "event" && l.record.capture === target.capture).length;
      const res = await leftovers(`metrics: confirm ${target.proposal}, already logged (capture ${target.capture})`);
      done(res.sync);
      const plan = planBatch({ batch, vault, writer, defaultTz, now, newId });
      return { kind: "already", plan, count, sync: res.sync };
    }
    const plan = planBatch({
      batch,
      vault,
      writer,
      defaultTz: target?.tz ?? defaultTz,
      now,
      newId,
      ...(target === undefined ? {} : { eventNow: new Date(target.event_now), ...(target.capture === undefined ? {} : { captureId: target.capture }) }),
    });
    if (plan.outcome === "error" || args.dryRun) return { kind: "plan", plan };
    if (plan.outcome === "duplicate") {
      // Nothing new; still commit what earlier writes left uncommitted (and finish a proposal).
      const res = await leftovers(
        target === undefined ? "metrics: commit records left uncommitted by an earlier write" : `metrics: confirm ${target.proposal}, already logged`,
      );
      done(res.sync);
      warnIfNotCommitted(ctx, res.sync);
      return { kind: "plan", plan };
    }
    if (plan.outcome === "pending") return { kind: "pending", plan, pending: park(ctx, writer, batch, plan, now, newId, parked, vault) };
    const capture = plan.capture;
    if (capture === null) throw new Error("planner returned logged without a capture");
    const res = await applyWrite(ctx, {
      writer,
      logRecords: [capture, ...plan.records],
      registryRecords: [],
      notes: [],
      message: `metrics: log ${countsPerMetric(plan.records)} (capture ${capture.id})`,
      noSync: args.noSync,
    });
    done(res.sync);
    return { kind: "logged", plan, sync: res.sync };
  });

  if (out.kind === "already") {
    warnIfNotCommitted(ctx, out.sync);
    const message = renderDuplicate(out.count, batch.dedupe);
    if (ctx.json) ctx.printJson({ status: "duplicate", message });
    else ctx.print(message);
    return 0;
  }

  const plan = out.plan;
  const lookup = metricLookup(plan);

  if (plan.outcome === "error") return reportErrors(ctx, plan.errors);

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
    const summary = renderLoggedSummary({ capture: null, events: plan.events, metricOf: lookup, skipped: plan.skipped.length });
    if (ctx.json)
      ctx.printJson({
        status: "dry_run",
        capture: null,
        events: plan.events.map((e) => eventJson(e, null)),
        skipped_duplicates: plan.skipped.length,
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
    syncLine: renderSyncLine(out.sync),
  });
  if (ctx.json)
    ctx.printJson({
      status: "logged",
      capture,
      events: plan.records.map((e) => eventJson(e, e.id)),
      skipped_duplicates: plan.skipped.length,
      summary,
      sync: syncJson(out.sync),
    });
  else ctx.print(summary);
  return 0;
}
