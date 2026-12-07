// The migration (docs/plan.md "Migration"): the inventory of task lists outside the plan, the selection of
// lines to import, link rewriting for a moved note, and the entries of `Plan/Migration.md`. Pure.

import type { NoteText } from "./build.ts";
import { dedentBlock } from "./edit.ts";
import { blockEnd, findSection, normName, scanNote, type ScannedLine, walkSection } from "./lines.ts";
import { BOX_STATUS, isOpen, type Plan } from "./model.ts";
import { parsePlanNote } from "./records.ts";
import { noteName } from "./weeks.ts";

export const MIGRATION_REPORT = "Plan/Migration.md";

/** Folders whose notes the inventory leaves out besides the excluded ones: the journal's history. */
export const INVENTORY_SKIP = ["Journal/Weeks/", "Journal/Daily Notes/"];

export type InventoryItem = { path: string; open: number };

/** Unchecked task lines (to do or in progress, with text) of a note, outside code blocks. */
export function openTaskLines(text: string): number {
  let n = 0;
  for (const l of scanNote(text)) if (l.kind === "checkbox" && l.box.text !== "" && isOpen(BOX_STATUS[l.box.box] ?? "todo")) n++;
  return n;
}

/**
 * Notes outside the plan's task places that hold unchecked task lines. Leaves out weekly and daily
 * notes, plan notes of every kind (`plan: none` included) and the inboxes. `notes` are every note the
 * host lists outside the excluded folders.
 */
export function inventory(notes: readonly NoteText[], plan: Pick<Plan, "inboxes">): InventoryItem[] {
  const inboxes = new Set(plan.inboxes.map((i) => normName(i.path)));
  const out: InventoryItem[] = [];
  for (const n of notes) {
    if (INVENTORY_SKIP.some((d) => n.path.startsWith(d))) continue;
    if (inboxes.has(normName(n.path))) continue;
    if (parsePlanNote(n.path, n.text) !== null) continue;
    const open = openTaskLines(n.text);
    if (open > 0) out.push({ path: n.path, open });
  }
  return out.sort((a, b) => b.open - a.open || (a.path < b.path ? -1 : 1));
}

/**
 * Rewrites every wikilink and embed that names `oldPath` by its path (with or without `.md`, with a
 * heading or an alias) to name `newPath`. Links by bare name are left alone: they keep working when
 * the name is still unique. Returns the text unchanged when no link matched.
 */
