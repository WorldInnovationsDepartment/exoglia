// `exo undo <capture-id|last> [--text "<user message>"] [--no-sync]`: takes a capture back.
// `exo undo --event <id>... [--text ...] [--no-sync]`: deletes single events.
//
// Nothing is edited or removed: inside ONE locked section the command loads the vault, picks the
// capture, and appends one `delete` per live event of it plus one `alias-removed` per alias the
// capture taught (and, with --text, a capture record for the undo request that they reference).
// Entities the capture created stay. With --event it appends one `delete` per named event and
// leaves the rest of their captures (and every alias) alone; an id that names no live event
// writes nothing. The records go to THIS clone's writer files, whoever wrote the events. One
// applyWrite, one commit.

import {
  buildCapture,
  buildDelete,
  isUlid,
  validateAliasRemoved,
  type EventRecord,
  type RegistryRecord,
  type Result,
} from "@exoglia/core";
import type { LogRecord } from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { withLock } from "../lock.ts";
import { loadVault } from "../store.ts";
import { renderSyncLine, type SyncResult } from "../sync.ts";
import { renderEventGroups } from "../summary.ts";
import { applyWrite, assertWritableRepo, idsAfter, newIds, warnIfNotCommitted } from "../write.ts";
import { eventJson, syncJson } from "./log.ts";

const USAGE = `Usage: exo undo <capture-id|last> [--text "<user message>"] [--dedupe <key>] [--no-sync]
       exo undo --event <event-id>... [--text "<user message>"] [--dedupe <key>] [--no-sync]

  --event <id>... deletes only these events (ids from exo query); the rest of their capture stays

  --dedupe <key>  needs --text; the key of the message that asked for this (tg:<chat_id>:<message_id>).
                  A redelivered request with the same key changes nothing and says "Already done".`;

/**
 * What a capture with a given dedupe key tells a correction command (undo or fix) that is about to
 * write a request with that key.
 */
export type RequestLookup = { kind: "none" } | { kind: "done"; capture: string } | { kind: "conflict"; message: string };

/**
 * Looks for an earlier request carrying `key`, from the loaded vault (call it inside the lock).
 * A capture with that dedupe_key counts as "this request was already carried out" only when it
 * was written by the same kind of command: records of that kind (`delete` for undo, `supersede`
 * for fix) point back at it. A key that belongs to a logged batch (capture or event) or to the
 * other correction command is a conflict, never silently "already done".
 */
export function findRequest(vault: ReturnType<typeof loadVault>, key: string, command: "undo" | "fix"): RequestLookup {
  const log = vault.log;
  if (!log.dedupeKeys.has(key)) return { kind: "none" };
  const want = command === "undo" ? "delete" : "supersede";
  const other = command === "undo" ? "supersede" : "delete";
  for (const c of log.captures) {
    if (c.dedupe_key !== key) continue;
    const kinds = new Set(vault.eventRecords.flatMap((l) => ("capture" in l.record && l.record.capture === c.id ? [l.record.kind] : [])));
    if (kinds.has(want) && !kinds.has(other)) return { kind: "done", capture: c.id };
    const what = kinds.has("delete") ? "an exo undo request" : kinds.has("supersede") ? "an exo fix request" : "a logged batch";
    return { kind: "conflict", message: `${command}: --dedupe ${JSON.stringify(key)} is already the dedupe key of ${what} (capture ${c.id}), not of an earlier ${command} request; use the key of the message that asked for this correction` };
  }
  return { kind: "conflict", message: `${command}: --dedupe ${JSON.stringify(key)} is already used by a logged entry (not an earlier ${command} request); use the key of the message that asked for this correction` };
}

export function renderAlreadyDone(capture: string): string {
  return `Already done: this request was applied earlier (capture ${capture}).`;
}

interface Args {
  target?: string;
  /** --event: the event ids to delete. */
  events?: string[];
  text?: string;
  dedupe?: string;
  noSync: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const o: Args = { noSync: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--no-sync") o.noSync = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--text") {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`undo: --text needs a value\n${USAGE}`);
      o.text = v;
    } else if (a.startsWith("--text=")) o.text = a.slice("--text=".length);
    else if (a === "--dedupe") {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`undo: --dedupe needs a value\n${USAGE}`);
      o.dedupe = v;
    } else if (a.startsWith("--dedupe=")) o.dedupe = a.slice("--dedupe=".length);
    else if (a === "--event" || a === "--events") o.events ??= [];
    else if (a.startsWith("--event=")) (o.events ??= []).push(...a.slice("--event=".length).split(",").filter((x) => x !== ""));
    else if (a.startsWith("-")) throw new UsageError(`undo: unknown option ${JSON.stringify(a)}\n${USAGE}`);
    else if (o.events !== undefined) o.events.push(a);
    else if (o.target !== undefined) throw new UsageError(`undo takes one capture id or "last"\n${USAGE}`);
    else o.target = a;
  }
  if (o.events !== undefined) {
    if (o.target !== undefined) throw new UsageError(`undo: give either a capture (or "last") or --event ids, not both\n${USAGE}`);
    if (o.events.length === 0) throw new UsageError(`undo: --event needs at least one event id\n${USAGE}`);
    for (const id of o.events) if (!isUlid(id)) throw new UsageError(`undo: ${JSON.stringify(id)} is not an event id\n${USAGE}`);
  }
  if (o.text !== undefined && o.text.trim() === "") throw new UsageError(`undo: --text must not be empty\n${USAGE}`);
  if (o.dedupe !== undefined && o.dedupe.trim() === "") throw new UsageError(`undo: --dedupe must not be empty\n${USAGE}`);
  if (o.dedupe !== undefined && o.text === undefined) {
    throw new UsageError(`undo: --dedupe needs --text (the user's message); the key is stored on the capture record that --text creates\n${USAGE}`);
  }
  return o;
}

