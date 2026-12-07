// The plan as rows for the SQL views (docs/plan.md "Plan views"). A projection of the plan model, so
// queries, listings and the Map agree.

import type { Plan } from "./model.ts";

export const PLAN_VIEW_COLUMNS = {
  plan_circles: ["circle", "position"],
  plan_goals: ["goal", "horizon", "kind", "key", "year", "circle", "status", "due", "completion", "path", "line", "problems"],
  plan_strategies: ["strategy", "goal", "goal_key", "status", "due", "completion", "path", "line"],
  plan_periods: ["period", "kind", "year", "quarter", "month", "start", "end", "heading", "focus", "path", "line"],
  plan_commitments: ["commitment", "kind", "period", "status", "serves", "circle", "path", "line"],
  plan_projects: [
    "project", "path", "circle", "serves", "status", "owner", "delegated", "due", "outcome", "next_milestone",
    "next_milestone_due", "open_tasks", "inbox_tasks", "inbox", "reviewed", "aliases", "tracker", "problems",
  ],
  plan_milestones: ["project", "milestone", "status", "due", "completion", "path", "line"],
  plan_tasks: [
    "handle", "status", "text", "project", "circle", "label", "place", "week", "created", "due", "scheduled",
    "completion", "cancelled", "closed_on", "owner", "ticket", "age_days", "path", "line", "parent",
  ],
  plan_tickets: [
    "source", "key", "title", "state", "state_type", "open", "own", "assignee", "author", "due", "days_in_state",
    "signals", "project", "part", "watch", "left", "url", "recorded_at",
  ],
  plan_pulls: ["source", "recorded_at", "seen", "recorded", "src"],
  plan_writes: ["source", "key", "action", "from_state", "to_state", "ok", "reason", "line", "recorded_at", "src"],
} as const;

export type PlanViewName = keyof typeof PLAN_VIEW_COLUMNS;

export type SqlCell = string | number | null;
export type PlanRows = Record<PlanViewName, SqlCell[][]>;

export const PLAN_VIEW_NAMES = Object.keys(PLAN_VIEW_COLUMNS) as PlanViewName[];

/** True when a query names one of the plan views (so a host loads plan data only then). */
export function namesPlanView(sql: string): boolean {
  return /\bplan_(circles|goals|strategies|periods|commitments|projects|milestones|tasks|tickets|pulls|writes)\b/i.test(sql);
}

export function planRows(plan: Plan): PlanRows {
  const goalKey = new Map(plan.goals.map((g) => [g.id, g.key]));
  return {
    plan_circles: plan.circles.map((c) => [c.name, c.position]),
    plan_goals: plan.goals.map((g) => [g.title, g.horizon, g.kind, g.key, g.year, g.circle, g.status, g.due, g.completion, g.path, g.line, g.problems.length]),
    plan_strategies: plan.strategies.map((s) => [s.text, s.goal, goalKey.get(s.goalId) ?? null, s.status, s.due, s.completion, s.path, s.line]),
    plan_periods: [
      ...plan.years.map((y): SqlCell[] => [String(y.year), "year", y.year, null, null, `${y.year}-01-01`, `${y.year}-12-31`, null, null, y.path, null]),
      ...plan.quarters.map((q): SqlCell[] => [q.id, "quarter", q.year, q.quarter, null, q.start, q.end, q.heading, q.focus, q.path, q.line]),
      ...plan.months.map((m): SqlCell[] => [m.id, "month", m.year, Number(m.quarter.slice(-1)), m.month, m.start, m.end, m.heading, m.focus, m.path, m.line]),
    ],
    plan_commitments: plan.commitments.map((c) => [c.text, c.kind, c.period, c.status, c.serves, c.circle, c.path, c.line]),
    plan_projects: plan.projects.map((p) => [
      p.title, p.path, p.circle, p.serves, p.status, p.owner?.name ?? null, p.delegated ? 1 : 0, p.due, p.outcome,
      p.nextMilestone?.text ?? null, p.nextMilestone?.due ?? null, p.openTasks, p.inboxTasks, p.inbox, p.reviewed,
      JSON.stringify(p.aliases), JSON.stringify(p.tracker), p.problems.length,
    ]),
    plan_milestones: plan.milestones.map((m) => [m.project, m.text, m.status, m.due, m.completion, m.path, m.line]),
    plan_tasks: plan.tasks.map((t) => [
      t.handle, t.status, t.text, t.project, t.circle, t.label, t.place, t.week, t.created, t.due, t.scheduled,
      t.completion, t.cancelled, t.closedOn, t.owner?.name ?? null, t.ticket?.key ?? null, t.ageDays, t.path, t.line, t.parent,
    ]),
    plan_tickets: plan.tracker.tickets.map((t) => [
      t.source, t.key, t.title, t.state, t.stateType, t.open ? 1 : 0, t.own ? 1 : 0, t.assignee?.name ?? null, t.author?.name ?? null,
      t.due, t.daysInState, t.signals.join(",") || null, t.project, t.part?.name ?? t.part?.id ?? null, t.watch.join(",") || null, t.left,
      t.url, t.recordedAt,
    ]),
    plan_pulls: plan.tracker.pulls.map((p) => [p.source, p.recorded_at, p.seen, p.recorded, p.src]),
    plan_writes: plan.tracker.writes.map((w) => [w.source, w.key, w.action, w.from, w.to, w.ok ? 1 : 0, w.reason ?? null, w.line ?? null, w.recorded_at, w.src]),
  };
}
