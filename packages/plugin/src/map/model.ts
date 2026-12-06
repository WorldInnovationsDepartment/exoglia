// The plan as the Map travels it: a stable reference for every element, the element a reference names,
// and each element's chain up to its circle (spec "Travelling the cascade").

import { type Commitment, delegatedItems, type DelegatedItem, type Goal, isOpen, type PersonNote, type Plan, type Project, type Strategy, type Task } from "@exoglia/core";
import { clean } from "./fmt.ts";
import type { NodeRef } from "./state.ts";

export type Element =
  | { kind: "circle"; ref: NodeRef; name: string }
  | { kind: "goal"; ref: NodeRef; goal: Goal }
  | { kind: "strategy"; ref: NodeRef; strategy: Strategy }
  | { kind: "commitment"; ref: NodeRef; commitment: Commitment }
  | { kind: "project"; ref: NodeRef; project: Project }
  | { kind: "task"; ref: NodeRef; task: Task };

export const refs = {
  circle: (name: string): NodeRef => `circle:${name}`,
  goal: (g: Pick<Goal, "id">): NodeRef => `goal:${g.id}`,
  strategy: (s: Pick<Strategy, "goalId" | "text">): NodeRef => `strategy:${s.goalId}|${s.text}`,
  commitment: (c: Pick<Commitment, "period" | "text">): NodeRef => `commitment:${c.period}|${c.text}`,
  project: (p: Pick<Project, "path">): NodeRef => `project:${p.path}`,
  task: (t: Pick<Task, "handle" | "path" | "text">): NodeRef => `task:${t.handle}|${t.path}|${t.text}`,
};

/** A circle that holds the projects without one, when there are any. */
export const NO_CIRCLE = "Without a circle";

/** The plan with lookups the views share. Built once per plan version. */
export class MapModel {
  readonly delegated: DelegatedItem[];
  /** Open delegated tickets per project title. */
  readonly ticketsByProject = new Map<string, number>();
  private readonly byRef = new Map<NodeRef, Element>();

  constructor(
    readonly plan: Plan,
    readonly people: readonly PersonNote[],
  ) {
    for (const c of plan.circles) this.add({ kind: "circle", ref: refs.circle(c.name), name: c.name });
    for (const g of plan.goals) this.add({ kind: "goal", ref: refs.goal(g), goal: g });
    for (const s of plan.strategies) this.add({ kind: "strategy", ref: refs.strategy(s), strategy: s });
    for (const c of plan.commitments) this.add({ kind: "commitment", ref: refs.commitment(c), commitment: c });
    for (const p of plan.projects) this.add({ kind: "project", ref: refs.project(p), project: p });
    for (const t of plan.tasks) if (t.place !== "history" || t.status === "done") this.add({ kind: "task", ref: refs.task(t), task: t });
    this.delegated = delegatedItems(plan, people);
    for (const i of this.delegated) if (i.project !== null) this.ticketsByProject.set(i.project, (this.ticketsByProject.get(i.project) ?? 0) + 1);
  }

  private add(e: Element): void {
    if (!this.byRef.has(e.ref)) this.byRef.set(e.ref, e);
  }

  /** The element a reference names. A task whose line changed (a new handle) is found again by its note and words. */
  resolve(ref: NodeRef | null): Element | null {
    if (ref === null) return null;
    const hit = this.byRef.get(ref);
    if (hit) return hit;
    if (ref.startsWith("task:")) {
      const [, path, text] = ref.slice(5).split("|");
      const t = this.plan.tasks.find((x) => x.path === path && x.text === text);
      if (t) return { kind: "task", ref: refs.task(t), task: t };
    }
    return null;
  }

  goalById(id: string | null): Goal | undefined {
    return id === null ? undefined : this.plan.goals.find((g) => g.id === id);
  }

  projectByPath(path: string | null): Project | undefined {
    return path === null ? undefined : this.plan.projects.find((p) => p.path === path);
  }

  /** The element directly above: a task's project (or circle), a project's goal (or circle), a goal's circle. */
  parent(e: Element): NodeRef | null {
    const circle = (name: string | null): NodeRef | null => (name === null ? null : refs.circle(name));
    switch (e.kind) {
      case "circle":
        return null;
      case "goal":
        return circle(e.goal.circle);
      case "strategy":
        return `goal:${e.strategy.goalId}`;
      case "commitment":
        return e.commitment.servesId !== null ? `goal:${e.commitment.servesId}` : circle(e.commitment.circle);
      case "project": {
        const g = this.goalById(e.project.servesId);
        return g ? refs.goal(g) : circle(e.project.circle);
      }
      case "task": {
        if (e.task.parent !== null) {
          const up = this.plan.tasks.find((t) => t.handle === e.task.parent);
          if (up) return refs.task(up);
        }
        const p = this.projectByPath(e.task.projectPath);
        return p ? refs.project(p) : circle(e.task.circle);
      }
    }
  }

  /** The chain from the circle down to the element, the element last. */
  chain(e: Element): Element[] {
    const out: Element[] = [e];
    const seen = new Set<NodeRef>([e.ref]);
    let up = this.parent(e);
    while (up !== null && !seen.has(up)) {
      seen.add(up);
      const u = this.resolve(up);
      if (u === null) break;
      out.unshift(u);
      up = this.parent(u);
    }
    return out;
  }

  /** The elements directly under one: what its node page lists, and where "down" goes. */
  children(e: Element): NodeRef[] {
    const p = this.plan;
    switch (e.kind) {
      case "circle": {
        const goals = p.goals.filter((g) => g.circle === e.name && (g.horizon !== "year" || g.path === p.now.yearPath));
        const projects = p.projects.filter((x) => x.circle === e.name && !goals.some((g) => g.id === x.servesId));
        return [...goals.filter((g) => g.horizon === "year").map(refs.goal), ...projects.map(refs.project), ...goals.filter((g) => g.horizon !== "year").map(refs.goal)];
      }
      case "goal":
        return [
          ...p.strategies.filter((s) => s.goalId === e.goal.id).map(refs.strategy),
          ...p.commitments.filter((c) => c.servesId === e.goal.id).map(refs.commitment),
          ...p.projects.filter((x) => x.servesId === e.goal.id).map(refs.project),
        ];
      case "project":
        return p.tasks.filter((t) => t.projectPath === e.project.path && t.place !== "history" && isOpen(t.status) && t.parent === null).map(refs.task);
      case "task":
        return p.tasks.filter((t) => t.parent === e.task.handle && t.path === e.task.path).map(refs.task);
      default:
        return [];
    }
  }

  /** The words an element is shown with. */
  label(e: Element): string {
    switch (e.kind) {
      case "circle":
        return e.name;
      case "goal":
        return e.goal.title;
      case "strategy":
        return clean(e.strategy.text);
      case "commitment":
        return clean(e.commitment.text);
      case "project":
        return e.project.title;
      case "task":
        return clean(e.task.text);
    }
  }

  /** The note and line an element comes from (spec "From an element to its source"). */
  source(e: Element): { path: string; line: number | null } | null {
    switch (e.kind) {
      case "circle":
        return this.plan.root ? { path: this.plan.root.path, line: null } : null;
      case "goal":
        return { path: e.goal.path, line: e.goal.line };
      case "strategy":
        return { path: e.strategy.path, line: e.strategy.line };
      case "commitment":
        return { path: e.commitment.path, line: e.commitment.line };
      case "project":
        return { path: e.project.path, line: null };
      case "task":
        return { path: e.task.path, line: e.task.line };
    }
  }
}
