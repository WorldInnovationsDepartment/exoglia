// Pure edits of note text (docs/plan.md "How the tool edits notes"). Each function takes a note's text and
// returns the new text together with the lines it removed (indices in the old text) and inserted
// (indices in the new text). Every other line is kept byte for byte, line ending included: the old
// lines without `removed` equal the new lines without `inserted`, in order.
//
// A change to a line is a removal plus an insertion at the same place. Functions that act on a
// given line take the line as it was read (`expect`) and refuse when the note now holds something
// else there, so an edit made in Obsidian meanwhile is never overwritten.

import { isMap, isScalar, parseDocument } from "yaml";
import { yamlString } from "../frontmatter.ts";
import type { Problem } from "../types.ts";
import {
  blockEnd,
  dominantEol,
  type Eol,
  findSection,
  frontMatterRange,
  type Line,
  normName,
  scanCheckbox,
  scanNote,
  type ScannedLine,
  splitLines,
} from "./lines.ts";
import { STATUS_BOX } from "./model.ts";
import { planProblem } from "./records.ts";
import { labelText } from "./refs.ts";

export type Edit = {
  text: string;
  /** 0-based indices of old lines that are gone or changed. */
  removed: number[];
  /** 0-based indices of new lines that are new or changed. */
  inserted: number[];
};

export type EditResult = { ok: true; edit: Edit; line?: number } | { ok: false; problem: Problem };

const fail = (code: string, message: string, file?: string, line?: number): EditResult => ({
  ok: false,
  problem: planProblem("error", code, file, line, message),
});

/**
 * Replaces `count` lines at `start` with `raws`. New lines take the note's usual line ending. When
 * lines are added after a last line that has no line ending, that line gains one (and counts as
 * changed); the note keeps ending without one.
 */
export function spliceLines(text: string, start: number, count: number, raws: readonly string[]): Edit {
  const lines = splitLines(text);
  const eol = dominantEol(lines);
  const removed: number[] = [];
  const inserted: number[] = [];
  const out: Line[] = [];
  for (let k = 0; k < start; k++) out.push(lines[k]!);
  const tail = lines.slice(start + count);
  const replacingEnd = start + count >= lines.length;
  const lastEol: Eol = lines.length === 0 ? eol : lines[lines.length - 1]!.eol;
  // A line before the insertion point without a line ending must gain one.
  if (raws.length > 0 && tail.length === 0 && out.length > 0 && out[out.length - 1]!.eol === "") {
    const prev = out.pop()!;
    removed.push(prev.i);
    inserted.push(out.length);
    out.push({ ...prev, eol });
  }
  for (let k = start; k < start + count && k < lines.length; k++) removed.push(k);
  raws.forEach((raw, n) => {
    const isLast = n === raws.length - 1 && tail.length === 0;
    inserted.push(out.length);
    out.push({ i: -1, raw, eol: isLast && replacingEnd && lastEol === "" && lines.length > 0 ? "" : eol });
  });
  for (const l of tail) out.push(l);
  return { text: out.map((l) => l.raw + l.eol).join(""), removed, inserted };
}

// --- task lines ----------------------------------------------------------------------------------

export type TaskAction = "done" | "start" | "drop" | "reopen" | "carry";

const BLOCK_ID_AT_END = /(\s\^[A-Za-z0-9-]+)\s*$/;

/** Removes the named fields (and one space before each) from a line. */
export function withoutFields(raw: string, keys: readonly string[]): string {
  const c = scanCheckbox(raw);
  if (c === null) return raw;
  let s = raw;
  for (let k = c.fields.length - 1; k >= 0; k--) {
    const f = c.fields[k]!;
    if (!keys.includes(f.key)) continue;
    const from = f.start > 0 && (s[f.start - 1] === " " || s[f.start - 1] === "\t") ? f.start - 1 : f.start;
    s = s.slice(0, from) + s.slice(f.end);
  }
  return s;
}

