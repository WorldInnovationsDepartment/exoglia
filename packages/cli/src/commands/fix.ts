// `exo fix <event-id> key=value… [--text "<user message>"] [--no-sync]`: corrects one event.
//
// Inside ONE locked section: load the vault, take the LIVE version of the event, apply the
// changes, validate the result with the same function a new event goes through
// (validateEventFields), and append ONE `supersede` record carrying the full corrected event
// (same id, recorded_at, src, capture and dedupe_key as the original; `date` recomputed, and for
// a set moved to another day, metric or exercise, `session` and `set_index` re-derived).
// The record goes to THIS clone's writer file, whoever wrote the event. Nothing is edited.

import { buildCapture, buildEvent, buildSupersede, fold, isUlid, type EventRecord, type Result } from "@exoglia/core";
import type { LogRecord } from "@exoglia/core";
import { existingSession, validateEventFields, withNextSetIndex, type BatchError } from "../batch.ts";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { withLock } from "../lock.ts";
import { loadVault } from "../store.ts";
import { findRequest, renderAlreadyDone } from "./undo.ts";
import { renderSyncLine, type SyncResult } from "../sync.ts";
import { applyWrite, assertWritableRepo, idsAfter, newIds, warnIfNotCommitted } from "../write.ts";
import { eventJson, syncJson } from "./log.ts";

const USAGE = `Usage: exo fix <event-id> key=value… [--text "<user message>"] [--dedupe <key>] [--no-sync]

  --dedupe <key>  needs --text; the key of the message that asked for this (tg:<chat_id>:<message_id>).
                  A redelivered request with the same key changes nothing and says "Already done".

Keys: value=<number> unit=<unit> at=<instant|local date-time|date> metric=<metric id>;
any other key is an attribute (kg=90, reps=8, exercise=dips). key=null stores null, key= removes it.`;

const RESERVED = new Set(["value", "unit", "at", "metric"]);

interface Args {
  id?: string;
  pairs: { key: string; raw: string }[];
  text?: string;
  dedupe?: string;
  noSync: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const o: Args = { pairs: [], noSync: false, help: false };
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--no-sync") o.noSync = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--text") {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`fix: --text needs a value\n${USAGE}`);
      o.text = v;
    } else if (a.startsWith("--text=")) o.text = a.slice("--text=".length);
    else if (a === "--dedupe") {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`fix: --dedupe needs a value\n${USAGE}`);
      o.dedupe = v;
    } else if (a.startsWith("--dedupe=")) o.dedupe = a.slice("--dedupe=".length);
    else if (a.startsWith("--")) throw new UsageError(`fix: unknown option ${JSON.stringify(a)}\n${USAGE}`);
    else if (o.id === undefined) o.id = a;
    else {
      const eq = a.indexOf("=");
      if (eq <= 0) throw new UsageError(`fix: ${JSON.stringify(a)} is not key=value\n${USAGE}`);
      const key = a.slice(0, eq);
      if (seen.has(key)) throw new UsageError(`fix: key ${JSON.stringify(key)} is given more than once`);
      seen.add(key);
      o.pairs.push({ key, raw: a.slice(eq + 1) });
    }
  }
  if (o.text !== undefined && o.text.trim() === "") throw new UsageError(`fix: --text must not be empty\n${USAGE}`);
  if (o.dedupe !== undefined && o.dedupe.trim() === "") throw new UsageError(`fix: --dedupe must not be empty\n${USAGE}`);
  if (o.dedupe !== undefined && o.text === undefined) {
    throw new UsageError(`fix: --dedupe needs --text (the user's message); the key is stored on the capture record that --text creates\n${USAGE}`);
  }
  return o;
}

/** Attribute values: a JSON number, true, false or null when they parse as one, else the string. */
function parseAttrValue(raw: string): unknown {
  const t = raw.trim();
  if (t === "") return raw;
  try {
    const v: unknown = JSON.parse(t);
    if (typeof v === "number" || typeof v === "boolean" || v === null) return v;
  } catch {
    /* a plain string */
  }
  return raw;
}

function must<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`exo fix built an invalid ${what}: ${r.problems.map((p) => p.message).join("; ")}`);
  return r.value;
}

