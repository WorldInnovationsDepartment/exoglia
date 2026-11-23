import { describe, expect, test } from "bun:test";
import {
  addDays,
  isCanonicalInstant,
  isDate,
  isValidTimeZone,
  isoWeek,
  localDate,
  localToUtc,
  monthRange,
  monthRangeOf,
  normalizeInstant,
  resolveAt,
  weekRange,
  weekRangeOf,
} from "../src/time.ts";

const KYIV = "Europe/Kyiv";

describe("instants", () => {
  test("normalises Z and offsets to the canonical form", () => {
    expect(normalizeInstant("2026-11-19T16:42:00Z")).toBe("2026-11-19T16:42:00.000Z");
    expect(normalizeInstant("2026-11-19T18:42:00+02:00")).toBe("2026-11-19T16:42:00.000Z");
    expect(normalizeInstant("2026-11-19T18:42+0200")).toBe("2026-11-19T16:42:00.000Z");
    expect(normalizeInstant("2026-11-19T16:42:00.123456Z")).toBe("2026-11-19T16:42:00.123Z");
    expect(normalizeInstant("2026-11-19T16:42:00.5-01:30")).toBe("2026-11-19T18:12:00.500Z");
    expect(normalizeInstant("2026-11-20T00:30:00.000Z")).toBe("2026-11-20T00:30:00.000Z");
  });

  test("rejects strings without zone information and impossible values", () => {
    for (const s of [
      "2026-11-19T16:42:00",
      "2026-11-19",
      "2026-02-30T00:00:00Z",
      "2026-11-19T24:00:00Z",
      "2026-11-19T16:42:00+25:00",
      "yesterday",
      "",
    ])
      expect(normalizeInstant(s)).toBeNull();
  });

  test("isCanonicalInstant", () => {
    expect(isCanonicalInstant("2026-11-19T16:42:00.000Z")).toBe(true);
    expect(isCanonicalInstant("2026-11-19T16:42:00Z")).toBe(false);
    expect(isCanonicalInstant("2026-13-19T16:42:00.000Z")).toBe(false);
  });
});

describe("zones and local days", () => {
  test("isValidTimeZone accepts IANA names and rejects offsets and junk", () => {
    expect(isValidTimeZone(KYIV)).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidTimeZone("+02:00")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
  });

  test("late-night event: 00:30 Kyiv on 2026-11-20 is on 2026-11-19 in UTC and dated 2026-11-20", () => {
    const ts = localToUtc("2026-11-20T00:30", KYIV)!;
    expect(ts).toBe("2026-11-19T22:30:00.000Z");
    expect(localDate(ts, KYIV)).toBe("2026-11-20");
  });

  test("a gym set at 18:42 Kyiv on 2026-11-19", () => {
    const ts = localToUtc("2026-11-19T18:42", KYIV)!;
    expect(ts).toBe("2026-11-19T16:42:00.000Z");
    expect(localDate(ts, KYIV)).toBe("2026-11-19");
  });

  test("DST gap in Europe/Kyiv on 2026-03-29 picks the later valid instant", () => {
    // 03:00 EET jumps to 04:00 EEST (01:00 UTC); 03:30 does not exist.
    expect(localToUtc("2026-03-29T02:59", KYIV)).toBe("2026-03-29T00:59:00.000Z");
    expect(localToUtc("2026-03-29T03:30", KYIV)).toBe("2026-03-29T01:30:00.000Z"); // = 04:30 EEST
    expect(localToUtc("2026-03-29T04:00", KYIV)).toBe("2026-03-29T01:00:00.000Z");
    expect(localDate("2026-03-29T01:30:00.000Z", KYIV)).toBe("2026-03-29");
  });

  test("DST overlap in Europe/Kyiv on 2026-10-25 picks the earlier instant", () => {
    // 04:00 EEST falls back to 03:00 EET (01:00 UTC); 03:30 happens twice.
    expect(localToUtc("2026-10-25T03:30", KYIV)).toBe("2026-10-25T00:30:00.000Z");
    expect(localToUtc("2026-10-25T02:59", KYIV)).toBe("2026-10-24T23:59:00.000Z");
    expect(localToUtc("2026-10-25T04:00", KYIV)).toBe("2026-10-25T02:00:00.000Z");
  });

  test("localToUtc rejects malformed input", () => {
    expect(localToUtc("2026-11-19 18:42", KYIV)).toBeNull();
    expect(localToUtc("2026-11-19T18:42Z", KYIV)).toBeNull();
    expect(localToUtc("2026-11-19T18:42", "Nowhere/City")).toBeNull();
    expect(localToUtc("2026-02-29T10:00", KYIV)).toBeNull();
  });

  test("localDate throws on bad input", () => {
    expect(() => localDate("2026-11-19T18:42", KYIV)).toThrow();
    expect(() => localDate("2026-11-19T18:42:00Z", "Nowhere/City")).toThrow();
  });
});

