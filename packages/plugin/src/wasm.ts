// The default engine loader: sql.js with its wasm inlined as base64 in main.js (iOS plugins are
// three files; there is nothing to fetch). Decoding and compiling happen only when called.

import { loadSqlJs, type SqlJsStatic } from "@exoglia/core";
import { SQL_WASM_BASE64 } from "./generated/sql-wasm.ts";

export async function loadInlinedSqlJs(): Promise<SqlJsStatic> {
  const bin = atob(SQL_WASM_BASE64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return loadSqlJs(bytes);
}
