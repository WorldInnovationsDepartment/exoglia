import { describe, expect, test } from "bun:test";
import {
  buildEvent,
  validateAlias,
  validateCreated,
  validateEntity,
  validateEvent,
  validateLogRecord,
  validateRegistryRecord,
  validateSupersede,
} from "../src/records.ts";
import { localToUtc } from "../src/time.ts";
import { resolve } from "../src/resolve.ts";
import type { Problem, Result } from "../src/types.ts";
import { at, ids, RECORDED, unwrap } from "./helpers/records.ts";

const KYIV = "Europe/Kyiv";

function codes<T>(r: Result<T>): string[] {
  return r.ok ? [] : r.problems.map((p: Problem) => p.code);
}
function fields<T>(r: Result<T>): (string | undefined)[] {
  return r.ok ? [] : r.problems.map((p: Problem) => p.field);
}

const goodEvent = {
  kind: "event",
  id: "01KAM8X0000000000000000001",
  ts: "2026-11-19T16:42:00.000Z",
  recorded_at: "2026-11-19T16:50:02.000Z",
  tz: KYIV,
  date: "2026-11-19",
  metric: "gym.set",
  attrs: { exercise: "dumbbell bench press", set_index: 1, reps: 16, kg: 56 },
  src: "relay",
  session: "01KAM8X0000000000000000009",
  capture: "01KAM8X0000000000000000000",
  dedupe_key: "tg:42:1001:1",
};

