// Blind spots of a plan on a date (docs/plan.md "Blind spots"): what is not moving towards a goal, found
// without being looked for. `exo plan check`, the Sunday report's facts and the Map's panel all read
// this one function, so they never disagree.

import { addDays } from "../time.ts";
import { isOpen, type Plan } from "./model.ts";
import { isWatched, type Signal } from "./tracker.ts";
import { daysBetween } from "./weeks.ts";

export type BlindSpotKind =
  /** A year goal of the current year with no commitment or rock this quarter. */
  | "goal-nothing-this-quarter"
  /** An open strategy whose date has passed. */
  | "strategy-past-due"
  /** An open strategy due within 14 days whose projects did nothing for two weeks. */
  | "strategy-idle"
  /** A commitment or rock of the current year that names no year goal and no circle. */
  | "serves-nothing"
  /** A project in focus or active that serves no year goal. */
  | "project-serves-nothing"
  /** A project in focus or active with no task this week and no ticket moving. */
  | "project-idle"
  /** A circle with no open goal and no project in focus, active or maintained. */
  | "circle-empty"
  /** The current year, quarter or month has no note or section. */
  | "period-without-section"
  /** An open task whose scheduled day has passed. */
  | "scheduled-passed"
  /** A delegated ticket that is overdue, due soon or stalled. */
  | "ticket-attention";

export type BlindSpot = {
  kind: BlindSpotKind;
  /** What the spot is about: a goal's or project's title, a circle, a period id, a task's text, a ticket key. */
  subject: string;
  message: string;
  path: string | null;
  line: number | null;
  /** Days past due, idle, or passed, when that applies. */
  days: number | null;
  signals?: Signal[];
};

/** Days before a strategy's date in which a project must have moved. */
export const STRATEGY_WATCH_DAYS = 14;
const IDLE_DAYS = 14;

