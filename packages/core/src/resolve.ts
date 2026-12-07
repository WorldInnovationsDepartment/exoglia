// The resolved view (docs/format.md "Resolved view"):
// 1. Collect `event` records by id (a duplicate id keeps the first seen and is reported).
// 2. Apply `supersede`: for each target the supersede with the greatest id wins.
// 3. Apply `delete`: a deleted event is dropped for good, whatever supersedes exist.
// 4. Ignore supersede and delete records whose target is unknown (reported as warnings).
// 5. Order by ts, then id. File names and line positions never matter.

import type { CaptureRecord, DeleteRecord, EventRecord, Located, LogRecord, Problem, SupersedeRecord } from "./types.ts";

export type ResolvedLog = {
  /** Live events, corrections applied, ordered by `ts` then `id`. */
  events: EventRecord[];
  /** Capture records, ordered by `recorded_at` then `id`. */
  captures: CaptureRecord[];
  /** `dangling-target` and `duplicate-id`, each with the file and line of the record concerned. */
  warnings: Problem[];
  /**
   * Every `dedupe_key` present in the raw log: on events (live or not), captures, and the
   * events carried inside supersede records.
   */
  dedupeKeys: ReadonlySet<string>;
  /** Live events by id. */
  eventById: ReadonlyMap<string, EventRecord>;
  /** Capture records by id. */
  captureById: ReadonlyMap<string, CaptureRecord>;
  /** Ids of events removed by a `delete` record (with a known target). */
  deletedIds: ReadonlySet<string>;
  /** Live events whose `capture` is `captureId`, in resolved order. */
  liveEventsOfCapture(captureId: string): EventRecord[];
};

function compareEvents(a: EventRecord, b: EventRecord): number {
  if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function warning(code: string, message: string, at: Located<unknown>): Problem {
  return { severity: "warning", code, message: `${at.file}:${at.line}: ${message}`, file: at.file, line: at.line };
}

/**
 * Builds the resolved view from the records of all event files (in any order). Records must
 * already be validated, as returned by the reader.
 */
export function resolve(records: Iterable<Located<LogRecord>>): ResolvedLog {
  const warnings: Problem[] = [];
  const dedupeKeys = new Set<string>();
  const seenIds = new Map<string, Located<LogRecord>>();
  const originals = new Map<string, EventRecord>();
  const captureById = new Map<string, CaptureRecord>();
  const supersedes: Located<SupersedeRecord>[] = [];
  const deletes: Located<DeleteRecord>[] = [];

  for (const loc of records) {
    const r = loc.record;
    if (r.kind === "event" || r.kind === "capture") {
      if (r.dedupe_key !== undefined) dedupeKeys.add(r.dedupe_key);
    } else if (r.kind === "supersede" && r.event.dedupe_key !== undefined) {
      dedupeKeys.add(r.event.dedupe_key);
    }
    const first = seenIds.get(r.id);
    if (first) {
      warnings.push(
        warning("duplicate-id", `duplicate id ${r.id} (${r.kind}); first seen at ${first.file}:${first.line}, this one is ignored`, loc),
      );
      continue;
    }
    seenIds.set(r.id, loc as Located<LogRecord>);
    switch (r.kind) {
      case "event":
        originals.set(r.id, r);
        break;
      case "capture":
        captureById.set(r.id, r);
        break;
      case "supersede":
        supersedes.push(loc as Located<SupersedeRecord>);
        break;
      case "delete":
        deletes.push(loc as Located<DeleteRecord>);
        break;
    }
  }

  const live = new Map<string, EventRecord>(originals);

  const winners = new Map<string, SupersedeRecord>();
  for (const loc of supersedes) {
    const s = loc.record;
    if (!originals.has(s.target)) {
      warnings.push(warning("dangling-target", `supersede ${s.id} targets unknown event ${s.target}; ignored`, loc));
      continue;
    }
    const prev = winners.get(s.target);
    if (!prev || s.id > prev.id) winners.set(s.target, s);
  }
  for (const [target, s] of winners) live.set(target, s.event);

  const deletedIds = new Set<string>();
  for (const loc of deletes) {
    const d = loc.record;
    if (!originals.has(d.target)) {
      warnings.push(warning("dangling-target", `delete ${d.id} targets unknown event ${d.target}; ignored`, loc));
      continue;
    }
    deletedIds.add(d.target);
    live.delete(d.target);
  }

  const events = [...live.values()].sort(compareEvents);
  const captures = [...captureById.values()].sort((a, b) =>
    a.recorded_at !== b.recorded_at ? (a.recorded_at < b.recorded_at ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );

  const byCapture = new Map<string, EventRecord[]>();
  for (const e of events) {
    if (e.capture === undefined) continue;
    const list = byCapture.get(e.capture);
    if (list) list.push(e);
    else byCapture.set(e.capture, [e]);
  }

  return {
    events,
    captures,
    warnings,
    dedupeKeys,
    eventById: live,
    captureById,
    deletedIds,
    liveEventsOfCapture: (captureId) => [...(byCapture.get(captureId) ?? [])],
  };
}
