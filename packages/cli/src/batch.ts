// Planning one `exo log` batch: strict shape validation, deterministic name resolution, unit
// normalisation and range checks, time resolution, sessions and set indexes, and dedupe.
// Pure functions over a loaded vault: no fs, no git, no clock (the caller passes `now` and an
// id factory), so the planner is unit-testable and reusable by `exo confirm` and `exo fix`.
//
// Outcome precedence: any error -> "error"; else any name that does not resolve and has no hint
// -> "unresolved" (nothing written, nothing parked: the agent sends the batch again with hints);
// else a new metric to confirm -> "pending"; else every event already logged -> "duplicate"; else
// "logged" (capture, events and the registry records the hints teach, ready for ONE write).

import {
  aliasRecordIds,
  buildCapture,
  buildEntity,
  buildEvent,
  buildRegistry,
  entityCandidates,
  entityRecordIds,
  fold,
  hasLetterOrDigit,
  isMetricId,
  isPlainObject,
  isValidTimeZone,
  localDate,
  metricCandidates,
  metricNotePath,
  normalizeMeasurement,
  proposeEntity,
  proposeMetric,
  renderNewMetricNote,
  resolveAt,
  validateAlias,
  validateAliasRemoved,
  validateCreated,
  type CaptureRecord,
  type EntityCandidate,
  type EventRecord,
  type LearnedAlias,
  type Located,
  type MetricCandidate,
  type MetricDef,
  type MetricSuggestion,
  type NameResolution,
  type Problem,
  type Registry,
  type RegistryRecord,
  type ResolvedLog,
  type Result,
} from "@exoglia/core";
import { idAfter, idsAfter } from "./write.ts";

// ---------------------------------------------------------------------------------------------
// Batch shape

/**
 * Hints for something new: metric fields (`metric`, `title`, `value_type`, `unit`, `agg`,
 * `entity`) for a metric proposal, or the declaration of a new entity (`name` = its canonical
 * name, `description`, `facets`, `tags`). `aliases` belong to the new metric when the event
 * proposes one, else to the new entity.
 */
export interface Suggest {
  metric?: string;
  title?: string;
  value_type?: string;
  unit?: string;
  agg?: string;
  entity?: string;
  name?: string;
  description?: string;
  facets?: Record<string, string>;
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
   * `true`: every name in this event that does not resolve exactly is something new. A new
   * entity is created in the same write (canonical name, description and facets from `suggest`,
   * the dictated name as its alias); a new metric is proposed and confirmed with `exo confirm`.
   * No effect on names that resolve exactly.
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
const SUGGEST_STRING_FIELDS = ["metric", "title", "value_type", "unit", "agg", "entity", "name", "description"];
const SUGGEST_LIST_FIELDS = ["aliases", "tags"];
const SUGGEST_FIELDS = [...SUGGEST_STRING_FIELDS, ...SUGGEST_LIST_FIELDS, "facets"];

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
        } else if (k === "facets") {
          if (!isPlainObject(v) || Object.values(v).some((x) => typeof x !== "string" || x.trim() === ""))
            errors.push(berr(n, "suggest.facets", "bad-type", `${p}"suggest.facets" must be an object of facet name to one non-empty text value, got ${typeName(v)}`));
          else out.facets = { ...(v as Record<string, string>) };
        } else
          errors.push(berr(n, `suggest.${k}`, "unknown-field", `${p}unknown field "suggest.${k}" (allowed: ${SUGGEST_FIELDS.join(", ")})`));
      }
      ev.suggest = out;
    }
  }
  return errors.length > before ? undefined : ev;
}

// ---------------------------------------------------------------------------------------------
// Decisions (what the user must confirm: only a new metric), unresolved names, what hints teach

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

/** The only question left for the user: creating a new metric. */
export type Decision = CreateMetricDecision;

/**
 * A name of the batch that did not resolve exactly and carries no hint (outcome `unresolved`).
 * Listed once per name, with every event that uses it.
 */
