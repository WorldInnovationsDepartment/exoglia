// Pure edits for the cascade and the hourly refresh (docs/plan.md "How the tool edits notes"): set a field
// on a task line, apply move tags (the sweep), scaffold a year, quarter or month, add a method line,
// rewrite the Home links, rewrite the delegated callouts of the active week, and bring a task line in
// line with its ticket. Like edit.ts, each function changes only the lines its action needs.

import type { Problem } from "../types.ts";
import { addToWeek, type Edit, type EditResult, removeTaskBlocks, spliceLines, withField, withoutFields } from "./edit.ts";
import { findSection, frontMatterRange, moveTags, normName, scanCheckbox, scanNote, type ScannedLine, splitLines, withoutMoveTags } from "./lines.ts";
import { INBOX_LABEL, noteTaskLines, PLAN_INBOX } from "./build.ts";
import { isOpen, type Plan, STATUS_BOX, type Task, type TaskStatus } from "./model.ts";
import { planProblem } from "./records.ts";
import { labelText } from "./refs.ts";
import { compareKeys, type Ticket } from "./tracker.ts";
import { MONTH_NAMES, methodLine, type MethodLevel, monthOfHeading, quarterHeading, quarterOfHeading, quarterOfMonth } from "./year.ts";

const fail = (code: string, message: string, file?: string, line?: number): Extract<EditResult, { ok: false }> => ({
  ok: false,
  problem: planProblem("error", code, file, line, message),
});

/** Sets an inline field on a line, replacing the field when it is there. */
export function setField(raw: string, key: string, value: string): string {
  const c = scanCheckbox(raw);
  if (c !== null && c.fields.some((f) => f.key === key)) return withField(withoutFields(raw, [key]), key, value);
  return withField(raw, key, value);
}

/** Adds `[created:: date]` unless the line has a `created` field. */
export function stampCreated(raw: string, date: string): string {
  const c = scanCheckbox(raw);
  if (c !== null && c.fields.some((f) => f.key === "created")) return raw;
  return withField(raw.replace(/[ \t]+$/, ""), "created", date);
}

// --- method lines --------------------------------------------------------------------------------

