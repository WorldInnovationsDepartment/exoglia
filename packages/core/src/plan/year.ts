// The cascade's notes (docs/plan.md "The vision" and "Year notes"): the vision's someday and five-year
// goals, and a year note's GPS goal, priorities and personal goals with their strategies, calendar
// quarters with their focus and commitments, and months with their rocks. Pure; never throws.
//
//   ## GPS
//   **Goal:** By Jul 2027 …
//   ### P1 Ship AI delivery methodology v1 [circle:: Job]
//   - [ ] S2 v1 toolkit package assembled [due:: 2026-11-30]
//   ## Personal
//   ### Move-abroad plan locked [circle:: Key relationships] [due:: 2027-07-31]
//   ## Q4 · Oct–Dec
//   Method: [[How to plan a quarter]]
//   **Focus:** v1 live
//   - [ ] P1 S2 and S3 land → [[#P1 Ship AI delivery methodology v1|P1]]
//   ### December
//   - [ ] Professional: pilot v1 on one project → [[#P1 Ship AI delivery methodology v1|P1]]

import { isDate } from "../time.ts";
import type { Problem } from "../types.ts";
import { cleanTaskText, type CheckboxLine, findSection, type HeadingLine, normName, parseFields, scanNote, type ScannedLine, walkSection } from "./lines.ts";
import { BOX_STATUS, type GoalHorizon, type TaskStatus } from "./model.ts";
import { GOAL_STATUSES, type GoalStatus, planProblem } from "./records.ts";

export const GPS_HEADING = "GPS";
export const PERSONAL_HEADING = "Personal";
export const SOMEDAY_HEADING = "Someday";
export const FIVE_YEARS_HEADING = "Five years";
export const MAX_PRIORITIES = 3;
export const MAX_STRATEGIES = 5;

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;
export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Method notes by level (docs/plan.md "Method lines"). */
export const METHOD_NOTES = {
  root: "How to set goals",
  year: "How to plan a year",
  quarter: "How to plan a quarter",
  month: "How to plan a month",
  week: "How to plan a week",
  day: "How to plan a day",
  project: "How to run a project",
  inbox: "Inboxes and tags",
  trackers: "Trackers and delegation",
  report: "The Sunday report",
  overview: "How the plan works",
} as const;
export type MethodLevel = keyof typeof METHOD_NOTES;

export function methodLine(level: MethodLevel): string {
  return `Method: [[${METHOD_NOTES[level]}]]`;
}

const METHOD_RE = /^Method:\s*\[\[[^\]]+\]\]/;
const KEY_RE = /^([A-Z]{1,3}\d{1,2})(?=[\s:.,—–-]|$)/;
const LABEL_LINE_RE = (label: string): RegExp => new RegExp(`^\\s*(?:\\*\\*${label}:?\\*\\*:?|__${label}:?__:?)\\s*(.*)$`, "i");

/** True when the first non-blank line in [from, to) is a method line. A level-1 title before it is allowed. */
export function hasMethodLine(lines: readonly ScannedLine[], from: number, to = lines.length): boolean {
  for (let k = from; k < to; k++) {
    const l = lines[k]!;
    if (l.kind === "blank" || l.kind === "frontmatter") continue;
    if (l.kind === "heading" && l.level === 1 && k === firstContent(lines, from, to)) continue;
    return METHOD_RE.test(l.raw.trim());
  }
  return false;
}

function firstContent(lines: readonly ScannedLine[], from: number, to: number): number {
  for (let k = from; k < to; k++) if (lines[k]!.kind !== "blank" && lines[k]!.kind !== "frontmatter") return k;
  return -1;
}

/** A heading's text without inline fields, whitespace collapsed. */
export function headingTitle(title: string): string {
  let s = title;
  const fields = parseFields(s);
  for (let k = fields.length - 1; k >= 0; k--) s = s.slice(0, fields[k]!.start) + " " + s.slice(fields[k]!.end);
  return s.replace(/\s+/gu, " ").trim();
}

/**
 * Key for comparing a heading with a heading link. Obsidian writes a link to a heading with some
 * characters dropped (`[`, `]`, `|`, `#`, `^`, `:`); both sides are reduced the same way.
 */
