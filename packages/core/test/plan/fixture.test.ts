// The sample plan vault (fixtures/vault-plan) loads, builds the expected plan, and holds no text
// from the real vault. The last check runs only when EXO_REAL_VAULT points at a real vault.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { buildPlan, inboxPaths, scanNote, taskKey, type NoteText } from "../../src/index.ts";

const FIXTURE = resolve(import.meta.dir, "..", "..", "..", "..", "fixtures", "vault-plan");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function notesOf(dir: string, ext = ".md"): NoteText[] {
  return walk(dir)
    .filter((p) => p.endsWith(ext))
    .map((p) => ({ path: relative(dir, p).split("\\").join("/"), text: readFileSync(p, "utf8") }));
}

export function fixturePlan(today = "2026-11-23") {
  const all = notesOf(FIXTURE);
  const notes = all.filter((n) => !n.path.startsWith("Templates/") && !n.path.startsWith("Journal/"));
  const wanted = new Set(inboxPaths(notes));
  return buildPlan({
    notes,
    weeks: all.filter((n) => n.path.startsWith("Journal/Weeks/")),
    inboxes: all.filter((n) => wanted.has(n.path)),
    trackerLog: notesOf(FIXTURE, ".jsonl"),
    today,
    now: `${today}T10:00:00.000Z`,
  });
}

describe("fixtures/vault-plan", () => {
  test("loads: the vision, a year, seven projects with their inboxes, thirteen weekly notes, the tracker log", () => {
    const p = fixturePlan();
    expect(p.root?.path).toBe("Plan/Vision.md");
    expect(p.circles.length).toBe(7);
    expect(p.goals.map((g) => g.horizon)).toEqual(["someday", "someday", "five-year", "five-year", "year", "year", "year", "year"]);
    expect([p.quarters.length, p.months.length]).toEqual([2, 3]);
    expect(p.projects.map((x) => x.title)).toEqual(["Atlas", "Bakery", "Budget", "Garden", "Choir", "Pottery", "Thesis"]);
    expect(p.inboxes.filter((i) => i.exists).map((i) => i.path)).toEqual([
      "Plan/INBOX.md", "Projects/Garden/INBOX.md", "Projects/Hobbies/INBOX.md", "Projects/Hobbies/Pottery inbox.md", "Projects/Thesis/INBOX.md",
    ]);
    expect(p.tracker.tickets.map((t) => t.key)).toEqual(["ATL-9", "ATL-12", "ATL-15", "ATL-20", "ATL-30", "GBX-7", "FAM-3", "FAM-5", "FAM-8"]);
    expect(p.weeks.notes.length).toBe(13);
    expect(p.weeks.active).toBe("Journal/Weeks/2026-W48.md");
    expect(p.problems.filter((x) => x.severity === "error")).toEqual([]);
    expect(p.ignored).toEqual(["Projects/Thesis/Reading list.md"]);
  });

  test("the whole plan, as a snapshot", () => {
    expect(fixturePlan()).toMatchSnapshot();
  });

  test.skipIf(!process.env.EXO_REAL_VAULT)("holds no task text and no title from the real vault", () => {
    const real = process.env.EXO_REAL_VAULT!;
    expect(existsSync(real)).toBe(true);
    const realKeys = new Set<string>();
    const weeksDir = join(real, "Journal", "Weeks");
    for (const n of notesOf(weeksDir))
      for (const l of scanNote(n.text)) if (l.kind === "checkbox" && l.box.text.length > 3) realKeys.add(taskKey(l.box.text));
    const clashes: string[] = [];
    for (const n of notesOf(FIXTURE)) {
      for (const l of scanNote(n.text)) if (l.kind === "checkbox" && realKeys.has(taskKey(l.box.text))) clashes.push(`${n.path}: ${l.box.text}`);
      const title = n.path.split("/").pop()!.replace(/\.md$/, "");
      if (!/^(\d{4}-W\d{2}|\d{4}-\d{2}-\d{2}|\d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}|Circles of life|Vision|\d{4}|INBOX|TASKS|ROADMAP|Trackers|.*Template)$/.test(title) && existsSync(join(real, n.path)))
        clashes.push(`${n.path}: a note of that path exists in the real vault`);
    }
    expect(clashes).toEqual([]);
  });
});
