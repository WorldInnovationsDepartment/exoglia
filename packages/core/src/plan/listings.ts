// The records each listing shows, as one set of pure selections over the plan model: the CLI prints
// them and the Map draws them, so both show the same records by construction (spec "Same data as the
// command line").

import { addDays } from "../time.ts";
import { type DelegatedItem, delegatedItems, type PersonNote } from "./delegation.ts";
import { normName } from "./lines.ts";
import { daysBetween } from "./weeks.ts";
import { type Commitment, type Goal, isOpen, type Milestone, type Month, type Plan, type Project, type Quarter, type Strategy, type Task, type YearPlan } from "./model.ts";
import type { Ticket } from "./tracker.ts";

/** Days back in which a goal's projects count as moving (blind spots and the Map's "moved"). */
export const MOVED_DAYS = 14;

const sameName = (value: string | null, filter: string | undefined): boolean => filter === undefined || (value !== null && normName(value) === normName(filter));

// --- the outline: circles, their goals and projects -------------------------------------------------

export type OutlineGoal = Goal & { strategies: Strategy[]; projects: Project[] };
export type OutlineCircle = { circle: string; vision: Goal[]; goals: OutlineGoal[]; projects: Project[] };
export type Outline = { year: YearPlan | null; circles: OutlineCircle[]; unplaced: Project[] };

/** `exo plan`: each circle with its vision goals, this year's goals (with strategies and the projects serving them), and its other projects. */
export function planOutline(plan: Plan, status?: string): Outline {
  const year = plan.years.find((y) => y.path === plan.now.yearPath) ?? null;
  const yearGoals = plan.goals.filter((g) => g.horizon === "year" && g.path === plan.now.yearPath);
  const circles = plan.circles.map((c) => {
    const vision = plan.goals.filter((g) => g.horizon !== "year" && g.circle === c.name);
    const gs = yearGoals.filter((g) => g.circle === c.name);
    const ps = plan.projects.filter((p) => p.circle === c.name && sameName(p.status, status));
    return {
      circle: c.name,
      vision,
      goals: gs.map((g) => ({ ...g, strategies: plan.strategies.filter((s) => s.goalId === g.id), projects: ps.filter((p) => p.servesId === g.id) })),
      projects: ps.filter((p) => p.servesId === null || !gs.some((g) => g.id === p.servesId)),
    };
  });
  return { year, circles, unplaced: plan.projects.filter((p) => p.circle === null && sameName(p.status, status)) };
}

// --- periods ----------------------------------------------------------------------------------------

export type QuarterListing = { quarter: string; section: Quarter | null; commitments: Commitment[]; months: (Month & { rocks: Commitment[] })[] };
export type MonthListing = { month: string; section: Month | null; rocks: Commitment[] };

/** `exo plan quarter <id>`: the section, its commitments, and its months with their rocks. */
export function quarterListing(plan: Plan, id: string): QuarterListing {
  const months = plan.months.filter((m) => m.quarter === id);
  const rocks = plan.commitments.filter((c) => months.some((m) => m.id === c.period));
  return {
    quarter: id,
    section: plan.quarters.find((x) => x.id === id) ?? null,
    commitments: plan.commitments.filter((c) => c.period === id),
    months: months.map((m) => ({ ...m, rocks: rocks.filter((r) => r.period === m.id) })),
  };
}

/** `exo plan month <id>`: the section and its rocks. */
export function monthListing(plan: Plan, id: string): MonthListing {
  return { month: id, section: plan.months.find((x) => x.id === id) ?? null, rocks: plan.commitments.filter((c) => c.period === id) };
}

// --- one record -------------------------------------------------------------------------------------

export type GoalDetail = { record: Goal; strategies: Strategy[]; commitments: Commitment[]; projects: Project[] };
export type ProjectDetail = { record: Project; milestones: Milestone[]; tasks: Task[]; tickets: Ticket[] };

/** `exo plan show <goal>`. */
export function goalDetail(plan: Plan, g: Goal): GoalDetail {
  return {
    record: g,
    strategies: plan.strategies.filter((s) => s.goalId === g.id),
    commitments: plan.commitments.filter((c) => c.servesId === g.id),
    projects: plan.projects.filter((p) => p.servesId === g.id),
  };
}

/** `exo plan show <project>`: its roadmap, its open tasks of the week and the inbox, and its watched open tickets. */
export function projectDetail(plan: Plan, rec: Project): ProjectDetail {
  return {
    record: rec,
    milestones: plan.milestones.filter((m) => m.projectPath === rec.path),
    tasks: plan.tasks.filter((t) => t.projectPath === rec.path && t.place !== "history" && isOpen(t.status)),
    tickets: plan.tracker.tickets.filter((t) => t.projectPath === rec.path && t.open && t.watch.length > 0),
  };
}