export function headingKey(s: string): string {
  return normName(s.replace(/[[\]|#^:]/g, " "));
}

/** Leading key of a goal heading or a commitment (`P1`), or null. */
export function leadingKey(text: string): string | null {
  return KEY_RE.exec(text.trim())?.[1] ?? null;
}

export function quarterOfMonth(month: number): 1 | 2 | 3 | 4 {
  return (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
}

export function quarterRange(year: number, q: number): { start: string; end: string } {
  const m0 = (q - 1) * 3 + 1;
  const last = new Date(Date.UTC(year, m0 + 2, 0)).getUTCDate();
  return { start: `${year}-${String(m0).padStart(2, "0")}-01`, end: `${year}-${String(m0 + 2).padStart(2, "0")}-${last}` };
}

export function monthSpan(year: number, month: number): { start: string; end: string } {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  return { start: `${year}-${mm}-01`, end: `${year}-${mm}-${last}` };
}

/** The default heading of a quarter section: `Q1 · Jan–Mar`. */
export function quarterHeading(q: number): string {
  return `Q${q} · ${MONTH_SHORT[(q - 1) * 3]}–${MONTH_SHORT[(q - 1) * 3 + 2]}`;
}

/** Month number (1–12) a heading starts with, or null. */
export function monthOfHeading(title: string): number | null {
  const first = /^\s*([A-Za-z]+)/.exec(title)?.[1];
  if (first === undefined) return null;
  const k = MONTH_NAMES.findIndex((m) => m.toLowerCase() === first.toLowerCase());
  return k < 0 ? null : k + 1;
}

/** Quarter number a heading starts with (`Q4 · Oct–Dec`), or null. */
export function quarterOfHeading(title: string): 1 | 2 | 3 | 4 | null {
  const m = /^\s*Q([1-4])(?![0-9])/i.exec(title);
  return m ? (Number(m[1]) as 1 | 2 | 3 | 4) : null;
}

// --- raw parse results (resolution of what serves what happens in build.ts) ---------------------

export type RawGoal = {
  horizon: GoalHorizon;
  kind: "priority" | "personal" | null;
  key: string | null;
  title: string;
  heading: string | null;
  line: number;
  /** As written. */
  circle: string | null;
  status: GoalStatus;
  due: string | null;
  completion: string | null;
  problems: Problem[];
  strategies: RawCheck[];
};

export type RawCheck = {
  line: number;
  raw: string;
  text: string;
  status: TaskStatus;
  due: string | null;
  completion: string | null;
  /** Fields as written. */
  circle: string | null;
  serves: string | null;
  /** Wikilinks on the line, as written. */
  links: string[];
};

export type RawQuarter = {
  quarter: 1 | 2 | 3 | 4;
  line: number;
  heading: string;
  focus: string | null;
  hasMethod: boolean;
  commitments: RawCheck[];
  months: RawMonth[];
};

export type RawMonth = { month: number; line: number; heading: string; focus: string | null; hasMethod: boolean; rocks: RawCheck[] };

export type RawYear = {
  statement: string | null;
  hasMethod: boolean;
  goals: RawGoal[];
  quarters: RawQuarter[];
  problems: Problem[];
};

function readCheck(l: CheckboxLine, path: string, problems: Problem[]): RawCheck {
  let due: string | null = null;
  let completion: string | null = null;
  let circle: string | null = null;
  let serves: string | null = null;
  for (const f of l.box.fields) {
    if (f.key === "due" || f.key === "completion") {
      if (isDate(f.value)) {
        if (f.key === "due") due = f.value;
        else completion = f.value;
      } else problems.push(planProblem("warning", "bad-field", path, l.i + 1, `field ${f.key}: expected a date YYYY-MM-DD, got ${JSON.stringify(f.value)}`, f.key));
    } else if (f.key === "circle") circle = f.value || null;
    else if (f.key === "serves") serves = f.value || null;
  }
  const links = [...l.box.body.matchAll(/\[\[[^\]]*\]\]/g)].map((m) => m[0]);
  return { line: l.i + 1, raw: l.raw, text: l.box.text, status: BOX_STATUS[l.box.box] ?? "todo", due, completion, circle, serves, links };
}

/** Top-level checkbox lines of a region (subtasks and placeholders left out). */
function checks(lines: readonly ScannedLine[], start: number, end: number, path: string, problems: Problem[]): RawCheck[] {
  const out: RawCheck[] = [];
  for (const t of walkSection(lines, { start, end })) {
    if (t.parent !== null || t.line.box.text === "") continue;
    out.push(readCheck(t.line, path, problems));
  }
  return out;
}

function headingGoal(h: HeadingLine, horizon: GoalHorizon, kind: "priority" | "personal", path: string): RawGoal {
  const problems: Problem[] = [];
  const fields = parseFields(h.title);
  let circle: string | null = null;
  let status: GoalStatus = "open";
  let due: string | null = null;
  for (const f of fields) {
    if (f.key === "circle") circle = f.value || null;
    else if (f.key === "status") {
      const s = f.value.trim().toLowerCase();
      if ((GOAL_STATUSES as readonly string[]).includes(s)) status = s as GoalStatus;
      else problems.push(planProblem("warning", "bad-goal-status", path, h.i + 1, `field status: unknown goal status \`${f.value}\`; allowed: achieved, dropped`, "status"));
    } else if (f.key === "due") {
      if (isDate(f.value)) due = f.value;
      else problems.push(planProblem("warning", "bad-field", path, h.i + 1, `field due: expected a date YYYY-MM-DD, got ${JSON.stringify(f.value)}`, "due"));
    }
  }
  const title = headingTitle(h.title);
  return { horizon, kind, key: leadingKey(title), title, heading: h.title, line: h.i + 1, circle, status, due, completion: null, problems, strategies: [] };
}

function labelled(lines: readonly ScannedLine[], start: number, end: number, label: string): string | null {
  const re = LABEL_LINE_RE(label);
  for (let k = start; k < end; k++) {
    const l = lines[k]!;
    if (l.kind !== "other" && l.kind !== "label") continue;
    const m = re.exec(l.raw);
    if (m) return m[1]!.trim() || null;
  }
  return null;
}

/** Index of the first `###`-or-deeper heading under `start`, i.e. the end of a section's own lines. */
function ownEnd(lines: readonly ScannedLine[], start: number, end: number, level: number): number {
  for (let k = start; k < end; k++) {
    const l = lines[k]!;
    if (l.kind === "heading" && l.level > level) return k;
  }
  return end;
}

/** Sections whose heading has exactly `level` and lies in [start, end). */
function subHeadings(lines: readonly ScannedLine[], start: number, end: number, level: number): { h: HeadingLine; start: number; end: number }[] {
  const out: { h: HeadingLine; start: number; end: number }[] = [];
  for (let k = start; k < end; k++) {
    const l = lines[k]!;
    if (l.kind !== "heading" || l.level !== level) continue;
    let e = end;
    for (let j = k + 1; j < end; j++) {
      const n = lines[j]!;
      if (n.kind === "heading" && n.level <= level) {
        e = j;
        break;
      }
    }
    out.push({ h: l, start: k + 1, end: e });
  }
  return out;
}

/** Parses a year note's body. `year` is its calendar year. */
export function parseYearNote(path: string, text: string, year: number): RawYear {
  const lines = scanNote(text);
  const problems: Problem[] = [];
  const goals: RawGoal[] = [];
  let statement: string | null = null;

  const gps = findSection(lines, GPS_HEADING);
  if (gps !== null) {
    statement = labelled(lines, gps.start, ownEnd(lines, gps.start, gps.end, gps.level), "Goal");
    const prios = subHeadings(lines, gps.start, gps.end, gps.level + 1);
    for (const s of prios) {
      const g = headingGoal(s.h, "year", "priority", path);
      g.strategies = checks(lines, s.start, s.end, path, problems);
      goals.push(g);
    }
    if (prios.length > MAX_PRIORITIES)
      problems.push(
        planProblem("warning", "too-many-priorities", path, gps.heading + 1, `the GPS has ${prios.length} priorities, more than ${MAX_PRIORITIES}: ${prios.map((p) => headingTitle(p.h.title)).join(", ")}`),
      );
  }
  const personal = findSection(lines, PERSONAL_HEADING);
  if (personal !== null)
    for (const s of subHeadings(lines, personal.start, personal.end, personal.level + 1)) {
      const g = headingGoal(s.h, "year", "personal", path);
      g.strategies = checks(lines, s.start, s.end, path, problems);
      goals.push(g);
    }
  for (const g of goals) {
    if (g.strategies.length > MAX_STRATEGIES)
      problems.push(planProblem("warning", "too-many-strategies", path, g.line, `${g.title} has ${g.strategies.length} strategies, more than ${MAX_STRATEGIES}`));
    for (const s of g.strategies)
      if (s.due === null && (s.status === "todo" || s.status === "started"))
        problems.push(planProblem("warning", "strategy-without-date", path, s.line, `strategy \`${s.text}\` of ${g.title} has no due date`));
  }

  const quarters: RawQuarter[] = [];
  const seenQ = new Map<number, number>();
  for (const l of lines) {
    if (l.kind !== "heading" || l.level !== 2) continue;
    const q = quarterOfHeading(l.title);
    if (q === null) continue;
    let end = lines.length;
    for (let j = l.i + 1; j < lines.length; j++) {
      const n = lines[j]!;
      if (n.kind === "heading" && n.level <= 2) {
        end = j;
        break;
      }
    }
    if (seenQ.has(q)) {
      problems.push(planProblem("error", "two-quarter-sections", path, l.i + 1, `Q${q} has two sections, at lines ${seenQ.get(q)} and ${l.i + 1}`));
      continue;
    }
    seenQ.set(q, l.i + 1);
    const own = ownEnd(lines, l.i + 1, end, 2);
    const quarter: RawQuarter = {
      quarter: q,
      line: l.i + 1,
      heading: l.title,
      focus: labelled(lines, l.i + 1, own, "Focus"),
      hasMethod: hasMethodLine(lines, l.i + 1, own),
      commitments: [],
      months: [],
    };
    // Commitments: checkbox lines of the quarter outside its month sections.
    const subs = subHeadings(lines, l.i + 1, end, 3);
    const inSub = (k: number): boolean => subs.some((s) => k >= s.start - 1 && k < s.end);
    for (const t of walkSection(lines, { start: l.i + 1, end })) {
      if (t.parent !== null || t.line.box.text === "" || inSub(t.line.i)) continue;
      // A checkbox under a ### heading that is not a month belongs to that heading, not the quarter.
      if (t.labels.some((x) => x.kind === "heading" && x.level > 2)) continue;
      quarter.commitments.push(readCheck(t.line, path, problems));
    }
    const seenM = new Set<number>();
    for (const s of subs) {
      const m = monthOfHeading(s.h.title);
      if (m === null) continue;
      if (quarterOfMonth(m) !== q) {
        problems.push(planProblem("error", "month-in-wrong-quarter", path, s.h.i + 1, `\`### ${s.h.title}\` stands under \`## ${l.title}\`, but ${MONTH_NAMES[m - 1]} is in Q${quarterOfMonth(m)}`));
        continue;
      }
      if (seenM.has(m)) {
        problems.push(planProblem("error", "two-month-sections", path, s.h.i + 1, `${MONTH_NAMES[m - 1]} has two sections in ${year}`));
        continue;
      }
      seenM.add(m);
      const mOwn = ownEnd(lines, s.start, s.end, 3);
      quarter.months.push({
        month: m,
        line: s.h.i + 1,
        heading: s.h.title,
        focus: labelled(lines, s.start, mOwn, "Focus"),
        hasMethod: hasMethodLine(lines, s.start, mOwn),
        rocks: checks(lines, s.start, s.end, path, problems),
      });
    }
    quarters.push(quarter);
  }
  // A month heading outside every quarter section.
  for (const l of lines) {
    if (l.kind !== "heading" || l.level !== 3 || monthOfHeading(l.title) === null) continue;
    let parent: HeadingLine | null = null;
    for (let j = l.i - 1; j >= 0; j--) {
      const n = lines[j]!;
      if (n.kind === "heading" && n.level < 3) {
        parent = n;
        break;
      }
    }
    if (parent === null || (parent.level === 2 && quarterOfHeading(parent.title) === null && normName(parent.title) !== normName(GPS_HEADING) && normName(parent.title) !== normName(PERSONAL_HEADING)))
      problems.push(planProblem("warning", "month-outside-quarter", path, l.i + 1, `\`### ${l.title}\` stands under no quarter section (\`## Q1\` to \`## Q4\`); it is not read as a month`));
  }
  quarters.sort((a, b) => a.quarter - b.quarter);
  for (const q of quarters) q.months.sort((a, b) => a.month - b.month);
  return { statement, hasMethod: hasMethodLine(lines, 0), goals, quarters, problems };
}

/** Parses the vision's body: the someday and five-year goals. */
export function parseVision(path: string, text: string): { goals: RawGoal[]; hasMethod: boolean; problems: Problem[] } {
  const lines = scanNote(text);
  const problems: Problem[] = [];
  const goals: RawGoal[] = [];
  for (const [heading, horizon] of [
    [SOMEDAY_HEADING, "someday"],
    [FIVE_YEARS_HEADING, "five-year"],
  ] as const) {
    const s = findSection(lines, heading);
    if (s === null) continue;
    for (const c of checks(lines, s.start, s.end, path, problems)) {
      const status: GoalStatus = c.status === "done" ? "achieved" : c.status === "dropped" ? "dropped" : "open";
      goals.push({
        horizon,
        kind: null,
        key: null,
        title: cleanTaskText(c.text),
        heading: null,
        line: c.line,
        circle: c.circle,
        status,
        due: c.due,
        completion: c.completion,
        problems: [],
        strategies: [],
      });
    }
  }
  return { goals, hasMethod: hasMethodLine(lines, 0), problems };
}