/** Key-order independent JSON. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "undefined";
}

interface Change {
  field: string;
  from?: unknown;
  to?: unknown;
}

function diff(a: EventRecord, b: EventRecord): Change[] {
  const out: Change[] = [];
  const push = (field: string, from: unknown, to: unknown) => {
    if (canon(from) !== canon(to)) out.push({ field, ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) });
  };
  push("metric", a.metric, b.metric);
  push("value", a.value, b.value);
  push("at", a.ts, b.ts);
  push("date", a.date, b.date);
  push("session", a.session, b.session);
  const keys = [...new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])].sort();
  for (const k of keys) push(k, a.attrs[k], b.attrs[k]);
  return out;
}

function show(v: unknown): string {
  return v === undefined ? "(unset)" : typeof v === "string" ? v : JSON.stringify(v);
}

type Out = { kind: "duplicate"; capture: string } | { kind: "invalid"; errors: BatchError[] } | { kind: "fixed"; event: EventRecord; changes: Change[]; sync: SyncResult };

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    ctx.print(USAGE);
    return 0;
  }
  if (args.id === undefined) throw new UsageError(`fix needs an event id\n${USAGE}`);
  if (args.pairs.length === 0) throw new UsageError(`fix needs at least one key=value\n${USAGE}`);
  const id = args.id;
  if (!isUlid(id)) throw new UsageError(`fix: ${JSON.stringify(id)} is not an event id`);

  // Interpret the pairs (no vault needed).
  let value: number | undefined;
  let unit: string | undefined;
  let at: string | undefined;
  let metric: string | undefined;
  const attrChanges = new Map<string, unknown>(); // undefined = remove
  for (const { key, raw } of args.pairs) {
    if (key === "value") {
      const n = raw.trim() === "" ? Number.NaN : Number(raw);
      if (!Number.isFinite(n)) throw new UsageError(`fix: value must be a number, got ${JSON.stringify(raw)}`);
      value = n;
    } else if (key === "unit" || key === "at" || key === "metric") {
      if (raw.trim() === "") throw new UsageError(`fix: ${key}= needs a value`);
      if (key === "unit") unit = raw.trim();
      else if (key === "at") at = raw.trim();
      else metric = raw.trim();
    } else if (RESERVED.has(key)) {
      throw new Error("unreachable");
    } else attrChanges.set(key, raw === "" ? undefined : parseAttrValue(raw));
  }
  if (unit !== undefined && value === undefined) throw new UsageError("fix: unit needs a value (unit=… only says how to read value=…)");

  const writer = await ctx.writerId();

  const out = await withLock(ctx, async (): Promise<Out> => {
    await assertWritableRepo(ctx); // refuse before reading or writing anything
    const vault = loadVault(ctx.root);
    const log = vault.log;
    if (args.dedupe !== undefined) {
      const found = findRequest(vault, args.dedupe, "fix");
      if (found.kind === "done") return { kind: "duplicate", capture: found.capture };
      if (found.kind === "conflict") throw new UsageError(found.message);
    }
    const cur = log.eventById.get(id);
    if (cur === undefined) {
      if (log.deletedIds.has(id)) throw new UsageError(`fix: event ${id} was deleted (undone); nothing to fix`);
      if (log.captureById.has(id)) throw new UsageError(`fix: ${id} is a capture, not an event; fix its events one by one`);
      throw new UsageError(`fix: no live event ${id}`);
    }

    const attrs: Record<string, unknown> = { ...cur.attrs };
    for (const [k, v] of attrChanges) {
      if (v === undefined) delete attrs[k];
      else attrs[k] = v;
    }
    const checked = validateEventFields(vault.registry, {
      metric: metric ?? cur.metric,
      ...(value !== undefined ? { value } : cur.value !== undefined ? { value: cur.value } : {}),
      ...(unit !== undefined ? { unit } : {}),
      attrs,
      ...(at !== undefined ? { at } : { ts: cur.ts }),
      tz: cur.tz,
    });
    if (!checked.ok) return { kind: "invalid", errors: checked.errors };
    const f = checked.value;

    // A set that ends up on another day, under another metric or exercise joins that day's
    // session and continues its set index, by the rules of `exo log` (docs/format.md "Sessions and set
    // index"); an explicit set_index= in this command wins.
    let session = cur.session;
    let fixedAttrs = f.attrs;
    const def = vault.registry.metric(f.metric);
    if (def?.value_type === "set") {
      const kind = def.entity;
      const entityOf = (a: Record<string, unknown>) => {
        const v = kind === null ? undefined : a[kind];
        return typeof v === "string" ? fold(v) : v;
      };
      const moved = f.metric !== cur.metric || f.date !== cur.date;
      if (moved || entityOf(f.attrs) !== entityOf(cur.attrs)) {
        const others = log.events.filter((x) => x.id !== cur.id);
        if (moved) session = existingSession(others, f.metric, f.date) ?? newIds(ctx)();
        if (!attrChanges.has("set_index")) fixedAttrs = withNextSetIndex({ metric: f.metric, date: f.date, attrs: f.attrs }, kind, others);
      }
    }

    const corrected = must(
      buildEvent({
        id: cur.id,
        ts: f.ts,
        tz: f.tz,
        recorded_at: cur.recorded_at,
        metric: f.metric,
        attrs: fixedAttrs,
        src: cur.src,
        ...(f.value !== undefined ? { value: f.value } : {}),
        ...(session !== undefined ? { session } : {}),
        ...(cur.capture !== undefined ? { capture: cur.capture } : {}),
        ...(cur.dedupe_key !== undefined ? { dedupe_key: cur.dedupe_key } : {}),
      }),
      "corrected event",
    );
    const changes = diff(cur, corrected);
    if (changes.length === 0) throw new UsageError(`fix: nothing to change; event ${id} already has these values`);

    const now = ctx.now();
    const recordedAt = now.toISOString();
    // The supersede with the greatest id wins: mint from after the newest earlier supersede.
    const newId = idsAfter(
      now,
      vault.eventRecords.flatMap((l) => (l.record.kind === "supersede" && l.record.target === id ? [l.record.id] : [])),
    );
    const logRecords: LogRecord[] = [];
    let capture: string | undefined;
    if (args.text !== undefined) {
      const cap = must(buildCapture({ id: newId(), recorded_at: recordedAt, src: writer, text: args.text, ...(args.dedupe === undefined ? {} : { dedupe_key: args.dedupe }) }), "capture record");
      logRecords.push(cap);
      capture = cap.id;
    }
    logRecords.push(must(buildSupersede({ id: newId(), recorded_at: recordedAt, src: writer, event: corrected, ...(capture ? { capture } : {}) }), "supersede record"));

    const res = await applyWrite(ctx, {
      writer,
      logRecords,
      registryRecords: [],
      notes: [],
      message: `metrics: fix ${id}`,
      noSync: args.noSync,
    });
    return { kind: "fixed", event: corrected, changes, sync: res.sync };
  });

  if (out.kind === "duplicate") {
    const message = renderAlreadyDone(out.capture);
    if (ctx.json) ctx.printJson({ status: "duplicate", capture: out.capture, message });
    else ctx.print(message);
    return 0;
  }
  if (out.kind === "invalid") {
    if (ctx.json) ctx.printJson({ status: "error", errors: out.errors });
    else ctx.warn([`exo: fix: the corrected event is invalid (${out.errors.length} ${out.errors.length === 1 ? "problem" : "problems"}). Nothing written.`, ...out.errors.map((e) => `- ${e.message}`)].join("\n"));
    return 1;
  }
  warnIfNotCommitted(ctx, out.sync);
  if (ctx.json) {
    ctx.printJson({ status: "fixed", event: eventJson(out.event, out.event.id), changes: out.changes, sync: syncJson(out.sync) });
    return 0;
  }
  const lines = [`Fixed event ${out.event.id} · ${out.event.metric}`];
  for (const c of out.changes) lines.push(`  ${c.field}: ${show(c.from)} → ${show(c.to)}`);
  lines.push(renderSyncLine(out.sync));
  ctx.print(lines.join("\n"));
  return 0;
}
