import { expect, test } from "bun:test";
import initSqlJs from "sql.js";
import { loadSqlWasm } from "./helpers/wasm.ts";

test("sql.js loads and reports sqlite >= 3.46", async () => {
  const SQL = await initSqlJs({ wasmBinary: loadSqlWasm(), useOldExtensionFunctions: false });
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