/** Appends ` [key:: value]` at the end of a line, before a block id when there is one. */
export function withField(raw: string, key: string, value: string): string {
  const field = `[${key}:: ${value}]`;
  const m = BLOCK_ID_AT_END.exec(raw);
  if (m) return `${raw.slice(0, m.index)} ${field}${raw.slice(m.index)}`;
  return `${raw} ${field}`;
}

/** The line a task becomes after an action, as the Tasks plugin writes it. */
export function taskLineAfter(raw: string, action: TaskAction, date: string): string | null {
  const c = scanCheckbox(raw);
  if (c === null) return null;
  const box = (ch: string, s: string): string => s.slice(0, c.boxAt) + ch + s.slice(c.boxAt + 1);
  switch (action) {
    case "done":
      return withField(box(STATUS_BOX.done, withoutFields(raw, ["completion", "cancelled"])), "completion", date);
    case "drop":
      return withField(box(STATUS_BOX.dropped, withoutFields(raw, ["completion", "cancelled"])), "cancelled", date);
    case "start":
      return box(STATUS_BOX.started, withoutFields(raw, ["completion", "cancelled"]));
    case "reopen":
      return box(STATUS_BOX.todo, withoutFields(raw, ["completion", "cancelled"]));
    case "carry":
      return box(STATUS_BOX.carried, raw);
  }
}

function lineAt(text: string, line: number, expect: string, file?: string): { lines: Line[] } | EditResult {
  const lines = splitLines(text);
  const l = lines[line];
  if (l === undefined || l.raw !== expect)
    return fail("stale-line", "the line changed since it was read; list the tasks again", file, line + 1);
  return { lines };
}

/** Changes the status of the task on `line` (0-based), whose text was read as `expect`. */
export function setTaskStatus(text: string, line: number, expect: string, action: TaskAction, date: string, file?: string): EditResult {
  const at = lineAt(text, line, expect, file);
  if ("ok" in at) return at;
  const next = taskLineAfter(expect, action, date);
  if (next === null) return fail("not-a-task", "the line is not a checkbox line", file, line + 1);
  return { ok: true, edit: spliceLines(text, line, 1, [next]), line };
}

/** Sets the box of several lines to carried. Each item names a line and the text it was read as. */
export function carryLines(text: string, items: readonly { line: number; expect: string }[], file?: string): EditResult {
  const lines = splitLines(text);
  for (const it of items) {
    const l = lines[it.line];
    if (l === undefined || l.raw !== it.expect)
      return fail("stale-line", "the line changed since it was read; list the tasks again", file, it.line + 1);
  }
  const changed = new Set(items.map((i) => i.line));
  const out = lines.map((l) => (changed.has(l.i) ? { ...l, raw: taskLineAfter(l.raw, "carry", "")! } : l));
  const idx = [...changed].sort((a, b) => a - b);
  return { ok: true, edit: { text: out.map((l) => l.raw + l.eol).join(""), removed: idx, inserted: idx } };
}

// --- blocks --------------------------------------------------------------------------------------

/** The task line at `line` and its nested lines (subtasks and notes), as written. */
export function taskBlock(text: string, line: number): { start: number; end: number; raws: string[] } | null {
  const lines = scanNote(text);
  const l = lines[line];
  if (l === undefined || l.kind !== "checkbox") return null;
  const end = blockEnd(lines, line);
  return { start: line, end, raws: lines.slice(line, end).map((x) => x.raw) };
}

/** Removes the block of the task on `line`, whose text was read as `expect`. Returns its lines too. */
export function removeTaskBlock(text: string, line: number, expect: string, file?: string): (EditResult & { block?: string[] }) {
  const at = lineAt(text, line, expect, file);
  if ("ok" in at) return at;
  const b = taskBlock(text, line);
  if (b === null) return fail("not-a-task", "the line is not a checkbox line", file, line + 1);
  return { ok: true, edit: spliceLines(text, b.start, b.end - b.start, []), block: b.raws };
}

/**
 * Removes the blocks of several tasks (for `exo task import` and `exo task move`): each item names a
 * line and the text it was read as. Nested items inside another item's block are taken with it.
 * Returns the blocks in note order, each dedented to its first line. All or nothing.
 */
