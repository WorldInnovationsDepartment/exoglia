// Where the sql.js wasm comes from. The released single-file bundle registers an inlined copy
// before any command runs; from source it is read from node_modules.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

let provider: (() => Uint8Array) | undefined;

/** Registers the wasm bytes (called by the bundle entry). */
export function setSqlWasm(get: () => Uint8Array): void {
  provider = get;
}

/** The sql.js wasm bytes. */
export function sqlWasm(): Uint8Array {
  if (provider) return provider();
  const path = fileURLToPath(import.meta.resolve("sql.js/dist/sql-wasm.wasm"));
  return new Uint8Array(readFileSync(path));
}