function must<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`exo undo built an invalid ${what}: ${r.problems.map((p) => p.message).join("; ")}`);
  return r.value;
}

interface AliasOut {
  alias: string;
  metric: string;
  entity_kind?: string;
  name?: string;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    ctx.print(USAGE);
    return 0;
  }
  if (args.events !== undefined) return runEvents(ctx, args, args.events);
  if (args.target === undefined) throw new UsageError(`undo needs a capture id or "last"\n${USAGE}`);
  const target = args.target;
  if (target !== "last" && !isUlid(target)) throw new UsageError(`undo: ${JSON.stringify(target)} is neither a capture id nor "last"\n${USAGE}`);
  const writer = await ctx.writerId();

  const out = await withLock(
    ctx,
    async (): Promise<{ duplicate: string } | { capture: string; events: EventRecord[]; aliases: AliasOut[]; metricOf: (m: string) => ReturnType<ReturnType<typeof loadVault>["registry"]["metric"]>; sync: SyncResult }> => {
      await assertWritableRepo(ctx); // refuse before reading or writing anything
      const vault = loadVault(ctx.root);
      const log = vault.log;

      if (args.dedupe !== undefined) {
        const found = findRequest(vault, args.dedupe, "undo");
        if (found.kind === "done") return { duplicate: found.capture };
        if (found.kind === "conflict") throw new UsageError(found.message);
      }

      let captureId: string;
      if (target === "last") {
        // The newest capture of THIS writer that still has a live event (captures are sorted ascending).
        const mine = log.captures.filter((c) => c.src === writer && log.liveEventsOfCapture(c.id).length > 0);
        const last = mine[mine.length - 1];
        if (last === undefined) throw new UsageError("undo: nothing to undo (this writer has no capture with live events)");
        captureId = last.id;
      } else {
        if (!log.captureById.has(target)) {
          const what = log.eventById.has(target) ? "an event id (use exo fix, or undo its capture)" : "not a capture in the log";
          throw new UsageError(`undo: ${target} is ${what}`);
        }
        captureId = target;
      }

      const events = log.liveEventsOfCapture(captureId);
      if (events.length === 0) throw new UsageError(`undo: capture ${captureId} has no live events (already undone)`);
      const learned = vault.registry.aliasesLearnedBy(captureId);

      const now = ctx.now();
      const recordedAt = now.toISOString();
      // An `alias-removed` only takes effect when its id is greater than the alias record's.
      const newId = idsAfter(now, learned.map((l) => l.id));
      const logRecords: LogRecord[] = [];
      let undoCapture: string | undefined;
      if (args.text !== undefined) {
        const cap = must(buildCapture({ id: newId(), recorded_at: recordedAt, src: writer, text: args.text, ...(args.dedupe === undefined ? {} : { dedupe_key: args.dedupe }) }), "capture record");
        logRecords.push(cap);
        undoCapture = cap.id;
      }
      for (const e of events) {
        logRecords.push(must(buildDelete({ id: newId(), recorded_at: recordedAt, src: writer, target: e.id, ...(undoCapture ? { capture: undoCapture } : {}) }), "delete record"));
      }
      const registryRecords: RegistryRecord[] = [];
      const aliases: AliasOut[] = [];
      for (const l of learned) {
        const rec: Record<string, unknown> = { kind: "alias-removed", id: newId(), recorded_at: recordedAt, src: writer, alias: l.alias, metric: l.metric };
        const a: AliasOut = { alias: l.alias, metric: l.metric };
        if (l.entity_kind !== undefined && l.name !== undefined) {
          rec.entity_kind = l.entity_kind;
          rec.name = l.name;
          a.entity_kind = l.entity_kind;
          a.name = l.name;
        }
        if (undoCapture) rec.capture = undoCapture;
        registryRecords.push(must(validateAliasRemoved(rec), "alias-removed record"));
        aliases.push(a);
      }

      const res = await applyWrite(ctx, {
        writer,
        logRecords,
        registryRecords,
        notes: [],
        message: `metrics: undo ${captureId} (${events.length} ${events.length === 1 ? "event" : "events"})`,
        noSync: args.noSync,
      });
      return { capture: captureId, events, aliases, metricOf: (m) => vault.registry.metric(m), sync: res.sync };
    },
  );

  if ("duplicate" in out) {
    const message = renderAlreadyDone(out.duplicate);
    if (ctx.json) ctx.printJson({ status: "duplicate", capture: out.duplicate, message });
    else ctx.print(message);
    return 0;
  }
  warnIfNotCommitted(ctx, out.sync);
  const n = out.events.length;
  if (ctx.json) {
    ctx.printJson({
      status: "undone",
      capture: out.capture,
      deleted: out.events.map((e) => e.id),
      aliases_removed: out.aliases,
      events: out.events.map((e) => eventJson(e, e.id)),
      sync: syncJson(out.sync),
    });
    return 0;
  }
  const lines = [`Removed ${n} ${n === 1 ? "event" : "events"} of capture ${out.capture}`];
  lines.push(...renderEventGroups(out.events, out.metricOf));
  for (const a of out.aliases) {
    lines.push(
      a.entity_kind !== undefined ? `Forgot alias "${a.alias}" = "${a.name ?? ""}" (${a.metric} ${a.entity_kind})` : `Forgot alias "${a.alias}" = ${a.metric}`,
    );
  }
  lines.push(renderSyncLine(out.sync));
  ctx.print(lines.join("\n"));
  return 0;
}

