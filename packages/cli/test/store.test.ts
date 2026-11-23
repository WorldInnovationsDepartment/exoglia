import { afterAll, expect, test } from "bun:test";
import { buildCapture, buildEvent, runQuery } from "@exoglia/core";
import { createContext } from "../src/context.ts";
import { withLock } from "../src/lock.ts";
import { loadVault, openDb } from "../src/store.ts";
import { applyWrite, newIds } from "../src/write.ts";
import { cleanupTemps } from "./helpers/repo.ts";
import { makeVault, TEST_NOW } from "./helpers/vault.ts";

afterAll(cleanupTemps);

function unwrap<T>(r: { ok: true; value: T } | { ok: false; problems: { message: string }[] }): T {
  if (!r.ok) throw new Error(r.problems.map((p) => p.message).join("; "));
  return r.value;
}

test("loadVault reads the six seed notes and an empty log", () => {
  const v = makeVault();
  const vault = loadVault(v.root);
  expect(vault.registry.metrics.map((m) => m.metric)).toEqual([
    "body.weight",
    "food.meal",
    "gym.set",
    "habit.read",
    "sport.basketball",
    "sport.boxing",
  ]);
  expect(vault.registry.metric("gym.set")?.entity).toBe("exercise");
  expect(vault.registry.metric("sport.boxing")?.goal_week).toBe(210);
  expect(vault.log.events).toEqual([]);
  expect(vault.problems).toEqual([]);
  expect(vault.registry.problems).toEqual([]);
});

test("applyWrite appends, commits only its files, and the views see the events", async () => {
  const v = makeVault();
  const env = { ...process.env, EXO_NOW: TEST_NOW, EXO_NO_SYNC: "1" };
  const ctx = await createContext({ vault: v.root, env });
  const id = newIds(ctx);
  const now = ctx.now().toISOString();
  const capture = unwrap(buildCapture({ id: id(), recorded_at: now, src: "mac", text: "boxing 90 min" }));
  const event = unwrap(
    buildEvent({ id: id(), ts: now, tz: "Europe/Kyiv", recorded_at: now, metric: "sport.boxing", value: 90, attrs: {}, src: "mac", capture: capture.id }),
  );
  v.write("unrelated.md", "user work in progress\n");

  const res = await withLock(ctx, () =>
    applyWrite(ctx, { writer: "mac", logRecords: [capture, event], registryRecords: [], notes: [], message: "metrics: test" }),
  );
  expect(res.paths).toEqual(["Metrics/events/2026-11/mac.jsonl"]);
  expect(res.sync.committed).toBe(true);
  expect(res.sync.reason).toBe("no-sync");
  expect(v.lines("Metrics/events/2026-11/mac.jsonl").map((l) => l.kind)).toEqual(["capture", "event"]);
  expect(v.git(["show", "--name-only", "--format=%s", "HEAD"]).split("\n").filter(Boolean)).toEqual([
    "metrics: test",
    "Metrics/events/2026-11/mac.jsonl",
  ]);
  expect(v.git(["status", "--porcelain"])).toBe("?? unrelated.md");

  const vault = loadVault(v.root);
  expect(vault.log.events).toHaveLength(1);
  const db = await openDb(vault);
  const q = unwrap(runQuery(db, "select week, sum(value) as minutes from events where metric = 'sport.boxing' group by week"));
  expect(q.rows).toEqual([["2026-W48", 90]]);
  db.close();
});

test("applyWrite refuses to run outside the lock", async () => {
  const v = makeVault();
  const ctx = await createContext({ vault: v.root, env: { ...process.env, EXO_NOW: TEST_NOW, EXO_NO_SYNC: "1" } });
  expect(applyWrite(ctx, { writer: "mac", logRecords: [], registryRecords: [], notes: [], message: "x" })).rejects.toThrow(/withLock/);
});

test("the CLI runs from source against a test vault", async () => {
  const v = makeVault();
  const r = await v.exo(["--version"]);
  expect(r.code).toBe(0);
  expect(r.stdout.trim()).toMatch(/^exo \d+\.\d+\.\d+$/);
});
