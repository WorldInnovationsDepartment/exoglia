import { describe, expect, test } from "bun:test";
import { NameIndex } from "../../src/index.ts";
import { inbox, plan, project, root, week } from "./helpers.ts";

const items = [
  { path: "Projects/Studies/Studies.md", title: "Studies", aliases: ["Studies thesis", "Diss"] },
  { path: "Projects/Sidequest/Sidequest LLM.md", title: "Sidequest LLM", aliases: [] },
];

describe("NameIndex", () => {
  test("by title, alias, file name and wikilink, without regard to case", () => {
    const ix = new NameIndex(items);
    for (const ref of ["Studies", "studies THESIS", "diss", "[[Studies]]", "[[Projects/Studies/Studies|the thesis]]", "[[Projects/Studies/Studies.md]]"]) {
      const r = ix.resolve(ref);
      expect(r.ok && r.item.title).toBe("Studies");
    }
    expect(ix.resolve("Nothing").ok).toBe(false);
  });

  test("a shared name resolves to neither and is listed as a conflict", () => {
    const ix = new NameIndex([
      { path: "a.md", title: "Alpha", aliases: ["MCP"] },
      { path: "b.md", title: "Beta", aliases: ["mcp"] },
    ]);
    const r = ix.resolve("MCP");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("ambiguous");
    expect(ix.conflicts().map((c) => c.items.map((i) => i.title))).toEqual([["Alpha", "Beta"]]);
  });

  test("nearest names for a message", () => {
    expect(new NameIndex(items).nearest("Sidequest").map((i) => i.title)[0]).toBe("Sidequest LLM");
  });
});

describe("scenarios", () => {
  test("alias: a weekly label `**Diss**` resolves to the project that carries it", () => {
    const p = plan(
      [root(), project("Studies", { circle: "Job", status: "focus", aliases: "[Studies thesis, Diss]" })],
      [week("2026-W49", "### Personal\n**Diss**\n- [ ] write the introduction\n")],
      "2026-12-01",
    );
    expect(p.tasks.map((t) => t.project)).toEqual(["Studies"]);
  });

  test("shared alias: the check fails naming both projects; a label `**MCP**` resolves to neither", () => {
    const p = plan(
      [root(), project("Alpha", { circle: "Job", status: "active", aliases: "[MCP]" }), project("Beta", { circle: "Job", status: "active", aliases: "[MCP]" })],
      [week("2026-W49", "**MCP**\n- [ ] something\n")],
      "2026-12-01",
    );
    const shared = p.problems.find((x) => x.code === "shared-name")!;
    expect(shared.severity).toBe("error");
    expect(shared.message).toContain("Alpha");
    expect(shared.message).toContain("Beta");
    expect(p.tasks[0]!.project).toBeNull();
    expect(p.tasks[0]!.unsorted).toBe(true);
    expect(p.problems.some((x) => x.code === "unresolved-label" && x.message.includes("more than one project"))).toBe(true);
  });

  test("a label names a project by alias in Plan/INBOX.md too", () => {
    const p = plan(
      [root(), project("Studies", { circle: "Job", status: "focus", aliases: "[Diss]" })],
      [],
      "2026-12-01",
      { inboxes: [inbox("Plan/INBOX.md", "**Diss**\n- [ ] write the introduction\n")] },
    );
    expect(p.tasks.map((t) => [t.place, t.project])).toEqual([["inbox", "Studies"]]);
  });
});
