// Small builders for test records.
import { buildCapture, buildDelete, buildEvent, buildSupersede, type EventInput } from "../../src/records.ts";
import { createUlidFactory } from "../../src/ulid.ts";
import type { CaptureRecord, DeleteRecord, EventRecord, Located, LogRecord, Result, SupersedeRecord } from "../../src/types.ts";

export function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`unexpected problems: ${JSON.stringify(r.problems, null, 2)}`);
  return r.value;
}

/** A deterministic id factory starting at a given epoch ms. */
export function ids(start = Date.UTC(2026, 10, 19, 16, 50, 2)): () => string {
  let n = 0;
  return createUlidFactory({ now: () => start + n++, random: (b) => b.fill(0) });
}

export const RECORDED = "2026-11-19T16:50:02.000Z";

export function ev(partial: Partial<EventInput> & { id: string }): EventRecord {
  return unwrap(
    buildEvent({
      ts: "2026-11-19T16:42:00.000Z",
      tz: "Europe/Kyiv",
      recorded_at: RECORDED,
      metric: "gym.set",
      attrs: {},
      src: "relay",
      ...partial,
    }),
  );
}

export function cap(id: string, text = "text", extra: Partial<CaptureRecord> = {}): CaptureRecord {
  return unwrap(buildCapture({ id, recorded_at: RECORDED, src: "relay", text, ...extra }));
}

export function sup(id: string, event: EventRecord, src = "mac"): SupersedeRecord {
  return unwrap(buildSupersede({ id, recorded_at: RECORDED, src, event }));
}

export function del(id: string, target: string, src = "mac"): DeleteRecord {
  return unwrap(buildDelete({ id, recorded_at: RECORDED, src, target }));
}

export function at<T extends LogRecord>(record: T, file = "events/2026-11/relay.jsonl", line = 1): Located<LogRecord> {
  return { record, file, line };
}
