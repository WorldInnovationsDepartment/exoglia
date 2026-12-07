// buildPlan: from note texts and tracker log files to the plan model (the vision, years, quarters,
// months, goals, strategies, commitments, projects, milestones, inboxes, tasks, tickets, blind spots
// and problems). Pure: the hosts find the files, core reads them the same way everywhere.

import { isDate, isoWeek } from "../time.ts";
import type { Problem } from "../types.ts";
import { computeBlindSpots } from "./blind.ts";
import { focusProblems, milestoneProblems } from "./check.ts";
import { HandleCounter } from "./handle.ts";
import { type CheckboxLine, findSection, moveTags, normName, scanNote, type ScannedLine, type Section, walkSection } from "./lines.ts";
import {
  BOX_STATUS,
  type Circle,
  type Commitment,
  type Goal,
  type Inbox,
  isOpen,
  type Milestone,
  type Month,
  type Plan,
  type PlanNow,
  type Project,
  type Quarter,
  type Strategy,
  type Task,
  type TaskPlace,
  type TaskStatus,
  type TicketRef,
  type YearPlan,
} from "./model.ts";
import { NameIndex, labelText, type Named, type Resolution } from "./refs.ts";
import {
  DEFAULT_STALLED_DAYS,
  DEFAULT_TASKS_HEADING,
  parseOwner,
  parsePlanNote,
  parseWikilink,
  planProblem,
  type ProjectRecord,
  type RootRecord,
  type TrackersRecord,
  type YearRecord,
} from "./records.ts";
import { compareKeys, linkRank, parseTrackerLink, reduceTracker, type Ticket } from "./tracker.ts";
import { daysBetween, sortWeekNotes, type WeekNote, weekNote, weekState } from "./weeks.ts";
import {
  hasMethodLine,
  headingKey,
  leadingKey,
  METHOD_NOTES,
  monthSpan,
  parseVision,
  parseYearNote,
  quarterOfMonth,
  quarterRange,
  type RawCheck,
} from "./year.ts";

export type NoteText = { path: string; text: string };

export type PlanInput = {
  /** Notes that may carry a `plan` property; notes without one are ignored. */
  notes: readonly NoteText[];
  /** Every note of the weekly notes folder. */
  weeks: readonly NoteText[];
  /** Inbox notes that exist: the paths `inboxPaths` names. Missing ones are empty inboxes. */
  inboxes?: readonly NoteText[];
  /** Tracker log files (`Plan/tracker/YYYY-MM/<writer>.jsonl`). */
  trackerLog?: readonly NoteText[];
  /** Today's local date, `YYYY-MM-DD`. */
  today: string;
  /** Now as an instant, for the age of tracker data; defaults to the end of `today` in UTC. */
  now?: string;
};

export const ROADMAP_HEADING = "Roadmap";
export const INBOX_LABEL = "Inbox";
export const INBOX_FILE = "INBOX.md";
/** The inbox for tasks without a project. */
export const PLAN_INBOX = "Plan/INBOX.md";

const byPath = <T extends { path: string }>(a: T, b: T): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Normalised text of a task, for finding the same task in other notes. */
export function taskKey(text: string): string {
  return normName(text);
}

function dirOf(path: string): string {
  const k = path.lastIndexOf("/");
  return k < 0 ? "" : path.slice(0, k);
}

/** The inbox of a project note by default: `INBOX.md` beside it. */
export function defaultInbox(projectPath: string): string {
  const d = dirOf(projectPath);
  return d === "" ? INBOX_FILE : `${d}/${INBOX_FILE}`;
}

/**
 * The inbox notes a host should read for `buildPlan`: `Plan/INBOX.md` and the inbox of every project
 * among `notes`. Hosts read those that exist and pass them as `inboxes`.
 */
export function inboxPaths(notes: readonly NoteText[]): string[] {
  const out = new Set<string>([PLAN_INBOX]);
  for (const n of notes) {
    const r = parsePlanNote(n.path, n.text);
    if (r?.kind === "project") out.add(r.inbox ?? defaultInbox(r.path));
  }
  return [...out].sort();
}

type Fields = {
  created: string | null;
  due: string | null;
  scheduled: string | null;
  completion: string | null;
  cancelled: string | null;
  owner: string | null;
  ticket: string | null;
};

const DATE_FIELDS = new Set(["created", "due", "scheduled", "completion", "cancelled"]);

function readFields(line: CheckboxLine, path: string, problems: Problem[] | null): Fields {
  const out: Fields = { created: null, due: null, scheduled: null, completion: null, cancelled: null, owner: null, ticket: null };
  for (const f of line.box.fields) {
    if (f.key === "owner" || f.key === "ticket") {
      out[f.key] = f.value === "" ? null : f.value;
      continue;
    }
    if (!DATE_FIELDS.has(f.key)) continue;
    if (isDate(f.value)) out[f.key as "created"] = f.value;
    else problems?.push(planProblem("warning", "bad-field", path, line.i + 1, `field ${f.key}: expected a date YYYY-MM-DD, got ${JSON.stringify(f.value)}`, f.key));
  }
  return out;
}

