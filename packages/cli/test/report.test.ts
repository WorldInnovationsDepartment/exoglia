// exo week report (5.3): the facts of a week and the report written into its note.
import { afterAll, describe, expect, test } from "bun:test";
import { cleanupTemps } from "./helpers/repo.ts";
import { makePlanVault } from "./helpers/plan-vault.ts";

afterAll(cleanupTemps);
type J = Record<string, unknown>;
const SUNDAY_22 = "2026-11-29T20:00:00.000Z"; // 22:00 in Kyiv
const WEEK = "Journal/Weeks/2026-W48.md";

describe("exo week report (5.3)", () => {
  test("the facts of the week: tasks done and open, the blind spots, the review left empty", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "week", "report", "--facts"], { env: { EXO_NOW: SUNDAY_22 } });
    expect(r.code).toBe(0);
    const f = r.json as J & { tasks: J; blindSpots: J[]; review: J; scheduledPassed: J[]; carriedLong: J[] };
    expect(f.week).toBe("2026-W48");
    expect(f.tasks).toEqual({ done: 1, open: 14, carried: 0, dropped: 0, total: 15 });
    expect(f.blindSpots.filter((b) => b.kind === "goal-nothing-this-quarter").map((b) => b.subject)).toEqual(["P3", "Half marathon under two hours"]);
    expect(f.review).toEqual({ done: false, answers: [{ question: "How did the week go?", answer: "" }] });
    expect(f.scheduledPassed.map((t) => t.text)).toEqual(["rewrite the introduction", "send the draft to the supervisor"]);
    expect(f.carriedLong.map((t) => t.text)).toEqual(["Submit the grant application"]);
  });

  test("late run: on Monday morning the report is for the week that ended on Sunday", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "week", "report", "--facts"], { env: { EXO_NOW: "2026-11-30T06:10:00.000Z" } });
    expect((r.json as J).week).toBe("2026-W48");
  });

  test("report written, too long, and run twice", async () => {
    const v = makePlanVault();
    const five = "14 of 22 done; Focus done.\nYou said the thesis moved; it did.\nP3 has nothing in Q4.\nATL-15 stalled 22 days.\nWhat will you drop this week?";
    const nine = Array.from({ length: 9 }, (_, k) => `line ${k + 1}`).join("\n");
    const long = await v.exo(["week", "report", "--write", "--text", nine], { env: { EXO_NOW: SUNDAY_22 } });
    expect(long.code).toBe(1);
    expect(long.stderr).toContain("at most 6");
    const ok = await v.exo(["week", "report", "--write"], { env: { EXO_NOW: SUNDAY_22 }, stdin: five });
    expect(ok.code).toBe(0);
    expect(v.read(WEEK).endsWith(`- [ ] Fill next week's note\n\n## Accountability · W48\n${five}\n`)).toBe(true);
    const again = await v.exo(["--json", "week", "report", "--write", "--text", "other"], { env: { EXO_NOW: SUNDAY_22 } });
    expect(again.code).toBe(0);
    expect((again.json as J).status).toBe("exists");
    expect(v.read(WEEK)).not.toContain("other");
    const facts = await v.exo(["--json", "week", "report", "--facts"], { env: { EXO_NOW: SUNDAY_22 } });
    expect((facts.json as J).report).toBe(five);
  });

  test("the review answers are read", async () => {
    const v = makePlanVault();
    v.write(WEEK, v.read(WEEK).replace("**How did the week go?**\n- ", "**How did the week go?**\n- Slow start, strong finish"));
    const r = await v.exo(["--json", "week", "report", "--facts"], { env: { EXO_NOW: SUNDAY_22 } });
    expect((r.json as J).review).toEqual({ done: true, answers: [{ question: "How did the week go?", answer: "Slow start, strong finish" }] });
  });
});