export function removeTaskBlocks(
  text: string,
  items: readonly { line: number; expect: string }[],
  file?: string,
): EditResult & { blocks?: string[][] } {
  const lines = scanNote(text);
  const ranges: { start: number; end: number }[] = [];
  for (const it of [...items].sort((a, b) => a.line - b.line)) {
    const l = lines[it.line];
    if (l === undefined || l.raw !== it.expect)
      return fail("stale-line", "the line changed since it was read; list the tasks again", file, it.line + 1);
    if (l.kind !== "checkbox") return fail("not-a-task", "the line is not a checkbox line", file, it.line + 1);
    const prev = ranges[ranges.length - 1];
    if (prev !== undefined && it.line < prev.end) continue;
    ranges.push({ start: it.line, end: blockEnd(lines, it.line) });
  }
  let cur = text;
  const removed: number[] = [];
  for (let k = ranges.length - 1; k >= 0; k--) {
    const r = ranges[k]!;
    cur = spliceLines(cur, r.start, r.end - r.start, []).text;
    for (let i = r.start; i < r.end; i++) removed.push(i);
  }
  const blocks = ranges.map((r) => dedentBlock(lines.slice(r.start, r.end).map((l) => l.raw)));
  return { ok: true, edit: { text: cur, removed: removed.sort((a, b) => a - b), inserted: [] }, blocks };
}

/** Removes the leading whitespace of a block's first line from every line that starts with it. */
export function dedentBlock(raws: readonly string[]): string[] {
  const lead = /^[ \t]*/.exec(raws[0] ?? "")![0];
  if (lead === "") return [...raws];
  return raws.map((r) => (r.startsWith(lead) ? r.slice(lead.length) : r));
}

/** Within lines [from, to): where to put a new task: after the last task block, or over the first placeholder. */
function placeInRegion(lines: readonly ScannedLine[], from: number, to: number, after: number): { at: number; replace: number } {
  let lastEnd = -1;
  let placeholder = -1;
  for (let k = from; k < to; k++) {
    const l = lines[k]!;
    if (l.kind !== "checkbox") continue;
    if (l.box.text === "") {
      if (placeholder < 0 && lastEnd < 0) placeholder = k;
      continue;
    }
    if (l.indent > 0 && k < lastEnd) continue;
    lastEnd = blockEnd(lines, k, to);
  }
  if (lastEnd >= 0) return { at: lastEnd, replace: 0 };
  if (placeholder >= 0) return { at: placeholder, replace: 1 };
  return { at: after + 1, replace: 0 };
}

/**
 * Adds a task block to the task section of a weekly note, under the first label whose text is one of
 * `labels` (compared without regard to case): after the last task under it, over its empty
 * placeholder, or right below the label. When no label matches, a heading `create` one level below
 * the section heading is added at the end of the section, with the block under it.
 */
export function addToWeek(
  text: string,
  opts: { heading: string; labels: readonly string[]; create: string; block: readonly string[] },
  file?: string,
): EditResult {
  const lines = scanNote(text);
  const section = findSection(lines, opts.heading);
  if (section === null) return fail("no-task-section", `the note has no \`${opts.heading}\` section to add a task to`, file);
  const names = new Set(opts.labels.map(normName));
  let label = -1;
  for (let k = section.start; k < section.end; k++) {
    const l = lines[k]!;
    if ((l.kind === "heading" || l.kind === "label") && names.has(normName(labelText(l.title)))) {
      label = k;
      break;
    }
  }
  if (label >= 0) {
    let regionEnd = section.end;
    for (let k = label + 1; k < section.end; k++) {
      const l = lines[k]!;
      if (l.kind === "label" || l.kind === "heading") {
        regionEnd = k;
        break;
      }
    }
    const p = placeInRegion(lines, label + 1, regionEnd, label);
    const edit = spliceLines(text, p.at, p.replace, opts.block);
    return { ok: true, edit, line: p.at };
  }
  let last = section.heading;
  for (let k = section.start; k < section.end; k++) if (lines[k]!.kind !== "blank") last = k;
  const insert: string[] = [];
  if (lines[last]?.kind !== "blank") insert.push("");
  insert.push(`${"#".repeat(Math.min(6, section.level + 1))} ${opts.create}`, ...opts.block);
  const next = lines[last + 1];
  if (next !== undefined && next.kind !== "blank") insert.push("");
  const edit = spliceLines(text, last + 1, 0, insert);
  return { ok: true, edit, line: last + 1 + insert.indexOf(opts.block[0]!) };
}