function statusOf(line: CheckboxLine, path: string, problems: Problem[] | null): TaskStatus {
  const s = BOX_STATUS[line.box.box];
  if (s !== undefined) return s;
  problems?.push(planProblem("warning", "unknown-task-status", path, line.i + 1, `unknown task status \`[${line.box.box}]\`; read as to do`));
  return "todo";
}

export const TICKET_FIELD_RE = /^(?:([a-z0-9][a-z0-9-]{0,31}):)?([A-Za-z][A-Za-z0-9_]*-\d+)$/;

/** The lines a weekly note keeps its tasks in: its task section, or the whole note when it has none. */
export function weekTaskLines(lines: readonly ScannedLine[], heading: string): { section: Section | null; lines: CheckboxLine[] } {
  const section = findSection(lines, heading);
  const from = section?.start ?? 0;
  const to = section?.end ?? lines.length;
  const out: CheckboxLine[] = [];
  for (let k = from; k < to; k++) {
    const l = lines[k]!;
    if (l.kind === "checkbox" && l.box.text !== "") out.push(l);
  }
  return { section, lines: out };
}

/** The region of an inbox note that holds tasks: everything after its front matter. */
export function inboxRegion(lines: readonly ScannedLine[]): { start: number; end: number } {
  let start = 0;
  while (start < lines.length && lines[start]!.kind === "frontmatter") start++;
  return { start, end: lines.length };
}