/** `exo undo --event <id>...`: one delete record per named live event. */
async function runEvents(ctx: Context, args: Args, ids: readonly string[]): Promise<number> {
  const writer = await ctx.writerId();
  const unique = [...new Set(ids)];
  const out = await withLock(ctx, async (): Promise<{ duplicate: string } | { events: EventRecord[]; metricOf: (m: string) => ReturnType<ReturnType<typeof loadVault>["registry"]["metric"]>; sync: SyncResult }> => {
    await assertWritableRepo(ctx); // refuse before reading or writing anything
    const vault = loadVault(ctx.root);
    const log = vault.log;
    if (args.dedupe !== undefined) {
      const found = findRequest(vault, args.dedupe, "undo");
      if (found.kind === "done") return { duplicate: found.capture };
      if (found.kind === "conflict") throw new UsageError(found.message);
    }
    const bad: string[] = [];
    const events: EventRecord[] = [];
    for (const id of unique) {
      const e = log.eventById.get(id);
      if (e !== undefined) {
        events.push(e);
        continue;
      }
      bad.push(
        log.deletedIds.has(id)
          ? `${id} was already deleted`
          : log.captureById.has(id)
            ? `${id} is a capture, not an event (exo undo ${id} takes back the whole capture)`
            : `${id} is not a live event in the log`,
      );
    }
    if (bad.length > 0) throw new UsageError(`undo: nothing written: ${bad.join("; ")}`, { code: "unknown-event" });
    const now = ctx.now();
    const recordedAt = now.toISOString();
    const newId = newIds(ctx);
    const logRecords: LogRecord[] = [];
    let undoCapture: string | undefined;
    if (args.text !== undefined) {
      const cap = must(buildCapture({ id: newId(), recorded_at: recordedAt, src: writer, text: args.text, ...(args.dedupe === undefined ? {} : { dedupe_key: args.dedupe }) }), "capture record");
      logRecords.push(cap);
      undoCapture = cap.id;
    }
    for (const e of events) logRecords.push(must(buildDelete({ id: newId(), recorded_at: recordedAt, src: writer, target: e.id, ...(undoCapture ? { capture: undoCapture } : {}) }), "delete record"));
    const res = await applyWrite(ctx, {
      writer,
      logRecords,
      registryRecords: [],
      notes: [],
      message: `metrics: delete ${events.length} ${events.length === 1 ? "event" : "events"}`,
      noSync: args.noSync,
    });
    return { events, metricOf: (m) => vault.registry.metric(m), sync: res.sync };
  });
  if ("duplicate" in out) {
    const message = renderAlreadyDone(out.duplicate);
    if (ctx.json) ctx.printJson({ status: "duplicate", capture: out.duplicate, message });
    else ctx.print(message);
    return 0;
  }
  warnIfNotCommitted(ctx, out.sync);
  const n = out.events.length;
  if (ctx.json) {
    ctx.printJson({ status: "undone", capture: null, deleted: out.events.map((e) => e.id), aliases_removed: [], events: out.events.map((e) => eventJson(e, e.id)), sync: syncJson(out.sync) });
    return 0;
  }
  ctx.print([`Removed ${n} ${n === 1 ? "event" : "events"}`, ...renderEventGroups(out.events, out.metricOf), renderSyncLine(out.sync)].join("\n"));
  return 0;
}
