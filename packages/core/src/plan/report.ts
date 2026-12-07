// The Sunday report (docs/plan.md "The Sunday report"): the facts of one week, and the section the agent
// writes into that week's note. Pure.

import { addDays, isDate, isoWeek, weekRange } from "../time.ts";
import type { BlindSpot } from "./blind.ts";
import { noteTaskLines } from "./build.ts";
import { planLineSync } from "./delegation.ts";
import { spliceLines, type Edit } from "./edit.ts";
import { findSection, normName, scanNote, splitLines } from "./lines.ts";
import { isOpen, type Plan, type TaskStatus } from "./model.ts";
import { daysBetween } from "./weeks.ts";

/** The week a report is for: the one of the latest Sunday on or before `date`. */
export function reportWeek(date: string): string {
  const back = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return isoWeek(addDays(date, -back));
}

export const REVIEW_HEADING_RE = /review/i;
export const MAX_REPORT_LINES = 6;

export type ReviewAnswer = { question: string; answer: string };

export type WeekFacts = {
  week: string;
  path: string;
  start: string;
  end: string;
  tasks: { done: number; open: number; carried: number; dropped: number; total: number };
  focus: { text: string | null; done: boolean | null };
  scheduledPassed: { text: string; scheduled: string; days: number }[];
  carriedLong: { text: string; days: number }[];
  blindSpots: BlindSpot[];
  delegatedAttention: BlindSpot[];
  conflicts: { key: string; source: string; at: string }[];
  refusedWrites: { key: string; source: string; reason: string | null; at: string }[];
  delegatedTicked: { key: string; text: string; assignee: string | null; state: string }[];
  review: { done: boolean; answers: ReviewAnswer[] };
  report: string | null;
};

/** The answers under the review section: each bold question with the text written under it. */
export function reviewAnswers(text: string): ReviewAnswer[] {
  const lines = scanNote(text);
  const head = lines.find((l) => l.kind === "heading" && REVIEW_HEADING_RE.test(l.title));
  if (head === undefined || head.kind !== "heading") return [];
  const sec = findSection(lines, head.title)!;
  const out: ReviewAnswer[] = [];
  let cur: ReviewAnswer | null = null;
  for (let k = sec.start; k < sec.end; k++) {
    const l = lines[k]!;
    if (l.kind === "label" || (l.kind === "heading" && l.level > sec.level)) {
      cur = { question: l.title.replace(/^\*\*|\*\*$/g, ""), answer: "" };
      out.push(cur);
      continue;
    }
    if (cur === null || l.kind === "checkbox") continue;
    const t = l.raw.replace(/^\s*(?:[-*+]|\d+[.)])\s?/, "").trim();
    if (t !== "") cur.answer = cur.answer === "" ? t : `${cur.answer} ${t}`;
  }
  return out;
}

/** The section `## Accountability · Www` of a note, or null. */
export function reportHeading(week: string): string {
  return `Accountability · ${week.slice(5)}`;
}

/** The Focus line of a weekly note: the first line of its Focus section, done when it is a checked box or a done task of the week. */
export function weekFocus(text: string, path: string, tasksHeading = "Active Projects"): WeekFacts["focus"] {
  const lines = noteTaskLines(path, text, "week", tasksHeading);
  const scanned = scanNote(text);
  const fs = findSection(scanned, "Focus");
  if (fs === null) return { text: null, done: null };
  for (let k = fs.start; k < fs.end; k++) {
    const l = scanned[k]!;
    if (l.kind === "blank" || /^Method:/.test(l.raw.trim())) continue;
    if (l.kind === "checkbox") {
      if (l.box.text === "") continue;
      return { text: l.box.text, done: l.box.box === "x" || l.box.box === "X" };
    }
    const t = l.raw.replace(/^\s*(?:[-*+]\s+)?/, "").replace(/→.*$/, "").trim();
    const hit = lines.find((x) => normName(x.text) === normName(t));
    return { text: t, done: hit === undefined ? null : hit.status === "done" };
  }
  return { text: null, done: null };
}

/**
 * The facts of one week for the report: tasks done and open, the Focus line, scheduled days that
 * passed, tasks carried four weeks or more, the blind spots, delegated attention items, conflicts
 * and refused writes of that week, delegated lines ticked while their ticket is open, and the
 * answers in the review section.
 */
