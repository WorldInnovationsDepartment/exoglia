// Planning one `exo log` batch: strict shape validation, deterministic name resolution, unit
// normalisation and range checks, time resolution, sessions and set indexes, and dedupe.
// Pure functions over a loaded vault: no fs, no git, no clock (the caller passes `now` and an
// id factory), so the planner is unit-testable and reusable by `exo confirm` and `exo fix`.
//
// Outcome precedence: any error -> "error"; else any decision -> "pending"; else every event
// already logged -> "duplicate"; else "logged" (records built, ready for ONE append).

import {
  buildCapture,
  buildEvent,
  buildRegistry,
  fold,
  hasLetterOrDigit,
  isMetricId,
  isPlainObject,
  isValidTimeZone,
  localDate,
  metricNotePath,
  normalizeMeasurement,
  proposeEntity,
  proposeMetric,
  renderNewMetricNote,
  resolveAt,
  type CaptureRecord,
  type EventRecord,
  type LearnedAlias,
  type Located,
  type MetricDef,
  type MetricSuggestion,
  type NameResolution,
  type Problem,
  type Registry,
  type RegistryRecord,
  type ResolvedLog,
} from "@exoglia/core";

// ---------------------------------------------------------------------------------------------
// Batch shape

/** Hints for a creation proposal: metric fields, or entity `tags` / `aliases`. */
export interface Suggest {
  metric?: string;
  title?: string;
  value_type?: string;
  unit?: string;
  agg?: string;
  entity?: string;
  aliases?: string[];
  tags?: string[];
}

export interface BatchEvent {
  metric?: string;
  name?: string;
  value?: unknown;
  unit?: string;
  attrs?: Record<string, unknown>;
  at?: string;
  same_as?: string;
  /**
   * `true`: every name in this event that does not resolve exactly (the metric name or id, the
   * entity) is something new: it is not compared with look-alikes but proposed for creation, to
   * be confirmed with `exo confirm` like any creation. No effect on names that resolve exactly.
   */
  create?: boolean;
  suggest?: Suggest;
}

export interface Batch {
  text: string;
  dedupe?: string;
  tz?: string;
  events: BatchEvent[];
}

/** One problem with a batch or an event. `event` is the 1-based event number, null for the batch. */
export interface BatchError {
  event: number | null;
  field: string | null;
  code: string;
  message: string;
}

const BATCH_FIELDS = ["text", "dedupe", "tz", "events"];
const EVENT_FIELDS = ["metric", "name", "value", "unit", "attrs", "at", "same_as", "create", "suggest"];
const SUGGEST_STRING_FIELDS = ["metric", "title", "value_type", "unit", "agg", "entity"];
const SUGGEST_LIST_FIELDS = ["aliases", "tags"];

function berr(event: number | null, field: string | null, code: string, message: string): BatchError {
  return { event, field, code, message };
}

function evPrefix(n: number): string {
  return `event ${n}: `;
}

function typeName(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  if (typeof v === "object") return "an object";
  if (typeof v === "string") return `a string (${JSON.stringify(v)})`;
  return `${typeof v} ${String(v)}`;
}

/**
 * The zone name with the capitalisation of the runtime's zone database when `tz` differs from a
 * known name only by letter case (`europe/kyiv` -> `Europe/Kyiv`); otherwise `tz` unchanged. Never
 * replaces one zone name with another (`Europe/Kyiv` stays, `Europe/Kiev` stays).
 */
export function canonicalZoneCase(tz: string): string {
  const lower = tz.toLowerCase();
  try {
    const r = new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
    if (r === tz) return tz;
    if (r.toLowerCase() === lower) return r;
  } catch {
    return tz;
  }
  const names = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return names.find((z) => z.toLowerCase() === lower) ?? tz;
}

/** Earliest accepted `at` (2000-01-01T00:00:00Z) and how far past now an `at` may be (2 days). */
export const AT_MIN = "2000-01-01T00:00:00.000Z";
export const AT_MAX_AHEAD_MS = 2 * 24 * 60 * 60 * 1000;

/** Parses stdin text as a batch. Invalid JSON is an error like any other. */
export type ParseResult =
  | { ok: true; batch: Batch }
  | {
      ok: false;
      errors: BatchError[];
      /**
       * When the batch is an object with a non-empty `events` array: the batch with every
       * malformed event replaced by `{}` (positions kept) and their numbers in `invalid`, so the
       * caller can still plan the well-formed events and report ALL problems at once.
       */
      partial?: { batch: Batch; invalid: number[] };
    };

export function parseBatchJson(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    const why = text.trim() === "" ? "stdin is empty" : (e as Error).message;
    return { ok: false, errors: [berr(null, null, "invalid-json", `the batch on stdin is not valid JSON: ${why}`)] };
  }
  return parseBatch(raw);
}

/**
 * Validates the shape of a batch strictly: `text` non-empty string, `events` non-empty array,
 * optional `dedupe` (non-empty string) and `tz` (IANA zone); every unknown field, top-level,
 * per event or inside `suggest`, is an error naming it. `null` counts as absent for the optional
 * scalars (`dedupe`, `tz`, `value`, `unit`, `at`, `same_as`, `suggest`). Returns every problem.
 */
