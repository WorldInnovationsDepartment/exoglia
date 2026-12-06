import { describe, expect, test } from "bun:test";
import {
  addToSection,
  addToWeek,
  carryLines,
  type Edit,
  removeTaskBlock,
  removeTaskBlocks,
  setProperties,
  setTaskStatus,
  splitLines,
  yamlValue,
} from "../../src/index.ts";

/** Old lines without `removed` equal new lines without `inserted`, byte for byte with line endings. */
function preserved(oldText: string, e: Edit): void {
  const a = splitLines(oldText).filter((l) => !e.removed.includes(l.i)).map((l) => l.raw + l.eol);
  const b = splitLines(e.text).filter((l) => !e.inserted.includes(l.i)).map((l) => l.raw + l.eol);
  expect(b).toEqual(a);
}

function ok(r: ReturnType<typeof setTaskStatus>): Edit {
  if (!r.ok) throw new Error(r.problem.message);
  return r.edit;
}

describe("task status", () => {
  test("completed from the command line: the exact line", () => {
    const text = "## Active Projects\n- [ ] propose elective courses\n";
    const e = ok(setTaskStatus(text, 1, "- [ ] propose elective courses", "done", "2026-12-02"));
    expect(splitLines(e.text)[1]!.raw).toBe("- [x] propose elective courses [completion:: 2026-12-02]");
    preserved(text, e);
  });

  test("reopened: box empty again, completion removed", () => {
    const raw = "- [x] write the intro [created:: 2026-11-01] [completion:: 2026-12-02]";
    const e = ok(setTaskStatus(`${raw}\n`, 0, raw, "reopen", "2026-12-03"));
    expect(e.text).toBe("- [ ] write the intro [created:: 2026-11-01]\n");
  });

  test("drop adds cancelled, start removes both, carry keeps fields, a block id stays last", () => {
    const raw = "\t- [ ] sub task [due:: 2026-12-04] ^abc";
    expect(ok(setTaskStatus(raw, 0, raw, "drop", "2026-12-01")).text).toBe("\t- [-] sub task [due:: 2026-12-04] [cancelled:: 2026-12-01] ^abc");
    const done = "- [x] t [completion:: 2026-12-01]";
    expect(ok(setTaskStatus(done, 0, done, "start", "2026-12-02")).text).toBe("- [/] t");
    const open = "- [ ] t [created:: 2026-11-01]";
    expect(ok(setTaskStatus(open, 0, open, "carry", "")).text).toBe("- [>] t [created:: 2026-11-01]");
  });

  test("a line changed meanwhile is refused", () => {
    const r = setTaskStatus("- [ ] edited in Obsidian\n", 0, "- [ ] as listed", "done", "2026-12-02");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem.code).toBe("stale-line");
  });

  test("carry several lines at once", () => {
    const text = "- [ ] a\n- [x] b\n- [ ] c\r\n";
    const r = carryLines(text, [
      { line: 0, expect: "- [ ] a" },
      { line: 2, expect: "- [ ] c" },
    ]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe("- [>] a\n- [x] b\n- [>] c\r\n");
    preserved(text, r.edit);
  });
});

describe("adding to the week", () => {
  const W = [
    "## This Week's ONE Thing",
    "- [ ] habit",
    "",
    "## Active Projects",
    "",
    "### Personal",
    "**Studies**",
    "- [/] first",
    "- [ ] second",
    "\t1. a note",
    "→ next: ",
    "",
    "**Music**",
    "- [ ] ",
    "→ next: ",
    "",
    "## Sunday Review",
    "- [ ] Read the plan",
    "",
  ].join("\n");

  test("task for a project: after the last task under its label", () => {
    const r = addToWeek(W, { heading: "Active Projects", labels: ["Studies", "Diss"], create: "Studies", block: ["- [ ] write the introduction [created:: 2026-12-01]"] });
    if (!r.ok) throw new Error(r.problem.message);
    const lines = splitLines(r.edit.text).map((l) => l.raw);
    expect(lines.slice(7, 12)).toEqual(["- [/] first", "- [ ] second", "\t1. a note", "- [ ] write the introduction [created:: 2026-12-01]", "→ next: "]);
    preserved(W, r.edit);
  });

  test("an empty placeholder under the label is replaced", () => {
    const r = addToWeek(W, { heading: "Active Projects", labels: ["music"], create: "Music", block: ["- [ ] learn a scale"] });
    if (!r.ok) throw new Error(r.problem.message);
    expect(splitLines(r.edit.text)[13]!.raw).toBe("- [ ] learn a scale");
    expect(splitLines(r.edit.text).length).toBe(splitLines(W).length);
  });

  test("no target: `Inbox` is created at the end of the task section", () => {
    const r = addToWeek(W, { heading: "Active Projects", labels: ["Inbox"], create: "Inbox", block: ["- [ ] buy a present [created:: 2026-12-01]"] });
    if (!r.ok) throw new Error(r.problem.message);
    const lines = splitLines(r.edit.text).map((l) => l.raw);
    expect(lines.slice(14, 20)).toEqual(["→ next: ", "", "### Inbox", "- [ ] buy a present [created:: 2026-12-01]", "", "## Sunday Review"]);
    preserved(W, r.edit);
  });

  test("a note without the task section is refused", () => {
    expect(addToWeek("# x\n", { heading: "Active Projects", labels: [], create: "Inbox", block: ["- [ ] a"] }).ok).toBe(false);
  });
});

