// Record validation and construction. Validators never throw: they return the typed record
// (instants normalised to the canonical form, unknown extra fields preserved) or the problems.

import { isCanonicalInstant, isDate, isValidTimeZone, localDate, normalizeInstant } from "./time.ts";
import { isUlid } from "./ulid.ts";
import type {
  AliasRecord,
  AliasRemovedRecord,
  AnyRecord,
  CaptureRecord,
  CreatedRecord,
  DeleteRecord,
  EntityRecord,
  EventRecord,
  FileKind,
  MergeRecord,
  MergeRemovedRecord,
  LogKind,
  LogRecord,
  Problem,
  RegistryKind,
  RegistryRecord,
  Result,
  SupersedeRecord,
} from "./types.ts";

export const WRITER_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const METRIC_ID_RE = /^[a-z][a-z0-9]*(\.[a-z0-9][a-z0-9_-]*)+$/;

export const LOG_KINDS: readonly LogKind[] = ["event", "capture", "supersede", "delete"];
export const REGISTRY_KINDS: readonly RegistryKind[] = ["entity", "alias", "alias-removed", "created", "merge", "merge-removed"];

/**
 * Field order used by the serializer, per kind. Events and captures follow the README examples
 * (note `value` sits between `metric` and `attrs`); the others follow the README tables.
 * Unknown extra fields are written after these, in the order they were read.
 */
export const FIELD_ORDER: Readonly<Record<LogKind | RegistryKind, readonly string[]>> = {
  event: ["kind", "id", "ts", "recorded_at", "tz", "date", "metric", "value", "attrs", "src", "session", "capture", "dedupe_key"],
  capture: ["kind", "id", "recorded_at", "src", "text", "dedupe_key"],
  supersede: ["kind", "id", "recorded_at", "src", "target", "event", "capture"],
  delete: ["kind", "id", "recorded_at", "src", "target", "capture"],
  entity: ["kind", "id", "recorded_at", "src", "metric", "entity_kind", "name", "description", "facets", "tags", "aliases", "replaces", "capture"],
  alias: ["kind", "id", "recorded_at", "src", "alias", "metric", "entity_kind", "name", "capture"],
  "alias-removed": ["kind", "id", "recorded_at", "src", "alias", "metric", "entity_kind", "name", "capture"],
  created: ["kind", "id", "recorded_at", "src", "what", "metric", "proposal", "capture", "entity_kind", "name"],
  merge: ["kind", "id", "recorded_at", "src", "metric", "entity_kind", "from", "into", "capture"],
  "merge-removed": ["kind", "id", "recorded_at", "src", "metric", "entity_kind", "from", "into", "capture"],
};

export function isWriterId(s: unknown): s is string {
  return typeof s === "string" && WRITER_ID_RE.test(s);
}

