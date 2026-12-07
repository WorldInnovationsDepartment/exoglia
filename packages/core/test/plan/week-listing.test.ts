// weekListing: one weekly note as it stands in its file (OpenSpec change add-map-week-navigation).
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildPlan, type NoteText, weekListing } from "../../src/index.ts";
import { GPS_2026, plan, project, root, week, year } from "./helpers.ts";

const FIXTURE_WEEKS = resolve(import.meta.dir, "..", "..", "..", "..", "fixtures", "vault-plan", "Journal", "Weeks");
const fixtureText = (path: string): string => readFileSync(join(FIXTURE_WEEKS, path.slice("Journal/Weeks/".length)), "utf8");

/** The fixture's weekly notes alone, with the plan notes the tests above use: enough for labels Thesis and Garden. */
function fixturePlan() {
  const weeks = readdirSync(FIXTURE_WEEKS).map((n) => ({ path: `Journal/Weeks/${n}`, text: readFileSync(join(FIXTURE_WEEKS, n), "utf8") }));
  return buildPlan({ notes: [...NOTES, project("Thesis", { status: "focus" })], weeks, today: "2026-11-23" });
}

const NOTES: NoteText[] = [root(), year(2026, GPS_2026), project("Studies", { status: "focus", serves: '"[[2026#P3 Dissertation]]"' }), project("Garden", { circle: "Personal life", status: "active" })];

const W47 = week(
  "2026-W47",
  [
    "**Studies**",
    "- [x] submit the papers [completion:: 2026-11-19]",
    "- [>] write the report",
    "  - [x] outline [completion:: 2026-11-18]",
    "**Garden**",
    "- [-] build a greenhouse [cancelled:: 2026-11-20]",
    "- [ ] fix the shed door",
    "- [/] sort the seeds",
    "**Errands**",
    "- [ ] post office",
  ].join("\n"),
  { before: "## Focus\n\n- submit the papers\n\n" },
);
const W48 = week("2026-W48", "**Studies**\n- [ ] write the report\n");

describe("weekListing", () => {
  const p = plan(NOTES, [week("2026-W46", "**Studies**\n- [x] a\n"), W47, W48], "2026-11-25");
  const l = weekListing(p, W47.path, W47.text);

  test("every line of the task section with its outcome, label and project", () => {
    expect(l.lines.map((x) => [x.text, x.outcome, x.label, x.project, x.circle])).toEqual([
      ["submit the papers", "done", "Studies", "Studies", null],
      ["write the report", "carried", "Studies", "Studies", null],
      ["outline", "done", "Studies", "Studies", null],
      ["build a greenhouse", "dropped", "Garden", "Garden", null],
      ["fix the shed door", "open", "Garden", "Garden", null],
      ["sort the seeds", "open", "Garden", "Garden", null],
      ["post office", "open", "Errands", null, null],
    ]);
    expect(l.counts).toEqual({ done: 2, dropped: 1, carried: 1, open: 3 });
  });

  test("a carried line names the week of the next note, a nested line its parent", () => {
    const carried = l.lines.find((x) => x.outcome === "carried")!;
    expect(carried.carriedTo).toBe("2026-W48");
    expect(l.lines.find((x) => x.text === "outline")!.parent).toBe(carried.handle);
    expect(l.lines.filter((x) => x.outcome !== "carried").every((x) => x.carriedTo === null)).toBe(true);
  });

  test("lines carry their number in the note, and the handles buildPlan gives", () => {
    const at = W47.text.split("\n").indexOf("- [x] submit the papers [completion:: 2026-11-19]") + 1;
    expect(l.lines[0]!.line).toBe(at);
    const inModel = p.tasks.find((t) => t.path === W47.path && t.text === "submit the papers")!;
    expect(l.lines[0]!.handle).toBe(inModel.handle);
  });

  test("the week, its dates, its Focus line and its neighbours", () => {
    expect(l).toMatchObject({ name: "2026-W47", week: "2026-W47", style: "iso", start: "2026-11-16", end: "2026-11-22", focus: "submit the papers", hasSection: true });
    expect(l.previous).toBe("Journal/Weeks/2026-W46.md");
    expect(l.next).toBe(W48.path);
  });

  test("the last note: no next, a carried line goes nowhere", () => {
    const last = week("2026-W48", "**Studies**\n- [>] write the report\n");
    const q = plan(NOTES, [W47, last], "2026-11-25");
    const m = weekListing(q, last.path, last.text);
    expect(m.next).toBeNull();
    expect(m.focus).toBeNull();
    expect(m.lines[0]!.carriedTo).toBeNull();
  });

  test("the plan model is unchanged: past notes keep only done and dropped lines", () => {
    const past = p.tasks.filter((t) => t.path === W47.path).map((t) => t.status);
    expect(past.sort()).toEqual(["done", "done", "dropped"]);
  });
});

describe("weekListing on notes without a task section", () => {
  test("a note with no task section says so instead of failing", () => {
    const bare: NoteText = { path: "Journal/Weeks/2026-W45.md", text: "Method: [[How to plan a week]]\n\n## Notes\n- [ ] not a task of the week\n" };
    const p = buildPlan({ notes: NOTES, weeks: [bare, W47], today: "2026-11-18" });
    const l = weekListing(p, bare.path, bare.text);
    expect(l).toMatchObject({ hasSection: false, lines: [], counts: { done: 0, dropped: 0, carried: 0, open: 0 }, next: W47.path, previous: null });
  });

  test("the fixture's note named by dates is the oldest, read without failing", () => {
    const p = fixturePlan();
    const path = "Journal/Weeks/2025-04-14 to 2025-04-21.md";
    expect(p.weeks.notes[0]!.path).toBe(path);
    const l = weekListing(p, path, fixtureText(path));
    expect(l).toMatchObject({ name: "2025-04-14 to 2025-04-21", style: "range", start: "2025-04-14", end: "2025-04-21", hasSection: false, previous: null });
    expect(l.next).toBe("Journal/Weeks/2026-W37.md");
  });

  test("the fixture's W47 and W40 hold every outcome between them", () => {
    const p = fixturePlan();
    const w47 = weekListing(p, "Journal/Weeks/2026-W47.md", fixtureText("Journal/Weeks/2026-W47.md"));
    expect(w47.lines.map((x) => [x.text, x.outcome, x.label])).toEqual([
      ["Submit the grant application", "open", "Thesis"],
      ["submit the pre-defense papers", "done", "Thesis"],
      ["Submit the report to the department", "carried", "Thesis"],
      ["plant the tulips", "open", "Garden"],
    ]);
    expect(w47.lines[2]!.carriedTo).toBe("2026-W48");
    const w40 = weekListing(p, "Journal/Weeks/2026-W40.md", fixtureText("Journal/Weeks/2026-W40.md"));
    expect(w40.counts).toEqual({ done: 1, dropped: 1, carried: 0, open: 2 });
  });
});
