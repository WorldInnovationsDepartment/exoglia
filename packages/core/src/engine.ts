// SQLite engine via sql.js. The wasm bytes always come from the caller; core never reads files.

import initSqlJs from "sql.js";
import type { Database, SqlJsStatic } from "sql.js";

/** Oldest SQLite that gives the results the design relies on (`%G`/`%V`, `->>`, window functions). */
export const MIN_SQLITE_VERSION = "3.46";

export type WasmBytes = ArrayBuffer | Uint8Array;

/**
 * Throws when `version` (e.g. `3.54.1`) is below `min` (default 3.46) or is not a version at all.
 * Pure: takes the version string, touches no engine.
 */
export function assertSqliteVersion(version: string, min: string = MIN_SQLITE_VERSION): void {
  const have = parseVersion(version);
  const need = parseVersion(min);
  if (need === null) throw new Error(`bad minimum SQLite version: ${JSON.stringify(min)}`);
  if (have === null || compare(have, need) < 0) {
    throw new Error(
      `SQLite ${min} or newer is required, found ${JSON.stringify(version)}. ` +
        `Results would differ between machines on an older engine.`,
    );
  }
}

function parseVersion(v: unknown): number[] | null {
  if (typeof v !== "string") return null;
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?(?:\.\d+)?$/.exec(v.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

function compare(a: number[], b: number[]): number {
  for (let i = 0; i < 3; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Initialises sql.js from wasm bytes supplied by the caller. */
export async function loadSqlJs(wasm: WasmBytes): Promise<SqlJsStatic> {
  const bytes = wasm instanceof Uint8Array ? wasm : new Uint8Array(wasm);
  // sql.js wants an ArrayBuffer; copy so a view into a larger buffer is handled correctly.
  const wasmBinary = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return initSqlJs({ wasmBinary, useOldExtensionFunctions: false });
}

/** Opens an empty in-memory database and applies the version guard to `select sqlite_version()`. */
export function openDatabase(SQL: SqlJsStatic, opts: { minVersion?: string } = {}): Database {
  const db = new SQL.Database();
  try {
    const version = String(db.exec("select sqlite_version()")[0]?.values[0]?.[0]);
    assertSqliteVersion(version, opts.minVersion);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

export type { Database, SqlJsStatic };