/** A task's text without move tags, which are instructions to the sweep, not part of the task. */
export function withoutTagWords(text: string): string {
  return text.replace(/(^|\s)#(?:inbox|i|week|w|day|d)(?=\s|$)/g, "$1").replace(/\s+/gu, " ").trim();
}

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

export function buildPlan(input: PlanInput): Plan {
  const { today } = input;
  const problems: Problem[] = [];
  const ignored: string[] = [];

  // --- records ------------------------------------------------------------------------------------
  const roots: RootRecord[] = [];
  const yearRecs: YearRecord[] = [];
  const projectRecs: ProjectRecord[] = [];
  const trackerRecs: TrackersRecord[] = [];
  const texts = new Map<string, string>();
  for (const n of [...input.notes].sort(byPath)) {
    const r = parsePlanNote(n.path, n.text);
    if (r === null) continue;
    switch (r.kind) {
      case "invalid":
        problems.push(...r.problems);
        break;
      case "none":
        ignored.push(r.path);
        break;
      case "root":
        roots.push(r);
        texts.set(r.path, n.text);
        break;
      case "year":
        yearRecs.push(r);
        texts.set(r.path, n.text);
        break;
      case "project":
        projectRecs.push(r);
        texts.set(r.path, n.text);
        break;
      case "trackers":
        trackerRecs.push(r);
        texts.set(r.path, n.text);
        break;
    }
  }

  if (roots.length === 0)
    problems.push(
      planProblem("error", "no-root", undefined, undefined, "no note declares the vision (`plan: root`); create Plan/Vision.md or adopt a note with `exo plan adopt <note> --as root`"),
    );
  if (roots.length > 1)
    problems.push(
      planProblem("error", "two-roots", undefined, undefined, `${roots.length} notes declare the vision (\`plan: root\`), only one may: ${roots.map((r) => r.path).join(", ")}`),
    );
  const root = roots[0] ?? null;
  if (root !== null) problems.push(...root.problems);
  const tasksHeading = root?.tasksHeading ?? DEFAULT_TASKS_HEADING;

  if (trackerRecs.length > 1)
    problems.push(
      planProblem("error", "two-tracker-notes", undefined, undefined, `${trackerRecs.length} notes declare tracker sources, only one may: ${trackerRecs.map((r) => r.path).join(", ")}`),
    );
  const trackers = trackerRecs[0] ?? null;
  for (const t of trackerRecs) problems.push(...t.problems);
  const sources = trackers?.sources ?? [];

  const circles: Circle[] = (root?.circles ?? []).map((name, position) => ({ name, position }));
  const circleByNorm = new Map(circles.map((c) => [normName(c.name), c.name]));
  const declared = circles.map((c) => c.name).join(", ") || "none (the vision is missing)";
  const checkCircle = (written: string | null, path: string, line: number | undefined, own: Problem[], what: string): string | null => {
    if (written === null) return null;
    const c = circleByNorm.get(normName(written.replace(/^\[\[|\]\]$/g, ""))) ?? null;
    if (c === null) own.push(planProblem("error", "unknown-circle", path, line, `${what}: unknown circle \`${written}\`; declared: ${declared}`, "circle"));
    return c;
  };

  // --- method lines -------------------------------------------------------------------------------
  const methodProblem = (path: string, level: keyof typeof METHOD_NOTES, where?: string, line?: number): Problem =>
    planProblem("warning", "missing-method-line", path, line, `${where ?? "the note"} does not start with its method line \`Method: [[${METHOD_NOTES[level]}]]\``);

  // --- the vision ---------------------------------------------------------------------------------
  const goals: Goal[] = [];
  let rootHasMethod = false;
  if (root !== null) {
    const v = parseVision(root.path, texts.get(root.path) ?? "");
    rootHasMethod = v.hasMethod;
    if (!v.hasMethod) problems.push(methodProblem(root.path, "root"));
    problems.push(...v.problems);
    for (const g of v.goals) {
      const own: Problem[] = [];
      const circle = checkCircle(g.circle, root.path, g.line, own, "field circle");
      goals.push({
        id: `${root.path}:${g.line}`,
        horizon: g.horizon,
        kind: null,
        key: null,
        title: g.title,
        heading: null,
        aliases: [],
        path: root.path,
        line: g.line,
        year: null,
        circle,
        status: g.status,
        due: g.due,
        completion: g.completion,
        problems: own,
      });
    }
  }
  for (const t of trackerRecs) if (!hasMethodLine(scanNote(texts.get(t.path) ?? ""), 0)) problems.push(methodProblem(t.path, "trackers"));

  // --- year notes ---------------------------------------------------------------------------------
  const years: YearPlan[] = [];
  const strategies: Strategy[] = [];
  const quarters: Quarter[] = [];
  const months: Month[] = [];
  const rawChecks: { c: RawCheck; kind: "commitment" | "rock"; period: string; path: string }[] = [];
  const byYear = new Map<number, YearRecord[]>();
  for (const y of yearRecs) {
    problems.push(...y.problems);
    if (y.year === null) continue;
    const list = byYear.get(y.year);
    if (list === undefined) byYear.set(y.year, [y]);
    else list.push(y);
  }
  for (const [year, list] of byYear)
    if (list.length > 1)
      problems.push(planProblem("error", "two-year-notes", undefined, undefined, `${list.length} notes declare the year ${year}, only one may: ${list.map((y) => y.path).join(", ")}`));
  for (const y of yearRecs) {
    if (y.year === null || byYear.get(y.year)![0] !== y) continue;
    const raw = parseYearNote(y.path, texts.get(y.path) ?? "", y.year);
    problems.push(...raw.problems);
    if (!raw.hasMethod) problems.push(methodProblem(y.path, "year"));
    years.push({ year: y.year, path: y.path, title: y.title, statement: raw.statement, hasMethod: raw.hasMethod, problems: [] });
    const keys = new Map<string, string>();
    for (const g of raw.goals) {
      const own = [...g.problems];
      const circle = checkCircle(g.circle, y.path, g.line, own, "field circle");
      if (g.circle === null) own.push(planProblem("warning", "goal-without-circle", y.path, g.line, `${g.title} names no circle; add [circle:: …] to its heading`, "circle"));
      if (g.key !== null) {
        const prev = keys.get(g.key);
        if (prev !== undefined) own.push(planProblem("error", "shared-key", y.path, g.line, `${g.title} and ${prev} share the key ${g.key}`));
        else keys.set(g.key, g.title);
      }
      const id = `${y.path}#${g.title}`;
      goals.push({
        id,
        horizon: "year",
        kind: g.kind,
        key: g.key,
        title: g.title,
        heading: g.heading,
        aliases: g.key !== null ? [g.key] : [],
        path: y.path,
        line: g.line,
        year: y.year,
        circle,
        status: g.status,
        due: g.due,
        completion: g.completion,
        problems: own,
      });
      for (const s of g.strategies) strategies.push({ goalId: id, goal: g.title, path: y.path, line: s.line, raw: s.raw, text: s.text, status: s.status, due: s.due, completion: s.completion });
    }
    for (const q of raw.quarters) {
      const id = `${y.year}-Q${q.quarter}`;
      const r = quarterRange(y.year, q.quarter);
      quarters.push({ id, year: y.year, quarter: q.quarter, start: r.start, end: r.end, path: y.path, line: q.line, heading: q.heading, focus: q.focus, hasMethod: q.hasMethod });
      if (!q.hasMethod) problems.push(methodProblem(y.path, "quarter", `the section \`${q.heading}\``, q.line));
      for (const c of q.commitments) rawChecks.push({ c, kind: "commitment", period: id, path: y.path });
      for (const m of q.months) {
        const mid = `${y.year}-${String(m.month).padStart(2, "0")}`;
        const mr = monthSpan(y.year, m.month);
        months.push({ id: mid, year: y.year, month: m.month, quarter: id, start: mr.start, end: mr.end, path: y.path, line: m.line, heading: m.heading, focus: m.focus, hasMethod: m.hasMethod });
        if (!m.hasMethod) problems.push(methodProblem(y.path, "month", `the section \`${m.heading}\``, m.line));
        for (const c of m.rocks) rawChecks.push({ c, kind: "rock", period: mid, path: y.path });
      }
    }
  }
  years.sort((a, b) => a.year - b.year);
  const yearIndex = new NameIndex(years.map((y) => ({ path: y.path, title: y.title, aliases: [String(y.year)] })));

  // --- goal references ----------------------------------------------------------------------------
  const yearGoals = goals.filter((g) => g.horizon === "year");
  const thisYear = yearOf(today);
  /** Resolves a reference to a year goal: a heading link, a leading key or a title. */
  const resolveGoal = (ref: string, fromPath: string | null): Resolution<Goal> => {
    const pick = (list: Goal[]): Resolution<Goal> => {
      if (list.length === 1) return { ok: true, item: list[0]! };
      if (list.length === 0) return { ok: false, reason: "none", candidates: [] };
      return { ok: false, reason: "ambiguous", candidates: list };
    };
    const w = parseWikilink(ref);
    if (w !== null) {
      if (w.heading === null) return { ok: false, reason: "none", candidates: [] };
      let yearPath: string | null = null;
      if (w.target === "") yearPath = fromPath;
      else {
        const y = yearIndex.resolve(`[[${w.target}]]`);
        if (y.ok) yearPath = y.item.path;
      }
      if (yearPath === null) return { ok: false, reason: "none", candidates: [] };
      const hk = headingKey(w.heading);
      const inNote = yearGoals.filter((g) => g.path === yearPath);
      const exact = inNote.filter((g) => headingKey(g.heading ?? g.title) === hk || headingKey(g.title) === hk);
      if (exact.length > 0) return pick(exact);
      return pick(inNote.filter((g) => g.key !== null && normName(g.key) === normName(w.heading!)));
    }
    const want = normName(ref);
    const matches = yearGoals.filter(
      (g) => (g.key !== null && normName(g.key) === want) || normName(g.title) === want || normName(g.title.replace(/^[A-Z]{1,3}\d{1,2}[\s:.—–-]*/, "")) === want,
    );
    if (matches.length <= 1) return pick(matches);
    const local = fromPath !== null ? matches.filter((g) => g.path === fromPath) : [];
    if (local.length > 0) return pick(local);
    const current = matches.filter((g) => g.year === thisYear);
    if (current.length > 0) return pick(current);
    return pick(matches);
  };

  // --- commitments and rocks ----------------------------------------------------------------------
  const commitments: Commitment[] = rawChecks.map(({ c, kind, period, path }) => {
    const own: Problem[] = [];
    let served: Goal | null = null;
    const explicit: string[] = [];
    if (c.serves !== null) explicit.push(c.serves);
    for (const l of c.links) if (parseWikilink(l)?.heading) explicit.push(l);
    for (const ref of explicit) {
      const r = resolveGoal(ref, path);
      if (r.ok) {
        served = r.item;
        break;
      }
    }
    if (served === null && explicit.length > 0)
      own.push(planProblem("warning", "unresolved-ref", path, c.line, `${kind} \`${c.text}\`: ${explicit.map((e) => `\`${e}\``).join(", ")} names no year goal`, "serves"));
    if (served === null && explicit.length === 0) {
      const key = leadingKey(c.text);
      if (key !== null) {
        const local = yearGoals.filter((g) => g.path === path && g.key === key);
        if (local.length === 1) served = local[0]!;
      }
    }
    const circle = c.circle !== null ? checkCircle(c.circle, path, c.line, own, "field circle") : (served?.circle ?? null);
    return { kind, period, path, line: c.line, raw: c.raw, text: c.text, status: c.status, servesId: served?.id ?? null, serves: served?.title ?? null, circle, problems: own };
  });

  // --- projects -----------------------------------------------------------------------------------
  const projectIndex = new NameIndex(projectRecs);
  for (const c of projectIndex.conflicts())
    problems.push(
      planProblem("error", "shared-name", undefined, undefined, `projects ${c.items.map((p) => `${p.title} (${p.path})`).join(" and ")} share the name \`${c.name}\``),
    );
  const projects: Project[] = projectRecs.map((r) => {
    const own: Problem[] = [...r.problems];
    let served: Goal | null = null;
    if (r.serves !== null) {
      const res = resolveGoal(r.serves, null);
      if (res.ok) served = res.item;
      else own.push(refProblem(r.path, r.lines.serves, "serves", r.serves, res));
    }
    const goalCircle = served?.circle ?? null;
    let circle: string | null = goalCircle;
    if (r.circle !== null) {
      const named = checkCircle(r.circle, r.path, r.lines.circle, own, "property circle");
      if (named !== null && goalCircle !== null && named !== goalCircle)
        own.push(planProblem("error", "circle-mismatch", r.path, r.lines.circle, `property circle: \`${named}\` disagrees with the circle of ${served!.title}, \`${goalCircle}\``, "circle"));
      if (circle === null) circle = named;
    }
    if (circle === null && r.circle === null && (r.serves === null || served !== null))
      own.push(planProblem("error", "no-circle", r.path, undefined, "the project belongs to no circle: name a circle or a year goal that has one", "circle"));
    for (const link of r.tracker)
      if (parseTrackerLink(link, sources).kind === "unknown")
        own.push(planProblem("warning", "undeclared-tracker", r.path, r.lines.tracker, `property tracker: ${link} belongs to no declared tracker source`, "tracker"));
    const hasMethod = hasMethodLine(scanNote(texts.get(r.path) ?? ""), 0);
    if (!hasMethod) own.push(methodProblem(r.path, "project"));
    return {
      path: r.path,
      title: r.title,
      aliases: r.aliases,
      status: r.status,
      circle,
      serves: served?.title ?? null,
      servesId: served?.id ?? null,
      owner: r.owner,
      delegated: r.owner !== null,
      due: r.due,
      outcome: r.outcome,
      tracker: r.tracker,
      inbox: r.inbox ?? defaultInbox(r.path),
      reviewed: r.reviewed,
      hasMethod,
      nextMilestone: null,
      openTasks: 0,
      inboxTasks: 0,
      problems: own,
    };
  });
  const projectByPath = new Map(projects.map((p) => [p.path, p]));

  // Inboxes: one per project, and Plan/INBOX.md. Two projects may not share one.
  const inboxTexts = new Map((input.inboxes ?? []).map((n) => [n.path, n.text]));
  const inboxes: Inbox[] = [];
  const inboxOwners = new Map<string, Project[]>();
  for (const p of projects) {
    const list = inboxOwners.get(normName(p.inbox));
    if (list === undefined) inboxOwners.set(normName(p.inbox), [p]);
    else list.push(p);
  }
  for (const [, list] of inboxOwners)
    if (list.length > 1)
      problems.push(
        planProblem(
          "error",
          "shared-inbox",
          undefined,
          undefined,
          `projects ${list.map((p) => `${p.title} (${p.path})`).join(" and ")} share the inbox ${list[0]!.inbox}; give each its own with the property inbox`,
        ),
      );
  const inboxHasMethod = (path: string): boolean => {
    const t = inboxTexts.get(path);
    return t !== undefined && hasMethodLine(scanNote(t), 0);
  };
  inboxes.push({ path: PLAN_INBOX, project: null, projectPath: null, exists: inboxTexts.has(PLAN_INBOX), hasMethod: inboxHasMethod(PLAN_INBOX) });
  for (const p of projects) {
    if ((inboxOwners.get(normName(p.inbox))?.length ?? 0) > 1) continue;
    inboxes.push({ path: p.inbox, project: p.title, projectPath: p.path, exists: inboxTexts.has(p.inbox), hasMethod: inboxHasMethod(p.inbox) });
  }

  // --- weekly notes --------------------------------------------------------------------------------
  type Scanned = { note: WeekNote; lines: ScannedLine[] };
  const weekNotes: Scanned[] = [];
  for (const w of input.weeks) {
    const rec = parsePlanNote(w.path, w.text);
    if (rec?.kind === "none") continue;
    weekNotes.push({ note: weekNote(w.path), lines: scanNote(w.text) });
  }
  const sortedWeeks = sortWeekNotes(weekNotes.map((s) => s.note));
  const scannedByPath = new Map(weekNotes.map((s) => [s.note.path, s]));
  const state = weekState(sortedWeeks, today);
  const active = state.active;
  const activeHasMethod = active !== null && hasMethodLine(scannedByPath.get(active.path)!.lines, 0);
  if (active !== null && !activeHasMethod) problems.push(methodProblem(active.path, "week", "the active weekly note"));

  const tasks: Task[] = [];

  /** Resolves the labels in force for a task in a week or in `Plan/INBOX.md`. */
  const resolveLabels = (labels: readonly { title: string; i: number }[]): ResolvedLabels => resolveTaskLabels(labels, projectIndex, circleByNorm);

  const ticketOf = (f: Fields, line: CheckboxLine): TicketRef | null => {
    if (f.ticket !== null) {
      const m = TICKET_FIELD_RE.exec(f.ticket.trim());
      if (m) return { key: m[2]!.toUpperCase(), source: m[1] ?? null };
    }
    for (const link of line.box.links) {
      const t = parseTrackerLink(link, sources);
      if (t.kind === "issue") return { key: t.key, source: t.source };
    }
    return null;
  };

  const makeTask = (
    path: string,
    line: CheckboxLine,
    handle: string,
    place: TaskPlace,
    where: { projectPath: string | null; circle: string | null; label: string | null; unsorted: boolean },
    parent: string | null,
    weekEnd: string | null,
    activeWeek: string | null,
    problems: Problem[] | null,
  ): Task => {
    const f = readFields(line, path, problems);
    const status = statusOf(line, path, problems);
    const project = where.projectPath === null ? undefined : projectByPath.get(where.projectPath);
    const owner = parseOwner(f.owner);
    let closedOn: string | null = null;
    if (status === "done") closedOn = f.completion ?? weekEnd;
    else if (status === "dropped") closedOn = f.cancelled ?? weekEnd;
    return {
      handle,
      path,
      line: line.i + 1,
      raw: line.raw,
      text: place === "history" ? line.box.text : withoutTagWords(line.box.text),
      status,
      place,
      project: project?.title ?? null,
      projectPath: project?.path ?? null,
      circle: project?.circle ?? where.circle,
      label: where.label,
      unsorted: where.unsorted,
      created: f.created,
      due: f.due,
      scheduled: f.scheduled,
      completion: f.completion,
      cancelled: f.cancelled,
      owner,
      delegated: owner !== null,
      ticket: ticketOf(f, line),
      tags: place === "history" ? [] : moveTags(line.raw).map((t) => t.tag),
      links: line.box.links,
      parent,
      ageFrom: null,
      ageDays: null,
      closedOn,
      week: closedOn !== null ? isoWeek(closedOn) : place === "week" ? activeWeek : null,
    };
  };

  const warnedLabels = new Set<string>();
  const warnLabel = (path: string, u: { title: string; i: number }): void => {
    const key = `${path}\u0000${u.i}`;
    if (warnedLabels.has(key)) return;
    warnedLabels.add(key);
    const text = labelText(u.title);
    const shared = projectIndex.isShared(u.title);
    problems.push(
      planProblem(
        "warning",
        "unresolved-label",
        path,
        u.i + 1,
        shared
          ? `label \`${text}\` is the name of more than one project and resolves to none`
          : `label \`${text}\` names no project and no circle; give a project the alias \`${text}\` or rename the label`,
      ),
    );
  };

  for (const n of sortedWeeks) {
    const s = scannedByPath.get(n.path)!;
    const p = s.note.period;
    const isActive = active !== null && s.note.path === active.path;
    const isPast = !isActive && (p === null || active === null || p.start < active.period!.start);
    if (!isActive && !isPast) continue;
    const section = findSection(s.lines, tasksHeading);
    if (section === null) continue;
    const counter = new HandleCounter(s.note.path);
    const handles = new Map<number, string>();
    for (const t of walkSection(s.lines, section)) {
      if (t.line.box.text === "") continue;
      const handle = counter.next(t.line.raw);
      handles.set(t.line.i, handle);
      const status = BOX_STATUS[t.line.box.box] ?? "todo";
      if (!isActive && status !== "done" && status !== "dropped") continue;
      const where = resolveLabels(t.labels);
      if (isActive && where.unresolved !== null) warnLabel(s.note.path, where.unresolved);
      const parent = t.parent === null ? null : (handles.get(t.parent) ?? null);
      tasks.push(
        makeTask(s.note.path, t.line, handle, isActive ? "week" : "history", where, parent, p?.end ?? null, isActive ? (p?.week ?? null) : null, isActive ? problems : null),
      );
    }
  }

  // --- inboxes ------------------------------------------------------------------------------------
  for (const ib of inboxes) {
    const text = inboxTexts.get(ib.path);
    if (text === undefined) continue;
    const lines = scanNote(text);
    const counter = new HandleCounter(ib.path);
    const handles = new Map<number, string>();
    for (const t of walkSection(lines, inboxRegion(lines))) {
      if (t.line.box.text === "") continue;
      const handle = counter.next(t.line.raw);
      handles.set(t.line.i, handle);
      let where: { projectPath: string | null; circle: string | null; label: string | null; unsorted: boolean };
      if (ib.projectPath !== null) where = { projectPath: ib.projectPath, circle: null, label: null, unsorted: false };
      else {
        const r = resolveLabels(t.labels);
        if (r.unresolved !== null) warnLabel(ib.path, r.unresolved);
        where = r;
      }
      const parent = t.parent === null ? null : (handles.get(t.parent) ?? null);
      tasks.push(makeTask(ib.path, t.line, handle, "inbox", where, parent, null, null, problems));
    }
  }

  // --- project notes: roadmap ---------------------------------------------------------------------
  const milestones: Milestone[] = [];
  for (const proj of projects) {
    const text = texts.get(proj.path);
    if (text === undefined) continue;
    const lines = scanNote(text);
    const roadmap = findSection(lines, ROADMAP_HEADING);
    if (roadmap !== null)
      for (const t of walkSection(lines, roadmap)) {
        if (t.line.box.text === "" || t.parent !== null) continue;
        const f = readFields(t.line, proj.path, problems);
        milestones.push({
          project: proj.title,
          projectPath: proj.path,
          text: t.line.box.text,
          status: statusOf(t.line, proj.path, problems),
          due: f.due,
          completion: f.completion,
          path: proj.path,
          line: t.line.i + 1,
          raw: t.line.raw,
        });
      }
  }
  milestones.sort(compareMilestones);

  // --- ages ----------------------------------------------------------------------------------------
  if (active !== null && active.period !== null) {
    const past = sortedWeeks.filter((n) => n.period !== null && n.period.start < active.period!.start);
    const keysOf = new Map<string, Set<string>>();
    const keys = (n: WeekNote): Set<string> => {
      let set = keysOf.get(n.path);
      if (set === undefined) {
        set = new Set<string>();
        const s = scannedByPath.get(n.path);
        if (s !== undefined)
          for (const l of weekTaskLines(s.lines, tasksHeading).lines) {
            const st = BOX_STATUS[l.box.box] ?? "todo";
            if (st === "todo" || st === "started" || st === "carried") set.add(taskKey(l.box.text));
          }
        keysOf.set(n.path, set);
      }
      return set;
    };
    for (const t of tasks) {
      if (t.place !== "week") continue;
      if (t.created !== null) {
        t.ageFrom = t.created;
      } else {
        const key = taskKey(t.text);
        let from = active.period.monday;
        for (let k = past.length - 1; k >= 0; k--) {
          const n = past[k]!;
          if (!keys(n).has(key)) break;
          from = n.period!.monday;
        }
        t.ageFrom = from;
      }
      t.ageDays = Math.max(0, daysBetween(t.ageFrom, today));
    }
  }
  for (const t of tasks)
    if (t.place === "inbox" && t.created !== null) {
      t.ageFrom = t.created;
      t.ageDays = Math.max(0, daysBetween(t.created, today));
    }

  // --- per-project figures -------------------------------------------------------------------------
  for (const t of tasks) {
    if (t.projectPath === null || !isOpen(t.status)) continue;
    const p = projectByPath.get(t.projectPath)!;
    if (t.place === "week") p.openTasks++;
    else if (t.place === "inbox") p.inboxTasks++;
  }
  for (const m of milestones) {
    if (!isOpen(m.status) || m.due === null) continue;
    const p = projectByPath.get(m.projectPath)!;
    if (p.nextMilestone === null || m.due < p.nextMilestone.due) p.nextMilestone = { text: m.text, due: m.due, path: m.path, line: m.line };
  }

  // --- tracker data --------------------------------------------------------------------------------
  const tracker = reduceTracker(input.trackerLog ?? [], {
    today,
    now: input.now ?? `${today}T23:59:59.999Z`,
    stalledDays: trackers?.stalledDays ?? DEFAULT_STALLED_DAYS,
    stalledBySource: Object.fromEntries(sources.filter((s) => s.stalledDays !== null).map((s) => [s.id, s.stalledDays === "none" ? null : s.stalledDays])),
    sources: sources.map((s) => s.id),
  });
  problems.push(...tracker.problems);
  tieTickets(tracker.tickets, tasks, projects, sources);

  // --- where today falls ---------------------------------------------------------------------------
  const yearNow = yearOf(today);
  const qNow = quarterOfMonth(Number(today.slice(5, 7)));
  const now: PlanNow = {
    year: yearNow,
    yearPath: years.find((y) => y.year === yearNow)?.path ?? null,
    quarter: `${yearNow}-Q${qNow}`,
    quarterHeading: quarters.find((q) => q.id === `${yearNow}-Q${qNow}`)?.heading ?? null,
    month: today.slice(0, 7),
    monthHeading: months.find((m) => m.id === today.slice(0, 7))?.heading ?? null,
  };

  // --- problems ------------------------------------------------------------------------------------
  for (const g of goals) problems.push(...g.problems);
  for (const c of commitments) problems.push(...c.problems);
  for (const p of projects) problems.push(...p.problems);
  problems.push(...milestoneProblems(milestones));
  problems.push(...focusProblems(projects));

  const partial: Omit<Plan, "blindSpots"> = {
    today,
    root: root === null ? null : { path: root.path, title: root.title, values: root.values, tasksHeading: root.tasksHeading, hasMethod: rootHasMethod },
    circles,
    values: root?.values ?? [],
    years,
    goals,
    strategies,
    quarters,
    months,
    commitments,
    now,
    projects,
    milestones,
    inboxes,
    tasks,
    weeks: {
      notes: sortedWeeks,
      active: active?.path ?? null,
      activeWeek: active?.period?.week ?? null,
      activeHasMethod,
      ahead: state.ahead,
      current: state.current,
      currentHasNote: state.currentHasNote,
      upcoming: state.upcoming?.path ?? null,
    },
    trackers,
    tracker,
    ignored,
    problems,
  };
  const blindSpots = computeBlindSpots(partial, today);
  // The check warns about the blind spots that are faults of the notes themselves.
  for (const b of blindSpots)
    if (b.kind === "serves-nothing" || b.kind === "period-without-section" || b.kind === "strategy-past-due")
      problems.push(planProblem("warning", b.kind, b.path ?? undefined, b.line ?? undefined, b.message));
  return { ...partial, blindSpots };
}

/** Ties tickets to their task lines and projects (docs/plan.md "Tickets belong to projects"). */
function tieTickets(tickets: Ticket[], tasks: readonly Task[], projects: readonly Project[], sources: TrackersRecord["sources"]): void {
  const byKey = new Map<string, Ticket[]>();
  for (const t of tickets) {
    const k = t.key.toUpperCase();
    const list = byKey.get(k);
    if (list === undefined) byKey.set(k, [t]);
    else list.push(t);
  }
  const find = (ref: TicketRef): Ticket | null => {
    const list = byKey.get(ref.key.toUpperCase()) ?? [];
    const hit = ref.source === null ? list : list.filter((t) => t.source === ref.source);
    return hit.length === 1 ? hit[0]! : null;
  };
  // A project's tracker links: a ticket, a Jira epic or Linear project, a Jira project or Linear team,
  // a whole Linear workspace. The closest link wins; between equally close links, the first project.
  const links = projects.flatMap((p) => p.tracker.map((link) => ({ p, l: parseTrackerLink(link, sources) })));
  for (const t of tickets) {
    if (t.projectPath !== null) continue;
    let best: { p: (typeof projects)[number]; rank: number } | null = null;
    for (const { p, l } of links) {
      const rank = linkRank(l, t);
      if (rank !== null && (best === null || rank < best.rank)) best = { p, rank };
    }
    if (best !== null) {
      t.projectPath = best.p.path;
      t.project = best.p.title;
    }
  }
  for (const task of tasks) {
    if (task.place === "history" || task.ticket === null) continue;
    const t = find(task.ticket);
    if (t === null || t.task !== null) continue;
    t.task = { path: task.path, line: task.line, handle: task.handle };
    if (t.projectPath === null && task.projectPath !== null) {
      t.projectPath = task.projectPath;
      t.project = task.project;
    }
  }
  tickets.sort((a, b) => (a.source !== b.source ? (a.source < b.source ? -1 : 1) : compareKeys(a.key, b.key)));
}

export type ResolvedLabels = { projectPath: string | null; circle: string | null; label: string | null; unsorted: boolean; unresolved: { title: string; i: number } | null };

/**
 * The project or circle the labels in force for a task resolve to (innermost first): a label naming
 * the inbox makes the task unsorted, then the first label naming a project or a circle wins, and a
 * task under no such label is unsorted. Weekly notes and `Plan/INBOX.md` use it; so does the Map's
 * listing of a past week, so its lines group as the live week's do.
 */
export function resolveTaskLabels(
  labels: readonly { title: string; i: number }[],
  projects: NameIndex<Named>,
  circleByNorm: ReadonlyMap<string, string>,
): ResolvedLabels {
  const innermost = labels[0] ?? null;
  let unresolved: { title: string; i: number } | null = null;
  for (const l of labels) {
    const text = labelText(l.title);
    if (normName(text) === normName(INBOX_LABEL)) return { projectPath: null, circle: null, label: labelText(innermost!.title), unsorted: true, unresolved };
    const res = projects.resolveName(l.title);
    if (res.ok) return { projectPath: res.item.path, circle: null, label: labelText(innermost!.title), unsorted: false, unresolved };
    const c = circleByNorm.get(normName(text));
    if (c !== undefined) return { projectPath: null, circle: c, label: labelText(innermost!.title), unsorted: false, unresolved };
    if (l === innermost) unresolved = l;
  }
  return { projectPath: null, circle: null, label: innermost === null ? null : labelText(innermost.title), unsorted: true, unresolved };
}

export type NoteTaskLine = { handle: string; line: number; raw: string; text: string; status: TaskStatus; parent: string | null };

/**
 * The task lines of one note with their handles, numbered exactly as `buildPlan` numbers them: the
 * task section of a weekly note, or the whole of an inbox. Commands use it to find a task again in
 * a note that may have changed since it was listed.
 */
export function noteTaskLines(path: string, text: string, where: "week" | "inbox", tasksHeading = DEFAULT_TASKS_HEADING): NoteTaskLine[] {
  const lines = scanNote(text);
  const region = where === "week" ? findSection(lines, tasksHeading) : inboxRegion(lines);
  if (region === null) return [];
  const counter = new HandleCounter(path);
  const handles = new Map<number, string>();
  const out: NoteTaskLine[] = [];
  for (const t of walkSection(lines, region)) {
    if (t.line.box.text === "") continue;
    const handle = counter.next(t.line.raw);
    handles.set(t.line.i, handle);
    out.push({
      handle,
      line: t.line.i,
      raw: t.line.raw,
      text: t.line.box.text,
      status: BOX_STATUS[t.line.box.box] ?? "todo",
      parent: t.parent === null ? null : (handles.get(t.parent) ?? null),
    });
  }
  return out;
}

/** Milestones by project, then dated ones by date, then undated ones in note order. */
export function compareMilestones(a: Milestone, b: Milestone): number {
  if (a.projectPath !== b.projectPath) return a.projectPath < b.projectPath ? -1 : 1;
  if (a.due !== null && b.due !== null && a.due !== b.due) return a.due < b.due ? -1 : 1;
  if (a.due === null && b.due !== null) return 1;
  if (a.due !== null && b.due === null) return -1;
  return a.line - b.line;
}

function refProblem(
  path: string,
  line: number | undefined,
  key: string,
  ref: string,
  res: { reason: "none" | "ambiguous"; candidates: { title: string; path: string }[] },
): Problem {
  if (res.reason === "ambiguous")
    return planProblem(
      "error",
      "ambiguous-ref",
      path,
      line,
      `property ${key}: \`${ref}\` matches more than one year goal: ${res.candidates.map((c) => `${c.title} (${c.path})`).join(", ")}`,
      key,
    );
  return planProblem("error", "unresolved-ref", path, line, `property ${key}: \`${ref}\` matches no year goal`, key);
}
