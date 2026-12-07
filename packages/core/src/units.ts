// Value types, units, conversion and range checks (docs/format.md "Metric notes", value-type table and
// the `set` attribute rules). Pure functions; nothing here throws on user input.

import type { Agg, MetricDef, Problem, Result, ValueType } from "./types.ts";

export const VALUE_TYPES: readonly ValueType[] = ["duration", "mass", "energy", "count", "set", "boolean", "number"];
export const AGGS: readonly Agg[] = ["sum", "count", "max", "avg", "last"];

/** Value types with a physical dimension: their note `unit` must be the canonical one. */
export type DimensionedType = "duration" | "mass" | "energy";

export const CANONICAL_UNIT: Readonly<Record<DimensionedType, string>> = { duration: "min", mass: "kg", energy: "kcal" };

/** Default aggregation per value type, used when a proposal or a note does not give one. */
export const DEFAULT_AGG: Readonly<Record<ValueType, Agg>> = {
  duration: "sum",
  energy: "sum",
  count: "sum",
  number: "sum",
  mass: "last",
  boolean: "count",
  set: "count",
};

/** One accepted input unit: canonical value = input × mul ÷ div. */
export type InputUnit = { unit: string; mul: number; div: number };

/** Accepted input units per dimensioned type, in the docs' order (Latin, then Ukrainian). */
export const INPUT_UNITS: Readonly<Record<DimensionedType, readonly InputUnit[]>> = {
  duration: [
    { unit: "min", mul: 1, div: 1 },
    { unit: "h", mul: 60, div: 1 },
    { unit: "s", mul: 1, div: 60 },
    { unit: "хв", mul: 1, div: 1 },
    { unit: "год", mul: 60, div: 1 },
    { unit: "с", mul: 1, div: 60 },
  ],
  mass: [
    { unit: "kg", mul: 1, div: 1 },
    { unit: "g", mul: 1, div: 1000 },
    { unit: "lb", mul: 0.45359237, div: 1 },
    { unit: "кг", mul: 1, div: 1 },
    { unit: "г", mul: 1, div: 1000 },
  ],
  energy: [
    { unit: "kcal", mul: 1, div: 1 },
    { unit: "kj", mul: 1, div: 4.184 },
    { unit: "ккал", mul: 1, div: 1 },
  ],
};

export const LB_TO_KG = 0.45359237;

export function isValueType(v: unknown): v is ValueType {
  return typeof v === "string" && (VALUE_TYPES as readonly string[]).includes(v);
}

export function isAgg(v: unknown): v is Agg {
  return typeof v === "string" && (AGGS as readonly string[]).includes(v);
}

export function isDimensioned(t: ValueType): t is DimensionedType {
  return t === "duration" || t === "mass" || t === "energy";
}

/** Unit strings are matched case-insensitively after trimming. */
export function normalizeUnitString(u: string): string {
  return u.trim().toLowerCase();
}

/** The dimensioned type and conversion of an input unit (`h` → duration ×60), or null. */
export function unitDimension(unit: string): { value_type: DimensionedType; canonical: string; input: InputUnit } | null {
  const u = normalizeUnitString(unit);
  for (const t of ["duration", "mass", "energy"] as const) {
    const input = INPUT_UNITS[t].find((x) => x.unit === u);
    if (input) return { value_type: t, canonical: CANONICAL_UNIT[t], input };
  }
  return null;
}