export function parseBatch(raw: unknown): ParseResult {
  const errors: BatchError[] = [];
  if (!isPlainObject(raw)) {
    return { ok: false, errors: [berr(null, null, "bad-batch", `the batch must be a JSON object, got ${typeName(raw)}`)] };
  }
  for (const k of Object.keys(raw))
    if (!BATCH_FIELDS.includes(k))
      errors.push(berr(null, k, "unknown-field", `unknown batch field "${k}" (allowed: ${BATCH_FIELDS.join(", ")})`));

  const batch: Batch = { text: "", events: [] };
  if (raw.text === undefined || raw.text === null) errors.push(berr(null, "text", "missing-field", `"text" is required: the user's message, verbatim`));
  else if (typeof raw.text !== "string") errors.push(berr(null, "text", "bad-type", `"text" must be a string, got ${typeName(raw.text)}`));
  else if (raw.text.trim() === "") errors.push(berr(null, "text", "empty-text", `"text" must not be empty`));
  else batch.text = raw.text;

  if (raw.dedupe !== undefined && raw.dedupe !== null) {
    if (typeof raw.dedupe !== "string" || raw.dedupe.trim() === "")
      errors.push(berr(null, "dedupe", "bad-type", `"dedupe" must be a non-empty string, got ${typeName(raw.dedupe)}`));
    else batch.dedupe = raw.dedupe;
  }
  if (raw.tz !== undefined && raw.tz !== null) {
    if (typeof raw.tz !== "string" || !isValidTimeZone(raw.tz))
      errors.push(berr(null, "tz", "bad-timezone", `"tz" must be an IANA time zone such as "Europe/Kyiv", got ${typeName(raw.tz)}`));
    else batch.tz = canonicalZoneCase(raw.tz);
  }

  if (raw.events === undefined || raw.events === null) errors.push(berr(null, "events", "missing-field", `"events" is required: a non-empty array`));
  else if (!Array.isArray(raw.events)) errors.push(berr(null, "events", "bad-type", `"events" must be an array, got ${typeName(raw.events)}`));
  else if (raw.events.length === 0) errors.push(berr(null, "events", "empty-events", `"events" must not be empty`));
  const invalid: number[] = [];
  if (Array.isArray(raw.events) && raw.events.length > 0)
    raw.events.forEach((e, i) => {
      const ev = parseEvent(e, i + 1, errors);
      if (ev) batch.events.push(ev);
      else {
        batch.events.push({});
        invalid.push(i + 1);
      }
    });

  if (errors.length === 0) return { ok: true, batch };
  return batch.events.length > 0 ? { ok: false, errors, partial: { batch, invalid } } : { ok: false, errors };
}

function parseEvent(e: unknown, n: number, errors: BatchError[]): BatchEvent | undefined {
  const p = evPrefix(n);
  if (!isPlainObject(e)) {
    errors.push(berr(n, null, "bad-event", `${p}an event must be a JSON object, got ${typeName(e)}`));
    return undefined;
  }
  const before = errors.length;
  for (const k of Object.keys(e))
    if (!EVENT_FIELDS.includes(k))
      errors.push(berr(n, k, "unknown-field", `${p}unknown field "${k}" (allowed: ${EVENT_FIELDS.join(", ")})`));
  const ev: BatchEvent = {};

  const str = (k: "metric" | "name" | "same_as" | "at" | "unit"): void => {
    const v = e[k];
    if (v === undefined || v === null) return;
    if (typeof v !== "string" || v.trim() === "") errors.push(berr(n, k, "bad-type", `${p}"${k}" must be a non-empty string, got ${typeName(v)}`));
    else ev[k] = v;
  };
  str("metric");
  str("name");
  str("same_as");
  str("at");
  str("unit");
  const hasMetric = e.metric !== undefined && e.metric !== null;
  const hasName = e.name !== undefined && e.name !== null;
  if (hasMetric && hasName) errors.push(berr(n, "metric", "metric-and-name", `${p}give either "metric" or "name", not both`));
  if (!hasMetric && !hasName) errors.push(berr(n, "metric", "no-metric", `${p}"metric" (a metric id) or "name" (free-form) is required`));

  if (e.create !== undefined && e.create !== null) {
    if (typeof e.create !== "boolean") errors.push(berr(n, "create", "bad-type", `${p}"create" must be true or false, got ${typeName(e.create)}`));
    else {
      ev.create = e.create;
      if (e.create && e.same_as !== undefined && e.same_as !== null)
        errors.push(berr(n, "create", "create-and-same-as", `${p}give either "create" (the name is new) or "same_as" (the name means an existing one), not both`));
    }
  }

  if (e.value !== undefined && e.value !== null) ev.value = e.value;
  if (e.attrs !== undefined) {
    if (!isPlainObject(e.attrs)) errors.push(berr(n, "attrs", "bad-type", `${p}"attrs" must be a JSON object, got ${typeName(e.attrs)}`));
    else ev.attrs = { ...e.attrs };
  }
  if (e.suggest !== undefined && e.suggest !== null) {
    const s = e.suggest;
    if (!isPlainObject(s)) errors.push(berr(n, "suggest", "bad-type", `${p}"suggest" must be a JSON object, got ${typeName(s)}`));
    else {
      const out: Suggest = {};
      for (const [k, v] of Object.entries(s)) {
        if (SUGGEST_STRING_FIELDS.includes(k)) {
          if (typeof v !== "string" || v.trim() === "")
            errors.push(berr(n, `suggest.${k}`, "bad-type", `${p}"suggest.${k}" must be a non-empty string, got ${typeName(v)}`));
          else (out as Record<string, unknown>)[k] = v;
        } else if (SUGGEST_LIST_FIELDS.includes(k)) {
          if (!Array.isArray(v) || v.some((x) => typeof x !== "string"))
            errors.push(berr(n, `suggest.${k}`, "bad-type", `${p}"suggest.${k}" must be an array of strings, got ${typeName(v)}`));
          else (out as Record<string, unknown>)[k] = [...v];
        } else
          errors.push(
            berr(n, `suggest.${k}`, "unknown-field", `${p}unknown field "suggest.${k}" (allowed: ${[...SUGGEST_STRING_FIELDS, ...SUGGEST_LIST_FIELDS].join(", ")})`),
          );
      }
      ev.suggest = out;
    }
  }
  return errors.length > before ? undefined : ev;
}