describe("event records", () => {
  test("a gym set at 18:42 Kyiv on 2026-11-19 has ts 16:42Z and date 2026-11-19", () => {
    const e = unwrap(
      buildEvent({
        id: "01KAM8X0000000000000000001",
        ts: localToUtc("2026-11-19T18:42", KYIV)!,
        tz: KYIV,
        recorded_at: RECORDED,
        metric: "gym.set",
        attrs: { exercise: "dumbbell bench press", reps: 16, kg: 56 },
        src: "relay",
      }),
    );
    expect(e.ts).toBe("2026-11-19T16:42:00.000Z");
    expect(e.date).toBe("2026-11-19");
    expect(e.tz).toBe(KYIV);
    expect(e.metric).toBe("gym.set");
    expect(e.attrs).toEqual({ exercise: "dumbbell bench press", reps: 16, kg: 56 });
  });

  test("late-night event: 00:30 Kyiv on 2026-11-20 has ts on 2026-11-19 UTC and date 2026-11-20", () => {
    const e = unwrap(
      buildEvent({
        id: "01KAM8X0000000000000000002",
        ts: localToUtc("2026-11-20T00:30", KYIV)!,
        tz: KYIV,
        recorded_at: RECORDED,
        metric: "sport.boxing",
        value: 60,
        src: "relay",
      }),
    );
    expect(e.ts.slice(0, 10)).toBe("2026-11-19");
    expect(e.date).toBe("2026-11-20");
    expect(e.attrs).toEqual({});
  });

  test("backfill: an event dated 2026-10-31 is valid in any month file", () => {
    const e = unwrap(
      buildEvent({
        id: "01KAM8X0000000000000000003",
        ts: localToUtc("2026-10-31T19:00", KYIV)!,
        tz: KYIV,
        recorded_at: "2026-11-04T08:00:00.000Z",
        metric: "sport.boxing",
        value: 90,
        src: "relay",
      }),
    );
    expect(e.date).toBe("2026-10-31");
    expect(validateEvent(e).ok).toBe(true);
  });

  test("identical sets get different ids and both survive resolution", () => {
    const next = ids();
    const attrs = { exercise: "dumbbell bench press", reps: 10, kg: 60 };
    const a = unwrap(buildEvent({ id: next(), ts: "2026-11-19T16:42:00Z", tz: KYIV, recorded_at: RECORDED, metric: "gym.set", attrs, src: "relay" }));
    const b = unwrap(buildEvent({ id: next(), ts: "2026-11-19T16:42:00Z", tz: KYIV, recorded_at: RECORDED, metric: "gym.set", attrs, src: "relay" }));
    expect(a.id).not.toBe(b.id);
    const view = resolve([at(a, "f", 1), at(b, "f", 2)]);
    expect(view.events.map((e) => e.id)).toEqual([a.id, b.id]);
    expect(view.warnings).toEqual([]);
  });

  test("the README example event is valid", () => {
    expect(validateEvent(goodEvent)).toEqual({ ok: true, value: goodEvent as never });
  });

  test("instants are normalised and unknown extra fields preserved", () => {
    const r = unwrap(validateEvent({ ...goodEvent, ts: "2026-11-19T18:42:00+02:00", future_field: { x: 1 } }));
    expect(r.ts).toBe("2026-11-19T16:42:00.000Z");
    expect((r as unknown as Record<string, unknown>).future_field).toEqual({ x: 1 });
  });

  test("missing required fields are reported per field", () => {
    const r = validateEvent({ kind: "event" });
    expect(codes(r).every((c) => c === "missing-field")).toBe(true);
    expect(fields(r).sort()).toEqual(["attrs", "date", "id", "metric", "recorded_at", "src", "ts", "tz"]);
  });

  test("field checks: ids, instants, zone, date, metric, attrs, value, src", () => {
    expect(codes(validateEvent({ ...goodEvent, id: "abc" }))).toEqual(["bad-id"]);
    expect(codes(validateEvent({ ...goodEvent, session: "01kam8x0000000000000000009" }))).toEqual(["bad-id"]);
    expect(codes(validateEvent({ ...goodEvent, capture: 7 }))).toEqual(["bad-id"]);
    expect(codes(validateEvent({ ...goodEvent, ts: "2026-11-19T16:42:00" }))).toEqual(["bad-instant"]);
    expect(codes(validateEvent({ ...goodEvent, recorded_at: "now" }))).toEqual(["bad-instant"]);
    expect(codes(validateEvent({ ...goodEvent, tz: "Kyiv" }))).toEqual(["bad-timezone"]);
    expect(codes(validateEvent({ ...goodEvent, date: "2026-11-20" }))).toEqual(["date-mismatch"]);
    expect(codes(validateEvent({ ...goodEvent, date: "19.11.2026" }))).toEqual(["bad-date"]);
    expect(codes(validateEvent({ ...goodEvent, metric: "Gym" }))).toEqual(["bad-metric"]);
    expect(codes(validateEvent({ ...goodEvent, metric: "gym" }))).toEqual(["bad-metric"]);
    expect(codes(validateEvent({ ...goodEvent, attrs: [] }))).toEqual(["bad-type"]);
    expect(codes(validateEvent({ ...goodEvent, attrs: null }))).toEqual(["bad-type"]);
    expect(codes(validateEvent({ ...goodEvent, value: "90" }))).toEqual(["bad-value"]);
    expect(codes(validateEvent({ ...goodEvent, value: null }))).toEqual(["bad-value"]);
    expect(codes(validateEvent({ ...goodEvent, src: "Mac" }))).toEqual(["bad-src"]);
    expect(codes(validateEvent({ ...goodEvent, src: "a".repeat(33) }))).toEqual(["bad-src"]);
    expect(codes(validateEvent({ ...goodEvent, dedupe_key: 5 }))).toEqual(["bad-type"]);
    expect(codes(validateEvent({ ...goodEvent, kind: "capture" }))).toEqual(["bad-field"]);
    expect(codes(validateEvent("not an object"))).toEqual(["not-object"]);
  });

  test("messages name the field", () => {
    const r = validateEvent({ ...goodEvent, date: "2026-11-20" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problems[0]!.field).toBe("date");
      expect(r.problems[0]!.message).toContain("date");
      expect(r.problems[0]!.message).toContain("2026-11-19");
    }
  });

  test("date mismatch is checked against the normalised ts", () => {
    // 23:30 UTC on the 19th is the 20th in Kyiv.
    expect(validateEvent({ ...goodEvent, ts: "2026-11-19T23:30:00Z", date: "2026-11-20" }).ok).toBe(true);
    expect(codes(validateEvent({ ...goodEvent, ts: "2026-11-19T23:30:00Z", date: "2026-11-19" }))).toEqual(["date-mismatch"]);
  });

  test("buildEvent never asks the caller for date and reports only real causes", () => {
    const r = buildEvent({ id: "01KAM8X0000000000000000001", ts: "tomorrow", tz: KYIV, recorded_at: RECORDED, metric: "gym.set", src: "relay" });
    expect(codes(r)).toEqual(["bad-instant"]);
  });
});

