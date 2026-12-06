// The note write path in process: a note saved by Obsidian between the read and the write.
import { afterAll, afterEach, expect, test } from "bun:test";
import { addToWeek, noteTaskLines, setTaskStatus } from "@exoglia/core";
import { createContext } from "../src/context.ts";
import { editNotes, setBeforeWriteHookForTests } from "../src/note-write.ts";
import { cleanupTemps } from "./helpers/repo.ts";
import { makePlanVault } from "./helpers/plan-vault.ts";

afterAll(cleanupTemps);
afterEach(() => setBeforeWriteHookForTests(null));

const WEEK = "Journal/Weeks/2026-W48.md";
const quiet = { write: () => {} };

async function ctxFor(root: string) {
  return createContext({ vault: root, env: { ...process.env, EXO_NOW: "2026-11-24T10:00:00.000Z", EXO_NO_SYNC: "1" }, stdout: quiet, stderr: quiet });
}

/** Completes a task found by its handle in whatever the note holds now (what `exo task done` does). */
function completeByHandle(text: string, handle: string): string {
  const hit = noteTaskLines(WEEK, text, "week").find((l) => l.handle === handle)!;
  const r = setTaskStatus(text, hit.line, hit.raw, "done", "2026-11-24");
  if (!r.ok) throw new Error(r.problem.message);
  return r.edit.text;
}

test("note saved by Obsidian meanwhile: its change is kept and the edit is applied on top", async () => {
  const v = makePlanVault();
  const ctx = await ctxFor(v.root);
  const handle = noteTaskLines(WEEK, v.read(WEEK), "week").find((l) => l.text === "send the draft to the supervisor")!.handle;
  setBeforeWriteHookForTests((attempt) => {
    if (attempt === 0) v.write(WEEK, v.read(WEEK).replace("- [ ] plant the tulips", "- [ ] plant tulips and daffodils"));
  });
  let runs = 0;
  await editNotes(ctx, (tx) => {
    runs++;
    tx.write(WEEK, completeByHandle(tx.read(WEEK)!, handle));
  });
  expect(runs).toBe(2);
  const text = v.read(WEEK);
  expect(text).toContain("- [ ] plant tulips and daffodils\n");
  expect(text).toContain("- [x] send the draft to the supervisor [scheduled:: 2026-11-20] [completion:: 2026-11-24]\n");
});

test("a note that keeps changing is not written at all", async () => {
  const v = makePlanVault();
  const ctx = await ctxFor(v.root);
  let n = 0;
  setBeforeWriteHookForTests(() => v.write(WEEK, `${v.read(WEEK)}\n<!-- typing ${n++} -->\n`));
  const before = () => v.read(WEEK);
  let seen = "";
  await expect(
    editNotes(ctx, (tx) => {
      seen = before();
      const r = addToWeek(tx.read(WEEK)!, { heading: "Active Projects", labels: ["Inbox"], create: "Inbox", block: ["- [ ] x"] });
      if (!r.ok) throw new Error(r.problem.message);
      tx.write(WEEK, r.edit.text);
    }),
  ).rejects.toThrow("kept changing");
  expect(v.read(WEEK)).not.toContain("- [ ] x\n");
  expect(seen).not.toBe("");
});

test("a move writes both notes or neither", async () => {
  const v = makePlanVault();
  const ctx = await ctxFor(v.root);
  await expect(
    editNotes(ctx, (tx) => {
      tx.write(WEEK, `${tx.read(WEEK)!}changed\n`);
      tx.read("Projects/Garden/Garden.md");
      throw new Error("target cannot be built");
    }),
  ).rejects.toThrow("target cannot be built");
  expect(v.git(["status", "--porcelain"])).toBe("");
});