// ---------------------------------------------------------------------------------------------
// Decisions (what the user must confirm)

export type AliasDecision = {
  kind: "alias";
  /** 1-based numbers of the events that need it. */
  events: number[];
  /** `close`: a close match asked about; `same_as`: the batch said what the name means. */
  reason: "close" | "same_as";
  /** The name as written in the batch. */
  alias: string;
  metric: string;
  /** Present when the alias targets an entity. */
  entity_kind?: string;
  name?: string;
  /**
   * Present when the name matches several metrics or entities exactly (an alias conflict): every
   * one of them (metric ids, or entity names), the one asked about among them.
   */
  candidates?: string[];
};

export type CreateMetricDecision = {
  kind: "create_metric";
  events: number[];
  /** The name the metric is created for (always among its aliases). */
  name: string;
  metric: string;
  /** The declaration the new note is rendered from (`path` = `Metrics/<metric>.md`). */
  def: MetricDef;
  /** What `proposeMetric` was called with, so `exo confirm` can re-check it. */
  input: { name: string; value?: unknown; unit?: string; suggest?: MetricSuggestion };
};

export type CreateEntityDecision = {
  kind: "create_entity";
  events: number[];
  metric: string;
  entity_kind: string;
  /** Canonical name of the new entity. */
  name: string;
  tags: string[];
  aliases: string[];
  /** The name as written in the batch. */
  from: string;
};

export type Decision = AliasDecision | CreateMetricDecision | CreateEntityDecision;

class Decisions {
  readonly list: Decision[] = [];
  private bySubject = new Map<string, { d: Decision; content: string }>();

  /** Adds a decision or merges it into an identical one; returns an error message on a conflict. */
  add(d: Decision, subjects: string[], content: string, event: number, merge?: (into: Decision) => void): string | null {
    for (const s of subjects) {
      const hit = this.bySubject.get(s);
      if (!hit) continue;
      if (hit.content !== content)
        return `this conflicts with event${hit.d.events.length > 1 ? "s" : ""} ${hit.d.events.join(", ")} of the same batch, which ${describeDecisionShort(hit.d)}`;
      if (!hit.d.events.includes(event)) hit.d.events.push(event);
      merge?.(hit.d);
      for (const s2 of subjects) if (!this.bySubject.has(s2)) this.bySubject.set(s2, hit);
      return null;
    }
    const entry = { d, content };
    this.list.push(d);
    for (const s of subjects) this.bySubject.set(s, entry);
    return null;
  }
}

function describeDecisionShort(d: Decision): string {
  switch (d.kind) {
    case "alias":
      return `maps "${d.alias}" to ${d.name !== undefined ? `"${d.name}"` : d.metric}`;
    case "create_metric":
      return `creates metric ${d.metric} for "${d.name}"`;
    case "create_entity":
      return `creates ${d.entity_kind} "${d.name}" under ${d.metric}`;
  }
}

// ---------------------------------------------------------------------------------------------
// Single-event validation (shared with `exo fix`)

/** One fully specified event, as `exo fix` has it after applying corrections. */
export interface EventFieldsInput {
  /** A declared metric id. */
  metric: string;
  value?: unknown;
  unit?: unknown;
  attrs?: Record<string, unknown>;
  /** `at` as in a batch (instant, local date-time or date in `tz`). Takes precedence over `ts`. */
  at?: string;
  /** The event's current instant; used when `at` is absent. One of `at`/`ts` is required. */
  ts?: string;
  /** IANA zone the event is in. */
  tz: string;
}

/** The validated, normalised fields of one event (everything but ids, src, capture, session). */
export interface EventFields {
  metric: string;
  /** Absent for `set` metrics. */
  value?: number;
  attrs: Record<string, unknown>;
  ts: string;
  tz: string;
  date: string;
}

/**
 * Validates and normalises ONE event against the registry, without a batch or a capture: the
 * metric must be declared; the entity attribute, when the metric declares one and it is a string,
 * must resolve EXACTLY and is replaced by the canonical name (a close or unknown name is a problem,
 * since there is no one to ask); value and unit are converted and range-checked; `at` (or `ts`)
 * is resolved in `tz` and `date` computed. `set_index` is kept as given (validated when present).
 * Problems carry `event: null`; callers add their own numbering.
 */
