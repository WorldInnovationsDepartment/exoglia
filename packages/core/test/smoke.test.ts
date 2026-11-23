import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import initSqlJs from "sql.js";

test("sql.js loads and reports sqlite >= 3.46", async () => {
  const wasmPath = fileURLToPath(import.meta.resolve("sql.js/dist/sql-wasm.wasm"));
  const wasmBinary = readFileSync(wasmPath);
  const SQL = await initSqlJs({ wasmBinary });
  const db = new SQL.Database();
  try {
    const result = db.exec("select sqlite_version()");
    const version = String(result[0]?.values[0]?.[0]);
    const [major, minor] = version.split(".").map(Number);
    expect(major).toBeGreaterThanOrEqual(3);
    if (major === 3) expect(minor).toBeGreaterThanOrEqual(46);
    console.log("sqlite_version():", version);
  } finally {
    db.close();
  }
});
