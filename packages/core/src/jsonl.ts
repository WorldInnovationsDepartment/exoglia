// JSONL reader and serializer. The reader never throws on bad content: it skips the line and
// reports a Problem naming the file and the 1-based line.

import { FIELD_ORDER, isPlainObject, validateRecord } from "./records.ts";
import type { AnyRecord, FileKind, Located, LogRecord, Problem, RegistryRecord } from "./types.ts";

export type ParseResult<T> = { records: Located<T>[]; problems: Problem[] };

const CONFLICT_MARKER_RE = /^(<{7}|={7}|>{7}|\|{7})(?:\s|$)/;

function decode(input: string | Uint8Array, file: string, problems: Problem[]): string {
  if (typeof input === "string") return input;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    problems.push({
      severity: "error",
      code: "invalid-utf8",
      message: `${file}: not valid UTF-8; undecodable bytes were replaced`,
      file,
    });
    return new TextDecoder("utf-8").decode(input);
  }
}

/**
 * Parses the text (or UTF-8 bytes) of one JSONL file. `fileKind` selects which record kinds are
 * allowed: `events` for `Metrics/events/…`, `registry` for `Metrics/registry/…`.
 *
 * Skipped and reported: invalid JSON, non-object lines, blank lines, git conflict markers,
 * unknown kinds and records failing validation. A missing final newline is reported, and the
 * last line is still returned when it is a valid record. A UTF-8 BOM and CRLF line ends are
 * accepted silently.
 */
export function parseJsonl(input: string | Uint8Array, file: string, fileKind: "events"): ParseResult<LogRecord>;
export function parseJsonl(input: string | Uint8Array, file: string, fileKind: "registry"): ParseResult<RegistryRecord>;
export function parseJsonl(input: string | Uint8Array, file: string, fileKind: FileKind): ParseResult<AnyRecord>;
export function parseJsonl(input: string | Uint8Array, file: string, fileKind: FileKind): ParseResult<AnyRecord> {
  const problems: Problem[] = [];
  const records: Located<AnyRecord>[] = [];
  let text = decode(input, file, problems);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.length === 0) return { records, problems };

  const lines = text.split("\n");
  const endsWithNewline = lines[lines.length - 1] === "";
  if (endsWithNewline) lines.pop();
  else
    problems.push({
      severity: "error",
      code: "missing-final-newline",
      message: `${file}:${lines.length}: file does not end with a newline`,
      file,
      line: lines.length,
    });

  const report = (line: number, code: string, message: string): void => {
    problems.push({ severity: "error", code, message: `${file}:${line}: ${message}`, file, line });
  };

  lines.forEach((raw, i) => {
    const line = i + 1;
    const content = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (content.trim().length === 0) return report(line, "blank-line", "blank line");
    if (CONFLICT_MARKER_RE.test(content)) return report(line, "conflict-marker", "git conflict marker");
    let value: unknown;
    try {
      value = JSON.parse(content);
    } catch (e) {
      return report(line, "invalid-json", `invalid JSON (${e instanceof Error ? e.message : String(e)})`);
    }
    if (!isPlainObject(value)) return report(line, "not-object", "line is not a JSON object");
    const r = validateRecord(value, fileKind);
    if (r.ok) records.push({ record: r.value, file, line });
    else for (const p of r.problems) problems.push({ ...p, message: `${file}:${line}: ${p.message}`, file, line });
  });

  return { records, problems };
}

export function parseEventFile(input: string | Uint8Array, file: string): ParseResult<LogRecord> {
  return parseJsonl(input, file, "events");
}

export function parseRegistryFile(input: string | Uint8Array, file: string): ParseResult<RegistryRecord> {
  return parseJsonl(input, file, "registry");
}

// ---------------------------------------------------------------------------------------------
// Serializer

function ordered(rec: Record<string, unknown>, order: readonly string[]): Record<string, unknown> {
  const entries: [string, unknown][] = [];
  const own = (k: string): boolean => Object.prototype.hasOwnProperty.call(rec, k);
  for (const k of order) if (own(k) && rec[k] !== undefined) entries.push([k, rec[k]]);
  for (const [k, v] of Object.entries(rec)) if (!order.includes(k) && v !== undefined) entries.push([k, v]);
  // fromEntries defines own properties, so a "__proto__" key read from a file stays data.
  return Object.fromEntries(entries);
}

/**
 * One record as one compact JSON line, with the trailing newline. Known fields come first in
 * the README order, then unknown extras in their original order. A supersede's inner event is
 * ordered like an event. Newlines inside strings are escaped by JSON, never written raw; so are U+2028, U+2029 and U+0085.
 */
export function serializeRecord(record: AnyRecord): string {
  const rec = record as unknown as Record<string, unknown>;
  const order = FIELD_ORDER[record.kind];
  if (!order) throw new Error(`cannot serialize unknown kind ${JSON.stringify(record.kind)}`);
  const out = ordered(rec, order);
  if (record.kind === "supersede" && isPlainObject(out.event)) out.event = ordered(out.event, FIELD_ORDER.event);
  return `${escapeLineSeparators(JSON.stringify(out))}\n`;
}

/**
 * JSON.stringify leaves U+2028, U+2029 and U+0085 raw inside strings. They are legal JSON, but many
 * line splitters (Python's str.splitlines for one) treat them as line breaks and would tear the record.
 * They can only occur inside a string, so escaping them in the finished text changes no parsed value;
 * a literal backslash + "u2028" was already written as `\\u2028` and is not touched.
 */
function escapeLineSeparators(json: string): string {
  return json.replace(/[\u2028\u2029\u0085]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** Records as JSONL text: one line each, every line ending with a newline. */
export function serializeRecords(records: Iterable<AnyRecord>): string {
  let s = "";
  for (const r of records) s += serializeRecord(r);
  return s;
}