describe("other log kinds", () => {
  test("supersede: event must be a valid event whose id equals target", () => {
    const base = { kind: "supersede", id: "01KAN0A0000000000000000000", recorded_at: RECORDED, src: "mac", target: goodEvent.id };
    const ok = unwrap(validateSupersede({ ...base, event: goodEvent }));
    expect(ok.event).toEqual(goodEvent as never);
    expect(codes(validateSupersede({ ...base, event: { ...goodEvent, id: "01KAM8X0000000000000000077" } }))).toEqual(["target-mismatch"]);
    const bad = validateSupersede({ ...base, event: { ...goodEvent, date: "2026-11-01" } });
    expect(codes(bad)).toEqual(["date-mismatch"]);
    expect(fields(bad)).toEqual(["event.date"]);
    expect(codes(validateSupersede({ ...base, event: "x" }))).toEqual(["bad-type"]);
    expect(codes(validateSupersede({ ...base, target: "x", event: goodEvent }))).toEqual(["bad-id"]);
  });

  test("supersede: inner event without kind is accepted and given kind event", () => {
    const { kind: _k, ...inner } = goodEvent;
    const r = unwrap(validateSupersede({ kind: "supersede", id: "01KAN0A0000000000000000000", recorded_at: RECORDED, src: "mac", target: goodEvent.id, event: inner }));
    expect(r.event.kind).toBe("event");
  });

  test("capture, delete and dispatch", () => {
    expect(validateLogRecord({ kind: "capture", id: "01KAM8X0000000000000000000", recorded_at: RECORDED, src: "relay", text: "" }).ok).toBe(true);
    expect(codes(validateLogRecord({ kind: "capture", id: "01KAM8X0000000000000000000", recorded_at: RECORDED, src: "relay" }))).toEqual(["missing-field"]);
    expect(validateLogRecord({ kind: "delete", id: "01KAN0B0000000000000000000", recorded_at: RECORDED, src: "mac", target: goodEvent.id }).ok).toBe(true);
    expect(codes(validateLogRecord({ kind: "delete", id: "01KAN0B0000000000000000000", recorded_at: RECORDED, src: "mac" }))).toEqual(["missing-field"]);
    expect(codes(validateLogRecord({ kind: "entity" }))).toEqual(["unknown-kind"]);
    expect(codes(validateLogRecord({ id: "x" }))).toEqual(["missing-field"]);
    expect(codes(validateLogRecord([]))).toEqual(["not-object"]);
  });
});

describe("registry kinds", () => {
  const base = { id: "01KAM8X0000000000000000010", recorded_at: RECORDED, src: "relay" };

  test("entity", () => {
    const e = { kind: "entity", ...base, metric: "gym.set", entity_kind: "exercise", name: "dumbbell bench press", tags: ["chest"], aliases: ["dumbbell press"] };
    expect(validateEntity(e).ok).toBe(true);
    expect(codes(validateEntity({ ...e, tags: "chest" }))).toEqual(["bad-type"]);
    expect(codes(validateEntity({ ...e, aliases: [1] }))).toEqual(["bad-type"]);
    expect(fields(validateEntity({ kind: "entity", ...base })).sort()).toEqual(["aliases", "entity_kind", "metric", "name", "tags"]);
  });

  test("alias and alias-removed", () => {
    const a = { kind: "alias", ...base, alias: "boxing", metric: "sport.boxing" };
    expect(validateAlias(a).ok).toBe(true);
    expect(validateAlias({ ...a, metric: "gym.set", entity_kind: "exercise", name: "bench press" }).ok).toBe(true);
    expect(codes(validateAlias({ ...a, entity_kind: "exercise" }))).toEqual(["missing-field"]);
    expect(validateRegistryRecord({ ...a, kind: "alias-removed" }).ok).toBe(true);
    expect(codes(validateAlias({ ...a, alias: "" }))).toEqual(["bad-value"]);
  });

  test("created", () => {
    const c = { kind: "created", ...base, what: "metric", metric: "sport.sparring", proposal: "01KAN0A0000000000000000000", capture: "01KAM8X0000000000000000000" };
    expect(validateCreated(c).ok).toBe(true);
    expect(codes(validateCreated({ ...c, what: "note" }))).toEqual(["bad-field"]);
    expect(codes(validateCreated({ ...c, capture: undefined }))).toEqual(["missing-field"]);
    expect(codes(validateCreated({ ...c, proposal: "p1" }))).toEqual(["bad-id"]);
  });

  test("event kinds are unknown in registry files", () => {
    const r = validateRegistryRecord(goodEvent);
    expect(codes(r)).toEqual(["unknown-kind"]);
    if (!r.ok) expect(r.problems[0]!.message).toContain("not allowed in registry files");
  });
});