export type Unresolved =
  | {
      kind: "entity";
      events: number[];
      /** The name as written in the batch (trimmed). */
      name: string;
      metric: string;
      entity_kind: string;
      /** `close`: similar names exist; `ambiguous`: it names several entities; `unknown`: neither. */
      reason: "close" | "ambiguous" | "unknown";
      /** Close matches first, then entities sharing a word, then every other entity of the metric. */
      candidates: EntityCandidate[];
    }
  | {
      kind: "metric";
      events: number[];
      name: string;
      reason: "close" | "ambiguous";
      /** Close matches first, then every other metric. */
      candidates: MetricCandidate[];
    };

/** What a hint of the batch teaches, written in the same write as the events. */
export type Learned =
  | {
      kind: "alias";
      events: number[];
      /** The name as written in the batch (trimmed). */
      alias: string;
      metric: string;
      /** Present when the alias targets an entity. */
      entity_kind?: string;
      name?: string;
      /** The name matched several targets exactly: learned aliases of it to the others are withdrawn. */
      ambiguous?: boolean;
    }
  | {
      kind: "entity";
      events: number[];
      metric: string;
      entity_kind: string;
      /** Canonical name of the new entity. */
      name: string;
      /** The name as written in the batch (among `aliases` unless it folds like `name`). */
      from: string;
      aliases: string[];
      tags: string[];
      description?: string;
      facets?: Record<string, string>;
    };

/** A learned alias a hint withdraws (the name named several targets; the hint chose another). */
export type Forgotten = { alias: string; metric: string; entity_kind?: string; name?: string };

class Decisions {
  readonly list: Decision[] = [];
  private bySubject = new Map<string, { d: Decision; content: string }>();

  /** Adds a decision or merges it into an identical one; returns an error message on a conflict. */
  add(d: Decision, subjects: string[], content: string, event: number): string | null {
    for (const s of subjects) {
      const hit = this.bySubject.get(s);
      if (!hit) continue;
      if (hit.content !== content)
        return `this conflicts with event${hit.d.events.length > 1 ? "s" : ""} ${hit.d.events.join(", ")} of the same batch, which ${describeDecisionShort(hit.d)}`;
      if (!hit.d.events.includes(event)) hit.d.events.push(event);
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
  return `creates metric ${d.metric} for "${d.name}"`;
}

function describeLearnedShort(l: Learned): string {
  return l.kind === "alias"
    ? `maps "${l.alias}" to ${l.name !== undefined ? `"${l.name}"` : l.metric}`
    : `creates ${l.entity_kind} "${l.name}" under ${l.metric}`;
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
      else {
        const what = r.kind === "close" && r.ambiguous ? `names several ${def.entity}s of ${def.metric}` : `is not a known ${def.entity} of ${def.metric}`;
        errors.push(
          berr(
            null,
            field,
            "unresolved-entity",
            `${field} ${JSON.stringify(raw)} ${what}; closest: ${closestNames(registry, def.metric, raw, def.entity)}. Use a name that resolves exactly (exo entities), or teach it first with exo alias add`,
          ),
        );
      }
    }
  }
  if (input.at === undefined && input.ts === undefined) errors.push(berr(null, "at", "missing-field", "the event needs `at` or `ts`"));
  const at = input.at ?? input.ts;
  const m = measureAndTime(def, { value: input.value, unit: input.unit, attrs }, at, input.tz, () => Date.now(), null, input.at === undefined ? undefined : Date.now());
  errors.push(...m.errors);
  if (errors.length > 0 || !m.value) return { ok: false, errors };
  return { ok: true, value: { metric: def.metric, ...m.value } };
}