export function isMetricId(s: unknown): s is string {
  return typeof s === "string" && METRIC_ID_RE.test(s);
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// ---------------------------------------------------------------------------------------------
// Field checker

type Obj = Record<string, unknown>;

class Fields {
  readonly problems: Problem[] = [];
  readonly out: Obj;

  constructor(
    private readonly src: Obj,
    private readonly prefix: string,
    private readonly what: string,
  ) {
    this.out = { ...src };
  }

  add(code: string, field: string, message: string): void {
    const path = this.prefix + field;
    this.problems.push({ severity: "error", code, field: path, message: `${this.what} ${path}: ${message}` });
  }

  has(field: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.src, field) && this.src[field] !== undefined;
  }

  /** Returns false (and reports) when a required field is missing. */
  present(field: string, required: boolean): boolean {
    if (this.has(field)) return true;
    if (required) this.add("missing-field", field, "required field is missing");
    return false;
  }

  string(field: string, required: boolean, nonEmpty = true): string | undefined {
    if (!this.present(field, required)) return undefined;
    const v = this.src[field];
    if (typeof v !== "string") {
      this.add("bad-type", field, `expected a string, got ${describe(v)}`);
      return undefined;
    }
    if (nonEmpty && v.length === 0) {
      this.add("bad-value", field, "must not be empty");
      return undefined;
    }
    return v;
  }

  ulid(field: string, required: boolean): string | undefined {
    if (!this.present(field, required)) return undefined;
    const v = this.src[field];
    if (!isUlid(v)) {
      this.add("bad-id", field, `expected a ULID (26 upper-case Crockford base32 characters), got ${describe(v)}`);
      return undefined;
    }
    return v;
  }

  instant(field: string, required: boolean): string | undefined {
    if (!this.present(field, required)) return undefined;
    const v = this.src[field];
    const n = typeof v === "string" ? normalizeInstant(v) : null;
    if (n === null) {
      this.add("bad-instant", field, `expected an ISO-8601 instant with Z or an offset, got ${describe(v)}`);
      return undefined;
    }
    this.out[field] = n;
    return n;
  }

  timezone(field: string, required: boolean): string | undefined {
    if (!this.present(field, required)) return undefined;
    const v = this.src[field];
    if (!isValidTimeZone(v)) {
      this.add("bad-timezone", field, `expected an IANA time zone, got ${describe(v)}`);
      return undefined;
    }
    return v;
  }

  writer(field: string): string | undefined {
    if (!this.present(field, true)) return undefined;
    const v = this.src[field];
    if (!isWriterId(v)) {
      this.add("bad-src", field, `expected a writer id matching ${WRITER_ID_RE.source}, got ${describe(v)}`);
      return undefined;
    }
    return v;
  }

  metric(field: string, required: boolean): string | undefined {
    if (!this.present(field, required)) return undefined;
    const v = this.src[field];
    if (!isMetricId(v)) {
      this.add("bad-metric", field, `expected a metric id matching ${METRIC_ID_RE.source}, got ${describe(v)}`);
      return undefined;
    }
    return v;
  }

  stringArray(field: string, required: boolean): string[] | undefined {
    if (!this.present(field, required)) return undefined;
    const v = this.src[field];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
      this.add("bad-type", field, `expected an array of strings, got ${describe(v)}`);
      return undefined;
    }
    return v as string[];
  }

  object(field: string, required: boolean): Obj | undefined {
    if (!this.present(field, required)) return undefined;
    const v = this.src[field];
    if (!isPlainObject(v)) {
      this.add("bad-type", field, `expected a JSON object, got ${describe(v)}`);
      return undefined;
    }
    return v;
  }

  finiteNumber(field: string, required: boolean): number | undefined {
    if (!this.present(field, required)) return undefined;
    const v = this.src[field];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      this.add("bad-value", field, `expected a finite number, got ${describe(v)}`);
      return undefined;
    }
    return v;
  }

  kind(expected: string, required: boolean): void {
    if (!this.present("kind", required)) {
      if (!required) this.out.kind = expected;
      return;
    }
    if (this.src.kind !== expected) this.add("bad-field", "kind", `expected "${expected}", got ${describe(this.src.kind)}`);
  }

  /** `entity_kind` and `name` together target an entity; one without the other is an error. */
  entityTarget(): void {
    this.string("entity_kind", false);
    this.string("name", false);
    if (this.has("entity_kind") !== this.has("name")) {
      const missing = this.has("entity_kind") ? "name" : "entity_kind";
      this.add("missing-field", missing, "entity_kind and name must be given together");
    }
  }

  result<T>(): Result<T> {
    return this.problems.length > 0 ? { ok: false, problems: this.problems } : { ok: true, value: this.out as T };
  }
}

