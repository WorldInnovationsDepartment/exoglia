// applyWrite: which metric notes go into exo's commit, and the pre-write check as a backstop.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { buildCapture, buildEvent } from "@exoglia/core";
import { createContext } from "../src/context.ts";
import { withLock } from "../src/lock.ts";
import { applyWrite, newIds } from "../src/write.ts";
import { cleanupTemps } from "./helpers/repo.ts";
import { makeVault, TEST_NOW, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);
setDefaultTimeout(30_000);

const EVENTS = "Metrics/events/2026-11/mac.jsonl";
const SPARRING_NOTE = "Metrics/sport.sparring.md";
const NOTE_TEXT = '---\ntitle: "Sparring"\ntype: metric\nmetric: sport.sparring\nvalue_type: duration\nunit: min\nagg: sum\naliases: [spar]\n---\n';

const headFiles = (v: TestVault) => v.git(["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean).sort();

describe("notes referenced by the records", () => {
  test("a note created by hand (untracked) and logged to goes into exo's commit", async () => {
    const v = makeVault();
    v.write(SPARRING_NOTE, NOTE_TEXT);
    const r = await v.exo(["log"], { stdin: JSON.stringify({ text: "spar 40 min", events: [{ name: "spar", value: 40, unit: "min" }] }) });
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(headFiles(v)).toEqual([EVENTS, SPARRING_NOTE].sort());
    expect(v.git(["status", "--porcelain", "--untracked-files=all"])).toBe("");
  });

  test("a tracked note with uncommitted edits is the user's work in progress: never included", async () => {
    const v = makeVault();
    const note = "Metrics/sport.boxing.md";
    const edited = `${v.read(note)}\nmy notes, not finished\n`;
    v.write(note, edited);
    const r = await v.exo(["log"], { stdin: JSON.stringify({ text: "boxing 30 min", events: [{ name: "boxing", value: 30, unit: "min" }] }) });
    expect(r.code).toBe(0);
    expect(headFiles(v)).toEqual([EVENTS]);
    expect(v.git(["status", "--porcelain"])).toBe(`M ${note}`); // (trimmed " M")
    expect(v.read(note)).toBe(edited);
  });

  test("applyWrite reports the adopted note in alsoCommitted, not in paths", async () => {
    const v = makeVault();
    v.write(SPARRING_NOTE, NOTE_TEXT);
    const ctx = await createContext({ vault: v.root, env: { ...process.env, EXO_NOW: TEST_NOW, EXO_NO_SYNC: "1" } });
    const id = newIds(ctx);
    const now = ctx.now().toISOString();
    const cap = buildCapture({ id: id(), recorded_at: now, src: "mac", text: "spar 40" });
    if (!cap.ok) throw new Error("capture");
    const ev = buildEvent({ id: id(), ts: now, tz: "Europe/Kyiv", recorded_at: now, metric: "sport.sparring", value: 40, attrs: {}, src: "mac", capture: cap.value.id });
    if (!ev.ok) throw new Error("event");
    const res = await withLock(ctx, () => applyWrite(ctx, { writer: "mac", logRecords: [cap.value, ev.value], registryRecords: [], notes: [], message: "metrics: test" }));
    expect(res.paths).toEqual([EVENTS]);
    expect(res.alsoCommitted).toEqual([SPARRING_NOTE]);
    expect(res.sync.committed).toBe(true);
  });
});

describe("pre-write check as a backstop", () => {
  test("applyWrite itself refuses on a detached HEAD before writing anything", async () => {
    const v = makeVault();
    v.git(["checkout", "-q", "--detach"]);
    const ctx = await createContext({ vault: v.root, env: { ...process.env, EXO_NOW: TEST_NOW, EXO_NO_SYNC: "1" } });
    const id = newIds(ctx);
    const cap = buildCapture({ id: id(), recorded_at: TEST_NOW, src: "mac", text: "x" });
    if (!cap.ok) throw new Error("capture");
    await expect(withLock(ctx, () => applyWrite(ctx, { writer: "mac", logRecords: [cap.value], registryRecords: [], notes: [], message: "m" }))).rejects.toThrow(/HEAD is detached/);
    expect(v.exists(EVENTS)).toBe(false);
  });
});
