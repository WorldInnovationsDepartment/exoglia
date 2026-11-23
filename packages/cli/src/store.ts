// Reads the vault's metrics files into the structures every command works on: the raw located
// records, the resolved log, the registry, and (on demand) the SQL views.
//
// Writers must call loadVault() INSIDE the lock, so that dedupe checks, set indexes and name
// resolution see the state they are about to append to.

import {
  buildRegistry,
  openViews,
  parseEventFile,
  parseRegistryFile,
  resolve,
  type Database,
  type Located,
  type LogRecord,
  type Problem,
  type Registry,
  type RegistryRecord,
  type ResolvedLog,
} from "@exoglia/core";
import { listMetricsFiles, type MetricsFiles } from "./files.ts";
import { sqlWasm } from "./wasm.ts";

export interface Vault {
  /** Every file found under Metrics/, each list sorted by path. */
  files: MetricsFiles;
  /** All valid records of all event files, in path order then line order. */
  eventRecords: Located<LogRecord>[];
  /** All valid records of all registry files, in path order then line order. */
  registryRecords: Located<RegistryRecord>[];
  /** Problems found while reading event and registry files (malformed lines and the like). */
  problems: Problem[];
  /** Events with supersede and delete applied, plus captures and dedupe keys. */
  log: ResolvedLog;
  /** Metrics from the notes, entities and learned aliases from the registry files. */
  registry: Registry;
}

const byPath = <T extends { path: string }>(a: T, b: T): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Reader problems after which the content is still read (nothing was left out). */
const READ_ANYWAY = new Set(["missing-final-newline", "invalid-utf8"]);

/**
 * The stderr line of the reading commands for one reader problem: "skipped" only when a line
 * really was left out (README "Resolved view").
 */
export function readerWarning(p: Pick<Problem, "code" | "message">): string {
  return READ_ANYWAY.has(p.code)
    ? `warning: ${p.message} (run \`exo check\` for details)`
    : `warning: ${p.message} (skipped; run \`exo check\` for details)`;
}

/** Loads and resolves everything under `<root>/Metrics`. Never throws on bad file content. */
export function loadVault(root: string): Vault {
  const files = listMetricsFiles(root);
  // Path order makes every clone resolve duplicate ids the same way.
  files.events.sort(byPath);
  files.registry.sort(byPath);
  files.notes.sort(byPath);

  const problems: Problem[] = [];
  const eventRecords: Located<LogRecord>[] = [];
  for (const f of files.events) {
    if (!f.utf8Valid) problems.push({ severity: "error", code: "invalid-utf8", message: `${f.path}: not valid UTF-8`, file: f.path });
    const r = parseEventFile(f.text, f.path);
    eventRecords.push(...r.records);
    problems.push(...r.problems);
  }
  const registryRecords: Located<RegistryRecord>[] = [];
  for (const f of files.registry) {
    if (!f.utf8Valid) problems.push({ severity: "error", code: "invalid-utf8", message: `${f.path}: not valid UTF-8`, file: f.path });
    const r = parseRegistryFile(f.text, f.path);
    registryRecords.push(...r.records);
    problems.push(...r.problems);
  }

  return {
    files,
    eventRecords,
    registryRecords,
    problems,
    log: resolve(eventRecords),
    registry: buildRegistry({ notes: files.notes.map((n) => ({ path: n.path, text: n.text })), records: registryRecords }),
  };
}

/** Opens the five read-only SQL views over a loaded vault. */
export async function openDb(vault: Vault): Promise<Database> {
  return openViews(sqlWasm(), {
    events: vault.log.events,
    captures: vault.log.captures,
    metrics: [...vault.registry.metrics],
    entities: [...vault.registry.entities],
  });
}
