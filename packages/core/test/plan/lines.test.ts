import { describe, expect, test } from "bun:test";
import { blockEnd, joinLines, parseFields, scanNote, splitLines, walkSection, findSection } from "../../src/index.ts";

describe("splitLines / joinLines", () => {
  test("a CRLF note round-trips byte for byte, line endings kept per line", () => {
    const text = "---\r\ntitle: x\r\n---\r\n## Active Projects\r\n- [ ] one\r\n- [x] two\nlast";
    const lines = splitLines(text);
    expect(lines.map((l) => l.eol)).toEqual(["\r\n", "\r\n", "\r\n", "\r\n", "\r\n", "\n", ""]);
    expect(joinLines(lines)).toBe(text);
    const scanned = scanNote(text);
    expect(joinLines(scanned)).toBe(text);
    expect(scanned[4]!.kind).toBe("checkbox");
    expect(scanned[4]!.raw).toBe("- [ ] one");
  });

  test("a BOM stays in the stored line and does not hide front matter", () => {
    const text = "﻿---\nplan: none\n---\n- [ ] a";
    const s = scanNote(text);
    expect(s[0]!.raw.charCodeAt(0)).toBe(0xfeff);
    expect(s[0]!.kind).toBe("frontmatter");
    expect(s[3]!.kind).toBe("checkbox");
    expect(joinLines(s)).toBe(text);
  });

  test("an empty text has no lines, a text ending in a newline has no empty last line", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("a\n").length).toBe(1);
  });
});

describe("checkbox lines", () => {
  test("a line with two fields: text without them, both fields with offsets", () => {
    const raw = "- [x] find a glossary  [completion:: 2026-11-23] [owner:: [[Olena Koval]]]";
    const l = scanNote(raw)[0]!;
    if (l.kind !== "checkbox") throw new Error("not a checkbox");
    expect(l.box.box).toBe("x");
    expect(l.box.text).toBe("find a glossary");
    expect(l.box.fields.map((f) => [f.key, f.value])).toEqual([
      ["completion", "2026-11-23"],
      ["owner", "[[Olena Koval]]"],
    ]);
    for (const f of l.box.fields) expect(raw.slice(f.start, f.end).startsWith("[")).toBe(true);
    expect(raw[l.box.boxAt]).toBe("x");
  });

  test("the placeholder `- [ ] ` is a checkbox without text", () => {
    for (const raw of ["- [ ] ", "- [ ]", "\t- [ ]   "]) {
      const l = scanNote(raw)[0]!;
      expect(l.kind).toBe("checkbox");
      if (l.kind === "checkbox") expect(l.box.text).toBe("");
    }
  });

  test("paren fields, links and status characters are read", () => {
    const l = scanNote("  * [/] Docs update https://linear.app/acme/issue/ATL-7/docs (due:: 2026-12-04)")[0]!;
    if (l.kind !== "checkbox") throw new Error("not a checkbox");
    expect(l.box.box).toBe("/");
    expect(l.indent).toBe(2);
    expect(l.box.links).toEqual(["https://linear.app/acme/issue/ATL-7/docs"]);
    expect(parseFields(l.raw).map((f) => f.key)).toEqual(["due"]);
    expect(l.box.text).toBe("Docs update https://linear.app/acme/issue/ATL-7/docs");
  });

  test("not checkboxes: a link in brackets, a box without a space after it, a line inside a code fence", () => {
    const s = scanNote("- [link](x)\n- [x]text\n```\n- [ ] code\n```\n");
    expect(s.map((l) => l.kind)).toEqual(["other", "other", "code", "code", "code"]);
  });
});

describe("headings, labels and blocks", () => {
  test("headings and bold-only lines are labels; bold with more text is not", () => {
    const s = scanNote("### Personal\n**Studies**\n**Postiz** · runbook\n__Music__\n");
    expect(s.map((l) => l.kind)).toEqual(["heading", "label", "other", "label"]);
    expect(s[1]!.kind === "label" && s[1]!.title).toBe("Studies");
  });

  test("a task with four subtasks: one block, each subtask's parent is the task", () => {
    const text = [
      "## Active Projects",
      "- [ ] prepare the seminar slides",
      "\t- [ ] outline",
      "\t- [ ] figures",
      "\t\t1. plot one",
      "\t- [ ] rehearsal",
      "\t- [x] book the room",
      "- [ ] next task",
      "",
    ].join("\n");
    const lines = scanNote(text);
    expect(blockEnd(lines, 1)).toBe(7);
    const section = findSection(lines, "Active Projects")!;
    const walked = walkSection(lines, section);
    expect(walked.map((w) => [w.line.i, w.parent])).toEqual([
      [1, null],
      [2, 1],
      [3, 1],
      [5, 1],
      [6, 1],
      [7, null],
    ]);
  });

  test("labels in force: bold label innermost, then headings from the deepest up", () => {
    const lines = scanNote("## Active Projects\n### Orion\n- [ ] a\n**AI Strategy**\n- [ ] b\n### Initech\n- [ ] c\n");
    const walked = walkSection(lines, findSection(lines, "Active Projects")!);
    const titles = walked.map((w) => w.labels.map((l) => (l.kind === "heading" || l.kind === "label" ? l.title : "")));
    expect(titles).toEqual([["Orion"], ["AI Strategy", "Orion"], ["Initech"]]);
  });
});
