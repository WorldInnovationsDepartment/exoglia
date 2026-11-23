// `exo undo <capture-id|last> [--text "<user message>"] [--no-sync]`: takes a capture back.
//
// Nothing is edited or removed: inside ONE locked section the command loads the vault, picks the
// capture, and appends one `delete` per live event of it plus one `alias-removed` per alias the
// capture taught (and, with --text, a capture record for the undo request that they reference).
// The records go to THIS clone's writer files, whoever wrote the events. One applyWrite, one commit.

import {
  buildCapture,
  buildDelete,
  createUlidFactory,
  isUlid,
  ulidTime,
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
import { applyWrite, assertWritableRepo, warnIfNotCommitted } from "../write.ts";
import { eventJson, syncJson } from "./log.ts";

const USAGE = `Usage: exo undo <capture-id|last> [--text "<user message>"] [--no-sync]`;

interface Args {
  target?: string;
  text?: string;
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
      if (v === undefined) throw new UsageError(`exo undo: --text needs a value\n${USAGE}`);
      o.text = v;
    } else if (a.startsWith("--text=")) o.text = a.slice("--text=".length);
    else if (a.startsWith("-")) throw new UsageError(`exo undo: unknown option ${JSON.stringify(a)}\n${USAGE}`);
    else if (o.target !== undefined) throw new UsageError(`exo undo takes one capture id or "last"\n${USAGE}`);
    else o.target = a;
  }
  if (o.text !== undefined && o.text.trim() === "") throw new UsageError(`exo undo: --text must not be empty\n${USAGE}`);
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
  if (args.target === undefined) throw new UsageError(`exo undo needs a capture id or "last"\n${USAGE}`);
  const target = args.target;
  if (target !== "last" && !isUlid(target)) throw new UsageError(`exo undo: ${JSON.stringify(target)} is neither a capture id nor "last"\n${USAGE}`);
  const writer = await ctx.writerId();

  const out = await withLock(
    ctx,
    async (): Promise<{ capture: string; events: EventRecord[]; aliases: AliasOut[]; metricOf: (m: string) => ReturnType<ReturnType<typeof loadVault>["registry"]["metric"]>; sync: SyncResult }> => {
      await assertWritableRepo(ctx); // refuse before reading or writing anything
      const vault = loadVault(ctx.root);
      const log = vault.log;

      let captureId: string;
      if (target === "last") {
        // The newest capture of THIS writer that still has a live event (captures are sorted ascending).
        const mine = log.captures.filter((c) => c.src === writer && log.liveEventsOfCapture(c.id).length > 0);
        const last = mine[mine.length - 1];
        if (last === undefined) throw new UsageError("exo undo: nothing to undo (this writer has no capture with live events)");
        captureId = last.id;
      } else {
        if (!log.captureById.has(target)) {
          const what = log.eventById.has(target) ? "an event id (use exo fix, or undo its capture)" : "not a capture in the log";
          throw new UsageError(`exo undo: ${target} is ${what}`);
        }
        captureId = target;
      }

      const events = log.liveEventsOfCapture(captureId);
      if (events.length === 0) throw new UsageError(`exo undo: capture ${captureId} has no live events (already undone)`);
      const learned = vault.registry.aliasesLearnedBy(captureId);

      const now = ctx.now();
      const recordedAt = now.toISOString();
      // An `alias-removed` only takes effect when its id is greater than the alias record's, and
      // ids minted by two processes in the same millisecond are unordered: when the clock has not
      // moved past the aliases being removed, mint from the millisecond after them.
      const floor = learned.reduce((m, l) => Math.max(m, ulidTime(l.id) + 1), 0);
      const newId = createUlidFactory({ now: () => Math.max(now.getTime(), floor) });
      const logRecords: LogRecord[] = [];
      let undoCapture: string | undefined;
      if (args.text !== undefined) {
        const cap = must(buildCapture({ id: newId(), recorded_at: recordedAt, src: writer, text: args.text }), "capture record");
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