export function computeBlindSpots(plan: Omit<Plan, "blindSpots">, date: string): BlindSpot[] {
  const out: BlindSpot[] = [];
  const add = (b: Omit<BlindSpot, "path" | "line" | "days"> & Partial<Pick<BlindSpot, "path" | "line" | "days">>): void => {
    out.push({ path: null, line: null, days: null, ...b });
  };
  const now = plan.now;
  const goalById = new Map(plan.goals.map((g) => [g.id, g]));
  const yearOfDate = Number(date.slice(0, 4));

  // The current periods.
  if (plan.root !== null) {
    if (now.yearPath === null)
      add({ kind: "period-without-section", subject: String(yearOfDate), message: `${yearOfDate} has no year note; scaffold it with exo plan period new ${yearOfDate}` });
    else {
      if (now.quarterHeading === null)
        add({ kind: "period-without-section", subject: now.quarter, message: `the current quarter ${now.quarter} has no section; scaffold it with exo plan period new ${now.quarter}`, path: now.yearPath });
      if (now.monthHeading === null)
        add({ kind: "period-without-section", subject: now.month, message: `the current month ${now.month} has no plan; scaffold it with exo plan period new ${now.month}`, path: now.yearPath });
    }
  }

  // Strategies.
  const projectsServing = (goalId: string) => plan.projects.filter((p) => p.servesId === goalId);
  const activeSince = addDays(date, -IDLE_DAYS);
  const projectMoved = (path: string): boolean =>
    plan.tasks.some((t) => t.projectPath === path && t.closedOn !== null && t.closedOn >= activeSince && t.closedOn <= date && t.status === "done") ||
    plan.tracker.tickets.some((t) => t.projectPath === path && t.stateSince !== null && t.stateSince.slice(0, 10) >= activeSince);
  for (const s of plan.strategies) {
    if (!isOpen(s.status) || s.due === null) continue;
    const g = goalById.get(s.goalId);
    if (g !== undefined && g.status !== "open") continue;
    if (s.due < date) {
      add({ kind: "strategy-past-due", subject: s.text, message: `strategy \`${s.text}\` of ${s.goal} is ${daysBetween(s.due, date)} day(s) past its date ${s.due}`, path: s.path, line: s.line, days: daysBetween(s.due, date) });
      continue;
    }
    if (s.due <= addDays(date, STRATEGY_WATCH_DAYS)) {
      const ps = projectsServing(s.goalId);
      if (!ps.some((p) => projectMoved(p.path)))
        add({
          kind: "strategy-idle",
          subject: s.text,
          message: `strategy \`${s.text}\` of ${s.goal} is due ${s.due} and ${ps.length === 0 ? "no project serves its goal" : "its projects did nothing for two weeks"}`,
          path: s.path,
          line: s.line,
          days: daysBetween(date, s.due),
        });
    }
  }

  // Year goals of the current year with nothing this quarter.
  if (now.yearPath !== null && now.quarterHeading !== null) {
    const periods = new Set([now.quarter, ...plan.months.filter((m) => m.quarter === now.quarter).map((m) => m.id)]);
    const served = new Set(plan.commitments.filter((c) => periods.has(c.period) && c.servesId !== null).map((c) => c.servesId!));
    for (const g of plan.goals) {
      if (g.horizon !== "year" || g.path !== now.yearPath || g.status !== "open") continue;
      if (!served.has(g.id))
        add({ kind: "goal-nothing-this-quarter", subject: g.key ?? g.title, message: `${g.title} has nothing planned in ${now.quarter}`, path: g.path, line: g.line });
    }
  }

  // Commitments and rocks of the current year that serve nothing.
  for (const c of plan.commitments) {
    if (!c.period.startsWith(String(yearOfDate)) || !isOpen(c.status)) continue;
    if (c.servesId === null && c.circle === null)
      add({ kind: "serves-nothing", subject: c.text, message: `${c.kind} \`${c.text}\` of ${c.period} names no year goal and no circle`, path: c.path, line: c.line });
  }

  // Projects in flight.
  const week = plan.weeks.activeWeek;
  for (const p of plan.projects) {
    if (p.status !== "focus" && p.status !== "active") continue;
    if (p.servesId === null)
      add({ kind: "project-serves-nothing", subject: p.title, message: `project ${p.title} is ${p.status === "focus" ? "in focus" : "active"} but serves no year goal`, path: p.path });
    const thisWeek = plan.tasks.some((t) => t.projectPath === p.path && ((t.place === "week" && isOpen(t.status)) || (week !== null && t.week === week && t.status === "done")));
    const moving = plan.tracker.tickets.some((t) => t.projectPath === p.path && t.open && isWatched(t) && t.stateType === "started" && !t.signals.includes("stalled"));
    if (!thisWeek && !moving) add({ kind: "project-idle", subject: p.title, message: `project ${p.title} is ${p.status === "focus" ? "in focus" : "active"} with no task this week and no ticket moving`, path: p.path });
  }

  // Circles with nothing.
  for (const c of plan.circles) {
    const goals = plan.goals.some((g) => g.circle === c.name && g.status === "open");
    const projects = plan.projects.some((p) => p.circle === c.name && (p.status === "focus" || p.status === "active" || p.status === "maintain"));
    if (!goals && !projects) add({ kind: "circle-empty", subject: c.name, message: `${c.name} has no open goal and no project in flight` });
  }

  // Scheduled days that passed.
  for (const t of plan.tasks) {
    if (t.place === "history" || !isOpen(t.status) || t.scheduled === null || t.scheduled >= date) continue;
    add({ kind: "scheduled-passed", subject: t.text, message: `\`${t.text}\` was scheduled for ${t.scheduled}, ${daysBetween(t.scheduled, date)} day(s) ago`, path: t.path, line: t.line, days: daysBetween(t.scheduled, date) });
  }

  // Delegated tickets that need attention.
  for (const t of plan.tracker.tickets) {
    if (t.own || !t.open || !isWatched(t) || t.signals.length === 0) continue;
    const why = t.signals
      .map((s) => (s === "overdue" ? `${t.overdueDays} day(s) overdue` : s === "due-soon" ? `due in ${t.dueInDays} day(s)` : `stalled ${t.daysInState} day(s) in ${t.state}`))
      .join(", ");
    add({ kind: "ticket-attention", subject: t.key, message: `${t.key} · ${t.title} (${t.assignee?.name ?? "unassigned"}): ${why}`, days: t.overdueDays ?? t.daysInState, signals: [...t.signals] });
  }
  return out;
}
