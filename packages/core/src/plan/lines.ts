// Line scanner for note bodies (docs/plan.md "Plan notes"). Reads headings, bold-only label lines,
// checkbox lines with their status, indentation, inline fields and links, and keeps every line's
// bytes and line ending so that edits can rewrite single lines and leave the rest untouched.
//
// This is not a markdown parser: it knows fenced code blocks and front matter only so that it does
// not read a checkbox or a heading inside them.

export type Eol = "\n" | "\r\n" | "";

/** One line of a note, exactly as stored: `raw` holds no line ending; joining `raw + eol` of all lines gives the text back. */
export type Line = {
  /** 0-based index. */
  i: number;
  raw: string;
  eol: Eol;
};

/** An inline field in the form the Tasks and Dataview plugins write: `[key:: value]` or `(key:: value)`. */
export type Field = {
  /** Lower-case key. */
  key: string;
  /** Value without surrounding spaces; may hold a wikilink. */
  value: string;
  /** Offset of the opening bracket in `raw`. */
  start: number;
  /** Offset just after the closing bracket in `raw`. */
  end: number;
};

export type Checkbox = {
  /** Leading whitespace as written. */
  indentText: string;
  /** Visual width of the indentation, a tab counting as 4. */
  indent: number;
  /** `-`, `*`, `+`, `1.` or `1)`. */
  marker: string;
  /** The character between the brackets. */
  box: string;
  /** Offset of the box character in `raw`. */
  boxAt: number;
  /** Everything after `] `, as written (trailing spaces kept); "" for a placeholder. */
  body: string;
  /** Offset of `body` in `raw`. */
  bodyAt: number;
  fields: Field[];
  /** `body` without fields and block ids, whitespace collapsed and trimmed. "" for a placeholder. */
  text: string;
  /** http(s) links found on the line, in order. */
  links: string[];
};

export type ScannedLine = Line &
  (
    | { kind: "frontmatter" | "code" | "blank" | "other"; indent: number }
    | { kind: "heading"; indent: 0; level: number; title: string }
    /** A line that holds only bold text: a label. */
    | { kind: "label"; indent: number; title: string }
    /** A checkbox line. `box.text === ""` marks a placeholder (`- [ ] `), which is never a task. */
    | { kind: "checkbox"; indent: number; box: Checkbox }
  );

export type HeadingLine = Extract<ScannedLine, { kind: "heading" }>;
export type LabelLine = Extract<ScannedLine, { kind: "label" }>;
export type CheckboxLine = Extract<ScannedLine, { kind: "checkbox" }>;

/** Splits text into lines. `"\r\n"` and `"\n"` end a line; a lone `"\r"` does not. No empty line is added after a final line ending. */
export function splitLines(text: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  let i = 0;
  while (start < text.length) {
    const nl = text.indexOf("\n", start);
    if (nl < 0) {
      out.push({ i: i++, raw: text.slice(start), eol: "" });
      break;
    }
    const crlf = nl > start && text.charCodeAt(nl - 1) === 13;
    out.push({ i: i++, raw: text.slice(start, crlf ? nl - 1 : nl), eol: crlf ? "\r\n" : "\n" });
    start = nl + 1;
  }
  return out;
}

export function joinLines(lines: readonly Pick<Line, "raw" | "eol">[]): string {
  let s = "";
  for (const l of lines) s += l.raw + l.eol;
  return s;
}

/** The line ending most lines of the text use ("\n" when there is none). */
export function dominantEol(lines: readonly Pick<Line, "eol">[]): "\n" | "\r\n" {
  let crlf = 0;
  let lf = 0;
  for (const l of lines) {
    if (l.eol === "\r\n") crlf++;
    else if (l.eol === "\n") lf++;
  }
  return crlf > lf ? "\r\n" : "\n";
}

/** Visual width of leading whitespace, a tab counting as 4 columns. */
export function indentWidth(s: string): number {
  let w = 0;
  for (const c of s) {
    if (c === " ") w++;
    else if (c === "\t") w += 4 - (w % 4);
    else break;
  }
  return w;
}

const HEADING_RE = /^(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const BOLD_RE = /^[ \t]*(?:\*\*([^*\n](?:.*?[^*\n])?)\*\*|__([^_\n](?:.*?[^_\n])?)__)[ \t]*$/;
const CHECKBOX_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+\[(.)\](?=[ \t]|$)[ \t]?(.*)$/;
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
// A field value may hold a wikilink, whose brackets do not close the field.
const FIELD_RE = /\[([A-Za-z][\w-]*)::[ \t]*((?:\[\[[^\]]*\]\]|[^\]])*?)[ \t]*\]|\(([A-Za-z][\w-]*)::[ \t]*((?:\[\[[^\]]*\]\]|[^)])*?)[ \t]*\)/g;
const LINK_RE = /https?:\/\/[^\s<>()[\]]+/g;
const BLOCK_ID_RE = /\s\^[A-Za-z0-9-]+\s*$/;

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