function describe(v: unknown): string {
  if (v === undefined) return "nothing";
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  if (typeof v === "object") return "an object";
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

function notObject(what: string, v: unknown): Result<never> {
  return {
    ok: false,
    problems: [{ severity: "error", code: "not-object", message: `${what}: expected a JSON object, got ${describe(v)}` }],
  };
}

// ---------------------------------------------------------------------------------------------
// Event-file kinds

function checkEvent(obj: Obj, prefix: string, kindRequired: boolean): Fields {
  const f = new Fields(obj, prefix, "event");
  f.kind("event", kindRequired);
  f.ulid("id", true);
  const ts = f.instant("ts", true);
  f.instant("recorded_at", true);
  const tz = f.timezone("tz", true);
  const date = f.string("date", true);
  if (date !== undefined && !isDate(date)) {
    f.add("bad-date", "date", `expected a calendar date YYYY-MM-DD, got ${describe(date)}`);
  } else if (date !== undefined && ts !== undefined && tz !== undefined) {
    const expected = localDate(ts, tz);
    if (date !== expected)
      f.add("date-mismatch", "date", `is ${date} but the local day of ts ${ts} in ${tz} is ${expected}`);
  }
  f.metric("metric", true);
  f.finiteNumber("value", false);
  f.object("attrs", true);
  f.writer("src");
  f.ulid("session", false);
  f.ulid("capture", false);
  f.string("dedupe_key", false);
  return f;
}

export function validateEvent(obj: unknown): Result<EventRecord> {
  if (!isPlainObject(obj)) return notObject("event", obj);
  return checkEvent(obj, "", true).result<EventRecord>();
}

export function validateCapture(obj: unknown): Result<CaptureRecord> {
  if (!isPlainObject(obj)) return notObject("capture", obj);
  const f = new Fields(obj, "", "capture");
  f.kind("capture", true);
  f.ulid("id", true);
  f.instant("recorded_at", true);
  f.writer("src");
  f.string("text", true, false);
  f.string("dedupe_key", false);
  return f.result<CaptureRecord>();
}

export function validateSupersede(obj: unknown): Result<SupersedeRecord> {
  if (!isPlainObject(obj)) return notObject("supersede", obj);
  const f = new Fields(obj, "", "supersede");
  f.kind("supersede", true);
  f.ulid("id", true);
  f.instant("recorded_at", true);
  f.writer("src");
  const target = f.ulid("target", true);
  f.ulid("capture", false);
  const inner = f.object("event", true);
  if (inner !== undefined) {
    const ef = checkEvent(inner, "event.", false);
    for (const p of ef.problems) f.problems.push({ ...p, message: p.message.replace(/^event /, "supersede ") });
    if (ef.problems.length === 0) {
      // Canonical inner event: `kind` first, then its fields as read.
      const { kind: _k, ...rest } = ef.out;
      f.out.event = { kind: "event", ...rest };
      if (target !== undefined && inner.id !== target)
        f.add("target-mismatch", "event.id", `must equal target ${target}, got ${describe(inner.id)}`);
    }
  }
  return f.result<SupersedeRecord>();
}

export function validateDelete(obj: unknown): Result<DeleteRecord> {
  if (!isPlainObject(obj)) return notObject("delete", obj);
  const f = new Fields(obj, "", "delete");
  f.kind("delete", true);
  f.ulid("id", true);
  f.instant("recorded_at", true);
  f.writer("src");
  f.ulid("target", true);
  f.ulid("capture", false);
  return f.result<DeleteRecord>();
}

// ---------------------------------------------------------------------------------------------
// Registry kinds

function registryBase(obj: Obj, kind: RegistryKind): Fields {
  const f = new Fields(obj, "", kind);
  f.kind(kind, true);
  f.ulid("id", true);
  f.instant("recorded_at", true);
  f.writer("src");
  return f;
}

export function validateEntity(obj: unknown): Result<EntityRecord> {
  if (!isPlainObject(obj)) return notObject("entity", obj);
  const f = registryBase(obj, "entity");
  f.metric("metric", true);
  f.string("entity_kind", true);
  f.string("name", true);
  f.stringArray("tags", true);
  f.stringArray("aliases", true);
  f.string("description", false, false);
  const facets = f.object("facets", false);
  if (facets !== undefined)
    for (const [k, v] of Object.entries(facets)) {
      if (!FACET_NAME_RE.test(k)) f.add("bad-field", `facets.${k}`, `a facet name must match ${FACET_NAME_RE.source}`);
      else if (typeof v !== "string") f.add("bad-type", `facets.${k}`, `a facet has one value, a string; got ${describe(v)}`);
      else if (v.trim() === "") f.add("bad-value", `facets.${k}`, "must not be empty");
    }
  f.ulid("replaces", false);
  f.ulid("capture", false);
  return f.result<EntityRecord>();
}

/** A facet name: the same shape as an attribute key (`equipment`, `muscle`). */
export const FACET_NAME_RE = /^[a-z][a-z0-9_]*$/;

function checkMerge(obj: Obj, kind: "merge" | "merge-removed"): Fields {
  const f = registryBase(obj, kind);
  f.metric("metric", true);
  f.string("entity_kind", true);
  f.string("from", true);
  f.string("into", kind === "merge");
  f.ulid("capture", false);
  return f;
}

export function validateMerge(obj: unknown): Result<MergeRecord> {
  if (!isPlainObject(obj)) return notObject("merge", obj);
  return checkMerge(obj, "merge").result<MergeRecord>();
}

export function validateMergeRemoved(obj: unknown): Result<MergeRemovedRecord> {
  if (!isPlainObject(obj)) return notObject("merge-removed", obj);
  return checkMerge(obj, "merge-removed").result<MergeRemovedRecord>();
}

function checkAlias(obj: Obj, kind: "alias" | "alias-removed"): Fields {
  const f = registryBase(obj, kind);
  f.string("alias", true);
  f.metric("metric", true);
  f.entityTarget();
  f.ulid("capture", false);
  return f;
}

export function validateAlias(obj: unknown): Result<AliasRecord> {
  if (!isPlainObject(obj)) return notObject("alias", obj);
  return checkAlias(obj, "alias").result<AliasRecord>();
}

export function validateAliasRemoved(obj: unknown): Result<AliasRemovedRecord> {
  if (!isPlainObject(obj)) return notObject("alias-removed", obj);
  return checkAlias(obj, "alias-removed").result<AliasRemovedRecord>();
}

export function validateCreated(obj: unknown): Result<CreatedRecord> {
  if (!isPlainObject(obj)) return notObject("created", obj);
  const f = registryBase(obj, "created");
  const what = f.string("what", true);
  if (what !== undefined && what !== "metric" && what !== "entity")
    f.add("bad-field", "what", `expected "metric" or "entity", got ${describe(what)}`);
  f.metric("metric", true);
  // A new metric is confirmed through a proposal; a new entity is created by the batch's own hint
  // and names only the capture that created it.
  f.ulid("proposal", what !== "entity");
  f.ulid("capture", true);
  f.entityTarget();
  return f.result<CreatedRecord>();
}

// ---------------------------------------------------------------------------------------------
// Dispatch

const LOG_VALIDATORS: Record<LogKind, (o: unknown) => Result<LogRecord>> = {
  event: validateEvent,
  capture: validateCapture,
  supersede: validateSupersede,
  delete: validateDelete,
};

const REGISTRY_VALIDATORS: Record<RegistryKind, (o: unknown) => Result<RegistryRecord>> = {
  entity: validateEntity,
  alias: validateAlias,
  "alias-removed": validateAliasRemoved,
  created: validateCreated,
  merge: validateMerge,
  "merge-removed": validateMergeRemoved,
};

function dispatch<K extends string, T>(
  obj: unknown,
  validators: Record<K, (o: unknown) => Result<T>>,
  fileKind: FileKind,
): Result<T> {
  if (!isPlainObject(obj)) return notObject("record", obj);
  if (!Object.prototype.hasOwnProperty.call(obj, "kind"))
    return {
      ok: false,
      problems: [{ severity: "error", code: "missing-field", field: "kind", message: "record kind: required field is missing" }],
    };
  const kind = obj.kind;
  if (typeof kind !== "string" || !Object.prototype.hasOwnProperty.call(validators, kind)) {
    const other = fileKind === "events" ? REGISTRY_KINDS : LOG_KINDS;
    const hint =
      typeof kind === "string" && (other as readonly string[]).includes(kind)
        ? ` (a ${fileKind === "events" ? "registry" : "event-file"} kind, not allowed in ${fileKind} files)`
        : "";
    return {
      ok: false,
      problems: [
        {
          severity: "error",
          code: "unknown-kind",
          field: "kind",
          message: `unknown record kind ${describe(kind)}${hint}; expected one of ${Object.keys(validators).join(", ")}`,
        },
      ],
    };
  }
  return validators[kind as K](obj);
}

/** Validates a record from an event file (`event`, `capture`, `supersede`, `delete`). */
export function validateLogRecord(obj: unknown): Result<LogRecord> {
  return dispatch(obj, LOG_VALIDATORS, "events");
}

/** Validates a record from a registry file (`entity`, `alias`, `alias-removed`, `created`, `merge`, `merge-removed`). */
export function validateRegistryRecord(obj: unknown): Result<RegistryRecord> {
  return dispatch(obj, REGISTRY_VALIDATORS, "registry");
}

export function validateRecord(obj: unknown, fileKind: "events"): Result<LogRecord>;
export function validateRecord(obj: unknown, fileKind: "registry"): Result<RegistryRecord>;
export function validateRecord(obj: unknown, fileKind: FileKind): Result<AnyRecord>;
export function validateRecord(obj: unknown, fileKind: FileKind): Result<AnyRecord> {
  return fileKind === "events" ? validateLogRecord(obj) : validateRegistryRecord(obj);
}

// ---------------------------------------------------------------------------------------------
// Builders: the only place `date` is computed.

export type EventInput = {
  id: string;
  /** Any instant with Z or an offset; stored normalised. */
  ts: string;
  tz: string;
  recorded_at: string;
  metric: string;
  attrs?: Record<string, unknown>;
  src: string;
  value?: number;
  session?: string;
  capture?: string;
  dedupe_key?: string;
};

/** Creates a validated event, computing `date` from `ts` and `tz`. `attrs` defaults to `{}`. */
export function buildEvent(input: EventInput): Result<EventRecord> {
  const ts = normalizeInstant(input.ts) ?? input.ts;
  const date = isCanonicalInstant(ts) && isValidTimeZone(input.tz) ? localDate(ts, input.tz) : undefined;
  const obj: Obj = {
    kind: "event",
    id: input.id,
    ts,
    recorded_at: input.recorded_at,
    tz: input.tz,
    date,
    metric: input.metric,
    value: input.value,
    attrs: input.attrs ?? {},
    src: input.src,
    session: input.session,
    capture: input.capture,
    dedupe_key: input.dedupe_key,
  };
  const r = validateEvent(stripUndefined(obj));
  if (r.ok || date !== undefined) return r;
  // ts or tz is bad: do not also blame the missing date.
  return { ok: false, problems: r.problems.filter((p) => p.field !== "date") };
}

export type CaptureInput = { id: string; recorded_at: string; src: string; text: string; dedupe_key?: string };

export function buildCapture(input: CaptureInput): Result<CaptureRecord> {
  return validateCapture(stripUndefined({ kind: "capture", ...input }));
}

export type SupersedeInput = { id: string; recorded_at: string; src: string; event: EventRecord; capture?: string };

/** Creates a supersede record; `target` is the corrected event's id. */
export function buildSupersede(input: SupersedeInput): Result<SupersedeRecord> {
  return validateSupersede(
    stripUndefined({
      kind: "supersede",
      id: input.id,
      recorded_at: input.recorded_at,
      src: input.src,
      target: input.event.id,
      event: input.event,
      capture: input.capture,
    }),
  );
}

export type DeleteInput = { id: string; recorded_at: string; src: string; target: string; capture?: string };

export function buildDelete(input: DeleteInput): Result<DeleteRecord> {
  return validateDelete(stripUndefined({ kind: "delete", ...input }));
}

export type EntityInput = {
  id: string;
  recorded_at: string;
  src: string;
  metric: string;
  entity_kind: string;
  name: string;
  aliases?: string[];
  description?: string;
  facets?: Record<string, string>;
  /** Defaults to the facet values, so a reader that predates facets still sees sensible tags. */
  tags?: string[];
  /** Id of the declaration in effect that this one redeclares. */
  replaces?: string;
  capture?: string;
};

/** Creates an entity declaration. `facets` and `description` are left out when empty. */
export function buildEntity(input: EntityInput): Result<EntityRecord> {
  const facets = input.facets && Object.keys(input.facets).length > 0 ? input.facets : undefined;
  const description = input.description !== undefined && input.description.trim() !== "" ? input.description : undefined;
  return validateEntity(
    stripUndefined({
      kind: "entity",
      id: input.id,
      recorded_at: input.recorded_at,
      src: input.src,
      metric: input.metric,
      entity_kind: input.entity_kind,
      name: input.name,
      description,
      facets,
      tags: input.tags ?? (facets ? Object.values(facets) : []),
      aliases: input.aliases ?? [],
      replaces: input.replaces,
      capture: input.capture,
    }),
  );
}

export type MergeInput = {
  id: string;
  recorded_at: string;
  src: string;
  metric: string;
  entity_kind: string;
  from: string;
  into: string;
  capture?: string;
};

/** Creates a `merge` record: entity `from` now is entity `into`. */
export function buildMerge(input: MergeInput): Result<MergeRecord> {
  return validateMerge(stripUndefined({ kind: "merge", ...input }));
}

export type MergeRemovedInput = Omit<MergeInput, "into"> & { into?: string };

/** Creates a `merge-removed` record that withdraws the merge of `from`. */
export function buildMergeRemoved(input: MergeRemovedInput): Result<MergeRemovedRecord> {
  return validateMergeRemoved(stripUndefined({ kind: "merge-removed", ...input }));
}

function stripUndefined(o: Obj): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out;
}