/** Up to `n` closest entity names, quoted: those that score first, else the first by name; "none" when the metric has no entity. */
export function closestNames(registry: Registry, metric: string, name: string, kind?: string, n = 5): string {
  const all = entityCandidates(registry, metric, name, kind);
  const scored = all.filter((c) => c.score !== undefined);
  const pick = (scored.length > 0 ? scored : all).slice(0, n);
  return pick.length === 0 ? `none (${metric} has no ${kind ?? "entity"} yet)` : pick.map((c) => `"${c.name}"`).join(", ");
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
  /**
   * Metrics this very write creates (`exo confirm`): an entity name under them that does not
   * resolve is a new entity of the new metric, created with it (no candidates to choose from).
   */
  newMetrics?: ReadonlySet<string>;
  /** The proposal being confirmed; named by the `created` records of entities it creates. */
  proposal?: string;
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

export type PlanOutcome = "logged" | "unresolved" | "pending" | "duplicate" | "error";

export interface BatchPlan {
  outcome: PlanOutcome;
  /** Every problem (outcome `error`). */
  errors: BatchError[];
  /** Names without an exact match and without a hint (outcome `unresolved`). */
  unresolved: Unresolved[];
  /** New metrics to confirm (outcome `pending`). */
  decisions: Decision[];
  /** What the batch's hints teach (aliases, new entities); written with the events. */
  learned: Learned[];
  /** Learned aliases the hints withdraw (outcome `logged` only). */
  forgotten: Forgotten[];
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
  /** Outcome `logged` only: alias, entity, created and alias-removed records the hints teach. */
  registryRecords: RegistryRecord[];
}

type Work = {
  index: number;
  ev: BatchEvent;
  def?: MetricDef;
  /** same_as was consumed by the metric step. */
  sameAsUsed: boolean;
  /** The metric is a proposed one (create_metric) or created by this write. */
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

function resolutionReason<T>(r: NameResolution<T>): "close" | "ambiguous" | "unknown" {
  return r.kind === "close" ? (r.ambiguous ? "ambiguous" : "close") : "unknown";
}

/** Up to five closest metric ids, quoted. */
function closestMetrics(reg: Registry, name: string): string {
  return metricCandidates(reg, name)
    .slice(0, 5)
    .map((c) => c.metric)
    .join(", ");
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

  // Hints, keyed by the name they are about: every event naming that name uses them.
  const learned: Learned[] = [];
  const hints = new Map<string, { l: Learned; content: string }>();
  const addHint = (index: number, field: string, l: Learned, subjects: string[], content: string, merge?: (into: Learned) => string | null): Learned | null => {
    for (const s of subjects) {
      const hit = hints.get(s);
      if (!hit) continue;
      if (hit.content !== content) {
        errors.push(
          berr(index, field, "conflicting-hint", `${evPrefix(index)}${describeLearnedShort(l)}, but this conflicts with event${hit.l.events.length > 1 ? "s" : ""} ${hit.l.events.join(", ")} of the same batch, which ${describeLearnedShort(hit.l)}`),
        );
        return null;
      }
      const why = merge?.(hit.l) ?? null;
      if (why !== null) {
        errors.push(berr(index, field, "conflicting-hint", `${evPrefix(index)}${why}`));
        return null;
      }
      if (!hit.l.events.includes(index)) hit.l.events.push(index);
      for (const s2 of subjects) if (!hints.has(s2)) hints.set(s2, hit);
      return hit.l;
    }
    const entry = { l, content };
    learned.push(l);
    for (const s of subjects) hints.set(s, entry);
    return l;
  };

  // Names with no exact match and no hint on their own event: a hint for the same name elsewhere
  // in the batch decides them, else they are returned as unresolved.
  const unresolved = new Map<string, Unresolved>();
  const addUnresolved = (subject: string, u: Unresolved, index: number): void => {
    const hit = unresolved.get(subject);
    if (hit) {
      if (!hit.events.includes(index)) hit.events.push(index);
      return;
    }
    unresolved.set(subject, u);
  };

  const addDecision = (w: Work, d: Decision, subjects: string[], content: string): void => {
    const why = decisions.add(d, subjects, content, w.index);
    if (why !== null) errors.push(berr(w.index, "name", "conflicting-decision", `${evPrefix(w.index)}${describeDecisionShort(d)}, but ${why}`));
  };

  // Pass 1: dedupe and metric.
  const deferredMetric: { w: Work; name: string; r: NameResolution<MetricDef> }[] = [];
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
  for (const { w, name, r } of deferredMetric) {
    const hit = hints.get(aliasSubjectMetric(name));
    if (hit && hit.l.kind === "alias" && hit.l.entity_kind === undefined) {
      w.def = reg.metric(hit.l.metric);
      if (!hit.l.events.includes(w.index)) hit.l.events.push(w.index);
      continue;
    }
    addUnresolved(
      aliasSubjectMetric(name),
      { kind: "metric", events: [w.index], name: name.trim(), reason: r.kind === "close" && r.ambiguous ? "ambiguous" : "close", candidates: metricCandidates(reg, name) },
      w.index,
    );
  }

  function resolveMetricStep(w: Work): void {
    const { ev, index } = w;
    const p = evPrefix(index);
    // A declared id is used as is; any other value in `metric` is resolved like a `name`, so a
    // typo in an id is returned as unresolved instead of proposing a new metric.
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
        errors.push(berr(index, "same_as", "unknown-same-as", `${p}same_as ${JSON.stringify(ev.same_as)} does not name an existing metric; closest: ${closestMetrics(reg, ev.same_as)}`));
        return;
      }
      w.def = s.target;
      const l: Learned = { kind: "alias", events: [index], alias: name.trim(), metric: s.target.metric };
      if (r.kind === "close" && r.ambiguous) l.ambiguous = true;
      addHint(index, "same_as", l, [aliasSubjectMetric(name)], `alias:${s.target.metric}`);
      return;
    }
    if (r.kind === "close" && !ev.create) {
      deferredMetric.push({ w, name, r });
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
    addDecision(w, { kind: "create_metric", events: [index], name: inp.name, metric: def.metric, def, input: inp }, [aliasSubjectMetric(inp.name), `id\u0000${def.metric}`], `create:${JSON.stringify(def)}`);
    if (!proposedNotes.some((n) => n.path === metricNotePath(def.metric)))
      proposedNotes.push({ path: metricNotePath(def.metric), text: renderNewMetricNote(def, localDate(input.now.toISOString(), tz)) });
  }

  // Entities under proposed metrics resolve against a registry that includes the proposed notes.
  const entityReg: Registry =
    proposedNotes.length === 0 ? reg : buildRegistry({ notes: [...vault.files.notes, ...proposedNotes], records: vault.registryRecords });

  // Pass 2: entity, measurement, time.
  const deferredEntity: { w: Work; kind: string; subject: string; u: Unresolved }[] = [];
  for (const w of work) {
    const def = w.def;
    if (!def) continue;
    if (input.newMetrics?.has(def.metric)) w.proposed = true;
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
      const entitySuggest = ev.suggest?.name !== undefined || ev.suggest?.description !== undefined || ev.suggest?.facets !== undefined;
      if (r.kind === "exact") {
        attrs[kind] = r.target.name;
      } else if (ev.same_as !== undefined && !w.sameAsUsed) {
        entityHandled = true;
        const s = entityReg.resolveEntity(def.metric, ev.same_as, kind);
        if (s.kind !== "exact") {
          errors.push(
            berr(
              index,
              "same_as",
              "unknown-same-as",
              `${p}same_as ${JSON.stringify(ev.same_as)} ${s.kind === "close" && s.ambiguous ? "names several" : "does not name an existing"} ${kind} of ${def.metric}; closest: ${closestNames(entityReg, def.metric, ev.same_as, kind)}`,
            ),
          );
          continue;
        }
        attrs[kind] = s.target.name;
        const l: Learned = { kind: "alias", events: [index], alias: raw.trim(), metric: def.metric, entity_kind: kind, name: s.target.name };
        if (r.kind === "close" && r.ambiguous) l.ambiguous = true;
        addHint(index, "same_as", l, [subject], `alias:${fold(s.target.name)}`);
      } else if (ev.create || w.proposed) {
        entityHandled = true;
        const created = createEntityHint(w, def, kind, raw, subject);
        if (created === null) continue;
        attrs[kind] = created;
      } else if (entitySuggest) {
        errors.push(
          berr(index, "create", "suggest-without-create", `${p}"suggest.name", "suggest.description" and "suggest.facets" describe a new ${kind}; add "create": true to create ${JSON.stringify(raw.trim())}, or send "same_as" with an existing ${kind}`),
        );
        continue;
      } else {
        deferredEntity.push({
          w,
          kind,
          subject,
          u: { kind: "entity", events: [index], name: raw.trim(), metric: def.metric, entity_kind: kind, reason: resolutionReason(r), candidates: entityCandidates(entityReg, def.metric, raw, kind) },
        });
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
        // capture that taught it (exo undo of that capture forgets it), or is withdrawn directly.
        const rawEntity = kind !== null && typeof ev.attrs?.[kind] === "string" ? (ev.attrs[kind] as string) : undefined;
        const taught =
          (rawEntity !== undefined && entityName !== undefined && kind !== null
            ? learnedFor(entityReg, rawEntity, { metric: def.metric, entity_kind: kind, name: entityName })
            : undefined) ?? learnedFor(reg, ev.metric ?? ev.name ?? "", { metric: def.metric });
        const how =
          taught === undefined
            ? ""
            : taught.capture !== undefined
              ? `; "${taught.alias}" means that because an earlier answer (capture ${taught.capture}) taught it. To change the answer, withdraw the alias with exo alias rm ${def.metric} ${JSON.stringify(taught.alias)} (or undo that capture with exo undo ${taught.capture}, which also removes its events), then send the batch again`
              : `; "${taught.alias}" means that because of the learned alias record ${taught.id} in ${taught.file}; withdraw it with exo alias rm ${def.metric} ${JSON.stringify(taught.alias)}`;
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

  /** Applies `create` for an entity name: the canonical name of the new entity, or null (error pushed). */
  function createEntityHint(w: Work, def: MetricDef, kind: string, raw: string, subject: string): string | null {
    const { ev, index } = w;
    const p = evPrefix(index);
    const field = `attrs.${kind}`;
    const s = ev.suggest ?? {};
    if (s.name !== undefined) {
      const t = entityReg.resolveEntity(def.metric, s.name, kind);
      if (t.kind === "exact" || (t.kind === "close" && t.ambiguous)) {
        const owner = t.kind === "exact" ? `the ${kind} "${t.target.name}"` : [t.best, ...t.others].map((c) => `"${c.target.name}"`).join(" and ");
        errors.push(
          berr(index, "suggest.name", "name-taken", `${p}cannot create ${kind} ${JSON.stringify(s.name)} under ${def.metric}: the name already names ${owner}; send "same_as" with it instead of "create"`),
        );
        return null;
      }
    }
    const extraAliases = s.aliases !== undefined && !w.proposed ? s.aliases : [];
    const suggest: { tags?: string[]; aliases?: string[]; description?: string; facets?: Record<string, string> } = { aliases: [...extraAliases, raw.trim()] };
    if (s.tags !== undefined) suggest.tags = s.tags;
    if (s.description !== undefined) suggest.description = s.description;
    if (s.facets !== undefined) suggest.facets = s.facets;
    const pr = proposeEntity(entityReg, { metric: def.metric, entity_kind: kind, name: s.name ?? raw, suggest });
    if (!pr.ok) {
      for (const x of pr.problems)
        errors.push(berr(index, x.field === "name" || x.field === undefined ? field : `suggest.${x.field}`, x.code, `${p}cannot create ${kind} ${JSON.stringify((s.name ?? raw).trim())} under ${def.metric}: ${x.message}`));
      return null;
    }
    const d = pr.value;
    const l: Learned = { kind: "entity", events: [index], metric: d.metric, entity_kind: d.entity_kind, name: d.name, from: raw.trim(), aliases: d.aliases, tags: d.tags };
    if (d.description !== undefined) l.description = d.description;
    if (d.facets !== undefined) l.facets = d.facets;
    const got = addHint(index, field, l, [subject, aliasSubjectEntity(d.metric, d.entity_kind, d.name)], `create:${fold(d.name)}`, (into) => {
      // Several events naming the same new entity: their hints are combined.
      if (into.kind !== "entity") return null;
      for (const [k, v] of Object.entries(d.facets ?? {})) {
        const have = into.facets?.[k];
        if (have !== undefined && have !== v) return `facet ${k} of the new ${kind} "${d.name}" is ${JSON.stringify(v)} here but ${JSON.stringify(have)} in event ${into.events.join(", ")}`;
      }
      if (d.description !== undefined && into.description !== undefined && into.description !== d.description)
        return `the new ${kind} "${d.name}" gets two different descriptions in this batch`;
      for (const a of d.aliases) if (!into.aliases.some((x) => fold(x) === fold(a))) into.aliases.push(a);
      for (const t of d.tags) if (!into.tags.includes(t)) into.tags.push(t);
      if (d.facets !== undefined) into.facets = { ...(into.facets ?? {}), ...d.facets };
      if (d.description !== undefined) into.description = d.description;
      return null;
    });
    return got === null ? null : d.name;
  }

  for (const { w, kind, subject, u } of deferredEntity) {
    const hit = hints.get(subject);
    if (hit !== undefined) {
      if (!hit.l.events.includes(w.index)) hit.l.events.push(w.index);
      if (w.planned) w.planned.attrs[kind] = hit.l.name;
      continue;
    }
    addUnresolved(subject, u, w.index);
  }

  // Capture id first, so it sorts before the events it describes.
  const captureId = errors.length === 0 && unresolved.size === 0 ? (input.captureId ?? input.newId()) : null;

  // Pass 3: sessions and set indexes (docs/format.md "Sessions and set index").
  // The indexes are built once per plan (one pass over the log), not per event.
  const planned = work.map((w) => w.planned).filter((x): x is PlannedEvent => x !== undefined);
  const setMetrics = new Map<string, string | null>(); // set metric -> its entity kind
  for (const e of planned) {
    const def = defs.get(e.metric);
    if (def && def.value_type === "set") setMetrics.set(def.metric, def.entity);
  }
  const index = new SetIndex(setMetrics, vault.log.events);
  const batchSessions = new Map<string, string>();
  const writing = errors.length === 0 && unresolved.size === 0;
  for (const e of planned) {
    if (!setMetrics.has(e.metric)) continue;
    const kind = setMetrics.get(e.metric) ?? null;
    const key = `${e.metric}\u0000${e.date}`;
    let session = batchSessions.get(key);
    if (session === undefined) {
      session = index.session(e.metric, e.date);
      session ??= writing ? input.newId() : undefined;
      if (session !== undefined) batchSessions.set(key, session);
    }
    if (session !== undefined) e.session = session;
    if (e.attrs.set_index === undefined || e.attrs.set_index === null) {
      e.attrs = orderSetAttrs(e.attrs, kind, index.count(e.metric, e.date, kind === null ? undefined : e.attrs[kind]) + 1);
    }
    index.add(e.metric, e.date, kind === null ? undefined : e.attrs[kind]);
  }

  // Report in batch order: errors by event number (batch-level first), the rest by first event.
  const byEvent = <T>(xs: T[], key: (x: T) => number): T[] =>
    xs.map((x, i) => ({ x, i })).sort((a, b) => key(a.x) - key(b.x) || a.i - b.i).map((y) => y.x);
  const sortedErrors = byEvent(errors, (e) => e.event ?? 0);
  const sortedDecisions = byEvent(decisions.list, (d) => Math.min(...d.events));
  const sortedUnresolved = byEvent([...unresolved.values()], (u) => Math.min(...u.events));
  for (const l of learned) l.events.sort((a, b) => a - b);
  const sortedLearned = byEvent(learned, (l) => Math.min(...l.events));
  const base = {
    errors: sortedErrors,
    unresolved: sortedUnresolved,
    decisions: sortedDecisions,
    learned: sortedLearned,
    forgotten: [] as Forgotten[],
    events: planned,
    skipped,
    tz,
    defs,
    capture: null,
    records: [] as EventRecord[],
    registryRecords: [] as RegistryRecord[],
  };
  if (errors.length > 0) return { ...base, outcome: "error", events: [] };
  if (unresolved.size > 0) return { ...base, outcome: "unresolved", events: [] };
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
  const taught = learnedRecords(sortedLearned, { reg: entityReg, records: vault.registryRecords, writer: input.writer, now: input.now, newId: input.newId, capture: capId, proposal: input.proposal });
  if (!taught.ok) buildErrors.push(...taught.problems.map((p) => problemToError(p, null)));
  if (buildErrors.length > 0 || !cap.ok || !taught.ok) return { ...base, outcome: "error", errors: buildErrors, events: [] };
  return { ...base, outcome: "logged", capture: cap.value, records, registryRecords: taught.value.records, forgotten: taught.value.forgotten };
}

/**
 * The registry records of what the hints teach: an `alias` per learned name (after every alias
 * record of the same name and target, so it is in effect on every clone), `alias-removed` for
 * learned aliases of an ambiguous name to the other targets, and an `entity` plus a `created`
 * record (naming the capture, and the proposal when one is confirmed) per new entity.
 */
export function learnedRecords(
  learned: readonly Learned[],
  o: { reg: Registry; records: readonly Located<RegistryRecord>[]; writer: string; now: Date; newId: () => string; capture: string; proposal?: string | undefined },
): Result<{ records: RegistryRecord[]; forgotten: Forgotten[] }> {
  const recordedAt = o.now.toISOString();
  const base = { recorded_at: recordedAt, src: o.writer };
  const records: RegistryRecord[] = [];
  const problems: Problem[] = [];
  const forget: LearnedAlias[] = [];
  const push = <T extends RegistryRecord>(r: Result<T>): void => {
    if (r.ok) records.push(r.value);
    else problems.push(...r.problems);
  };
  for (const l of learned) {
    if (l.kind === "alias") {
      const target = l.entity_kind !== undefined && l.name !== undefined ? { entity_kind: l.entity_kind, name: l.name } : {};
      if (l.ambiguous) {
        const isTarget = (x: LearnedAlias) =>
          l.entity_kind !== undefined && l.name !== undefined
            ? x.metric === l.metric && x.entity_kind === l.entity_kind && x.name !== undefined && fold(x.name) === fold(l.name)
            : x.metric === l.metric && x.entity_kind === undefined;
        const sameScope = (x: LearnedAlias) => (l.entity_kind !== undefined ? x.metric === l.metric && x.entity_kind === l.entity_kind : x.entity_kind === undefined);
        for (const x of o.reg.learnedAliases) if (fold(x.alias) === fold(l.alias) && sameScope(x) && !isTarget(x)) forget.push(x);
        // Already learned for this target (on another clone): withdrawing the others is enough.
        if (o.reg.learnedAliases.some((x) => fold(x.alias) === fold(l.alias) && isTarget(x))) continue;
      }
      push(validateAlias({ kind: "alias", id: idAfter(o.newId, o.now, aliasRecordIds(o.records, { alias: l.alias, metric: l.metric, ...target })), ...base, alias: l.alias, metric: l.metric, ...target, capture: o.capture }));
    } else {
      push(
        buildEntity({
          id: idAfter(o.newId, o.now, entityRecordIds(o.records, l)),
          ...base,
          metric: l.metric,
          entity_kind: l.entity_kind,
          name: l.name,
          aliases: l.aliases,
          ...(l.description === undefined ? {} : { description: l.description }),
          ...(l.facets === undefined ? {} : { facets: l.facets }),
          ...(l.tags.length > 0 ? { tags: l.tags } : {}),
          capture: o.capture,
        }),
      );
      push(
        validateCreated({
          kind: "created",
          id: o.newId(),
          ...base,
          what: "entity",
          metric: l.metric,
          ...(o.proposal === undefined ? {} : { proposal: o.proposal }),
          capture: o.capture,
          entity_kind: l.entity_kind,
          name: l.name,
        }),
      );
    }
  }
  // An `alias-removed` only takes effect when its id is greater than the alias record's.
  const forgetId = idsAfter(o.now, forget.map((x) => x.id));
  const forgotten: Forgotten[] = [];
  for (const x of forget) {
    const target = x.entity_kind !== undefined && x.name !== undefined ? { entity_kind: x.entity_kind, name: x.name } : {};
    push(validateAliasRemoved({ kind: "alias-removed", id: forgetId(), ...base, alias: x.alias, metric: x.metric, ...target, capture: o.capture }));
    forgotten.push({ alias: x.alias, metric: x.metric, ...target });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: { records, forgotten } };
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
 * The session of the sets of `metric` on `date` (docs/format.md "Sessions and set index"): that of the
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