export function validateEventFields(
  registry: Registry,
  input: EventFieldsInput,
): { ok: true; value: EventFields } | { ok: false; errors: BatchError[] } {
  const errors: BatchError[] = [];
  const def = registry.metric(input.metric);
  if (!def) return { ok: false, errors: [berr(null, "metric", "unknown-metric", `metric ${JSON.stringify(input.metric)} is not declared`)] };
  if (!isValidTimeZone(input.tz)) return { ok: false, errors: [berr(null, "tz", "bad-timezone", `tz ${JSON.stringify(input.tz)} is not an IANA time zone`)] };
  const attrs = { ...(input.attrs ?? {}) };
  if (def.entity !== null && attrs[def.entity] !== undefined && attrs[def.entity] !== null) {
    const raw = attrs[def.entity];
    const field = `attrs.${def.entity}`;
    if (typeof raw !== "string" || raw.trim() === "") errors.push(berr(null, field, "bad-type", `${field} must be a non-empty string, got ${typeName(raw)}`));
    else {
      const r = registry.resolveEntity(def.metric, raw, def.entity);
      if (r.kind === "exact") attrs[def.entity] = r.target.name;
      else if (r.kind === "close")
        errors.push(berr(null, field, "unresolved-entity", `${field} ${JSON.stringify(raw)} is not a known ${def.entity} of ${def.metric}; did you mean "${r.best.target.name}"?`));
      else errors.push(berr(null, field, "unknown-entity", `${field} ${JSON.stringify(raw)} is not a known ${def.entity} of ${def.metric}; log it with exo log to propose it`));
    }
  }
  if (input.at === undefined && input.ts === undefined) errors.push(berr(null, "at", "missing-field", "the event needs `at` or `ts`"));
  const at = input.at ?? input.ts;
  const m = measureAndTime(def, { value: input.value, unit: input.unit, attrs }, at, input.tz, () => Date.now(), null, input.at === undefined ? undefined : Date.now());
  errors.push(...m.errors);
  if (errors.length > 0 || !m.value) return { ok: false, errors };
  return { ok: true, value: { metric: def.metric, ...m.value } };
}

function problemToError(p: Problem, event: number | null): BatchError {
  return berr(event, p.field ?? null, p.code, `${event === null ? "" : evPrefix(event)}${p.message}`);
}

function measureAndTime(
  def: MetricDef,
  m: { value?: unknown; unit?: unknown; attrs: Record<string, unknown> },
  at: string | undefined,
  tz: string,
  nowMs: () => number,
  event: number | null = null,
  /** When given (and `at` is), `at` must lie in [AT_MIN, windowNowMs + 2 days]. */
  windowNowMs?: number,
): { errors: BatchError[]; value?: Omit<EventFields, "metric"> } {
  const errors: BatchError[] = [];
  const meas = normalizeMeasurement(def, m);
  if (!meas.ok) errors.push(...meas.problems.map((p) => problemToError(p, event)));
  const ts = resolveAt(at, tz, nowMs);
  if (!ts.ok) errors.push(...ts.problems.map((p) => problemToError(p, event)));
  if (ts.ok && at !== undefined && windowNowMs !== undefined) {
    const ms = Date.parse(ts.value);
    const max = windowNowMs + AT_MAX_AHEAD_MS;
    if (ms < Date.parse(AT_MIN) || ms > max) {
      errors.push(
        berr(event, "at", "at-out-of-range", `${event === null ? "" : evPrefix(event)}at ${JSON.stringify(at)} (${ts.value}) is outside the accepted window: from ${AT_MIN} to two days after now (${new Date(max).toISOString()})`),
      );
      return { errors };
    }
  }
  if (!meas.ok || !ts.ok) return { errors };
  const out: Omit<EventFields, "metric"> = { attrs: meas.value.attrs, ts: ts.value, tz, date: localDate(ts.value, tz) };
  if (meas.value.value !== null) out.value = meas.value.value;
  return { errors, value: out };
}

// ---------------------------------------------------------------------------------------------
// Planning a batch

/** What the planner needs from a loaded vault (`Vault` from store.ts fits). */
export interface PlanVault {
  log: ResolvedLog;
  registry: Registry;
  registryRecords: readonly Located<RegistryRecord>[];
  files: { notes: readonly { path: string; text: string }[] };
}

export interface PlanInput {
  batch: Batch;
  vault: PlanVault;
  writer: string;
  /** Zone for events when the batch has no `tz` (the clone's default). */
  defaultTz: string;
  /** `recorded_at` of everything written. */
  now: Date;
  /** Instant of events without `at` (default: `now`). `exo confirm` passes the original log time. */
  eventNow?: Date;
  /** Mints ULIDs (capture, events, new sessions). */
  newId: () => string;
  /** Capture id to use (`exo confirm` mints it first, since registry records name it). */
  captureId?: string;
  /** 1-based event numbers to leave out (malformed events already reported by `parseBatch`). */
  exclude?: readonly number[];
}

/** One event of the batch after planning (also for skipped and pending ones, where known). */
export interface PlannedEvent {
  /** 1-based position in the batch. */
  index: number;
  metric: string;
  value?: number;
  attrs: Record<string, unknown>;
  ts: string;
  tz: string;
  date: string;
  session?: string;
  dedupe_key?: string;
}

export type PlanOutcome = "logged" | "pending" | "duplicate" | "error";

export interface BatchPlan {
  outcome: PlanOutcome;
  /** Every problem (outcome `error`). */
  errors: BatchError[];
  /** Questions and creation proposals (outcome `pending`). */
  decisions: Decision[];
  /** Events to append (not skipped), in batch order. Complete when outcome is logged or pending. */
  events: PlannedEvent[];
  /** 1-based numbers of the events skipped as already logged. */
  skipped: number[];
  /** Zone used for events: the batch `tz` or the default. */
  tz: string;
  /** Metric definitions of the planned events, proposed metrics included (for summaries). */
  defs: ReadonlyMap<string, MetricDef>;
  /** Outcome `logged` only: the capture and the event records, in append order. */
  capture: CaptureRecord | null;
  records: EventRecord[];
}

