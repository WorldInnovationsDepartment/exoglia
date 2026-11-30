// From file contents to everything the views need: parsed records, reader problems, the resolved
// log, the registry and the data-as-of time. The CLI (files from disk) and the Obsidian plugin
// (files through the vault adapter) both call this, so they build the same database.

import { parseEventFile, parseRegistryFile } from "./jsonl.ts";
import { buildRegistry, type Registry } from "./registry.ts";
import { resolve, type ResolvedLog } from "./resolve.ts";
import type { ViewData } from "./views.ts";
import type { Located, LogRecord, Problem, RegistryRecord } from "./types.ts";

export type SourceFile = {
  /** Vault-relative POSIX path (`Metrics/events/2026-11/mac.jsonl`). */
  path: string;
  /** Contents; bytes are decoded as UTF-8. */
  text: string | Uint8Array;
  /** False when the caller decoded the bytes leniently and found invalid UTF-8 (reported as `invalid-utf8`). */
  utf8Valid?: boolean;
};

export type MetricsSources = {
  /** `Metrics/events/<YYYY-MM>/<writer>.jsonl` files. */
  events: readonly SourceFile[];
  /** `Metrics/registry/<writer>.jsonl` files. */
  registry: readonly SourceFile[];
  /** Top-level `Metrics/*.md` notes. */
  notes: readonly { path: string; text: string }[];
};

export type LoadedMetrics = {
  /** All valid records of all event files, in path order then line order. */
  eventRecords: Located<LogRecord>[];
  /** All valid records of all registry files, in path order then line order. */
  registryRecords: Located<RegistryRecord>[];
  /** Reader problems (malformed lines and the like), each naming its file and line. */
  problems: Problem[];
  log: ResolvedLog;
  registry: Registry;
  /** The newest `recorded_at` of any record read (event and registry files), or null when there is none. */
  dataAsOf: string | null;
};

const byPath = <T extends { path: string }>(a: T, b: T): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Reader problems after which the content is still read (no line was left out). */
export const READ_ANYWAY_CODES: ReadonlySet<string> = new Set(["missing-final-newline", "invalid-utf8"]);

/** A reader problem as a one-line notice: "… (line skipped)" when a line really was left out. */
export function readerNotice(p: Pick<Problem, "code" | "message">): string {
  return READ_ANYWAY_CODES.has(p.code) ? p.message : `${p.message} (line skipped)`;
}

/** One event or registry file, parsed: its valid records and its reader problems (in report order). */
export type ParsedSourceFile<T> = { path: string; records: Located<T>[]; problems: Problem[] };

/**
 * Parses one event or registry file. The result depends only on the file's path and contents, so a
 * caller (the Obsidian plugin) may keep it while the file is unchanged and hand it to
 * `assembleMetrics` again.
 */
export function parseSourceFile(kind: "events", f: SourceFile): ParsedSourceFile<LogRecord>;
export function parseSourceFile(kind: "registry", f: SourceFile): ParsedSourceFile<RegistryRecord>;
export function parseSourceFile(kind: "events" | "registry", f: SourceFile): ParsedSourceFile<LogRecord> | ParsedSourceFile<RegistryRecord> {
  const problems: Problem[] = [];
  if (f.utf8Valid === false) problems.push({ severity: "error", code: "invalid-utf8", message: `${f.path}: not valid UTF-8`, file: f.path });
  if (kind === "events") {
    const r = parseEventFile(f.text, f.path);
    return { path: f.path, records: r.records, problems: [...problems, ...r.problems] };
  }
  const r = parseRegistryFile(f.text, f.path);
  return { path: f.path, records: r.records, problems: [...problems, ...r.problems] };
}

/** Resolves and merges already parsed files (see `parseSourceFile`). Files are taken in path order. */
export function assembleMetrics(src: {
  events: readonly ParsedSourceFile<LogRecord>[];
  registry: readonly ParsedSourceFile<RegistryRecord>[];
  notes: readonly { path: string; text: string }[];
}): LoadedMetrics {
  const problems: Problem[] = [];
  const eventRecords: Located<LogRecord>[] = [];
  for (const f of [...src.events].sort(byPath)) {
    eventRecords.push(...f.records);
    problems.push(...f.problems);
  }
  const registryRecords: Located<RegistryRecord>[] = [];
  for (const f of [...src.registry].sort(byPath)) {
    registryRecords.push(...f.records);
    problems.push(...f.problems);
  }
  let dataAsOf: string | null = null;
  for (const { record } of [...eventRecords, ...registryRecords])
    if (dataAsOf === null || record.recorded_at > dataAsOf) dataAsOf = record.recorded_at;
  return {
    eventRecords,
    registryRecords,
    problems,
    log: resolve(eventRecords),
    registry: buildRegistry({ notes: [...src.notes].sort(byPath), records: registryRecords }),
    dataAsOf,
  };
}

/** Parses, resolves and merges the metrics files. Files are taken in path order. Never throws on bad content. */
export function loadMetrics(src: MetricsSources): LoadedMetrics {
  return assembleMetrics({
    events: src.events.map((f) => parseSourceFile("events", f)),
    registry: src.registry.map((f) => parseSourceFile("registry", f)),
    notes: src.notes,
  });
}

/** The view data of loaded metrics (what `buildDatabase` takes). */
export function viewDataOf(m: Pick<LoadedMetrics, "log" | "registry">): ViewData {
  const registry = m.registry;
  const memo = new Map<string, string | undefined>();
  return {
    events: m.log.events,
    captures: m.log.captures,
    metrics: [...registry.metrics],
    entities: [...registry.entities],
    canonicalEntity: (metric, name) => {
      const k = `${metric}\u0000${name}`;
      if (memo.has(k)) return memo.get(k);
      const kind = registry.metric(metric)?.entity ?? undefined;
      const canonical = registry.canonicalEntity(metric, name, kind)?.name;
      memo.set(k, canonical);
      return canonical;
    },
  };
}