export function rewritePathLinks(text: string, oldPath: string, newPath: string): { text: string; count: number } {
  const from = normName(oldPath.replace(/\.md$/i, ""));
  const to = newPath.replace(/\.md$/i, "");
  const hasSlash = oldPath.includes("/");
  let count = 0;
  const out = text.replace(/(!?)\[\[([^\]|#]+)((?:#[^\]|]*)?(?:\|[^\]]*)?)\]\]/g, (m, bang: string, target: string, rest: string) => {
    const t = target.trim();
    const withExt = /\.md$/i.test(t);
    if (!hasSlash || !t.includes("/") || normName(t.replace(/\.md$/i, "")) !== from) return m;
    count++;
    return `${bang}[[${to}${withExt ? ".md" : ""}${rest}]]`;
  });
  return { text: out, count };
}

/** True when `name` (a file name without `.md`) names exactly one note among `paths`. */
export function nameIsUnique(paths: readonly string[], name: string): boolean {
  const want = normName(name);
  return paths.filter((p) => p.toLowerCase().endsWith(".md") && normName(noteName(p)) === want).length === 1;
}

export type ImportSelection = {
  /** 0-based lines of the selected top-level task lines, as read. */
  items: { line: number; expect: string }[];
  /** The open subtasks under each selected task (0-based lines, as read), dropped together with it. */
  subtasks: { line: number; expect: string; text: string }[];
  /** Each selected task's block (subtasks included), dedented. */
  blocks: string[][];
  texts: string[];
};

/**
 * The unchecked top-level task lines of a note to import: the whole note or one section, optionally
 * only lines whose text contains one of `match`, only given 1-based lines, or only lines with a `due`
 * field. Checked lines and subtasks are never selected on their own.
 */
export function selectImport(
  text: string,
  opts: { section?: string; match?: readonly string[]; lines?: readonly number[]; dated?: boolean },
): ImportSelection | { error: string } {
  const lines = scanNote(text);
  let region: { start: number; end: number } = { start: 0, end: lines.length };
  if (opts.section !== undefined) {
    const s = findSection(lines, opts.section);
    if (s === null) return { error: `the note has no section \`${opts.section}\`` };
    region = s;
  }
  const want = (opts.match ?? []).map(normName);
  const items: { line: number; expect: string }[] = [];
  const blocks: string[][] = [];
  const texts: string[] = [];
  const subtasks: { line: number; expect: string; text: string }[] = [];
  for (const t of walkSection(lines, region)) {
    // A subtask is selected only when --line names it; otherwise it travels with its parent.
    const named = opts.lines !== undefined && opts.lines.includes(t.line.i + 1);
    if ((t.parent !== null && !named) || t.line.box.text === "") continue;
    if (!isOpen(BOX_STATUS[t.line.box.box] ?? "todo")) continue;
    if (want.length > 0 && !want.some((w) => normName(t.line.box.text).includes(w))) continue;
    if (opts.lines !== undefined && opts.lines.length > 0 && !opts.lines.includes(t.line.i + 1)) continue;
    if (opts.dated && !t.line.box.fields.some((f) => f.key === "due")) continue;
    items.push({ line: t.line.i, expect: t.line.raw });
    blocks.push(openBlock(lines, t.line.i, region.end));
    texts.push(t.line.box.text);
    subtasks.push(...openSubtasks(lines, t.line.i, region.end));
  }
  const chosen = new Set(items.map((x) => x.line));
  const seen = new Set<number>();
  const subs = subtasks.filter((x) => !chosen.has(x.line) && !seen.has(x.line) && (seen.add(x.line), true));
  return { items, subtasks: subs, blocks, texts };
}

/** The open subtask lines with text under a task, leaving out what is nested under a closed one. */
function openSubtasks(lines: readonly ScannedLine[], i: number, limit: number): { line: number; expect: string; text: string }[] {
  const end = blockEnd(lines, i, limit);
  const out: { line: number; expect: string; text: string }[] = [];
  let skip: number | null = null;
  for (let k = i + 1; k < end; k++) {
    const l = lines[k]!;
    if (skip !== null && l.indent > skip) continue;
    skip = null;
    if (l.kind !== "checkbox") continue;
    if (!isOpen(BOX_STATUS[l.box.box] ?? "todo")) {
      skip = l.indent;
      continue;
    }
    if (l.box.text !== "") out.push({ line: k, expect: l.raw, text: l.box.text });
  }
  return out;
}

/** A task's block without its closed subtasks (and what is nested under them), dedented. */
function openBlock(lines: readonly ScannedLine[], i: number, limit: number): string[] {
  const end = blockEnd(lines, i, limit);
  const out: string[] = [];
  let skip: number | null = null;
  for (let k = i; k < end; k++) {
    const l = lines[k]!;
    if (skip !== null && l.indent > skip) continue;
    skip = null;
    if (k > i && l.kind === "checkbox" && !isOpen(BOX_STATUS[l.box.box] ?? "todo")) {
      skip = l.indent;
      continue;
    }
    out.push(l.raw);
  }
  return dedentBlock(out);
}

export type ReportEntry = {
  date: string;
  action: "import" | "copy" | "retire" | "move" | "drop" | "ignore";
  source: string;
  target?: string;
  lines?: number;
  /** Full text of every dropped line. */
  dropped?: readonly string[];
  note?: string;
};

export function newReportText(): string {
  return "---\ntitle: \"Migration\"\ntype: plan\ntags: [plan]\nai_page: true\nplan: none\n---\nMethod: [[How the plan works]]\n\n# Migration\n\nEvery import, copy, retirement and drop of the move into the plan. Entries are only added.\n";
}

/** The lines of one report entry, appended at the end of `Plan/Migration.md`. */
export function reportLines(e: ReportEntry): string[] {
  const out = ["", `## ${e.date} · ${e.action}`, `- source: ${e.source}`];
  if (e.target !== undefined) out.push(`- target: ${e.target}`);
  if (e.lines !== undefined) out.push(`- lines: ${e.lines}`);
  if (e.note !== undefined) out.push(`- note: ${e.note}`);
  if (e.dropped !== undefined && e.dropped.length > 0) {
    out.push("- dropped:");
    for (const d of e.dropped) out.push(`  - ${d.replace(/\r?\n/g, " ")}`);
  }
  return out;
}

/** The report with entries appended (created when `text` is null). */
export function appendReport(text: string | null, entries: readonly ReportEntry[]): string {
  let base = text ?? newReportText();
  if (!base.endsWith("\n")) base += "\n";
  return base + entries.flatMap(reportLines).join("\n") + "\n";
}
