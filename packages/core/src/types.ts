// Shared types for @exoglia/core. Field names follow the README tables exactly.
// Records may carry unknown extra fields at runtime (forward compatibility); the reader keeps
// them and the serializer writes them after the known fields. They are not part of these types.

// ---------------------------------------------------------------------------------------------
// Event files (Metrics/events/YYYY-MM/<writer>.jsonl)

export interface EventRecord {
  kind: "event";
  id: string;
  /** When it happened: canonical UTC instant `YYYY-MM-DDTHH:MM:SS.sssZ`. */
  ts: string;
  /** When it was logged: canonical UTC instant. */
  recorded_at: string;
  /** IANA time zone. */
  tz: string;
  /** Local calendar day of `ts` in `tz`, `YYYY-MM-DD`. Always computed by the tool. */
  date: string;
  metric: string;
  /** Primary quantity in the metric's unit. */
  value?: number;
  attrs: Record<string, unknown>;
  /** Writer id of the file the line is in. */
  src: string;
  session?: string;
  capture?: string;
  dedupe_key?: string;
}

export interface CaptureRecord {
  kind: "capture";
  id: string;
  recorded_at: string;
  src: string;
  text: string;
  dedupe_key?: string;
}

export interface SupersedeRecord {
  kind: "supersede";
  id: string;
  recorded_at: string;
  src: string;
  /** Id of the ORIGINAL event. */
  target: string;
  /** The full corrected event; `event.id === target`. */
  event: EventRecord;
  capture?: string;
}

export interface DeleteRecord {
  kind: "delete";
  id: string;
  recorded_at: string;
  src: string;
  /** Id of the event to drop. */
  target: string;
  capture?: string;
}

export type LogRecord = EventRecord | CaptureRecord | SupersedeRecord | DeleteRecord;
export type LogKind = LogRecord["kind"];

// ---------------------------------------------------------------------------------------------
// Registry files (Metrics/registry/<writer>.jsonl)

export interface EntityRecord {
  kind: "entity";
  id: string;
  recorded_at: string;
  src: string;
  metric: string;
  entity_kind: string;
  name: string;
  tags: string[];
  aliases: string[];
  capture?: string;
}

export interface AliasRecord {
  kind: "alias";
  id: string;
  recorded_at: string;
  src: string;
  alias: string;
  metric: string;
  entity_kind?: string;
  name?: string;
  capture?: string;
}

export interface AliasRemovedRecord {
  kind: "alias-removed";
  id: string;
  recorded_at: string;
  src: string;
  alias: string;
  metric: string;
  entity_kind?: string;
  name?: string;
  capture?: string;
}

export interface CreatedRecord {
  kind: "created";
  id: string;
  recorded_at: string;
  src: string;
  what: "metric" | "entity";
  metric: string;
  proposal: string;
  capture: string;
  entity_kind?: string;
  name?: string;
}

export type RegistryRecord = EntityRecord | AliasRecord | AliasRemovedRecord | CreatedRecord;
export type RegistryKind = RegistryRecord["kind"];

export type AnyRecord = LogRecord | RegistryRecord;

/** Which kind of JSONL file is being read: they accept different record kinds. */
export type FileKind = "events" | "registry";

// ---------------------------------------------------------------------------------------------
// Locations, problems, results

/** A record together with where it was read. `line` is 1-based. */
export type Located<T> = { record: T; file: string; line: number };

/**
 * A problem found while reading or validating. `code` is a short stable kebab-case identifier
 * that later code matches on. Codes in use:
 *
 * reader:    invalid-json, invalid-utf8, not-object, blank-line, conflict-marker,
 *            missing-final-newline, unknown-kind
 * records:   missing-field, bad-type, bad-id, bad-instant, bad-timezone, bad-date,
 *            date-mismatch, bad-value, bad-src, bad-metric, bad-field, target-mismatch
 * resolver:  dangling-target, duplicate-id
 */
export type Problem = {
  severity: "error" | "warning";
  code: string;
  message: string;
  file?: string;
  line?: number;
  /** Dotted path of the offending field when the problem concerns one (e.g. `event.ts`). */
  field?: string;
};

export type Result<T> = { ok: true; value: T } | { ok: false; problems: Problem[] };

// ---------------------------------------------------------------------------------------------
// Registry definitions (produced by registry code elsewhere; only declared here)

export type ValueType = "duration" | "mass" | "energy" | "count" | "set" | "boolean" | "number";
export type Agg = "sum" | "count" | "max" | "avg" | "last";

export type MetricDef = {
  metric: string;
  title: string;
  value_type: ValueType;
  unit: string | null;
  agg: Agg;
  entity: string | null;
  aliases: string[];
  tags: string[];
  goal_week: number | null;
  goal_month: number | null;
  path: string;
};

export type EntityDef = {
  metric: string;
  kind: string;
  name: string;
  tags: string[];
  aliases: string[];
  src: string;
  recorded_at: string;
};
