import { describe, expect, test } from "bun:test";
import type { MetricDef, Result } from "../src/types.ts";
import { normalizeMeasurement, normalizeSetAttrs, normalizeValue } from "../src/units.ts";

type Info = Pick<MetricDef, "metric" | "value_type" | "unit">;
const boxing: Info = { metric: "sport.boxing", value_type: "duration", unit: "min" };
const weight: Info = { metric: "body.weight", value_type: "mass", unit: "kg" };
const meal: Info = { metric: "food.meal", value_type: "energy", unit: "kcal" };
const steps: Info = { metric: "walk.steps", value_type: "count", unit: "steps" };
const mood: Info = { metric: "mood.score", value_type: "number", unit: null };
const meditated: Info = { metric: "habit.meditate", value_type: "boolean", unit: null };
const gym: Info = { metric: "gym.set", value_type: "set", unit: "sets" };

function ok<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.value;
}
function messages<T>(r: Result<T>): string[] {
  if (r.ok) throw new Error(`expected problems, got ${JSON.stringify(r.value)}`);
  return r.problems.map((p) => p.message);
}

describe("normalizeValue", () => {
  test("1.5 h → 90 min", () => expect(ok(normalizeValue(boxing, { value: 1.5, unit: "h" }))).toBe(90));
  test("90 хв → 90", () => expect(ok(normalizeValue(boxing, { value: 90, unit: "хв" }))).toBe(90));
  test("2 год → 120", () => expect(ok(normalizeValue(boxing, { value: 2, unit: "год" }))).toBe(120));
  test("30 s → 0.5 min", () => expect(ok(normalizeValue(boxing, { value: 30, unit: "s" }))).toBe(0.5));
  test("100 s → 1.667 min (3 decimals)", () => expect(ok(normalizeValue(boxing, { value: 100, unit: "с" }))).toBe(1.667));
  test("unit matched case-insensitively after trimming", () =>
    expect(ok(normalizeValue(boxing, { value: 1, unit: "  H " }))).toBe(60));
  test("no unit means the metric's unit", () => expect(ok(normalizeValue(boxing, { value: 45 }))).toBe(45));
  test("duration range: 0 and 1441 rejected", () => {
    expect(messages(normalizeValue(boxing, { value: 0 }))[0]).toContain("0 < min ≤ 1440");
    expect(messages(normalizeValue(boxing, { value: 25, unit: "h" }))[0]).toBe(
      "value 1500 min (given as 25 h) is outside the allowed range 0 < min ≤ 1440 (metric sport.boxing)",
    );
  });

  test("1000 kg rejected with the allowed range in the message", () => {
    const r = normalizeValue(weight, { value: 1000, unit: "kg" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems[0]?.code).toBe("out-of-range");
    expect(r.problems[0]?.field).toBe("value");
    expect(r.problems[0]?.message.startsWith("value 1000 kg is outside the allowed range 0 < kg ≤ 500")).toBe(true);
  });
  test("225 lb → 102.058 kg", () => expect(ok(normalizeValue(weight, { value: 225, unit: "lb" }))).toBe(102.058));
  test("82400 g → 82.4 kg; кг accepted", () => {
    expect(ok(normalizeValue(weight, { value: 82400, unit: "g" }))).toBe(82.4);
    expect(ok(normalizeValue(weight, { value: 82.4, unit: "кг" }))).toBe(82.4);
  });

  test("kcal, ккал and kJ", () => {
    expect(ok(normalizeValue(meal, { value: 350, unit: "kcal" }))).toBe(350);
    expect(ok(normalizeValue(meal, { value: 350, unit: "ккал" }))).toBe(350);
    expect(ok(normalizeValue(meal, { value: 1000, unit: "kJ" }))).toBe(239.006);
    expect(ok(normalizeValue(meal, { value: 0 }))).toBe(0);
    expect(messages(normalizeValue(meal, { value: 20001 }))[0]).toContain("0 ≤ kcal ≤ 20000");
  });

  test("wrong-dimension unit rejected listing accepted units", () => {
    const r = normalizeValue(boxing, { value: 5, unit: "kg" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems[0]?.code).toBe("bad-unit");
    expect(r.problems[0]?.message).toContain("accepted units: min, h, s, хв, год, с");
  });
  test("unknown unit rejected", () => expect(messages(normalizeValue(weight, { value: 5, unit: "stone" }))[0]).toContain("kg, g, lb, кг, г"));

  test("count must be an integer in range; unit none or the metric's own", () => {
    expect(ok(normalizeValue(steps, { value: 8000 }))).toBe(8000);
    expect(ok(normalizeValue(steps, { value: 8000, unit: "Steps" }))).toBe(8000);
    expect(messages(normalizeValue(steps, { value: 2.5 }))[0]).toContain("must be an integer");
    expect(messages(normalizeValue(steps, { value: 100001 }))[0]).toContain("0 ≤ value ≤ 100000");
    expect(messages(normalizeValue(steps, { value: 5, unit: "km" }))[0]).toContain("accepted units: none, steps");
  });

  test("number: any finite value", () => {
    expect(ok(normalizeValue(mood, { value: -3.25 }))).toBe(-3.25);
    expect(messages(normalizeValue(mood, { value: Number.NaN }))[0]).toContain("finite number");
    expect(messages(normalizeValue(mood, {}))[0]).toContain("missing");
  });

  test("boolean defaults to 1; only 0 or 1", () => {
    expect(ok(normalizeValue(meditated, {}))).toBe(1);
    expect(ok(normalizeValue(meditated, { value: 0 }))).toBe(0);
    expect(ok(normalizeValue(meditated, { value: true }))).toBe(1);
    expect(messages(normalizeValue(meditated, { value: 2 }))[0]).toContain("0 or 1");
    expect(messages(normalizeValue(meditated, { value: 1, unit: "x" }))[0]).toContain("accepted units: none");
  });

  test("a set metric given a value is rejected; absent → null", () => {
    expect(ok(normalizeValue(gym, {}))).toBeNull();
    const r = normalizeValue(gym, { value: 10 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0]?.code).toBe("unexpected-value");
  });

  test("non-number value rejected", () => expect(messages(normalizeValue(boxing, { value: "90" }))[0]).toContain("finite number"));
});

describe("normalizeSetAttrs", () => {
  test("valid set passes, unknown attributes untouched", () => {
    expect(ok(normalizeSetAttrs({ exercise: "bench press", reps: 8, kg: 60, note: "easy" }))).toEqual({
      exercise: "bench press",
      reps: 8,
      kg: 60,
      note: "easy",
    });
  });
  test("negative reps rejected naming reps and 1..1000", () => {
    const m = messages(normalizeSetAttrs({ reps: -3, kg: 50 }));
    expect(m[0]).toContain("reps");
    expect(m[0]).toContain("1..1000");
  });
  test("reps missing or fractional rejected", () => {
    expect(messages(normalizeSetAttrs({ kg: 50 }))[0]).toContain("attrs.reps is missing");
    expect(messages(normalizeSetAttrs({ reps: 8.5 }))[0]).toContain("integer 1..1000");
  });
  test("1,000 kg rejected with the allowed range", () => {
    const r = normalizeSetAttrs({ reps: 5, kg: 1000 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems[0]?.field).toBe("attrs.kg");
    expect(r.problems[0]?.message).toBe("attrs.kg 1000 is outside the allowed range 0 < kg ≤ 500");
  });
  test("kg: null accepted as bodyweight; absent too", () => {
    expect(ok(normalizeSetAttrs({ reps: 10, kg: null }))).toEqual({ reps: 10, kg: null });
    expect(ok(normalizeSetAttrs({ reps: 10 }))).toEqual({ reps: 10 });
  });
  test("lb converted to kg and removed", () => {
    expect(ok(normalizeSetAttrs({ reps: 5, lb: 225 }))).toEqual({ reps: 5, kg: 102.058 });
    expect(messages(normalizeSetAttrs({ reps: 5, lb: 2000 }))[0]).toContain("(from lb 2000)");
    expect(messages(normalizeSetAttrs({ reps: 5, lb: 100, kg: 45 }))[0]).toContain("both given");
  });
  test("set_index, rpe, set_type, height_cm, distance_km rules", () => {
    expect(ok(normalizeSetAttrs({ reps: 5, set_index: 2, rpe: 8.5, set_type: "warmup", height_cm: 60, distance_km: 0.5 }))).toBeTruthy();
    expect(messages(normalizeSetAttrs({ reps: 5, set_index: 0 }))[0]).toContain("set_index");
    expect(messages(normalizeSetAttrs({ reps: 5, rpe: 11 }))[0]).toContain("1 ≤ rpe ≤ 10");
    expect(messages(normalizeSetAttrs({ reps: 5, set_type: 3 }))[0]).toContain("set_type");
    expect(messages(normalizeSetAttrs({ reps: 5, height_cm: 0 }))[0]).toContain("0 < height_cm ≤ 500");
    expect(messages(normalizeSetAttrs({ reps: 5, distance_km: 1001 }))[0]).toContain("0 < distance_km ≤ 1000");
  });
  test("input object is not modified", () => {
    const a = { reps: 5, lb: 100 };
    ok(normalizeSetAttrs(a));
    expect(a).toEqual({ reps: 5, lb: 100 });
  });
});

describe("normalizeMeasurement", () => {
  test("set metric: value rejected and attrs checked together", () => {
    const r = normalizeMeasurement(gym, { value: 3, attrs: { reps: -1 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.map((p) => p.field)).toEqual(["value", "attrs.reps"]);
  });
  test("duration metric: attrs pass untouched", () => {
    expect(ok(normalizeMeasurement(boxing, { value: 1.5, unit: "h", attrs: { distance_km: 5 } }))).toEqual({
      value: 90,
      attrs: { distance_km: 5 },
    });
  });
});