type Work = {
  index: number;
  ev: BatchEvent;
  def?: MetricDef;
  /** same_as was consumed by the metric step. */
  sameAsUsed: boolean;
  /** The metric is a proposed one (create_metric). */
  proposed: boolean;
  dedupe_key?: string;
  planned?: PlannedEvent;
};

function lastSegment(id: string): string {
  const parts = id.split(".");
  return (parts[parts.length - 1] ?? id).replace(/[_-]+/g, " ");
}

function aliasSubjectMetric(name: string): string {
  return `m\u0000${fold(name)}`;
}
function aliasSubjectEntity(metric: string, kind: string, name: string): string {
  return `e\u0000${metric}\u0000${kind}\u0000${fold(name)}`;
}

/** Plans one batch against the vault. Never throws on user input. */
export function planBatch(input: PlanInput): BatchPlan {
  const { batch, vault } = input;
  const reg = vault.registry;
  const errors: BatchError[] = [];
  const decisions = new Decisions();
  const tz = canonicalZoneCase(batch.tz ?? input.defaultTz);
  const eventNowMs = (input.eventNow ?? input.now).getTime();
  const defs = new Map<string, MetricDef>();
  const skipped: number[] = [];
  const work: Work[] = [];
  const proposedNotes: { path: string; text: string }[] = [];

  const addDecision = (w: Work, d: Decision, subjects: string[], content: string, merge?: (into: Decision) => void): void => {
    const why = decisions.add(d, subjects, content, w.index, merge);
    if (why !== null) errors.push(berr(w.index, d.kind === "alias" || d.kind === "create_entity" ? "attrs" : "name", "conflicting-decision", `${evPrefix(w.index)}${describeDecisionShort(d)}, but ${why}`));
  };

  // Pass 1: dedupe and metric.
  batch.events.forEach((ev, i) => {
    const index = i + 1;
    if (input.exclude?.includes(index)) return;
    const w: Work = { index, ev, sameAsUsed: false, proposed: false };
    if (batch.dedupe !== undefined) {
      w.dedupe_key = `${batch.dedupe}:${index}`;
      if (vault.log.dedupeKeys.has(w.dedupe_key)) {
        skipped.push(index);
        return;
      }
    }
    work.push(w);
    resolveMetricStep(w);
  });

  function resolveMetricStep(w: Work): void {
    const { ev, index } = w;
    const p = evPrefix(index);
    // A declared id is used as is; any other value in `metric` is resolved like a `name`, so a
    // typo in an id asks instead of proposing a new metric.
    const byId = ev.metric !== undefined;
    if (ev.metric !== undefined) {
      const d = reg.metric(ev.metric);
      if (d) {
        w.def = d;
        return;
      }
    }
    const field = byId ? "metric" : "name";
    const name = ev.metric ?? ev.name ?? "";
    if (!hasLetterOrDigit(name)) {
      errors.push(berr(index, field, "bad-name", `${p}${field} ${JSON.stringify(name)} has no letter or digit`));
      return;
    }
    const r = reg.resolveMetric(name);
    if (r.kind === "exact") {
      w.def = r.target;
      return;
    }
    if (ev.same_as !== undefined) {
      w.sameAsUsed = true;
      const s = reg.resolveMetric(ev.same_as);
      if (s.kind !== "exact") {
        errors.push(berr(index, "same_as", "unknown-same-as", `${p}same_as ${JSON.stringify(ev.same_as)} does not name an existing metric${s.kind === "close" ? ` (did you mean "${s.best.target.metric}"?)` : ""}`));
        return;
      }
      w.def = s.target;
      const d: AliasDecision = { kind: "alias", events: [index], reason: "same_as", alias: name.trim(), metric: s.target.metric };
      const cands = ambiguousCandidates(r, (m) => m.metric);
      if (cands?.includes(s.target.metric)) d.candidates = cands;
      addDecision(w, d, [aliasSubjectMetric(name)], `alias:${s.target.metric}`);
      return;
    }
    if (r.kind === "close" && !ev.create) {
      w.def = r.best.target;
      const d: AliasDecision = { kind: "alias", events: [index], reason: "close", alias: name.trim(), metric: r.best.target.metric };
      const cands = ambiguousCandidates(r, (m) => m.metric);
      if (cands) d.candidates = cands;
      addDecision(w, d, [aliasSubjectMetric(name)], `alias:${r.best.target.metric}`);
      return;
    }
    if (ev.metric !== undefined) {
      if (!isMetricId(ev.metric) && ev.suggest === undefined) {
        errors.push(
          berr(index, "metric", "unknown-metric", `${p}metric ${JSON.stringify(ev.metric)} is not declared and is not a valid metric id; use a declared id (exo metrics) or "name" to resolve a free-form name`),
        );
        return;
      }
      if (ev.suggest?.metric !== undefined && ev.suggest.metric !== ev.metric) {
        errors.push(berr(index, "suggest.metric", "suggest-mismatch", `${p}"metric" is ${ev.metric} but "suggest.metric" is ${ev.suggest.metric}`));
        return;
      }
      proposeMetricFor(w, ev.suggest?.title ?? lastSegment(ev.metric), { ...metricSuggest(ev.suggest), metric: ev.metric });
      return;
    }
    proposeMetricFor(w, name, metricSuggest(ev.suggest));
  }

  function proposeMetricFor(w: Work, name: string, suggest: MetricSuggestion | undefined): void {
    const { ev, index } = w;
    const inp: CreateMetricDecision["input"] = { name: name.trim() };
    if (ev.value !== undefined) inp.value = ev.value;
    if (ev.unit !== undefined) inp.unit = ev.unit;
    if (suggest !== undefined && Object.keys(suggest).length > 0) inp.suggest = suggest;
    const r = proposeMetric(reg, inp);
    if (!r.ok) {
      for (const pr of r.problems)
        errors.push(berr(index, pr.field ?? "name", pr.code, `${evPrefix(index)}cannot propose a new metric for ${JSON.stringify(name.trim())}: ${pr.message}`));
      return;
    }
    const def = r.value;
    w.def = def;
    w.proposed = true;
    addDecision(
      w,
      { kind: "create_metric", events: [index], name: inp.name, metric: def.metric, def, input: inp },
      [aliasSubjectMetric(inp.name), `id\u0000${def.metric}`],
      `create:${JSON.stringify(def)}`,
    );
    if (!proposedNotes.some((n) => n.path === metricNotePath(def.metric)))
      proposedNotes.push({ path: metricNotePath(def.metric), text: renderNewMetricNote(def, localDate(input.now.toISOString(), tz)) });
  }

  // Entities under proposed metrics resolve against a registry that includes the proposed notes.
  const entityReg: Registry =
    proposedNotes.length === 0
      ? reg
      : buildRegistry({ notes: [...vault.files.notes, ...proposedNotes], records: vault.registryRecords });

  // Pass 2: entity, measurement, time.
  for (const w of work) {
    const def = w.def;
    if (!def) continue;
    defs.set(def.metric, def);
    const { ev, index } = w;
    const p = evPrefix(index);
    const attrs: Record<string, unknown> = { ...(ev.attrs ?? {}) };
    let entityHandled = false;
    const kind = def.entity;
    if (kind !== null && attrs[kind] !== undefined && attrs[kind] !== null) {
      const raw = attrs[kind];
      const field = `attrs.${kind}`;
      if (typeof raw !== "string" || raw.trim() === "") {
        errors.push(berr(index, field, "bad-type", `${p}${field} must be a non-empty string (the ${kind} name), got ${typeName(raw)}`));
        continue;
      }
      if (!hasLetterOrDigit(raw)) {
        errors.push(berr(index, field, "bad-name", `${p}${field} ${JSON.stringify(raw)} has no letter or digit`));
        continue;
      }
      const r = entityReg.resolveEntity(def.metric, raw, kind);
      const subject = aliasSubjectEntity(def.metric, kind, raw);
      const cands = ambiguousCandidates(r, (e) => e.name);
      if (r.kind === "exact") {
        attrs[kind] = r.target.name;
      } else if (ev.same_as !== undefined && !w.sameAsUsed) {
        entityHandled = true;
        const s = entityReg.resolveEntity(def.metric, ev.same_as, kind);
        if (s.kind !== "exact") {
          errors.push(
            berr(index, "same_as", "unknown-same-as", `${p}same_as ${JSON.stringify(ev.same_as)} does not name an existing ${kind} of ${def.metric}${s.kind === "close" ? ` (did you mean "${s.best.target.name}"?)` : ""}`),
          );
          continue;
        }
        attrs[kind] = s.target.name;
        const d: AliasDecision = { kind: "alias", events: [index], reason: "same_as", alias: raw.trim(), metric: def.metric, entity_kind: kind, name: s.target.name };
        if (cands?.some((c) => fold(c) === fold(s.target.name))) d.candidates = cands;
        addDecision(w, d, [subject], `alias:${fold(s.target.name)}`);
      } else if (r.kind === "close" && !ev.create) {
        attrs[kind] = r.best.target.name;
        const d: AliasDecision = { kind: "alias", events: [index], reason: "close", alias: raw.trim(), metric: def.metric, entity_kind: kind, name: r.best.target.name };
        if (cands) d.candidates = cands;
        addDecision(w, d, [subject], `alias:${fold(r.best.target.name)}`);
      } else {
        const s: { tags?: string[]; aliases?: string[] } = {};
        if (ev.suggest?.tags !== undefined) s.tags = ev.suggest.tags;
        // suggest.aliases belong to the metric when this event proposes one, else to the entity.
        if (ev.suggest?.aliases !== undefined && !w.proposed) s.aliases = ev.suggest.aliases;
        const pr = proposeEntity(entityReg, { metric: def.metric, entity_kind: kind, name: raw, suggest: s });
        if (!pr.ok) {
          for (const x of pr.problems)
            errors.push(berr(index, field, x.code, `${p}cannot propose a new ${kind} ${JSON.stringify(raw)} under ${def.metric}: ${x.message}`));
          continue;
        }
        const d = pr.value;
        attrs[kind] = d.name;
        addDecision(
          w,
          { kind: "create_entity", events: [index], metric: d.metric, entity_kind: d.entity_kind, name: d.name, tags: d.tags, aliases: d.aliases, from: raw.trim() },
          [subject, aliasSubjectEntity(d.metric, d.entity_kind, d.name)],
          `create:${d.name}`,
          // Hints from several events naming the same new entity are combined.
          (into) => {
            if (into.kind !== "create_entity") return;
            for (const t of d.tags) if (!into.tags.includes(t)) into.tags.push(t);
            for (const a of d.aliases) if (!into.aliases.some((x) => fold(x) === fold(a))) into.aliases.push(a);
          },
        );
      }
    }
    // An unused same_as must agree with what the name resolved to.
    if (ev.same_as !== undefined && !w.sameAsUsed && !entityHandled) {
      const entityName = kind !== null && typeof attrs[kind] === "string" ? (attrs[kind] as string) : undefined;
      const sm = reg.resolveMetric(ev.same_as);
      const metricAgrees = sm.kind === "exact" && sm.target.metric === def.metric;
      let entityAgrees = false;
      if (entityName !== undefined && kind !== null) {
        const se = entityReg.resolveEntity(def.metric, ev.same_as, kind);
        entityAgrees = se.kind === "exact" && fold(se.target.name) === fold(entityName);
      }
      if (!metricAgrees && !entityAgrees) {
        // How to change an earlier answer: the learned alias that makes the name resolve names the
        // capture that taught it (exo undo of that capture forgets it).
        const rawEntity = kind !== null && typeof ev.attrs?.[kind] === "string" ? (ev.attrs[kind] as string) : undefined;
        const taught =
          (rawEntity !== undefined && entityName !== undefined && kind !== null
            ? learnedFor(entityReg, rawEntity, { metric: def.metric, entity_kind: kind, name: entityName })
            : undefined) ?? learnedFor(reg, ev.metric ?? ev.name ?? "", { metric: def.metric });
        const how =
          taught === undefined
            ? ""
            : taught.capture !== undefined
              ? `; "${taught.alias}" means that because an earlier confirmed answer (capture ${taught.capture}) taught it. To change the answer, undo that capture with exo undo ${taught.capture} (this also removes its events), then send the batch again`
              : `; "${taught.alias}" means that because of the learned alias record ${taught.id} in ${taught.file}`;
        errors.push(
          berr(
            index,
            "same_as",
            "same-as-mismatch",
            `${p}same_as ${JSON.stringify(ev.same_as)} contradicts the event, which already resolves to ${entityName !== undefined ? `"${entityName}"` : def.metric}${how}`,
          ),
        );
      }
    }

    const m = measureAndTime(def, { value: ev.value, unit: ev.unit, attrs }, ev.at, tz, () => eventNowMs, index, input.now.getTime());
    if (!m.value) {
      errors.push(...m.errors);
      continue;
    }
    w.planned = { index, metric: def.metric, ...m.value };
    if (w.dedupe_key !== undefined) w.planned.dedupe_key = w.dedupe_key;
  }

  // Capture id first, so it sorts before the events it describes.
  const captureId = errors.length === 0 ? (input.captureId ?? input.newId()) : null;

  // Pass 3: sessions and set indexes (README "Sessions and set index").
  // The indexes are built once per plan (one pass over the log), not per event.
  const planned = work.map((w) => w.planned).filter((x): x is PlannedEvent => x !== undefined);
  const setMetrics = new Map<string, string | null>(); // set metric -> its entity kind
  for (const e of planned) {
    const def = defs.get(e.metric);
    if (def && def.value_type === "set") setMetrics.set(def.metric, def.entity);
  }
  const index = new SetIndex(setMetrics, vault.log.events);
  const batchSessions = new Map<string, string>();
  for (const e of planned) {
    if (!setMetrics.has(e.metric)) continue;
    const kind = setMetrics.get(e.metric) ?? null;
    const key = `${e.metric}\u0000${e.date}`;
    let session = batchSessions.get(key);
    if (session === undefined) {
      session = index.session(e.metric, e.date);
      session ??= errors.length === 0 ? input.newId() : undefined;
      if (session !== undefined) batchSessions.set(key, session);
    }
    if (session !== undefined) e.session = session;
    if (e.attrs.set_index === undefined || e.attrs.set_index === null) {
      e.attrs = orderSetAttrs(e.attrs, kind, index.count(e.metric, e.date, kind === null ? undefined : e.attrs[kind]) + 1);
    }
    index.add(e.metric, e.date, kind === null ? undefined : e.attrs[kind]);
  }

  // Report in batch order: errors by event number (batch-level first), decisions by first event.
  const byEvent = <T>(xs: T[], key: (x: T) => number): T[] =>
    xs.map((x, i) => ({ x, i })).sort((a, b) => key(a.x) - key(b.x) || a.i - b.i).map((y) => y.x);
  const sortedErrors = byEvent(errors, (e) => e.event ?? 0);
  const sortedDecisions = byEvent(decisions.list, (d) => Math.min(...d.events));
  const base = { errors: sortedErrors, decisions: sortedDecisions, events: planned, skipped, tz, defs, capture: null, records: [] as EventRecord[] };
  if (errors.length > 0) return { ...base, outcome: "error", events: [] };
  if (decisions.list.length > 0) return { ...base, outcome: "pending" };
  if (planned.length === 0) return { ...base, outcome: "duplicate" };

  // Logged: build the records.
  const recordedAt = input.now.toISOString();
  const capId = captureId ?? input.newId();
  const cap = buildCapture({ id: capId, recorded_at: recordedAt, src: input.writer, text: batch.text, ...(batch.dedupe === undefined ? {} : { dedupe_key: batch.dedupe }) });
  const records: EventRecord[] = [];
  const buildErrors: BatchError[] = [];
  if (!cap.ok) buildErrors.push(...cap.problems.map((p) => problemToError(p, null)));
  for (const e of planned) {
    const r = buildEvent({
      id: input.newId(),
      ts: e.ts,
      tz: e.tz,
      recorded_at: recordedAt,
      metric: e.metric,
      attrs: e.attrs,
      src: input.writer,
      capture: capId,
      ...(e.value === undefined ? {} : { value: e.value }),
      ...(e.session === undefined ? {} : { session: e.session }),
      ...(e.dedupe_key === undefined ? {} : { dedupe_key: e.dedupe_key }),
    });
    if (r.ok) records.push(r.value);
    else buildErrors.push(...r.problems.map((p) => problemToError(p, e.index)));
  }
  if (buildErrors.length > 0 || !cap.ok) return { ...base, outcome: "error", errors: buildErrors, events: [] };
  return { ...base, outcome: "logged", capture: cap.value, records };
}

