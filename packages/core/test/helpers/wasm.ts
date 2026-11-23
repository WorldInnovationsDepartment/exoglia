// Loads the sql.js wasm binary from node_modules for tests (Bun/Node only; never used by src).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function sqlWasmPath(): string {
  return fileURLToPath(import.meta.resolve("sql.js/dist/sql-wasm.wasm"));
}

/** The wasm bytes as a plain ArrayBuffer (copied out of the Node Buffer pool). */
export function loadSqlWasm(): ArrayBuffer {
  return new Uint8Array(readFileSync(sqlWasmPath())).buffer;
}