describe("resolveAt (batch field `at`)", () => {
  const now = () => Date.UTC(2026, 10, 23, 9, 15, 0);

  test("instant with zone is taken as is", () => {
    expect(resolveAt("2026-11-19T18:42:00+02:00", KYIV, now)).toEqual({ ok: true, value: "2026-11-19T16:42:00.000Z" });
  });
  test("local date-time is taken in tz", () => {
    expect(resolveAt("2026-11-20T00:30", KYIV, now)).toEqual({ ok: true, value: "2026-11-19T22:30:00.000Z" });
    expect(resolveAt("2026-11-20T00:30:15", KYIV, now)).toEqual({ ok: true, value: "2026-11-19T22:30:15.000Z" });
  });
  test("date only is 12:00 local", () => {
    expect(resolveAt("2026-11-18", KYIV, now)).toEqual({ ok: true, value: "2026-11-18T10:00:00.000Z" });
  });
  test("undefined is now", () => {
    expect(resolveAt(undefined, KYIV, now)).toEqual({ ok: true, value: "2026-11-23T09:15:00.000Z" });
  });
  test("bad input and bad zone are problems", () => {
    const r = resolveAt("yesterday", KYIV, now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0]!.code).toBe("bad-instant");
    const z = resolveAt("2026-11-18", "Mars/Base", now);
    expect(z.ok).toBe(false);
    if (!z.ok) expect(z.problems[0]!.code).toBe("bad-timezone");
  });
});

describe("calendar helpers", () => {
  test("isoWeek agrees with SQLite %G-W%V", () => {
    expect(isoWeek("2026-12-31")).toBe("2026-W53");
    expect(isoWeek("2027-01-03")).toBe("2026-W53");
    expect(isoWeek("2027-01-04")).toBe("2027-W01");
    expect(isoWeek("2024-12-30")).toBe("2025-W01");
    expect(isoWeek("2026-11-23")).toBe("2026-W48");
    expect(isoWeek("2021-01-03")).toBe("2020-W53");
  });

  test("week ranges run Monday..Sunday", () => {
    expect(weekRange("2026-W48")).toEqual({ start: "2026-11-23", end: "2026-11-29" });
    expect(weekRange("2026-W53")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
    expect(weekRange("2025-W01")).toEqual({ start: "2024-12-30", end: "2025-01-05" });
    expect(weekRangeOf("2026-11-26")).toEqual({ start: "2026-11-23", end: "2026-11-29" });
    expect(weekRangeOf("2026-11-29")).toEqual({ start: "2026-11-23", end: "2026-11-29" });
    expect(() => weekRange("2025-W53")).toThrow();
    expect(() => weekRange("2026-W00")).toThrow();
  });

  test("month ranges", () => {
    expect(monthRange("2026-11")).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(monthRange("2024-02")).toEqual({ start: "2024-02-01", end: "2024-02-29" });
    expect(monthRange("2026-02")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(monthRangeOf("2026-12-31")).toEqual({ start: "2026-12-01", end: "2026-12-31" });
    expect(() => monthRange("2026-13")).toThrow();
  });

  test("addDays and isDate", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(addDays("2026-11-23", 0)).toBe("2026-11-23");
    expect(isDate("2026-02-29")).toBe(false);
    expect(isDate("2024-02-29")).toBe(true);
    expect(isDate("2026-1-1")).toBe(false);
  });
});