/** Parses the inline fields of a line (offsets in `raw`), from `from` on. */
export function parseFields(raw: string, from = 0): Field[] {
  const out: Field[] = [];
  FIELD_RE.lastIndex = from;
  for (let m = FIELD_RE.exec(raw); m !== null; m = FIELD_RE.exec(raw)) {
    const key = (m[1] ?? m[3] ?? "").toLowerCase();
    const value = (m[2] ?? m[4] ?? "").trim();
    out.push({ key, value, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/** Links on a line, with trailing punctuation that cannot end a URL removed. */
export function parseLinks(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(LINK_RE)) out.push(m[0].replace(/[.,;:!?'"`*_]+$/, ""));
  return out;
}

/** Text of a checkbox body without fields and block ids, whitespace collapsed and trimmed. */
export function cleanTaskText(body: string): string {
  let s = body;
  const fields = parseFields(s);
  for (let k = fields.length - 1; k >= 0; k--) {
    const f = fields[k]!;
    s = s.slice(0, f.start) + " " + s.slice(f.end);
  }
  s = s.replace(BLOCK_ID_RE, " ");
  return s.replace(/\s+/gu, " ").trim();
}

/** Normalises a heading, label or name for comparison: NFC, whitespace collapsed, trimmed, lower case. */
export function normName(s: string): string {
  return s.normalize("NFC").replace(/\s+/gu, " ").trim().toLowerCase();
}

/** Front matter lines: [first, last] 0-based, or null when the note has no closed front matter. */
export function frontMatterRange(lines: readonly Line[]): { first: number; last: number } | null {
  if (lines.length === 0 || stripBom(lines[0]!.raw).trimEnd() !== "---") return null;
  for (let k = 1; k < lines.length; k++) {
    const t = lines[k]!.raw.trimEnd();
    if (t === "---" || t === "...") return { first: 0, last: k };
  }
  return null;
}

export function scanCheckbox(raw: string): Checkbox | null {
  const m = CHECKBOX_RE.exec(raw);
  if (!m) return null;
  const indentText = m[1]!;
  const marker = m[2]!;
  const box = m[3]!;
  const boxAt = raw.indexOf("[", indentText.length + marker.length) + 1;
  const body = m[4] ?? "";
  const bodyAt = raw.length - body.length;
  const fields = parseFields(raw, bodyAt);
  return {
    indentText,
    indent: indentWidth(indentText),
    marker,
    box,
    boxAt,
    body,
    bodyAt,
    fields,
    text: cleanTaskText(body),
    links: parseLinks(body),
  };
}

/** Scans a note line by line. Never throws. */
export function scanNote(text: string): ScannedLine[] {
  const lines = splitLines(text);
  const fm = frontMatterRange(lines);
  const out: ScannedLine[] = [];
  let fence: string | null = null;
  for (const l of lines) {
    const raw = l.i === 0 ? stripBom(l.raw) : l.raw;
    const indent = indentWidth(raw);
    if (fm !== null && l.i <= fm.last) {
      out.push({ ...l, kind: "frontmatter", indent });
      continue;
    }
    const f = FENCE_RE.exec(raw);
    if (fence !== null) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && raw.trim() === f[1]) fence = null;
      out.push({ ...l, kind: "code", indent });
      continue;
    }
    if (f) {
      fence = f[1]!;
      out.push({ ...l, kind: "code", indent });
      continue;
    }
    if (raw.trim() === "") {
      out.push({ ...l, kind: "blank", indent });
      continue;
    }
    const h = HEADING_RE.exec(raw);
    if (h) {
      out.push({ ...l, kind: "heading", indent: 0, level: h[1]!.length, title: (h[2] ?? "").replace(/[ \t]+#+$/, "").trim() });
      continue;
    }
    const c = scanCheckbox(raw);
    if (c) {
      if (l.i === 0 && raw !== l.raw) {
        // Offsets are relative to `raw` without the BOM; shift them to the stored line.
        const shift = l.raw.length - raw.length;
        c.boxAt += shift;
        c.bodyAt += shift;
        for (const fld of c.fields) {
          fld.start += shift;
          fld.end += shift;
        }
      }
      out.push({ ...l, kind: "checkbox", indent: c.indent, box: c });
      continue;
    }
    const b = BOLD_RE.exec(raw);
    if (b) {
      out.push({ ...l, kind: "label", indent, title: (b[1] ?? b[2] ?? "").trim() });
      continue;
    }
    out.push({ ...l, kind: "other", indent });
  }
  return out;
}

/** A heading's section: the lines after it up to the next heading of the same or a higher level. */
export type Section = {
  /** Line index of the heading. */
  heading: number;
  level: number;
  title: string;
  /** First line after the heading. */
  start: number;
  /** One past the last line of the section. */
  end: number;
};

/** All sections whose heading title equals `title` (compared with `normName`). */
export function findSections(lines: readonly ScannedLine[], title: string): Section[] {
  const want = normName(title);
  const out: Section[] = [];
  for (const l of lines) {
    if (l.kind !== "heading" || normName(l.title) !== want) continue;
    let end = lines.length;
    for (let k = l.i + 1; k < lines.length; k++) {
      const n = lines[k]!;
      if (n.kind === "heading" && n.level <= l.level) {
        end = k;
        break;
      }
    }
    out.push({ heading: l.i, level: l.level, title: l.title, start: l.i + 1, end });
  }
  return out;
}

/** The first section with that title, or null. */
export function findSection(lines: readonly ScannedLine[], title: string): Section | null {
  return findSections(lines, title)[0] ?? null;
}

/**
 * One past the last line of the block that starts at checkbox line `i`: the line itself and every
 * following line indented deeper than it (subtasks and their notes), up to a blank line, a heading,
 * a label or a line at the same or a smaller indent. `limit` bounds the search (a section end).
 */
export function blockEnd(lines: readonly ScannedLine[], i: number, limit = lines.length): number {
  const first = lines[i];
  if (first === undefined) return i;
  let k = i + 1;
  for (; k < limit; k++) {
    const l = lines[k]!;
    if (l.kind === "blank" || l.kind === "heading" || l.kind === "label" || l.kind === "frontmatter") break;
    if (l.indent <= first.indent) break;
  }
  return k;
}

export type TaskLineInSection = {
  line: CheckboxLine;
  /** Labels in force, innermost first: bold labels, then headings from the deepest up. */
  labels: (HeadingLine | LabelLine)[];
  /** Index of the checkbox line this one is nested under, or null. */
  parent: number | null;
};

/**
 * Every checkbox line of a section (placeholders included) with the labels in force and its parent.
 * A heading inside the section replaces the labels at its level and below; a bold line replaces the
 * previous bold line.
 */
export function walkSection(lines: readonly ScannedLine[], section: Pick<Section, "start" | "end">): TaskLineInSection[] {
  const out: TaskLineInSection[] = [];
  const headings: HeadingLine[] = [];
  let bold: LabelLine | null = null;
  let stack: CheckboxLine[] = [];
  for (let k = section.start; k < section.end; k++) {
    const l = lines[k]!;
    switch (l.kind) {
      case "blank":
        stack = [];
        break;
      case "heading":
        while (headings.length > 0 && headings[headings.length - 1]!.level >= l.level) headings.pop();
        headings.push(l);
        bold = null;
        stack = [];
        break;
      case "label":
        bold = l;
        stack = [];
        break;
      case "checkbox": {
        while (stack.length > 0 && stack[stack.length - 1]!.indent >= l.indent) stack.pop();
        const parent = stack[stack.length - 1]?.i ?? null;
        stack.push(l);
        const labels: (HeadingLine | LabelLine)[] = [];
        if (bold !== null) labels.push(bold);
        for (let h = headings.length - 1; h >= 0; h--) labels.push(headings[h]!);
        out.push({ line: l, labels, parent });
        break;
      }
      default:
        while (stack.length > 0 && stack[stack.length - 1]!.indent >= l.indent) stack.pop();
    }
  }
  return out;
}

/** A move tag on a task line (`#i`, `#inbox`, `#w`, `#week`, `#d`, `#day`) with its offsets in `raw`. */
export type MoveTagAt = { tag: "inbox" | "week" | "day"; start: number; end: number };

const MOVE_TAG_RE = /(^|[ \t])#(inbox|i|week|w|day|d)(?=[ \t]|$)/g;
const TAG_NAMES: Readonly<Record<string, MoveTagAt["tag"]>> = { i: "inbox", inbox: "inbox", w: "week", week: "week", d: "day", day: "day" };

/**
 * Move tags of a checkbox line: each a separate word in the body, outside inline fields. `#include`
 * or `a#i` is not a tag.
 */
export function moveTags(raw: string): MoveTagAt[] {
  const c = scanCheckbox(raw);
  if (c === null) return [];
  // Blank the fields so that a tag-like word inside one is not read.
  let body = raw;
  for (const f of c.fields) body = body.slice(0, f.start) + " ".repeat(f.end - f.start) + body.slice(f.end);
  const out: MoveTagAt[] = [];
  MOVE_TAG_RE.lastIndex = Math.max(0, c.bodyAt - 1);
  for (let m = MOVE_TAG_RE.exec(body); m !== null; m = MOVE_TAG_RE.exec(body)) {
    const start = m.index + m[1]!.length;
    out.push({ tag: TAG_NAMES[m[2]!]!, start, end: start + 1 + m[2]!.length });
  }
  return out;
}

/** The line without the given tags (and one space before each). */
export function withoutMoveTags(raw: string, tags: readonly MoveTagAt[]): string {
  let s = raw;
  for (const t of [...tags].sort((a, b) => b.start - a.start)) {
    const from = t.start > 0 && (s[t.start - 1] === " " || s[t.start - 1] === "\t") ? t.start - 1 : t.start;
    s = s.slice(0, from) + s.slice(t.end);
  }
  return s;
}