/** The learned alias in effect that maps `name` to this target, if any. */
function learnedFor(reg: Registry, name: string, t: { metric: string; entity_kind?: string; name?: string }): LearnedAlias | undefined {
  const f = fold(name);
  return reg.learnedAliases.find(
    (l) =>
      fold(l.alias) === f &&
      l.metric === t.metric &&
      (t.name === undefined ? l.entity_kind === undefined : l.entity_kind === t.entity_kind && l.name !== undefined && fold(l.name) === fold(t.name)),
  );
}

/** The names of every candidate when a name matched several targets exactly, else undefined. */
function ambiguousCandidates<T>(r: NameResolution<T>, key: (t: T) => string): string[] | undefined {
  return r.kind === "close" && r.ambiguous ? [r.best, ...r.others].map((c) => key(c.target)) : undefined;
}

function metricSuggest(s: Suggest | undefined): MetricSuggestion | undefined {
  if (s === undefined) return undefined;
  const out: MetricSuggestion = {};
  if (s.metric !== undefined) out.metric = s.metric;
  if (s.title !== undefined) out.title = s.title;
  if (s.value_type !== undefined) out.value_type = s.value_type;
  if (s.unit !== undefined) out.unit = s.unit;
  if (s.agg !== undefined) out.agg = s.agg;
  if (s.entity !== undefined) out.entity = s.entity;
  if (s.aliases !== undefined) out.aliases = s.aliases;
  return out;
}