/**
 * Adds lines to a section of a note (`Backlog`, `Roadmap`): after its last task block, over a
 * placeholder, or below its heading. A missing section is created as a level-2 heading before a
 * closing `---` / `**See also:**` footer, or at the end of the note.
 */
export function addToSection(text: string, heading: string, block: readonly string[], file?: string): EditResult {
  if (block.length === 0) return fail("nothing-to-add", "no lines to add", file);
  const lines = scanNote(text);
  const section = findSection(lines, heading);
  if (section !== null) {
    const p = placeInRegion(lines, section.start, section.end, section.heading);
    if (p.at === section.heading + 1 && p.replace === 0) {
      // Empty section: put the lines after any text below the heading, before trailing blanks.
      let last = section.heading;
      for (let k = section.start; k < section.end; k++) if (lines[k]!.kind !== "blank") last = k;
      return { ok: true, edit: spliceLines(text, last + 1, 0, block), line: last + 1 };
    }
    return { ok: true, edit: spliceLines(text, p.at, p.replace, block), line: p.at };
  }
  let at = lines.length;
  for (let k = lines.length - 1; k > 0; k--) {
    const l = lines[k]!;
    if (l.kind === "blank") continue;
    if (/^\*\*See also:?\*\*/i.test(l.raw.trim()) && lines[k - 1]?.raw.trim() === "---") at = k - 1;
    break;
  }
  while (at > 0 && lines[at - 1]!.kind === "blank") at--;
  const insert: string[] = [];
  if (at > 0 && lines[at - 1]!.kind !== "frontmatter") insert.push("");
  insert.push(`## ${heading}`, ...block);
  if (at < lines.length && lines[at]!.kind !== "blank") insert.push("");
  const edit = spliceLines(text, at, 0, insert);
  return { ok: true, edit, line: at + insert.indexOf(block[0]!) };
}

// --- front matter --------------------------------------------------------------------------------

/** A YAML value for a property line: a scalar as plain or quoted text, a list in flow style. */
export function yamlValue(v: string | number | readonly string[]): string {
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return yamlString(v);
  return `[${v.map((s) => yamlString(s, true)).join(", ")}]`;
}

const KEY_LINE_RE = /^([A-Za-z_][\w-]*)[ \t]*:(?:[ \t]|$)/;

/** Lines [start, end) of top-level property `key` in the front matter, or null. */
function propertySpan(lines: readonly Line[], fm: { first: number; last: number }, key: string): { start: number; end: number } | null {
  for (let k = fm.first + 1; k < fm.last; k++) {
    const m = KEY_LINE_RE.exec(lines[k]!.raw);
    if (!m || m[1] !== key) continue;
    let end = k + 1;
    while (end < fm.last) {
      const r = lines[end]!.raw;
      if (/^[ \t]/.test(r) || /^-(?:[ \t]|$)/.test(r)) end++;
      else break;
    }
    return { start: k, end };
  }
  return null;
}

function parseYamlMap(yaml: string): Record<string, unknown> | null {
  try {
    const doc = parseDocument(yaml, { uniqueKeys: true });
    if (doc.errors.length > 0) return null;
    if (doc.contents !== null && !isMap(doc.contents) && !(isScalar(doc.contents) && doc.contents.value === null)) return null;
    const js = doc.toJS() as unknown;
    return js === null || js === undefined ? {} : (js as Record<string, unknown>);
  } catch {
    return null;
  }
}

/**
 * Sets top-level front matter properties to YAML values (from `yamlValue`). A property that exists is
 * replaced in place, a new one is added before the closing fence; a note without front matter gains
 * it at the top. `null` as a value removes the property. The body is never touched. The result is
 * parsed again; if any other property would change, nothing is written.
 */