export function weekFacts(plan: Plan, week: string, path: string, text: string): WeekFacts {
  const r = weekRange(week);
  const heading = plan.root?.tasksHeading ?? "Active Projects";
  const lines = noteTaskLines(path, text, "week", heading);
  const count = (s: TaskStatus) => lines.filter((l) => l.status === s).length;
  const tasks = { done: count("done"), open: count("todo") + count("started"), carried: count("carried"), dropped: count("dropped"), total: 0 };
  tasks.total = tasks.done + tasks.open + tasks.carried;
  const focus = weekFocus(text, path, heading);
  const end = r.end < plan.today ? r.end : plan.today;
  const scheduledPassed: WeekFacts["scheduledPassed"] = [];
  const carriedLong: WeekFacts["carriedLong"] = [];
  const planTasks = new Map(plan.tasks.filter((t) => t.path === path).map((t) => [t.handle, t]));
  for (const l of lines) {
    if (!isOpen(l.status) && l.status !== "carried") continue;
    const fields = /\[scheduled::\s*(\d{4}-\d{2}-\d{2})\]/.exec(l.raw);
    if (fields && isDate(fields[1]) && fields[1]! < end && l.status !== "carried")
      scheduledPassed.push({ text: l.text, scheduled: fields[1]!, days: daysBetween(fields[1]!, end) });
    const created = /\[created::\s*(\d{4}-\d{2}-\d{2})\]/.exec(l.raw)?.[1];
    const from = created ?? planTasks.get(l.handle)?.ageFrom ?? null;
    if (from !== null && daysBetween(from, end) >= 28) carriedLong.push({ text: l.text, days: daysBetween(from, end) });
  }
  const inWeek = (at: string) => at.slice(0, 10) >= r.start && at.slice(0, 10) <= addDays(r.end, 1);
  const conflicts = plan.tracker.syncs.filter((s) => s.conflict && inWeek(s.recorded_at)).map((s) => ({ key: s.key, source: s.source, at: s.recorded_at }));
  const refusedWrites = plan.tracker.writes.filter((w) => !w.ok && inWeek(w.recorded_at)).map((w) => ({ key: w.key, source: w.source, reason: w.reason ?? null, at: w.recorded_at }));
  const delegatedTicked = planLineSync(plan)
    .filter((a) => a.kind === "delegated-ticked")
    .map((a) => ({ key: a.ticket.key, text: a.task.text, assignee: a.ticket.assignee?.name ?? null, state: a.ticket.state }));
  const answers = reviewAnswers(text);
  const existing = findSection(scanNote(text), reportHeading(week));
  return {
    week,
    path,
    start: r.start,
    end: r.end,
    tasks,
    focus,
    scheduledPassed,
    carriedLong: carriedLong.sort((a, b) => b.days - a.days),
    blindSpots: plan.blindSpots.filter((b) => b.kind !== "ticket-attention"),
    delegatedAttention: plan.blindSpots.filter((b) => b.kind === "ticket-attention"),
    conflicts,
    refusedWrites,
    delegatedTicked,
    review: { done: answers.some((a) => a.answer !== ""), answers },
    report: existing === null ? null : splitLines(text).slice(existing.start, existing.end).map((l) => l.raw).join("\n").trim(),
  };
}

/**
 * The report section added to (or, with `replace`, replacing in) a week's note. Refuses more than
 * six non-empty lines, and a second report for a week unless `replace` is given.
 */
export function writeReport(text: string, week: string, report: string, replace: boolean): { ok: true; edit: Edit } | { ok: false; code: string; message: string } {
  const body = report.replace(/\r\n/g, "\n").split("\n").map((l) => l.replace(/\s+$/, "")).filter((l, k, all) => !(l === "" && (k === 0 || k === all.length - 1)));
  const nonEmpty = body.filter((l) => l.trim() !== "");
  if (nonEmpty.length === 0) return { ok: false, code: "empty-report", message: "the report is empty" };
  if (nonEmpty.length > MAX_REPORT_LINES) return { ok: false, code: "report-too-long", message: `the report has ${nonEmpty.length} lines; at most ${MAX_REPORT_LINES} are written. Nothing written` };
  const lines = scanNote(text);
  const heading = reportHeading(week);
  const existing = findSection(lines, heading);
  if (existing !== null) {
    if (!replace) return { ok: false, code: "report-exists", message: `${week} already holds its report (## ${heading}); nothing written` };
    let end = existing.end;
    while (end > existing.start && lines[end - 1]!.kind === "blank") end--;
    return { ok: true, edit: spliceLines(text, existing.start, end - existing.start, body) };
  }
  let at = lines.length;
  while (at > 0 && lines[at - 1]!.kind === "blank") at--;
  return { ok: true, edit: spliceLines(text, at, 0, ["", `## ${heading}`, ...body]) };
}
