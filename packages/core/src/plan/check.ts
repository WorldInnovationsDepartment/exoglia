// Check rules that look at the plan as a whole, and the review computation (docs/plan.md "exo plan check",
// "exo plan review"). Errors make a record unusable or ambiguous; warnings never fail the check.

import type { Problem } from "../types.ts";
import type { Milestone, Plan, Project } from "./model.ts";
import { planProblem } from "./records.ts";
import { daysBetween } from "./weeks.ts";

/** More than this many projects in focus is warned about. */
export const MAX_FOCUS = 3;

/** Days after its last review at which a project is due again, by status; absent: never due. */
export const REVIEW_INTERVALS: Readonly<Record<string, number>> = { focus: 30, active: 30, maintain: 90, someday: 180 };

/** Focus rules: at most three projects in focus, each serving a year goal. Other statuses are left alone. */
export function focusProblems(projects: readonly Project[]): Problem[] {
  const out: Problem[] = [];
  const focus = projects.filter((p) => p.status === "focus");
  if (focus.length > MAX_FOCUS)
    out.push(
      planProblem("warning", "too-many-in-focus", undefined, undefined, `${focus.length} projects are in focus, more than ${MAX_FOCUS}: ${focus.map((p) => p.title).join(", ")}`),
    );
  for (const p of focus)
    if (p.servesId === null && !p.problems.some((x) => x.field === "serves"))
      out.push(planProblem("warning", "focus-without-goal", p.path, undefined, `project ${p.title} is in focus but serves no year goal`, "serves"));
  return out;
}

/** A milestone without a date is listed after the dated ones and warned about. */
export function milestoneProblems(milestones: readonly Milestone[]): Problem[] {
  const out: Problem[] = [];
  for (const m of milestones)
    if (m.due === null && (m.status === "todo" || m.status === "started"))
      out.push(planProblem("warning", "milestone-without-date", m.path, m.line, `milestone \`${m.text}\` of ${m.project} has no due date`));
  return out;
}

/** Exit status of `exo plan check`: 1 when any problem is an error, 0 when only warnings remain. */
export function checkStatus(problems: readonly Problem[]): 0 | 1 {
  return problems.some((p) => p.severity === "error") ? 1 : 0;
}

export type ReviewItem = {
  kind: "project";
  title: string;
  path: string;
  status: string;
  reviewed: string | null;
  /** Days since the last review, or null when never reviewed. */
  days: number | null;
  /** The interval that made the project due. */
  interval: number;
};

/** Projects due for review on `today`, oldest first; projects never reviewed come first. */
export function reviewDue(plan: Pick<Plan, "projects">, today: string): ReviewItem[] {
  const out: ReviewItem[] = [];
  for (const p of plan.projects) {
    if (p.status === null) continue;
    const interval = REVIEW_INTERVALS[p.status];
    if (interval === undefined) continue;
    const days = p.reviewed === null ? null : daysBetween(p.reviewed, today);
    if (days !== null && days < interval) continue;
    out.push({ kind: "project", title: p.title, path: p.path, status: p.status, reviewed: p.reviewed, days, interval });
  }
  return out.sort((a, b) => {
    const da = a.days ?? Number.POSITIVE_INFINITY;
    const db = b.days ?? Number.POSITIVE_INFINITY;
    if (da !== db) return db - da;
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
  });
}