describe("sections and blocks", () => {
  test("milestone added to the Roadmap section", () => {
    const text = "---\nplan: project\n---\n# Studies\n\n## Roadmap\n- [x] Pre-defense [due:: 2026-11-10]\n\n## Backlog\n- [ ] x\n";
    const r = addToSection(text, "Roadmap", ["- [ ] Defense [due:: 2027-03-01]"]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(splitLines(r.edit.text).map((l) => l.raw).slice(5, 9)).toEqual(["## Roadmap", "- [x] Pre-defense [due:: 2026-11-10]", "- [ ] Defense [due:: 2027-03-01]", ""]);
    preserved(text, r.edit);
  });

  test("a missing section goes before the See also footer", () => {
    const text = "---\nplan: project\n---\n# Studies\n\nSome text.\n\n---\n**See also:** [[A]]\n";
    const r = addToSection(text, "Backlog", ["- [ ] get the act"]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe("---\nplan: project\n---\n# Studies\n\nSome text.\n\n## Backlog\n- [ ] get the act\n\n---\n**See also:** [[A]]\n");
    preserved(text, r.edit);
  });

  test("a note without a final newline keeps ending without one", () => {
    const text = "# Studies";
    const r = addToSection(text, "Backlog", ["- [ ] a"]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe("# Studies\n\n## Backlog\n- [ ] a");
    preserved(text, r.edit);
  });

  test("removing a task block takes its subtasks with it", () => {
    const text = "## Garden\n- [ ] beds\n\t- [ ] boards\n\t- [x] measure\n- [ ] other\n";
    const r = removeTaskBlock(text, 1, "- [ ] beds");
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.block).toEqual(["- [ ] beds", "\t- [ ] boards", "\t- [x] measure"]);
    expect(r.edit.text).toBe("## Garden\n- [ ] other\n");
    preserved(text, r.edit);
  });
});

describe("import and move", () => {
  test("one section of an inbox moves into a backlog; every other line stays", () => {
    const inbox = "# Inbox\n\n## Garden\n- [ ] fence\n\n## Thesis\n- [ ] slides\n\t- [ ] outline\n\t- [ ] figures\n\t- [ ] rehearsal\n\t- [x] room\n- [x] abstract\n- [ ] poster\n";
    const src = removeTaskBlocks(inbox, [
      { line: 6, expect: "- [ ] slides" },
      { line: 7, expect: "\t- [ ] outline" },
      { line: 12, expect: "- [ ] poster" },
    ]);
    if (!src.ok) throw new Error(src.problem.message);
    expect(src.blocks).toEqual([["- [ ] slides", "\t- [ ] outline", "\t- [ ] figures", "\t- [ ] rehearsal", "\t- [x] room"], ["- [ ] poster"]]);
    expect(src.edit.text).toBe("# Inbox\n\n## Garden\n- [ ] fence\n\n## Thesis\n- [x] abstract\n");
    preserved(inbox, src.edit);
    const project = "---\nplan: project\n---\n# Thesis\n\n## Backlog\n- [ ] older\n";
    const dst = addToSection(project, "Backlog", src.blocks!.flat());
    if (!dst.ok) throw new Error(dst.problem.message);
    expect(dst.edit.text.endsWith("- [ ] older\n- [ ] slides\n\t- [ ] outline\n\t- [ ] figures\n\t- [ ] rehearsal\n\t- [x] room\n- [ ] poster\n")).toBe(true);
    preserved(project, dst.edit);
  });

  test("a stale line anywhere refuses the whole removal", () => {
    expect(removeTaskBlocks("- [ ] a\n- [ ] b\n", [{ line: 0, expect: "- [ ] a" }, { line: 1, expect: "- [ ] B" }]).ok).toBe(false);
  });
});

describe("front matter", () => {
  test("Circles of life adopted as the root: front matter added, body unchanged", () => {
    const body = "1. Spiritual life\n\t1. Find meaning\n2. Physical health\n";
    const r = setProperties(body, [
      ["plan", "root"],
      ["circles", yamlValue(["Spiritual life", "Physical health"])],
      ["values", yamlValue(["Curiosity", "Craft"])],
    ]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe(`---\nplan: root\ncircles: [Spiritual life, Physical health]\nvalues: [Curiosity, Craft]\n---\n${body}`);
    preserved(body, r.edit);
  });

  test("status change: only the status and updated lines change", () => {
    const text = "---\ntitle: \"Sidequest LLM\"\nupdated: 2026-10-01\nplan: project\nstatus: active\ntags:\n  - project\n---\n# Sidequest\n";
    const r = setProperties(text, [
      ["status", "someday"],
      ["updated", "2026-12-01"],
    ]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe("---\ntitle: \"Sidequest LLM\"\nupdated: 2026-12-01\nplan: project\nstatus: someday\ntags:\n  - project\n---\n# Sidequest\n");
    expect(r.edit.removed).toEqual([2, 3, 4]);
    preserved(text, r.edit);
  });

  test("a block list is replaced whole, a missing property is added before the fence", () => {
    const text = "---\naliases:\n  - A\n  - B\nplan: project\n---\n";
    const r = setProperties(text, [
      ["aliases", yamlValue(["A", "B", "Diss"])],
      ["reviewed", "2026-12-01"],
    ]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe("---\naliases: [A, B, Diss]\nplan: project\nreviewed: 2026-12-01\n---\n");
    preserved(text, r.edit);
  });

  test("a value that is not valid YAML changes nothing", () => {
    const r = setProperties("---\nplan: goal\n---\n", [["due", "[unclosed"]]);
    expect(r.ok).toBe(false);
  });
});

describe("property: every byte outside the touched lines is kept", () => {
  // A small deterministic generator of notes and edits.
  function rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }
  const PIECES = [
    "### Area",
    "**Project**",
    "- [ ] task",
    "- [x] done [completion:: 2026-11-01]",
    "\t- [ ] sub",
    "- [ ] ",
    "→ next: ",
    "",
    "text with  two spaces ",
    "- [/] start",
    "  1. numbered",
  ];

  test("random notes and random edits", () => {
    const rand = rng(42);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
    for (let run = 0; run < 300; run++) {
      const eol = rand() < 0.3 ? "\r\n" : "\n";
      const n = 3 + Math.floor(rand() * 15);
      const body = Array.from({ length: n }, () => pick(PIECES));
      const withFm = rand() < 0.5;
      const lines = [...(withFm ? ["---", "plan: project", "status: active", "---"] : []), "## Active Projects", ...body, "## Backlog", "- [ ] b"];
      const text = lines.join(eol) + (rand() < 0.8 ? eol : "");
      const all = splitLines(text);
      const boxes = all.filter((l) => /^\s*- \[.\] \S/.test(l.raw));
      const op = Math.floor(rand() * 5);
      let r;
      if (op === 0 && boxes.length > 0) {
        const l = pick(boxes);
        r = setTaskStatus(text, l.i, l.raw, pick(["done", "drop", "start", "reopen", "carry"] as const), "2026-12-02");
      } else if (op === 1) r = addToWeek(text, { heading: "Active Projects", labels: [pick(["Project", "Area", "Missing"])], create: "Inbox", block: ["- [ ] new", "\t- [ ] new sub"] });
      else if (op === 2) r = addToSection(text, pick(["Backlog", "Roadmap"]), ["- [ ] m [due:: 2027-01-01]"]);
      else if (op === 3 && boxes.length > 0) {
        const l = pick(boxes);
        r = removeTaskBlock(text, l.i, l.raw);
      } else r = setProperties(text, [[pick(["status", "reviewed", "owner"]), pick(["someday", "2026-12-01", '"[[Tom]]"'])]]);
      if (!r.ok) continue;
      preserved(text, r.edit);
    }
  });
});