/** Inserts the method line as the first line of the body, after front matter. Unchanged when the body already starts with one. */
export function ensureMethodLine(text: string, level: MethodLevel): Edit {
  const lines = scanNote(text);
  const fm = frontMatterRange(splitLines(text));
  const at = fm === null ? 0 : fm.last + 1;
  for (let k = at; k < lines.length; k++) {
    const l = lines[k]!;
    if (l.kind === "blank") continue;
    if (/^Method:\s*\[\[/.test(l.raw.trim())) return { text, removed: [], inserted: [] };
    break;
  }
  return spliceLines(text, at, 0, [methodLine(level)]);
}

// --- inboxes -------------------------------------------------------------------------------------

/** The text of a new inbox note: front matter (when `today` is given), the method line, a title. */
export function newInboxText(project: string | null, today?: string): string {
  const title = `Inbox${project === null ? "" : ` · ${project}`}`;
  const fm = today === undefined ? "" : `---\ntitle: "${title}"\ncreated: ${today}\nupdated: ${today}\ntype: plan\ntags: [plan, inbox]\nai_page: true\n---\n`;
  return `${fm}${methodLine("inbox")}\n\n# ${title}\n\n`;
}

/** Appends a block at the end of an inbox (creating the note, dated `today`, when `text` is null). */
export function appendToInbox(text: string | null, project: string | null, block: readonly string[], today?: string): Edit {
  if (text === null) {
    const created = `${newInboxText(project, today)}${block.join("\n")}\n`;
    return { text: created, removed: [], inserted: splitLines(created).map((l) => l.i) };
  }
  const base = text;
  const lines = scanNote(base);
  let at = lines.length;
  while (at > 0 && lines[at - 1]!.kind === "blank") at--;
  return spliceLines(base, at, 0, [...block]);
}

// --- the sweep -----------------------------------------------------------------------------------

export type SweepItem = { tag: "inbox" | "week" | "day"; text: string; from: string; to: string | null; reason?: string };
export type SweepResult = { texts: Map<string, string>; applied: SweepItem[]; refused: SweepItem[] };

/**
 * Applies the move tags of the active week and the inboxes (docs/plan.md "Tags that move tasks"). `texts`
 * holds the current text of every note named in the plan's tasks and inboxes (a missing inbox is
 * absent). Returns the changed texts only, and what was applied and refused. A line whose text no
 * longer matches the plan is left for the next run.
 */
export function sweepTags(plan: Plan, texts: ReadonlyMap<string, string>, today: string): SweepResult {
  const applied: SweepItem[] = [];
  const refused: SweepItem[] = [];
  const out = new Map<string, string>();
  const cur = (p: string): string | null => out.get(p) ?? texts.get(p) ?? null;
  const heading = plan.root?.tasksHeading ?? "Active Projects";
  const week = plan.weeks.active;
  const weekReady = week !== null && (plan.weeks.currentHasNote || plan.weeks.ahead);
  const projectByPath = new Map(plan.projects.map((p) => [p.path, p]));
  const inboxOf = (t: Task): { path: string; project: string | null } => {
    const p = t.projectPath === null ? undefined : projectByPath.get(t.projectPath);
    return p === undefined ? { path: PLAN_INBOX, project: null } : { path: p.inbox, project: p.title };
  };

  type Move = { task: Task; block: string[]; to: "inbox" | "week"; day: boolean; first: string };
  const moves: Move[] = [];
  const sources = new Set<string>();
  const tagged = plan.tasks.filter((t) => t.place !== "history" && t.tags.length > 0);
  for (const t of tagged) sources.add(t.path);

  for (const path of [...sources].sort()) {
    const text = cur(path);
    if (text === null) continue;
    const where: "week" | "inbox" = path === week ? "week" : "inbox";
    const live = new Map(noteTaskLines(path, text, where, heading).map((l) => [l.handle, l]));
    const lineEdits: { line: number; expect: string; raw: string }[] = [];
    const removals: { line: number; expect: string; move: Omit<Move, "block"> }[] = [];
    for (const t of tagged.filter((x) => x.path === path)) {
      const l = live.get(t.handle);
      if (l === undefined) continue; // changed since the plan was read: next run
      const tags = moveTags(l.raw);
      const kinds = new Set(tags.map((x) => x.tag));
      const item = (tag: SweepItem["tag"], to: string | null, reason?: string): SweepItem => ({ tag, text: t.text, from: path, to, ...(reason ? { reason } : {}) });
      const refuse = (tag: SweepItem["tag"], reason: string): void => {
        refused.push(item(tag, null, reason));
      };
      if (!isOpen(t.status)) {
        for (const k of kinds) refuse(k, `the task is ${t.status}; only open tasks move`);
        continue;
      }
      if (t.parent !== null) {
        for (const k of kinds) refuse(k, "a subtask moves with its parent; tag the parent");
        continue;
      }
      if (kinds.has("inbox") && (kinds.has("week") || kinds.has("day"))) {
        for (const k of kinds) refuse(k, "the line asks for the inbox and the week at once");
        continue;
      }
      const stripped = withoutMoveTags(l.raw, tags);
      if (where === "week") {
        if (kinds.has("inbox")) {
          const target = inboxOf(t);
          const first = stampCreated(stripped, t.ageFrom ?? today).replace(/^[ \t]+/, "");
          removals.push({ line: l.line, expect: l.raw, move: { task: t, to: "inbox", day: false, first } });
          applied.push(item("inbox", target.path));
          continue;
        }
        let raw = stripped;
        if (kinds.has("day")) {
          raw = setField(raw, "scheduled", today);
          applied.push(item("day", path));
        }
        if (kinds.has("week")) applied.push(item("week", path));
        lineEdits.push({ line: l.line, expect: l.raw, raw });
      } else {
        if (kinds.has("inbox") && !kinds.has("week") && !kinds.has("day")) {
          lineEdits.push({ line: l.line, expect: l.raw, raw: stripped });
          applied.push(item("inbox", path));
          continue;
        }
        if (!weekReady) {
          for (const k of kinds) refuse(k, `the current week ${plan.weeks.current} has no note; create it with exo week new`);
          continue;
        }
        let first = stampCreated(stripped, t.created ?? today).replace(/^[ \t]+/, "");
        if (kinds.has("day")) first = setField(first, "scheduled", today);
        removals.push({ line: l.line, expect: l.raw, move: { task: t, to: "week", day: kinds.has("day"), first } });
        for (const k of kinds) applied.push(item(k, week));
      }
    }
    if (lineEdits.length === 0 && removals.length === 0) continue;
    // In-place changes keep the line count, so the removals' line numbers still hold.
    let next = text;
    for (const e of lineEdits) next = spliceLines(next, e.line, 1, [e.raw]).text;
    if (removals.length > 0) {
      const r = removeTaskBlocks(next, removals.map((x) => ({ line: x.line, expect: x.expect })), path);
      if (!r.ok) {
        for (const x of removals) refused.push({ tag: x.move.to === "inbox" ? "inbox" : "week", text: x.move.task.text, from: path, to: null, reason: r.problem.message });
        continue;
      }
      next = r.edit.text;
      const sorted = [...removals].sort((a, b) => a.line - b.line);
      sorted.forEach((x, k) => {
        const block = r.blocks![k]!;
        moves.push({ ...x.move, block: [x.move.first, ...block.slice(1)] });
      });
    }
    out.set(path, next);
  }

  for (const m of moves) {
    if (m.to === "inbox") {
      const target = inboxOf(m.task);
      out.set(target.path, appendToInbox(cur(target.path), target.project, m.block, today).text);
    } else {
      const p = m.task.projectPath === null ? undefined : projectByPath.get(m.task.projectPath);
      const labels = p ? [p.title, ...p.aliases] : m.task.circle ? [m.task.circle] : [INBOX_LABEL];
      const create = p ? p.title : (m.task.circle ?? INBOX_LABEL);
      const r = addToWeek(cur(week!)!, { heading, labels, create, block: m.block }, week!);
      if (r.ok) out.set(week!, r.edit.text);
    }
  }
  return { texts: out, applied, refused };
}

// --- periods -------------------------------------------------------------------------------------

export type PeriodRef = { kind: "year"; year: number } | { kind: "quarter"; year: number; quarter: number } | { kind: "month"; year: number; month: number };

/** `2027`, `2027-Q1` or `2027-01`; null otherwise. */
export function parsePeriod(s: string): PeriodRef | null {
  let m = /^(\d{4})$/.exec(s.trim());
  if (m) return { kind: "year", year: Number(m[1]) };
  m = /^(\d{4})-Q([1-4])$/i.exec(s.trim());
  if (m) return { kind: "quarter", year: Number(m[1]), quarter: Number(m[2]) };
  m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(s.trim());
  if (m) return { kind: "month", year: Number(m[1]), month: Number(m[2]) };
  return null;
}

/** The text of a new year note. */
export function newYearText(year: number, today: string): string {
  return [
    "---",
    `title: "${year}"`,
    `created: ${today}`,
    `updated: ${today}`,
    "type: plan",
    "tags: [plan]",
    "ai_page: true",
    "plan: year",
    `year: ${year}`,
    "---",
    methodLine("year"),
    "",
    "## GPS",
    "**Goal:** ",
    "",
    "## Personal",
    "",
  ].join("\n");
}

export type ScaffoldResult = { ok: true; edit: Edit; created: string[] } | { ok: false; problem: Problem; exists?: string };

/**
 * Adds an empty quarter or month section to a year note (a month inside its quarter, the quarter
 * created when missing), each followed by its method line, in calendar order. Never overwrites a
 * section that exists; never writes commitments or rocks.
 */
export function scaffoldPeriod(text: string, period: Exclude<PeriodRef, { kind: "year" }>, file?: string): ScaffoldResult {
  const q = period.kind === "quarter" ? period.quarter : quarterOfMonth(period.month);
  let lines = scanNote(text);
  let cur = text;
  const created: string[] = [];
  const quarterAt = (ls: readonly ScannedLine[]): { i: number; end: number } | null => {
    for (const l of ls) {
      if (l.kind !== "heading" || l.level !== 2 || quarterOfHeading(l.title) !== q) continue;
      let end = ls.length;
      for (let j = l.i + 1; j < ls.length; j++) {
        const n = ls[j]!;
        if (n.kind === "heading" && n.level <= 2) {
          end = j;
          break;
        }
      }
      return { i: l.i, end };
    }
    return null;
  };
  let qs = quarterAt(lines);
  if (qs !== null && period.kind === "quarter")
    return { ok: false, problem: planProblem("error", "section-exists", file, qs.i + 1, `the section \`${lines[qs.i]!.raw.replace(/^#+\s*/, "")}\` exists; nothing written`), exists: lines[qs.i]!.raw };
  if (qs === null) {
    // Before the first later quarter, else at the end of the note.
    let at = lines.length;
    for (const l of lines) {
      const lq = l.kind === "heading" && l.level === 2 ? quarterOfHeading(l.title) : null;
      if (lq !== null && lq > q) {
        at = l.i;
        break;
      }
    }
    if (at === lines.length) while (at > 0 && lines[at - 1]!.kind === "blank") at--;
    const block = [`## ${quarterHeading(q)}`, methodLine("quarter")];
    if (at > 0 && lines[at - 1]!.kind !== "blank") block.unshift("");
    if (at < lines.length && lines[at]!.kind !== "blank") block.push("");
    cur = spliceLines(cur, at, 0, block).text;
    created.push(quarterHeading(q));
    lines = scanNote(cur);
    qs = quarterAt(lines)!;
  }
  if (period.kind === "month") {
    const month = period.month;
    for (let k = qs.i + 1; k < qs.end; k++) {
      const l = lines[k]!;
      if (l.kind === "heading" && l.level === 3 && monthOfHeading(l.title) === month)
        return { ok: false, problem: planProblem("error", "section-exists", file, k + 1, `the section \`${l.title}\` exists; nothing written`), exists: l.raw };
    }
    let at = qs.end;
    for (let k = qs.i + 1; k < qs.end; k++) {
      const l = lines[k]!;
      const lm = l.kind === "heading" && l.level === 3 ? monthOfHeading(l.title) : null;
      if (lm !== null && lm > month) {
        at = k;
        break;
      }
    }
    if (at === qs.end) while (at > qs.i + 1 && lines[at - 1]!.kind === "blank") at--;
    const name = MONTH_NAMES[month - 1]!;
    const block = [`### ${name}`, methodLine("month")];
    if (lines[at - 1] !== undefined && lines[at - 1]!.kind !== "blank") block.unshift("");
    if (at < lines.length && lines[at]!.kind !== "blank") block.push("");
    cur = spliceLines(cur, at, 0, block).text;
    created.push(name);
  }
  return { ok: true, edit: diffLines(text, cur), created };
}

/** removed/inserted for two texts that differ by inserted and changed lines: matched from both ends. */
export function diffLines(a: string, b: string): Edit {
  const x = splitLines(a);
  const y = splitLines(b);
  let head = 0;
  while (head < x.length && head < y.length && x[head]!.raw === y[head]!.raw && x[head]!.eol === y[head]!.eol) head++;
  let ta = x.length - 1;
  let tb = y.length - 1;
  while (ta >= head && tb >= head && x[ta]!.raw === y[tb]!.raw && x[ta]!.eol === y[tb]!.eol) {
    ta--;
    tb--;
  }
  const removed: number[] = [];
  const inserted: number[] = [];
  for (let k = head; k <= ta; k++) removed.push(k);
  for (let k = head; k <= tb; k++) inserted.push(k);
  return { text: b, removed, inserted };
}

// --- Home links ----------------------------------------------------------------------------------

export const HOME_START = "<!-- exo:plan-links -->";
export const HOME_END = "<!-- /exo:plan-links -->";

/** The lines between the Home markers: links to this year, quarter and month, or what is missing. */
export function homeLines(plan: Pick<Plan, "now" | "years">): string[] {
  const now = plan.now;
  const y = plan.years.find((x) => x.year === now.year);
  if (y === undefined) return [`- Year: ${now.year} has no plan yet: exo plan period new ${now.year}`, `- Quarter: ${now.quarter}`, `- Month: ${now.month}`];
  const note = y.path.replace(/\.md$/i, "").split("/").pop()!;
  return [
    `- Year: [[${note}]]`,
    now.quarterHeading === null ? `- Quarter: ${now.quarter} has no plan yet: exo plan period new ${now.quarter}` : `- Quarter: [[${note}#${now.quarterHeading}]]`,
    now.monthHeading === null ? `- Month: ${now.month} has no plan yet: exo plan period new ${now.month}` : `- Month: [[${note}#${now.monthHeading}]]`,
  ];
}

/** Rewrites the lines between the Home markers. Unchanged when they already hold `want`. */
export function rewriteHome(text: string, want: readonly string[], file?: string): EditResult {
  const lines = splitLines(text);
  const s = lines.findIndex((l) => l.raw.trim() === HOME_START);
  const e = lines.findIndex((l, k) => k > s && l.raw.trim() === HOME_END);
  if (s < 0 || e < 0) return fail("no-home-markers", `the note has no ${HOME_START} … ${HOME_END} markers; add them where the links should stand`, file);
  const have = lines.slice(s + 1, e).map((l) => l.raw);
  if (have.length === want.length && have.every((h, k) => h === want[k])) return { ok: true, edit: { text, removed: [], inserted: [] } };
  return { ok: true, edit: spliceLines(text, s + 1, e - s - 1, [...want]) };
}

// --- delegated callouts --------------------------------------------------------------------------

export const DELEGATED_CALLOUT = "exo-delegated";
const DELEGATED_RE = /^>\s*\[!exo-delegated\]/i;

/** One line of a delegated callout. */
export function delegatedLine(t: Ticket): string {
  const parts = [t.key, t.title, t.assignee?.name ?? "unassigned", t.state, t.daysInState === null ? null : `${t.daysInState}d`];
  for (const s of t.signals) parts.push(s === "overdue" ? `overdue ${t.overdueDays}d` : s === "due-soon" ? `due ${t.due}` : "stalled");
  return `> - ${parts.filter((p) => p !== null).join(" · ").replace(/\r?\n/g, " ")}`;
}

export type DelegatedBlock = {
  /** Project title and aliases to find its label by, or null for the block of tickets without a project. */
  project: { title: string; aliases: readonly string[] } | null;
  tickets: Ticket[];
  /** Sources and time of the data, for the title: `orion · 14:00`. */
  stamp: string;
};

/**
 * Rewrites the delegated callouts of a weekly note's task section: removes every existing one, then
 * puts one under each project label that has tickets (the label is created when missing) and one at
 * the end of the section for tickets without a project. Empty blocks are not written. Anything typed
 * into a callout is lost.
 */
export function rewriteDelegated(text: string, heading: string, blocks: readonly DelegatedBlock[], file?: string): EditResult {
  let lines = scanNote(text);
  let section = findSection(lines, heading);
  if (section === null) return fail("no-task-section", `the note has no \`${heading}\` section`, file);
  let cur = text;
  // Remove the old callouts, from the bottom up.
  const old: { start: number; end: number }[] = [];
  for (let k = section.start; k < section.end; k++) {
    if (!DELEGATED_RE.test(lines[k]!.raw)) continue;
    let e = k + 1;
    while (e < section.end && /^>/.test(lines[e]!.raw)) e++;
    // A block that stands between blank lines takes the blank before it along, as it was inserted.
    const start = k > section.start && lines[k - 1]!.kind === "blank" && (e >= section.end || lines[e]!.kind === "blank") ? k - 1 : k;
    old.push({ start, end: e });
    k = e - 1;
  }
  for (const r of old.reverse()) cur = spliceLines(cur, r.start, r.end - r.start, []).text;
  const callout = (b: DelegatedBlock): string[] => {
    const sorted = [...b.tickets].sort((x, y) => (x.source !== y.source ? (x.source < y.source ? -1 : 1) : compareKeys(x.key, y.key)));
    return [`> [!${DELEGATED_CALLOUT}]- Delegated (${sorted.length}) · ${b.stamp}`, ...sorted.map(delegatedLine)];
  };
  const level = section.level;
  for (const b of blocks.filter((x) => x.project !== null && x.tickets.length > 0)) {
    lines = scanNote(cur);
    section = findSection(lines, heading)!;
    const names = new Set([b.project!.title, ...b.project!.aliases].map(normName));
    let label = -1;
    for (let k = section.start; k < section.end; k++) {
      const l = lines[k]!;
      if ((l.kind === "heading" || l.kind === "label") && names.has(normName(labelText(l.title)))) {
        label = k;
        break;
      }
    }
    if (label < 0) {
      let at = section.end;
      while (at > section.start && lines[at - 1]!.kind === "blank") at--;
      const add = ["", `${"#".repeat(Math.min(6, level + 1))} ${b.project!.title}`, ...callout(b)];
      if (at < lines.length && lines[at]!.kind !== "blank") add.push("");
      cur = spliceLines(cur, at, 0, add).text;
      continue;
    }
    let end = section.end;
    for (let k = label + 1; k < section.end; k++) {
      const l = lines[k]!;
      if (l.kind === "heading" || l.kind === "label") {
        end = k;
        break;
      }
    }
    while (end > label + 1 && lines[end - 1]!.kind === "blank") end--;
    // Right after another quote (the folded inbox of the week), a callout needs blank lines around it,
    // or Obsidian reads both as one callout; the next rewrite removes the blank before it along with it.
    const quoted = /^>/.test(lines[end - 1]!.raw);
    const add = quoted ? ["", ...callout(b)] : callout(b);
    if (quoted && end < lines.length && lines[end]!.kind !== "blank") add.push("");
    cur = spliceLines(cur, end, 0, add).text;
  }
  const loose = blocks.filter((x) => x.project === null && x.tickets.length > 0);
  if (loose.length > 0) {
    lines = scanNote(cur);
    section = findSection(lines, heading)!;
    let at = section.end;
    while (at > section.start && lines[at - 1]!.kind === "blank") at--;
    const tickets = loose.flatMap((b) => b.tickets);
    const add = ["", ...callout({ project: null, tickets, stamp: loose[0]!.stamp })];
    if (at < lines.length && lines[at]!.kind !== "blank") add.push("");
    cur = spliceLines(cur, at, 0, add).text;
  }
  if (cur === text) return { ok: true, edit: { text, removed: [], inserted: [] } };
  return { ok: true, edit: diffLines(text, cur) };
}

// --- task lines and tickets ----------------------------------------------------------------------

/**
 * A task line brought in line with its ticket: the box follows the state (done, dropped for
 * cancelled, started, open again), `completion` and `cancelled` follow the box, and `owner` follows
 * the assignee (absent when the ticket is the user's). Returns the line unchanged when nothing differs.
 */
export function syncTaskLine(raw: string, want: { status?: TaskStatus; owner?: string | null }, date: string): string {
  const c = scanCheckbox(raw);
  if (c === null) return raw;
  let s = raw;
  if (want.status !== undefined) {
    const box = STATUS_BOX[want.status];
    if (c.box !== box && !(want.status === "done" && c.box === "X")) {
      s = withoutFields(s, ["completion", "cancelled"]);
      const cc = scanCheckbox(s)!;
      s = s.slice(0, cc.boxAt) + box + s.slice(cc.boxAt + 1);
      if (want.status === "done") s = withField(s, "completion", date);
      if (want.status === "dropped") s = withField(s, "cancelled", date);
    }
  }
  if (want.owner !== undefined) {
    const has = scanCheckbox(s)!.fields.find((f) => f.key === "owner");
    if (want.owner === null && has !== undefined) s = withoutFields(s, ["owner"]);
    else if (want.owner !== null && (has === undefined || normName(has.value.replace(/^\[\[|\]\]$/g, "")) !== normName(want.owner))) s = setField(s, "owner", want.owner);
  }
  return s;
}

// --- the new week's inbox embeds -----------------------------------------------------------------

/** A folded callout that embeds a project's inbox. */
export function inboxEmbed(inboxPath: string): string[] {
  return ["> [!note]- Inbox", `> ![[${inboxPath.replace(/\.md$/i, "")}]]`];
}

/** Lines [label, end) of every label in a task section whose text names one of `names`. */
export function labelRegions(lines: readonly ScannedLine[], start: number, end: number): { i: number; text: string; end: number }[] {
  const out: { i: number; text: string; end: number }[] = [];
  for (let k = start; k < end; k++) {
    const l = lines[k]!;
    if (l.kind !== "heading" && l.kind !== "label") continue;
    let e = end;
    for (let j = k + 1; j < end; j++) {
      const n = lines[j]!;
      if (n.kind === "heading" || n.kind === "label") {
        e = j;
        break;
      }
    }
    out.push({ i: k, text: labelText(l.title), end: e });
  }
  return out;
}

