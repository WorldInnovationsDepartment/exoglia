// Unit tests of the batch planner (no git, no files): shape validation, resolution, units,
// ranges, time, sessions and set indexes, dedupe, decisions, and the summary text.

import { describe, expect, test } from "bun:test";
import {
  buildEvent,
  buildRegistry,
  createUlidFactory,
  resolve,
  type EventRecord,
  type Located,
  type LogRecord,
  type RegistryRecord,
} from "@exoglia/core";
import { realNotes } from "../../core/test/helpers/metric-notes.ts";
import { parseBatch, parseBatchJson, planBatch, validateEventFields, type Batch, type BatchPlan, type PlanVault } from "../src/batch.ts";
import { formatNumber, renderEventGroups, renderLoggedSummary, renderPendingMessage } from "../src/summary.ts";

const NOW = new Date("2026-11-23T10:00:00.000Z");
let seq = 0;
const rid = () => `01KA${String(++seq).padStart(22, "0")}`;

function entity(name: string, aliases: string[] = [], metric = "gym.set", kind = "exercise"): RegistryRecord {
  return { kind: "entity", id: rid(), recorded_at: "2026-11-01T00:00:00.000Z", src: "seed", metric, entity_kind: kind, name, tags: [], aliases };
}

function state(registry: RegistryRecord[] = [], log: LogRecord[] = []): PlanVault {
  const notes = realNotes();
  const registryRecords: Located<RegistryRecord>[] = registry.map((record, i) => ({ record, file: "Metrics/registry/seed.jsonl", line: i + 1 }));
  const located: Located<LogRecord>[] = log.map((record, i) => ({ record, file: "Metrics/events/2026-11/seed.jsonl", line: i + 1 }));
  return { log: resolve(located), registry: buildRegistry({ notes, records: registryRecords }), registryRecords, files: { notes } };
}

function plan(batch: unknown, vault: PlanVault = state(), opts: { tz?: string; now?: Date } = {}): BatchPlan {
  const p = parseBatch(batch);
  if (!p.ok) throw new Error(p.errors.map((e) => e.message).join("; "));
  return planBatch({ batch: p.batch, vault, writer: "mac", defaultTz: opts.tz ?? "Europe/Kyiv", now: opts.now ?? NOW, newId: createUlidFactory({ now: () => NOW.getTime() }) });
}

const set = (exercise: string, reps: number, kg?: number | null, extra: Record<string, unknown> = {}) => ({
  metric: "gym.set",
  attrs: { exercise, reps, ...(kg === undefined ? {} : { kg }), ...extra },
});