/** Rounds to at most 3 decimals (102.05828325 → 102.058). */
export function round3(v: number): number {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

// ---------------------------------------------------------------------------------------------
// Ranges

type Range = { min: number; minInclusive: boolean; max: number; integer?: boolean };

const VALUE_RANGE: Readonly<Partial<Record<ValueType, Range>>> = {
  duration: { min: 0, minInclusive: false, max: 1440 },
  mass: { min: 0, minInclusive: false, max: 500 },
  energy: { min: 0, minInclusive: true, max: 20000 },
  count: { min: 0, minInclusive: true, max: 100000, integer: true },
};

function inRange(v: number, r: Range): boolean {
  return (r.minInclusive ? v >= r.min : v > r.min) && v <= r.max;
}

function rangeText(r: Range, label: string): string {
  return `${r.min} ${r.minInclusive ? "≤" : "<"} ${label} ≤ ${r.max}`;
}

function describe(v: unknown): string {
  if (v === undefined) return "nothing";
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  if (typeof v === "object") return "an object";
  if (typeof v === "string") return JSON.stringify(v);
  return String(v);
}

function err(code: string, field: string, message: string): Problem {
  return { severity: "error", code, field, message };
}

// ---------------------------------------------------------------------------------------------
// Primary value

export type ValueInput = { value?: unknown; unit?: unknown };

/** The metric fields the unit rules need. */
export type MetricUnitInfo = Pick<MetricDef, "metric" | "value_type" | "unit">;

/** The accepted input units for a metric, as listed in problem messages. */
export function acceptedUnits(def: MetricUnitInfo): string[] {
  const t = def.value_type;
  if (isDimensioned(t)) return INPUT_UNITS[t].map((u) => u.unit);
  if (t === "count" || t === "number" || t === "set") return def.unit ? ["none", def.unit] : ["none"];
  return ["none"];
}

/**
 * Normalises a proposed `value` + `unit` to the metric's declared unit and checks the range.
 * Returns the number to store, or `null` when the value type has no value (`set`).
 * A missing unit means the metric's own unit. `boolean` defaults to 1. Converted numbers are
 * rounded to at most 3 decimals; values already in the metric's unit are kept as given.
 * Problem codes: `bad-unit`, `missing-value`, `bad-value`, `out-of-range`, `unexpected-value`.
 */
export function normalizeValue(def: MetricUnitInfo, input: ValueInput): Result<number | null> {
  const t = def.value_type;
  const where = ` (metric ${def.metric})`;
  const rawUnit = input.unit;
  const value = input.value === null ? undefined : input.value;

  // Unit.
  let unit: string | undefined;
  if (rawUnit !== undefined && rawUnit !== null) {
    if (typeof rawUnit !== "string")
      return fail(err("bad-unit", "unit", `unit must be a string, got ${describe(rawUnit)}${where}`));
    unit = normalizeUnitString(rawUnit);
    if (unit === "") unit = undefined;
  }
  let conv: InputUnit | undefined;
  if (unit !== undefined) {
    const accepted = acceptedUnits(def);
    if (isDimensioned(t)) conv = INPUT_UNITS[t].find((u) => u.unit === unit);
    const own = def.unit !== null && normalizeUnitString(def.unit) === unit && t !== "boolean";
    if (!conv && !own)
      return fail(
        err(
          "bad-unit",
          "unit",
          `unit ${JSON.stringify(rawUnit)} is not accepted for ${t} metric ${def.metric}; accepted units: ${accepted.join(", ")}`,
        ),
      );
  }

  if (t === "set") {
    if (value !== undefined)
      return fail(
        err(
          "unexpected-value",
          "value",
          `value must be absent for set metric ${def.metric} (got ${describe(value)}); put reps and kg in attrs`,
        ),
      );
    return { ok: true, value: null };
  }

  if (value === undefined) {
    if (t === "boolean") return { ok: true, value: 1 };
    return fail(err("missing-value", "value", `value is missing; ${t} metric ${def.metric} needs a number`));
  }

  let v: number;
  if (t === "boolean" && typeof value === "boolean") v = value ? 1 : 0;
  else if (typeof value === "number" && Number.isFinite(value)) v = value;
  else return fail(err("bad-value", "value", `value must be a finite number, got ${describe(value)}${where}`));

  if (t === "boolean") {
    if (v !== 0 && v !== 1)
      return fail(err("out-of-range", "value", `value ${v} is outside the allowed range 0 or 1${where}`));
    return { ok: true, value: v };
  }
  if (t === "number") return { ok: true, value: v };

  const range = VALUE_RANGE[t];
  if (!range) return { ok: true, value: v };
  let given = "";
  if (conv && (conv.mul !== 1 || conv.div !== 1)) {
    given = ` (given as ${v} ${conv.unit})`;
    v = round3((v * conv.mul) / conv.div);
  }
  const label = isDimensioned(t) ? CANONICAL_UNIT[t] : "value";
  if (range.integer && !Number.isInteger(v))
    return fail(err("bad-value", "value", `value ${v} must be an integer, allowed range ${rangeText(range, label)}${where}`));
  if (!inRange(v, range)) {
    const shown = isDimensioned(t) ? `${v} ${label}` : String(v);
    return fail(
      err("out-of-range", "value", `value ${shown}${given} is outside the allowed range ${rangeText(range, label)}${where}`),
    );
  }
  return { ok: true, value: v };
}

function fail(...problems: Problem[]): Result<never> {
  return { ok: false, problems };
}

// ---------------------------------------------------------------------------------------------
// `set` attributes

const ATTR_RANGES: Readonly<Record<string, Range>> = {
  reps: { min: 1, minInclusive: true, max: 1000, integer: true },
  kg: { min: 0, minInclusive: false, max: 500 },
  set_index: { min: 1, minInclusive: true, max: Number.MAX_SAFE_INTEGER, integer: true },
  rpe: { min: 1, minInclusive: true, max: 10 },
  height_cm: { min: 0, minInclusive: false, max: 500 },
  distance_km: { min: 0, minInclusive: false, max: 1000 },
};

function attrRangeText(key: string, r: Range): string {
  if (key === "set_index") return "≥ 1";
  if (r.integer) return `${r.min}..${r.max}`;
  return rangeText(r, key);
}

function checkAttrNumber(key: string, v: unknown, problems: Problem[], from = ""): number | undefined {
  const r = ATTR_RANGES[key];
  if (!r) return undefined;
  const field = `attrs.${key}`;
  const kind = r.integer ? "an integer" : "a number";
  if (typeof v !== "number" || !Number.isFinite(v)) {
    problems.push(err("bad-value", field, `${field} must be ${kind} ${attrRangeText(key, r)}, got ${describe(v)}`));
    return undefined;
  }
  if (r.integer && !Number.isInteger(v)) {
    problems.push(err("bad-value", field, `${field} ${v} must be an integer ${attrRangeText(key, r)}`));
    return undefined;
  }
  if (!inRange(v, r)) {
    problems.push(err("out-of-range", field, `${field} ${v}${from} is outside the allowed range ${attrRangeText(key, r)}`));
    return undefined;
  }
  return v;
}

/**
 * Validates and normalises the attributes of a `set` event. `reps` is mandatory (integer
 * 1..1000); `kg` is a number 0 < kg ≤ 500 or null/absent (bodyweight); `lb` is converted to `kg`
 * (rounded to 3 decimals) and removed; `set_index` integer ≥ 1; `rpe` 1..10; `set_type` string;
 * `height_cm` 0 < v ≤ 500; `distance_km` 0 < v ≤ 1000. The optional ones may also be null.
 * Unknown attributes pass through untouched. Returns a new object; the input is not modified.
 */
export function normalizeSetAttrs(attrs: Record<string, unknown>): Result<Record<string, unknown>> {
  const problems: Problem[] = [];
  const out: Record<string, unknown> = { ...attrs };
  const has = (k: string): boolean => Object.prototype.hasOwnProperty.call(attrs, k) && attrs[k] !== undefined;

  if (!has("reps")) problems.push(err("missing-value", "attrs.reps", "attrs.reps is missing; it must be an integer 1..1000"));
  else checkAttrNumber("reps", attrs.reps, problems);

  if (has("lb")) {
    const lb = attrs.lb;
    if (has("kg")) {
      problems.push(err("bad-field", "attrs.lb", "attrs.lb and attrs.kg are both given; give one of them"));
    } else if (lb === null) {
      delete out.lb;
      out.kg = null;
    } else if (typeof lb !== "number" || !Number.isFinite(lb)) {
      problems.push(err("bad-value", "attrs.lb", `attrs.lb must be a number (pounds) or null, got ${describe(lb)}`));
    } else {
      const kg = round3(lb * LB_TO_KG);
      delete out.lb;
      if (checkAttrNumber("kg", kg, problems, ` (from lb ${lb})`) !== undefined) out.kg = kg;
    }
  } else if (has("kg") && attrs.kg !== null) {
    checkAttrNumber("kg", attrs.kg, problems);
  }

  for (const key of ["set_index", "rpe", "height_cm", "distance_km"]) {
    if (has(key) && attrs[key] !== null) checkAttrNumber(key, attrs[key], problems);
  }
  if (has("set_type") && attrs.set_type !== null && typeof attrs.set_type !== "string")
    problems.push(err("bad-value", "attrs.set_type", `attrs.set_type must be a string, got ${describe(attrs.set_type)}`));

  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: out };
}

/**
 * Convenience for one event: normalises `value`/`unit` for the metric and, for `set` metrics,
 * the attributes. Problems from both are returned together. `attrs` defaults to `{}`.
 */
export function normalizeMeasurement(
  def: MetricUnitInfo,
  input: { value?: unknown; unit?: unknown; attrs?: Record<string, unknown> },
): Result<{ value: number | null; attrs: Record<string, unknown> }> {
  const problems: Problem[] = [];
  const v = normalizeValue(def, input);
  if (!v.ok) problems.push(...v.problems);
  let attrs: Record<string, unknown> = { ...(input.attrs ?? {}) };
  if (def.value_type === "set") {
    const a = normalizeSetAttrs(attrs);
    if (a.ok) attrs = a.value;
    else problems.push(...a.problems);
  }
  if (problems.length > 0 || !v.ok) return { ok: false, problems };
  return { ok: true, value: { value: v.value, attrs } };
}