export function setProperties(text: string, entries: readonly (readonly [string, string | null])[], file?: string): EditResult {
  for (const [k] of entries) if (!/^[A-Za-z_][\w-]*$/.test(k)) return fail("bad-property", `not a property name: ${JSON.stringify(k)}`, file);
  const lines = splitLines(text);
  const fm = frontMatterRange(lines);
  let edit: Edit;
  if (fm === null) {
    const add = entries.filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`);
    if (add.length === 0) return { ok: true, edit: { text, removed: [], inserted: [] } };
    const bom = lines[0]?.raw.charCodeAt(0) === 0xfeff;
    if (bom) {
      // Keep the BOM at the very start: it moves onto the opening fence.
      const first = lines[0]!;
      const rest = spliceLines(text, 0, 1, ["﻿---", ...add, "---", first.raw.slice(1)]);
      edit = rest;
    } else edit = spliceLines(text, 0, 0, ["---", ...add, "---"]);
  } else {
    // One property at a time; the changed lines are found afterwards by comparing the front matter.
    let cur = text;
    let curLines = lines;
    let curFm = fm;
    for (const [k, v] of entries) {
      const span = propertySpan(curLines, curFm, k);
      const repl = v === null ? [] : [`${k}: ${v}`];
      const e = span === null ? (v === null ? null : spliceLines(cur, curFm.last, 0, repl)) : spliceLines(cur, span.start, span.end - span.start, repl);
      if (e === null) continue;
      cur = e.text;
      curLines = splitLines(cur);
      curFm = frontMatterRange(curLines)!;
    }
    edit = diffFrontMatter(text, cur, fm, curFm);
  }
  // Verify: the properties named have their new values, every other property is unchanged.
  const before = fm === null ? {} : parseYamlMap(lines.slice(fm.first + 1, fm.last).map((l) => l.raw).join("\n"));
  const afterLines = splitLines(edit.text);
  const afterFm = frontMatterRange(afterLines);
  const after = afterFm === null ? null : parseYamlMap(afterLines.slice(afterFm.first + 1, afterFm.last).map((l) => l.raw).join("\n"));
  if (before === null) return fail("bad-front-matter", "the front matter cannot be read, so it is not changed", file);
  if (after === null) return fail("bad-front-matter", "the change would leave front matter that cannot be read; nothing was written", file);
  const named = new Set(entries.map(([k]) => k));
  for (const [k, v] of Object.entries(before)) {
    if (named.has(k)) continue;
    if (JSON.stringify(after[k]) !== JSON.stringify(v)) return fail("front-matter-changed", `the change would alter property ${k}; nothing was written`, file);
  }
  for (const [k, v] of entries) {
    if (v === null) {
      if (Object.prototype.hasOwnProperty.call(after, k)) return fail("front-matter-changed", `property ${k} could not be removed`, file);
      continue;
    }
    const want = parseYamlMap(`${k}: ${v}`);
    if (want === null || JSON.stringify(after[k]) !== JSON.stringify(want[k])) return fail("bad-value", `property ${k}: ${JSON.stringify(v)} is not a valid value`, file);
  }
  return { ok: true, edit };
}

/** removed/inserted for an edit that changed only front matter lines: the lines that differ, matched from both ends. */
function diffFrontMatter(oldText: string, newText: string, oldFm: { last: number }, newFm: { last: number }): Edit {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  let head = 0;
  while (head <= oldFm.last && head <= newFm.last && a[head]!.raw === b[head]!.raw && a[head]!.eol === b[head]!.eol) head++;
  let ta = oldFm.last;
  let tb = newFm.last;
  while (ta >= head && tb >= head && a[ta]!.raw === b[tb]!.raw && a[ta]!.eol === b[tb]!.eol) {
    ta--;
    tb--;
  }
  const removed: number[] = [];
  const inserted: number[] = [];
  for (let k = head; k <= ta; k++) removed.push(k);
  for (let k = head; k <= tb; k++) inserted.push(k);
  return { text: newText, removed, inserted };
}