/**
 * The session of the sets of `metric` on `date` (README "Sessions and set index"): that of the
 * latest event among `events` (resolved, ordered by ts then id) with that metric and date, if any.
 */
export function existingSession(events: readonly EventRecord[], metric: string, date: string): string | undefined {
  let session: string | undefined;
  for (const x of events) if (x.metric === metric && x.date === date && x.session !== undefined) session = x.session;
  return session;
}

/** The entity part of a set-index key; null when the value never matches anything (`withNextSetIndex`). */
function entityPart(v: unknown): string | null {
  if (typeof v === "string") return `s\u0000${fold(v)}`;
  if (v === undefined || v === null) return "n";
  return null;
}

/**
 * Sessions and set counts of the set metrics of one plan, built with one pass over the log: the
 * same answers as `existingSession` and `withNextSetIndex`, in constant time per event.
 */
class SetIndex {
  private sessions = new Map<string, string>();
  private counts = new Map<string, number>();
  constructor(
    private readonly kinds: ReadonlyMap<string, string | null>,
    events: readonly EventRecord[],
  ) {
    for (const x of events) {
      if (!kinds.has(x.metric)) continue;
      if (x.session !== undefined) this.sessions.set(`${x.metric}\u0000${x.date}`, x.session);
      const kind = kinds.get(x.metric) ?? null;
      this.add(x.metric, x.date, kind === null ? undefined : x.attrs[kind]);
    }
  }
  session(metric: string, date: string): string | undefined {
    return this.sessions.get(`${metric}\u0000${date}`);
  }
  count(metric: string, date: string, entity: unknown): number {
    const p = entityPart(entity);
    return p === null ? 0 : (this.counts.get(`${metric}\u0000${date}\u0000${p}`) ?? 0);
  }
  add(metric: string, date: string, entity: unknown): void {
    const p = entityPart(entity);
    if (p === null) return;
    const k = `${metric}\u0000${date}\u0000${p}`;
    this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
  }
}

