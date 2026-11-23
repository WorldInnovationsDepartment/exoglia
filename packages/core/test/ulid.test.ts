import { describe, expect, test } from "bun:test";
import { createUlidFactory, isUlid, ulidTime } from "../src/ulid.ts";

describe("ULIDs", () => {
  test("10,000 ids minted with a frozen clock are unique and strictly ascending", () => {
    const next = createUlidFactory({ now: () => 1_763_570_000_000 });
    const ids = Array.from({ length: 10_000 }, () => next());
    expect(new Set(ids).size).toBe(10_000);
    for (let i = 1; i < ids.length; i++) expect(ids[i - 1]! < ids[i]!).toBe(true);
    for (const id of ids) {
      expect(isUlid(id)).toBe(true);
      expect(ulidTime(id)).toBe(1_763_570_000_000);
    }
  });

  test("ids sort by time across milliseconds", () => {
    let now = 1_000;
    const next = createUlidFactory({ now: () => now, random: (b) => b.fill(255) });
    const a = next();
    now = 1_001;
    const b = next();
    now = 2_000_000_000_000;
    const c = next();
    expect(a < b && b < c).toBe(true);
    expect([ulidTime(a), ulidTime(b), ulidTime(c)]).toEqual([1_000, 1_001, 2_000_000_000_000]);
  });

  test("stays monotonic when the clock goes backwards or the random part overflows", () => {
    let now = 5_000;
    const next = createUlidFactory({ now: () => now, random: (b) => b.fill(255) });
    const a = next(); // random part all ones: the next id in this ms overflows
    const b = next();
    now = 4_000;
    const c = next();
    expect(a < b && b < c).toBe(true);
    expect(ulidTime(b)).toBe(5_001);
  });

  test("isUlid and ulidTime", () => {
    expect(isUlid("01KAM8X0000000000000000000")).toBe(true);
    expect(isUlid("01kam8x0000000000000000000")).toBe(false); // lower case
    expect(isUlid("01KAM8X000000000000000000I")).toBe(false); // I is not Crockford
    expect(isUlid("81KAM8X0000000000000000000")).toBe(false); // time overflow
    expect(isUlid("01KAM8X")).toBe(false);
    expect(isUlid(42)).toBe(false);
    const t = Date.UTC(2026, 10, 19, 16, 50, 2);
    const id = createUlidFactory({ now: () => t })();
    expect(ulidTime(id)).toBe(t);
    expect(() => ulidTime("nope")).toThrow();
  });

  test("default factory uses web crypto and Date", () => {
    const next = createUlidFactory();
    const before = Date.now();
    const id = next();
    expect(isUlid(id)).toBe(true);
    expect(ulidTime(id)).toBeGreaterThanOrEqual(before);
  });
});
