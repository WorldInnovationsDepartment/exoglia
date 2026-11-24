// `exo confirm <proposal-id> [--no-sync]`: applies a batch parked by `exo log`.
//
// The only command that creates metrics and entities. Inside one locked section it reads the
// pending file, reloads the vault, turns the stored decisions into registry records and notes
// (in memory), rebuilds the registry with them and re-plans the stored batch. The re-plan must be
// fully resolved; then the notes, the registry records and the capture + events are written by
// ONE applyWrite (one commit).
//
// Resumable and idempotent, keyed by the proposal: the capture id is fixed in the pending file
// (minted by `exo log`), and each attempt first looks at what an earlier, interrupted attempt
// left on disk and does only what is missing. A capture with that id in the log means the
// events went in: nothing is appended, the leftovers are committed. A note at the metric's path
// that parses to the proposed definition counts as written (a different one makes the proposal
// stale). A `created` record with this proposal id, an identical entity declaration or an alias
// this capture already learned are not appended again. Everything left uncommitted goes into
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
// Records whose effect depends on sorting after existing ones get ids minted after them, so a
// clone whose clock is behind still decides: an `alias` after every `alias` and `alias-removed`
// of the same name and target, an `entity` after every declaration of the same entity.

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
import { countsPerMetric, planBatch, type Decision } from "../batch.ts";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { absPath, registryFilePath } from "../files.ts";
import { withLock } from "../lock.ts";
import { isDone, markDone, readProposal, removePending, writePending, type PendingBatch } from "../pending.ts";
import { loadVault } from "../store.ts";
import { renderSyncLine, type SyncResult } from "../sync.ts";
import { renderApplied, renderDuplicate, renderLoggedSummary } from "../summary.ts";
import { applyWrite, assertWritableRepo, idAfter, idsAfter, newIds, warnIfNotCommitted } from "../write.ts";
import { eventJson, metricLookup, syncJson } from "./log.ts";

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
  const createdFor = (what: "metric" | "entity", metric: string, kind?: string, name?: string) =>
    createdHere.some((l) => {
      const r = l.record as CreatedRecord;
      return r.what === what && r.metric === metric && (what === "metric" || (r.entity_kind === kind && r.name === name));
    });
  const aliasLearnedHere = (d: Extract<Decision, { kind: "alias" }>) =>
    ofCapture.some((l) => {
      const r = l.record;
      return r.kind === "alias" && r.alias === d.alias && r.metric === d.metric && r.entity_kind === d.entity_kind && r.name === d.name;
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
    for (const d of p.decisions) {
      if (d.kind === "create_metric") {
        if (existsSync(absPath(ctx, metricNotePath(d.metric)))) commitPaths.add(metricNotePath(d.metric));
        if (createdFor("metric", d.metric)) applied.push(d);
      } else if (d.kind === "create_entity") {
        if (createdFor("entity", d.metric, d.entity_kind, d.name)) applied.push(d);
      } else if (aliasLearnedHere(d)) applied.push(d);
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
    return { kind: "logged", sync: res.sync, applied, capture: captureId, events, skipped: 0, metricOf: (m) => vault.registry.metric(m) };
  }

  // 1. New metric notes (and their creation records).
  const notes: { path: string; text: string }[] = [];
  const notesOnDisk: MetricDef[] = []; // accepted as written by an earlier attempt
  const records: RegistryRecord[] = [];
  const applied: Decision[] = [];
  for (const d of p.decisions) {
    if (d.kind !== "create_metric") continue;
    const path = metricNotePath(d.metric);
    const abs = absPath(ctx, path);
    if (existsSync(abs)) {
      // Written by an earlier attempt (or by hand) with exactly this definition: keep it.
      const parsed = parseMetricNote(path, readFileSync(abs, "utf8"));
      if (parsed.kind !== "metric" || !sameDef(parsed.def, d.def)) {
        stale.push(`${path} already exists`);
        continue;
      }
      notesOnDisk.push(parsed.def);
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
    if (!createdFor("metric", d.metric)) {
      records.push(
        must(validateCreated({ kind: "created", id: newId(), recorded_at: recordedAt, src: writer, what: "metric", metric: d.metric, proposal, capture: captureId }), "created record"),
      );
    }
    applied.push(d);
  }
  const withNotes = notes.length === 0 ? vault.registry : buildRegistry({ notes: [...vault.files.notes, ...notes], records: vault.registryRecords });

  // 2. New entities and learned aliases (and learned aliases that the answers replace). Their
  // ids sort after every existing record they must win against (clock skew between clones).
  const forget: LearnedAlias[] = [];
  for (const d of p.decisions) {
    if (d.kind === "create_entity") {
      const existing = withNotes.entity(d.metric, d.entity_kind, d.name);
      const identical =
        existing !== undefined &&
        existing.name === d.name &&
        JSON.stringify(existing.tags) === JSON.stringify(d.tags) &&
        JSON.stringify(existing.aliases) === JSON.stringify(d.aliases);
      if (!identical) {
        const again = proposeEntity(withNotes, { metric: d.metric, entity_kind: d.entity_kind, name: d.from, suggest: { tags: d.tags, aliases: d.aliases } });
        if (!again.ok || again.value.name !== d.name) {
          stale.push(
            `${d.entity_kind} "${d.name}" under ${d.metric} can no longer be created${again.ok ? "" : `: ${again.problems.map((x) => x.message).join("; ")}`}`,
          );
          continue;
        }
        records.push(
          must(
            validateEntity({ kind: "entity", id: idAfter(newId, now, entityRecordIds(vault.registryRecords, d)), recorded_at: recordedAt, src: writer, metric: d.metric, entity_kind: d.entity_kind, name: d.name, tags: d.tags, aliases: d.aliases, capture: captureId }),
            "entity record",
          ),
        );
      }
      if (!createdFor("entity", d.metric, d.entity_kind, d.name)) {
        records.push(
          must(
            validateCreated({ kind: "created", id: newId(), recorded_at: recordedAt, src: writer, what: "entity", metric: d.metric, entity_kind: d.entity_kind, name: d.name, proposal, capture: captureId }),
            "created record",
          ),
        );
      }
      applied.push(d);
    } else if (d.kind === "alias") {
      if (aliasLearnedHere(d)) {
        applied.push(d); // learned by an earlier attempt of this proposal
        continue;
      }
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
      // The name matched several targets exactly and still asks, so more than one of them may
      // have a learned alias for it (two clones each learned a different answer before they
      // synced). Forget every learned alias of this name that points elsewhere, so exactly one
      // remains and decides from now on, on every clone.
      const sameName = (l: LearnedAlias) => fold(l.alias) === fold(d.alias);
      const isTarget = (l: LearnedAlias) =>
        d.entity_kind !== undefined && d.name !== undefined
          ? l.metric === d.metric && l.entity_kind === d.entity_kind && l.name !== undefined && fold(l.name) === fold(d.name)
          : l.metric === d.metric && l.entity_kind === undefined;
      const sameScope = (l: LearnedAlias) =>
        d.entity_kind !== undefined ? l.metric === d.metric && l.entity_kind === d.entity_kind : l.entity_kind === undefined;
      if (d.candidates !== undefined) {
        for (const l of withNotes.learnedAliases) if (sameName(l) && sameScope(l) && !isTarget(l)) forget.push(l);
      }
      // Already learned for this target (by another clone): nothing new to learn.
      if (d.candidates !== undefined && withNotes.learnedAliases.some((l) => sameName(l) && isTarget(l))) {
        applied.push(d);
        continue;
      }
      const rec: Record<string, unknown> = { kind: "alias", id: idAfter(newId, now, aliasRecordIds(vault.registryRecords, d)), recorded_at: recordedAt, src: writer, alias: d.alias, metric: d.metric };
      if (d.entity_kind !== undefined && d.name !== undefined) {
        rec.entity_kind = d.entity_kind;
        rec.name = d.name;
      }
      rec.capture = captureId;
      records.push(must(validateAlias(rec), "alias record"));
      applied.push(d);
    }
  }
  // An `alias-removed` only takes effect when its id is greater than the alias record's.
  const forgetId = idsAfter(now, forget.map((l) => l.id));
  for (const l of forget) {
    const rec: Record<string, unknown> = { kind: "alias-removed", id: forgetId(), recorded_at: recordedAt, src: writer, alias: l.alias, metric: l.metric };
    if (l.entity_kind !== undefined && l.name !== undefined) {
      rec.entity_kind = l.entity_kind;
      rec.name = l.name;
    }
    rec.capture = captureId;
    records.push(must(validateAliasRemoved(rec), "alias-removed record"));
  }

  // 3. Rebuild the registry with everything and re-plan the stored batch against it.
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
    registryRecords: records,
    logRecords: [plan.capture, ...plan.records],
    commitPaths: [...commitPaths],
    message: `metrics: confirm ${proposal}, log ${countsPerMetric(plan.records)} (capture ${plan.capture.id})`,
    noSync: noSync,
  });
  // Removed only once everything is on disk AND committed; after a rejected commit the next
  // confirm finds the capture and commits what is there.
  if (res.sync.committed || res.sync.reason === "nothing-to-commit") markDone(ctx.gitDir, p, plan.capture.id, plan.records.length, now);
  return { kind: "logged", sync: res.sync, applied, capture: plan.capture.id, events: plan.records, skipped: plan.skipped.length, metricOf: metricLookup(plan) };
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
    extra: out.applied.map(renderApplied),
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
