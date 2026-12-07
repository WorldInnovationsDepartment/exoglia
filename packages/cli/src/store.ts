// Reads the vault's metrics files into the structures every command works on: the raw located
// records, the resolved log, the registry, and (on demand) the SQL views.
//
// Writers must call loadVault() INSIDE the lock, so that dedupe checks, set indexes and name
// resolution see the state they are about to append to.

import {
  loadMetrics,
  READ_ANYWAY_CODES,
  openViews,
  viewDataOf,
  type Database,
  type Located,
  type PlanRows,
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
  /** The newest `recorded_at` of any record read, or null (the panels' data-as-of stamp). */
  dataAsOf: string | null;
}

const byPath = <T extends { path: string }>(a: T, b: T): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/**
 * The stderr line of the reading commands for one reader problem: "skipped" only when a line
 * really was left out (docs/format.md "Resolved view").
 */
export function readerWarning(p: Pick<Problem, "code" | "message">): string {
  return READ_ANYWAY_CODES.has(p.code)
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

  const loaded = loadMetrics({ events: files.events, registry: files.registry, notes: files.notes.map((n) => ({ path: n.path, text: n.text })) });
  return {
    files,
    eventRecords: loaded.eventRecords,
    registryRecords: loaded.registryRecords,
    problems: loaded.problems,
    log: loaded.log,
    registry: loaded.registry,
    dataAsOf: loaded.dataAsOf,
  };
}

/**
 * Opens the read-only SQL views over a loaded vault. The plan views are empty unless `plan` rows are
 * given; commands pass them only when the SQL names a `plan_` view, because reading the plan means
 * reading every note of the vault.
 */
export async function openDb(vault: Vault, plan?: PlanRows): Promise<Database> {
  return openViews(sqlWasm(), { ...viewDataOf(vault), ...(plan === undefined ? {} : { plan }) });
}
