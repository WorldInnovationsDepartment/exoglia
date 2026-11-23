import { expect, test } from "bun:test";
import { assertSqliteVersion, loadSqlJs, MIN_SQLITE_VERSION, openDatabase } from "../src/index.ts";
import { loadSqlWasm } from "./helpers/wasm.ts";

test("version guard accepts 3.46.0, 3.54.1 and 4.0.0", () => {
  for (const v of ["3.46.0", "3.46", "3.54.1", "4.0.0", "10.1.2"]) expect(() => assertSqliteVersion(v)).not.toThrow();
});

test("version guard rejects 3.45.1, 3.9.0 and garbage, naming the required version", () => {
  for (const v of ["3.45.1", "3.9.0", "2.99.0", "", "banana", "3", "3.x.1", "v3.50.0"]) {
    expect(() => assertSqliteVersion(v)).toThrow(new RegExp(MIN_SQLITE_VERSION.replace(".", "\\.")));
  }
});

test("openDatabase applies the guard and fails on an old engine", async () => {
  const SQL = await loadSqlJs(loadSqlWasm());
  const db = openDatabase(SQL);
  const version = String(db.exec("select sqlite_version()")[0]!.values[0]![0]);
  expect(() => assertSqliteVersion(version)).not.toThrow();
  db.close();
  // Simulate an engine older than required by raising the bar above the real one.
  expect(() => openDatabase(SQL, { minVersion: "99.0" })).toThrow(/99\.0/);
});

test("loadSqlJs accepts a Uint8Array view into a larger buffer", async () => {
  const bytes = new Uint8Array(loadSqlWasm());
  const padded = new Uint8Array(bytes.length + 16);
  padded.set(bytes, 8);
  const SQL = await loadSqlJs(padded.subarray(8, 8 + bytes.length));
  expect(openDatabase(SQL)).toBeDefined();
});