// --- what moved -------------------------------------------------------------------------------------

/** Whether a project closed a task or saw a ticket change state in the `MOVED_DAYS` before `date`. */
export function projectMoved(plan: Pick<Plan, "tasks" | "tracker">, path: string, date: string): boolean {
  const since = addDays(date, -MOVED_DAYS);
  return (
    plan.tasks.some((t) => t.projectPath === path && t.closedOn !== null && t.closedOn >= since && t.closedOn <= date && t.status === "done") ||
    plan.tracker.tickets.some((t) => t.projectPath === path && t.stateSince !== null && t.stateSince.slice(0, 10) >= since)
  );
}

export type Moved = { tasks: Task[]; tickets: Ticket[] };

/** The tasks done and the tickets that changed state in the last `MOVED_DAYS` for the projects that serve a goal. */
export function movedForGoal(plan: Plan, goalId: string | null, date: string): Moved {
  if (goalId === null) return { tasks: [], tickets: [] };
  const since = addDays(date, -MOVED_DAYS);
  const paths = new Set(plan.projects.filter((p) => p.servesId === goalId).map((p) => p.path));
  return {
    tasks: plan.tasks.filter((t) => t.projectPath !== null && paths.has(t.projectPath) && t.status === "done" && t.closedOn !== null && t.closedOn >= since && t.closedOn <= date),
    tickets: plan.tracker.tickets.filter((t) => t.projectPath !== null && paths.has(t.projectPath) && t.stateSince !== null && t.stateSince.slice(0, 10) >= since),
  };
}

// --- the day ----------------------------------------------------------------------------------------

export type PassedTask = Task & { daysPassed: number };

/** `exo plan tasks --day <day>`: the open tasks scheduled for the day, and those whose day passed undone. */
export function dayListing(plan: Plan, day: string, projectPath?: string): { tasks: Task[]; passed: PassedTask[] } {
  const open = (t: Task): boolean => t.place !== "history" && isOpen(t.status) && (projectPath === undefined || t.projectPath === projectPath);
  return {
    tasks: plan.tasks.filter((t) => open(t) && t.scheduled === day),
    passed: plan.tasks
      .filter((t) => open(t) && t.scheduled !== null && t.scheduled < day)
      .map((t) => ({ ...t, daysPassed: daysBetween(t.scheduled!, day) }))
      .sort((x, y) => y.daysPassed - x.daysPassed),
  };
}

/** Everything due on `day`: open tasks, open milestones, and open delegated tickets. */
export function dueOn(plan: Plan, day: string): { tasks: Task[]; milestones: Milestone[]; tickets: Ticket[] } {
  return {
    tasks: plan.tasks.filter((t) => t.place !== "history" && isOpen(t.status) && t.due === day && t.scheduled !== day),
    milestones: plan.milestones.filter((m) => isOpen(m.status) && m.due === day),
    tickets: plan.tracker.tickets.filter((t) => t.open && !t.own && t.watch.length > 0 && t.due === day),
  };
}

// --- delegated --------------------------------------------------------------------------------------

export const DELEGATED_BY = ["person", "project", "state"] as const;
export type DelegatedBy = (typeof DELEGATED_BY)[number];
export type DelegatedGroup = { group: string; count: number; items: DelegatedItem[] };

function groupName(i: DelegatedItem, by: DelegatedBy): string {
  return by === "person" ? i.person.name : by === "project" ? (i.project ?? "no project") : i.stateType;
}

/**
 * `exo plan delegated`: open delegated tickets and tasks, grouped. A person is one group whatever
 * trackers they hold tickets in: people are grouped by name, so one person seen as a Linear user and
 * a Jira user is not split. Larger groups first, then by name.
 */
export function delegatedGroups(plan: Plan, people: readonly PersonNote[], by: DelegatedBy = "person", attention = false): DelegatedGroup[] {
  let items = delegatedItems(plan, people);
  if (attention) items = items.filter((i) => i.signals.length > 0);
  const groups = new Map<string, DelegatedItem[]>();
  for (const i of items) {
    const k = by === "person" ? normName(i.person.name) : groupName(i, by);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  return [...groups.values()]
    .sort((x, y) => y.length - x.length || (groupName(x[0]!, by) < groupName(y[0]!, by) ? -1 : 1))
    .map((g) => ({ group: groupName(g[0]!, by), count: g.length, items: g }));
}
