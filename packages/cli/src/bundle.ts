// Entry point of the released single-file bundle (dist/exo.js), built by scripts/release.ts.
// It registers the inlined sql.js wasm and then runs the CLI. Not used when running from source.

import { loadSqlJs, openDatabase } from "@exoglia/core";
// The generated file only exists after `bun run release` has written it; the bundler inlines it.
// @ts-ignore TS2307 when the generated file has not been written yet
import { SQL_WASM_BASE64 } from "./generated/sql-wasm.ts";
import { runMain } from "./main.ts";
import { setSqlWasm, sqlWasm } from "./wasm.ts";

let decoded: Uint8Array | undefined;

// Decoded once, on first use: commands that never open the database pay nothing.
setSqlWasm(() => {
  if (!decoded) {
    const bin = atob(SQL_WASM_BASE64 as string);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    decoded = bytes;
  }
  return decoded;
});

/** Hidden self-check (EXO_SELFTEST=1): proves the inlined wasm loads and SQLite is new enough. */
async function selftest(): Promise<number> {
  const SQL = await loadSqlJs(sqlWasm());
  const db = openDatabase(SQL, { minVersion: "3.46" });
  try {
    const version = String(db.exec("select sqlite_version()")[0]?.values[0]?.[0]);
    const week = String(db.exec("select strftime('%G-W%V','2026-12-31')")[0]?.values[0]?.[0]);
    if (week !== "2026-W53") throw new Error(`strftime gave ${week}, expected 2026-W53`);
    process.stdout.write(`selftest ok ${version}\n`);
    return 0;
  } finally {
    db.close();
  }
}

if (process.env.EXO_SELFTEST === "1") {
  process.exitCode = await selftest().catch((e: unknown) => {
    process.stderr.write(`selftest failed: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  });
} else {
  process.exitCode = await runMain(process.argv.slice(2));
}