/**
 * `e.attrs` with `set_index` set to 1 + the number of events among `others` with the same metric,
 * date and entity (the entity attribute `kind`, compared folded), ordered entity first.
 */
export function withNextSetIndex(
  e: { metric: string; date: string; attrs: Record<string, unknown> },
  kind: string | null,
  others: readonly { metric: string; date: string; attrs: Record<string, unknown> }[],
): Record<string, unknown> {
  const ent = kind === null ? undefined : e.attrs[kind];
  const same = (a: Record<string, unknown>): boolean => {
    const v = kind === null ? undefined : a[kind];
    if (typeof v === "string" && typeof ent === "string") return fold(v) === fold(ent);
    return (v === undefined || v === null) && (ent === undefined || ent === null);
  };
  const n = others.filter((x) => x.metric === e.metric && x.date === e.date && same(x.attrs)).length;
  return orderSetAttrs(e.attrs, kind, n + 1);
}

/** `{exercise, set_index, ...rest}`: the entity first, then the assigned set index. */
function orderSetAttrs(attrs: Record<string, unknown>, kind: string | null, setIndex: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (kind !== null && Object.hasOwn(attrs, kind)) out[kind] = attrs[kind];
  out.set_index = setIndex;
  for (const [k, v] of Object.entries(attrs)) if (k !== kind && k !== "set_index") out[k] = v;
  return out;
}

/** Commit-message counts: `2 gym.set, 1 sport.boxing` (metrics in order of first appearance). */
export function countsPerMetric(events: readonly { metric: string }[]): string {
  const counts = new Map<string, number>();
  for (const e of events) counts.set(e.metric, (counts.get(e.metric) ?? 0) + 1);
  return [...counts].map(([m, n]) => `${n} ${m}`).join(", ");
}