describe("batch shape", () => {
  const errs = (raw: unknown) => {
    const r = parseBatch(raw);
    return r.ok ? [] : r.errors;
  };
  test("unknown top-level field is named", () => {
    expect(errs({ text: "x", events: [{ metric: "sport.boxing", value: 1 }], create_metric: true })).toEqual([
      expect.objectContaining({ event: null, field: "create_metric", code: "unknown-field" }),
    ]);
  });
  test("unknown event field and unknown suggest field are named with the event number", () => {
    const e = errs({ text: "x", events: [{ metric: "sport.boxing", value: 1 }, { metric: "sport.boxing", valeu: 1, suggest: { colour: "red" } }] });
    expect(e.map((x) => [x.event, x.field, x.code])).toEqual([
      [2, "valeu", "unknown-field"],
      [2, "suggest.colour", "unknown-field"],
    ]);
    expect(e[0]?.message).toContain("event 2");
  });
  test("missing text, empty text, empty events, missing events", () => {
    expect(errs({ events: [{ metric: "sport.boxing", value: 1 }] })[0]).toMatchObject({ field: "text", code: "missing-field" });
    expect(errs({ text: "  ", events: [{ metric: "sport.boxing", value: 1 }] })[0]).toMatchObject({ field: "text", code: "empty-text" });
    expect(errs({ text: "x", events: [] })[0]).toMatchObject({ field: "events", code: "empty-events" });
    expect(errs({ text: "x" })[0]).toMatchObject({ field: "events", code: "missing-field" });
  });
  test("both or neither of metric/name", () => {
    expect(errs({ text: "x", events: [{ metric: "sport.boxing", name: "boxing", value: 1 }] })[0]).toMatchObject({ event: 1, code: "metric-and-name" });
    expect(errs({ text: "x", events: [{ value: 1 }] })[0]).toMatchObject({ event: 1, code: "no-metric" });
  });
  test("invalid tz and invalid JSON", () => {
    expect(errs({ text: "x", tz: "Mars/Olympus", events: [{ metric: "sport.boxing", value: 1 }] })[0]).toMatchObject({ field: "tz", code: "bad-timezone" });
    const j = parseBatchJson("{not json");
    expect(j.ok).toBe(false);
    if (!j.ok) expect(j.errors[0]).toMatchObject({ event: null, code: "invalid-json" });
  });
  test("every problem is returned, and a partial batch keeps event positions", () => {
    const r = parseBatch({ text: "", tz: "Nowhere", events: [{ metric: "sport.boxing", value: 1 }, { foo: 1 }] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.map((e) => e.code)).toEqual(["empty-text", "bad-timezone", "unknown-field", "no-metric"]);
    expect(r.partial?.invalid).toEqual([2]);
    expect(r.partial?.batch.events).toHaveLength(2);
  });
});

describe("units and ranges", () => {
  test("1.5 h of boxing is stored as 90 min; 90 min stays 90", () => {
    const p = plan({ text: "boxing 1.5 h", events: [{ metric: "sport.boxing", value: 1.5, unit: "h" }, { name: "boxing", value: 90, unit: "min" }] });
    expect(p.outcome).toBe("logged");
    expect(p.records.map((r) => r.value)).toEqual([90, 90]);
  });
  test("a set with 1,000 kg is rejected with the allowed range", () => {
    const p = plan({ text: "x", events: [set("bench press", 5, 1000)] }, state([entity("bench press")]));
    expect(p.outcome).toBe("error");
    expect(p.errors).toEqual([expect.objectContaining({ event: 1, field: "attrs.kg", code: "out-of-range" })]);
    expect(p.errors[0]?.message).toContain("0 < kg ≤ 500");
    expect(p.records).toEqual([]);
  });
  test("15 sets with one negative rep count: every error names its set and the range 1..1000", () => {
    const events = Array.from({ length: 15 }, (_, i) => set("bench press", i === 6 ? -3 : 10, 60));
    const p = plan({ text: "x", events }, state([entity("bench press")]));
    expect(p.outcome).toBe("error");
    expect(p.errors).toHaveLength(1);
    expect(p.errors[0]).toMatchObject({ event: 7, field: "attrs.reps" });
    expect(p.errors[0]?.message).toMatch(/^event 7: .*1\.\.1000/);
  });
  test("all errors are listed, not just the first", () => {
    const p = plan({ text: "x", events: [set("bench press", 0, 60), { name: "boxing", value: 2000 }, { metric: "nope" }] }, state([entity("bench press")]));
    expect(p.errors.map((e) => e.event)).toEqual([1, 2, 3]);
  });
  test("lb is converted to kg with at most 3 decimals", () => {
    const p = plan({ text: "x", events: [set("bench press", 5, undefined, { lb: 225 })] }, state([entity("bench press")]));
    expect(p.records[0]?.attrs).toEqual({ exercise: "bench press", set_index: 1, reps: 5, kg: 102.058 });
  });
});

describe("time", () => {
  test("backfill: at 2026-10-31 gets date 2026-10-31 and 12:00 local", () => {
    const p = plan({ text: "x", events: [{ metric: "sport.boxing", value: 60, at: "2026-10-31" }] });
    expect(p.records[0]).toMatchObject({ date: "2026-10-31", ts: "2026-10-31T10:00:00.000Z", tz: "Europe/Kyiv" });
  });
  test("a local date-time is read in the batch tz, not the default", () => {
    const p = plan({ text: "x", tz: "America/New_York", events: [{ metric: "sport.boxing", value: 60, at: "2026-11-20T18:00" }] });
    expect(p.records[0]).toMatchObject({ ts: "2026-11-20T23:00:00.000Z", tz: "America/New_York", date: "2026-11-20" });
  });
  test("00:30 Kyiv lands on that local day although UTC is the day before", () => {
    const p = plan({ text: "x", events: [{ metric: "sport.boxing", value: 30, at: "2026-11-20T00:30" }] });
    expect(p.records[0]).toMatchObject({ ts: "2026-11-19T22:30:00.000Z", date: "2026-11-20" });
  });
  test("no at means now", () => {
    const p = plan({ text: "x", events: [{ metric: "sport.boxing", value: 30 }] });
    expect(p.records[0]).toMatchObject({ ts: NOW.toISOString(), date: "2026-11-23", recorded_at: NOW.toISOString() });
  });
  test("a bad at is an error naming the event", () => {
    const p = plan({ text: "x", events: [{ metric: "sport.boxing", value: 30 }, { metric: "sport.boxing", value: 30, at: "yesterday" }] });
    expect(p.errors).toEqual([expect.objectContaining({ event: 2, field: "at" })]);
  });
});

describe("sessions and set index", () => {
  test("identical sets get different ids; set_index runs per exercise; one session per day", () => {
    const v = state([entity("bench press"), entity("squat")]);
    const p = plan({ text: "x", events: [set("bench press", 10, 60), set("bench press", 10, 60), set("squat", 5, 100), set("bench press", 8, 70)] }, v);
    expect(p.outcome).toBe("logged");
    const ids = p.records.map((r) => r.id);
    expect(new Set(ids).size).toBe(4);
    expect(p.records.map((r) => r.attrs.set_index)).toEqual([1, 2, 1, 3]);
    expect(new Set(p.records.map((r) => r.session)).size).toBe(1);
    expect(p.capture?.id && p.capture.id < ids[0]!).toBe(true);
  });
  test("set_index continues from the log, the session is reused, another day gets another session", () => {
    const old = (n: number, date: string, session: string): EventRecord => {
      const r = buildEvent({ id: rid(), ts: `${date}T10:00:00.000Z`, tz: "Europe/Kyiv", recorded_at: `${date}T10:00:00.000Z`, metric: "gym.set", attrs: { exercise: "bench press", set_index: n, reps: 5 }, src: "seed", session });
      if (!r.ok) throw new Error("bad fixture");
      return r.value;
    };
    const S = "01KA5E5510N000000000000000";
    const OLD = "01KA01D0000000000000000000";
    const v = state([entity("bench press")], [old(1, "2026-11-23", S), old(2, "2026-11-23", S), old(1, "2026-11-22", OLD)]);
    const p = plan({ text: "x", events: [set("bench press", 5, 60), { ...set("bench press", 5, 60), at: "2026-11-21" }] }, v);
    expect(p.records[0]).toMatchObject({ session: S, attrs: { set_index: 3 } });
    expect(p.records[1]?.attrs.set_index).toBe(1);
    expect(p.records[1]?.session).not.toBe(S);
    expect(p.records[1]?.session).not.toBe(OLD);
  });
  test("an explicit set_index is kept", () => {
    const p = plan({ text: "x", events: [set("bench press", 5, 60, { set_index: 4 })] }, state([entity("bench press")]));
    expect(p.records[0]?.attrs.set_index).toBe(4);
  });
});

describe("dedupe", () => {
  const b = { text: "boxing", dedupe: "tg:1:2", events: [{ metric: "sport.boxing", value: 30 }, { metric: "sport.boxing", value: 40 }, { metric: "sport.boxing", value: 50 }] };
  test("keys are <dedupe>:<i> and the capture carries <dedupe>", () => {
    const p = plan(b);
    expect(p.capture?.dedupe_key).toBe("tg:1:2");
    expect(p.records.map((r) => r.dedupe_key)).toEqual(["tg:1:2:1", "tg:1:2:2", "tg:1:2:3"]);
  });
  test("all keys present -> duplicate; some present -> only the rest", () => {
    const first = plan(b);
    const v = state([], [first.capture!, ...first.records]);
    expect(plan(b, v).outcome).toBe("duplicate");
    const v2 = state([], [first.capture!, ...first.records.slice(0, 2)]);
    const p = plan(b, v2);
    expect(p.outcome).toBe("logged");
    expect(p.skipped).toEqual([1, 2]);
    expect(p.records.map((r) => [r.value, r.dedupe_key])).toEqual([[50, "tg:1:2:3"]]);
  });
});

describe("resolution and decisions", () => {
  test("Boxing resolves to sport.boxing without asking", () => {
    const p = plan({ text: "Boxing 60", events: [{ name: "Boxing", value: 60 }] });
    expect(p.outcome).toBe("logged");
    expect(p.records[0]?.metric).toBe("sport.boxing");
  });
  test("an exact entity alias is replaced by the canonical name", () => {
    const p = plan({ text: "x", events: [set("Dumbbell  Press", 16, 56)] }, state([entity("dumbbell bench press", ["dumbbell press"])]));
    expect(p.records[0]?.attrs.exercise).toBe("dumbbell bench press");
  });
  test("an unknown exercise is proposed as an entity of gym.set, never as a metric", () => {
    const p = plan({ text: "x", events: [set("Cable  Fly", 12, 20), set("cable fly", 12, 20)] });
    expect(p.outcome).toBe("pending");
    expect(p.decisions).toEqual([
      { kind: "create_entity", events: [1, 2], metric: "gym.set", entity_kind: "exercise", name: "cable fly", tags: [], aliases: [], from: "Cable  Fly" },
    ]);
  });
  test("entity tags come from suggest", () => {
    const p = plan({ text: "x", events: [{ ...set("cable fly", 12, 20), suggest: { tags: ["chest"] } }] });
    expect(p.decisions[0]).toMatchObject({ kind: "create_entity", tags: ["chest"] });
  });
  test("a close entity name asks once for all events that use it", () => {
    const p = plan({ text: "x", events: [set("bech press", 10, 60), set("bech press", 8, 70)] }, state([entity("bench press")]));
    expect(p.outcome).toBe("pending");
    expect(p.decisions).toEqual([{ kind: "alias", events: [1, 2], reason: "close", alias: "bech press", metric: "gym.set", entity_kind: "exercise", name: "bench press" }]);
  });
  test("same_as turns an unknown entity into an alias question; an unknown same_as is an error", () => {
    const v = state([entity("dumbbell bench press")]);
    const p = plan({ text: "x", events: [{ ...set("dumbbell press", 16, 56), same_as: "dumbbell bench press" }] }, v);
    expect(p.decisions).toEqual([
      { kind: "alias", events: [1], reason: "same_as", alias: "dumbbell press", metric: "gym.set", entity_kind: "exercise", name: "dumbbell bench press" },
    ]);
    const bad = plan({ text: "x", events: [{ ...set("dumbbell press", 16, 56), same_as: "dumbell press machine" }] }, v);
    expect(bad.outcome).toBe("error");
    expect(bad.errors[0]).toMatchObject({ event: 1, field: "same_as", code: "unknown-same-as" });
  });
  test("same_as on an unknown metric name aliases the metric", () => {
    const p = plan({ text: "x", events: [{ name: "kickboxing", value: 60, same_as: "sport.boxing" }] });
    expect(p.decisions).toEqual([{ kind: "alias", events: [1], reason: "same_as", alias: "kickboxing", metric: "sport.boxing" }]);
  });
  test("a new sport is a create_metric proposal (from name + suggest, or from a well-formed id)", () => {
    const p = plan({ text: "sparring 40 min", events: [{ name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring" } }] });
    expect(p.outcome).toBe("pending");
    expect(p.decisions[0]).toMatchObject({ kind: "create_metric", metric: "sport.sparring", name: "sparring", def: { value_type: "duration", unit: "min", agg: "sum", aliases: ["sparring"] } });
    const q = plan({ text: "x", events: [{ metric: "sport.sparring", value: 40, unit: "min" }] });
    expect(q.decisions[0]).toMatchObject({ kind: "create_metric", metric: "sport.sparring", def: { title: "Sparring" } });
  });
  test("an undeclared malformed metric id without suggest is an error", () => {
    const p = plan({ text: "x", events: [{ metric: "Boxing", value: 40 }] });
    expect(p.errors[0]).toMatchObject({ event: 1, field: "metric", code: "unknown-metric" });
  });
  test("a Cyrillic name with no suggest.metric cannot be proposed (error asks for an id)", () => {
    const p = plan({ text: "x", events: [{ name: "sparring", value: 40, unit: "min" }] });
    expect(p.outcome).toBe("error");
    expect(p.errors[0]?.message).toContain("suggest.metric");
  });
  test("errors win over decisions", () => {
    const p = plan({ text: "x", events: [set("bech press", 10, 600)] }, state([entity("bench press")]));
    expect(p.outcome).toBe("error");
  });
});

describe("validateEventFields (for exo fix)", () => {
  const reg = state([entity("bench press", ["press"])]).registry;
  test("validates and normalises one event without a batch", () => {
    const r = validateEventFields(reg, { metric: "gym.set", attrs: { exercise: "Press", reps: 5, lb: 100 }, ts: "2026-11-19T16:42:00Z", tz: "Europe/Kyiv" });
    expect(r).toEqual({ ok: true, value: { metric: "gym.set", attrs: { exercise: "bench press", reps: 5, kg: 45.359 }, ts: "2026-11-19T16:42:00.000Z", tz: "Europe/Kyiv", date: "2026-11-19" } });
    const b = validateEventFields(reg, { metric: "sport.boxing", value: 2, unit: "h", at: "2026-10-31", tz: "Europe/Kyiv" });
    expect(b.ok && b.value).toMatchObject({ value: 120, date: "2026-10-31" });
  });
  test("reports range problems, unknown metrics and unresolved entities", () => {
    const r = validateEventFields(reg, { metric: "gym.set", attrs: { exercise: "bech press", reps: 0 }, ts: "2026-11-19T16:42:00Z", tz: "Europe/Kyiv" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.field)).toEqual(["attrs.exercise", "attrs.reps"]);
    expect(validateEventFields(reg, { metric: "sport.sparring", value: 1, ts: "2026-11-19T16:42:00Z", tz: "UTC" }).ok).toBe(false);
  });
});

describe("summary text", () => {
  const lookup = (m: string) => state().registry.metric(m);
  test("numbers have no trailing zeros", () => {
    expect([formatNumber(56), formatNumber(56.5), formatNumber(102.058), formatNumber(82.40000001)]).toEqual(["56", "56.5", "102.058", "82.4"]);
  });
  test("groups by metric and date, then entity; bodyweight is BW; entity-valued events", () => {
    const lines = renderEventGroups(
      [
        { metric: "gym.set", date: "2026-11-19", attrs: { exercise: "pull-up", reps: 10, kg: null } },
        { metric: "gym.set", date: "2026-11-19", attrs: { exercise: "bench press", reps: 16, kg: 56 } },
        { metric: "gym.set", date: "2026-11-19", attrs: { exercise: "pull-up", reps: 8 } },
        { metric: "food.meal", date: "2026-11-19", value: 350, attrs: { item: "soup" } },
        { metric: "sport.boxing", date: "2026-11-18", value: 90, attrs: {} },
      ],
      lookup,
    );
    expect(lines).toEqual([
      "gym.set · 2026-11-19",
      "  pull-up: 10×BW, 8×BW",
      "  bench press: 16×56 kg",
      "food.meal · 2026-11-19",
      "  soup: 350 kcal",
      "sport.boxing · 2026-11-18",
      "  90 min",
    ]);
  });
  test("logged, dry-run and pending texts", () => {
    const ev = [{ metric: "sport.boxing", date: "2026-11-18", value: 90, attrs: {} }];
    expect(renderLoggedSummary({ capture: "C1", events: ev, metricOf: lookup, skipped: 0, syncLine: "Synced." })).toBe(
      "Logged 1 event · capture C1\nsport.boxing · 2026-11-18\n  90 min\nUndo: exo undo C1\nSynced.",
    );
    expect(renderLoggedSummary({ capture: null, events: ev, metricOf: lookup, skipped: 2 })).toBe(
      "Dry run: nothing was stored.\nWould log 1 event\nsport.boxing · 2026-11-18\n  90 min\nWould skip 2 events already logged.",
    );
    const p = plan({ text: "x", events: [set("bech press", 10, 60), { name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring" } }] }, state([entity("bench press")]));
    expect(renderPendingMessage("P1", p.decisions)).toBe(
      [
        "Nothing logged yet. Confirmation needed (proposal P1, valid 24 h):",
        '1. "bech press" → did you mean "bench press"? (gym.set exercise)',
        '2. Create metric sport.sparring: duration in min, sum, alias "sparring"',
        "Ask the user once. If they agree: exo confirm P1",
        "Otherwise resend the batch with corrections.",
      ].join("\n"),
    );
  });
});

test("Batch type accepts the README example", () => {
  const b: Batch = {
    text: "dumbbell press 16x56, 8x68; boxing yesterday 90 min",
    dedupe: "tg:42:1001",
    tz: "Europe/Kyiv",
    events: [set("dumbbell press", 16, 56), set("dumbbell press", 8, 68), { name: "boxing", value: 90, unit: "min", at: "2026-11-18" }],
  };
  expect(parseBatch(b).ok).toBe(true);
});
