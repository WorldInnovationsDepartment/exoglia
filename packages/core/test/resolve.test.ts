import { describe, expect, test } from "bun:test";
import { parseEventFile, serializeRecords } from "../src/jsonl.ts";
import { resolve } from "../src/resolve.ts";
import type { Located, LogRecord } from "../src/types.ts";
import { at, cap, del, ev, ids, sup } from "./helpers/records.ts";

const H = "Metrics/events/2026-11/relay.jsonl";
const M = "Metrics/events/2026-11/mac.jsonl";

describe("resolver", () => {
  test("correction: supersede replaces the event and the original line is unchanged", () => {
    const next = ids();
    const e = ev({ id: next(), attrs: { exercise: "squat", reps: 10, kg: 100 } });
    const relayText = serializeRecords([e]);
    const fix = sup(next(), { ...e, attrs: { ...e.attrs, kg: 90 } });
    const macText = serializeRecords([fix]);
    const view = resolve([...parseEventFile(relayText, H).records, ...parseEventFile(macText, M).records]);
    expect(view.events).toHaveLength(1);
    expect(view.events[0]!.attrs.kg).toBe(90);
    expect(view.events[0]!.id).toBe(e.id);
    // No API touched the original line.
    expect(relayText).toBe(serializeRecords([e]));
    expect(relayText).toContain(`"kg":100`);
  });

  test("two supersedes for one target: the one with the greater id wins, whatever the order", () => {
    const next = ids();
    const e = ev({ id: next(), attrs: { reps: 10, kg: 100 } });
    const s1 = sup(next(), { ...e, attrs: { reps: 10, kg: 90 } });
    const s2 = sup(next(), { ...e, attrs: { reps: 10, kg: 95 } });
    for (const order of [[e, s1, s2], [s2, e, s1], [s1, s2, e], [s2, s1, e]]) {
      const view = resolve(order.map((r, i) => at(r, H, i + 1)));
      expect(view.events.map((x) => x.attrs.kg)).toEqual([95]);
    }
  });

  test("supersede may move an event in time; date stays as written in the corrected event", () => {
    const next = ids();
    const a = ev({ id: next(), ts: "2026-11-19T10:00:00Z" });
    const b = ev({ id: next(), ts: "2026-11-19T12:00:00Z" });
    const s = sup(next(), ev({ id: a.id, ts: "2026-11-19T14:00:00Z" }));
    const view = resolve([at(a), at(b), at(s)]);
    expect(view.events.map((x) => x.id)).toEqual([b.id, a.id]);
  });

  test("deletion: delete drops the event and a later supersede does not bring it back", () => {
    const next = ids();
    const e = ev({ id: next() });
    const keep = ev({ id: next() });
    const d = del(next(), e.id);
    const s = sup(next(), { ...e, attrs: { kg: 1 } });
    expect(d.id < s.id).toBe(true);
    const view = resolve([at(e, H, 1), at(keep, H, 2), at(d, M, 1), at(s, M, 2)]);
    expect(view.events.map((x) => x.id)).toEqual([keep.id]);
    expect(view.eventById.has(e.id)).toBe(false);
    expect(view.deletedIds.has(e.id)).toBe(true);
    expect(view.warnings).toEqual([]);
  });

  test("dangling supersede and delete targets are warnings, not errors", () => {
    const next = ids();
    const e = ev({ id: next() });
    const ghost = ev({ id: next() });
    const s = sup(next(), ghost);
    const d = del(next(), ghost.id);
    const view = resolve([at(e, H, 1), at(s, M, 7), at(d, M, 8)]);
    expect(view.events.map((x) => x.id)).toEqual([e.id]);
    expect(view.warnings.map((w) => [w.severity, w.code, w.file, w.line])).toEqual([
      ["warning", "dangling-target", M, 7],
      ["warning", "dangling-target", M, 8],
    ]);
  });

  test("duplicate id keeps the first seen and is reported as a warning", () => {
    const e = ev({ id: "01KAM8X0000000000000000001", attrs: { n: 1 } });
    const dup = ev({ id: "01KAM8X0000000000000000001", attrs: { n: 2 } });
    const view = resolve([at(e, H, 1), at(dup, M, 4)]);
    expect(view.events.map((x) => x.attrs.n)).toEqual([1]);
    expect(view.warnings.map((w) => [w.severity, w.code, w.file, w.line])).toEqual([["warning", "duplicate-id", M, 4]]);
  });

  test("interleaved writers: events from two files come out ordered by ts then id, whatever the file order", () => {
    const next = ids();
    const t = (h: number, m = 0) => `2026-11-19T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000Z`;
    // Ids are minted in an order unrelated to ts; two events share a ts.
    const h1 = ev({ id: next(), ts: t(9), src: "relay" });
    const h2 = ev({ id: next(), ts: t(11), src: "relay" });
    const m1 = ev({ id: next(), ts: t(10), src: "mac" });
    const m2 = ev({ id: next(), ts: t(11), src: "mac" });
    const h3 = ev({ id: next(), ts: t(8), src: "relay" });
    const relay = parseEventFile(serializeRecords([h1, h2, h3]), H).records;
    const mac = parseEventFile(serializeRecords([m1, m2]), M).records;
    const expected = [h3.id, h1.id, m1.id, h2.id, m2.id];
    const a = resolve([...relay, ...mac]).events.map((e) => e.id);
    const b = resolve([...mac, ...relay]).events.map((e) => e.id);
    const c = resolve([...mac].reverse().concat([...relay].reverse())).events.map((e) => e.id);
    expect(a).toEqual(expected);
    expect(b).toEqual(expected);
    expect(c).toEqual(expected);
  });

  test("captures, dedupe keys and live events of a capture", () => {
    const next = ids();
    const c1 = cap(next(), "first", { dedupe_key: "tg:1" });
    const c2 = cap(next(), "second");
    const e1 = ev({ id: next(), capture: c1.id, dedupe_key: "tg:1:1", ts: "2026-11-19T10:00:00Z" });
    const e2 = ev({ id: next(), capture: c1.id, dedupe_key: "tg:1:2", ts: "2026-11-19T09:00:00Z" });
    const e3 = ev({ id: next(), capture: c1.id, dedupe_key: "tg:1:3" });
    const fixed = sup(next(), { ...e1, attrs: { kg: 5 }, dedupe_key: "fix:inner" });
    const gone = del(next(), e3.id);
    const view = resolve([at(c2), at(e1), at(e2), at(e3), at(fixed), at(gone), at(c1)]);
    expect(view.captures.map((c) => c.id)).toEqual([c1.id, c2.id]);
    expect(view.captureById.get(c1.id)!.text).toBe("first");
    expect([...view.dedupeKeys].sort()).toEqual(["fix:inner", "tg:1", "tg:1:1", "tg:1:2", "tg:1:3"]);
    const live = view.liveEventsOfCapture(c1.id);
    expect(live.map((e) => e.id)).toEqual([e2.id, e1.id]);
    expect(live[1]!.attrs).toEqual({ kg: 5 });
    expect(view.liveEventsOfCapture(c2.id)).toEqual([]);
    expect(view.liveEventsOfCapture("nope")).toEqual([]);
  });

  test("accepts any iterable and leaves input records untouched", () => {
    const next = ids();
    const e = ev({ id: next() });
    const s = sup(next(), { ...e, attrs: { kg: 9 } });
    const input: Located<LogRecord>[] = [at(e), at(s)];
    const snapshot = JSON.stringify(input);
    resolve(new Set(input));
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});
