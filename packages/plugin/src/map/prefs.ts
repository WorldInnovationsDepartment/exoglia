// What the Map keeps across tabs, restarts and devices (the user, 2026-12-04: "when I close some circle it
// must be closed after I open the page next time", "I need ability to reorder circles", people and
// projects too): the folded branches, the closed and opened groups, and the order he gave circles,
// projects and people. They live in the plugin's own data file, not in a tab's state, so a new Map tab
// and the iPhone open with them; the view, node and filter stay with each tab.

import { normName, type Plan } from "@exoglia/core";

export const ORDER_KINDS = ["circle", "project", "person"] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];

export type MapPrefs = {
  /** Mind-map nodes whose branches are folded. */
  folded: string[];
  /** Groups closed (they start open), and folded rows and groups opened (they start closed). */
  closed: string[];
  opened: string[];
  /** Keys in the order given on the Map; what is not listed follows in its own order. */
  order: Record<OrderKind, string[]>;
};

export function defaultPrefs(): MapPrefs {
  return { folded: [], closed: [], opened: [], order: { circle: [], project: [], person: [] } };
}

const strings = (v: unknown, max = 1000): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x !== ""))].slice(-max) : []);

/** The prefs read from the data file, with anything unknown or malformed left at its default. */
export function parsePrefs(raw: unknown): MapPrefs {
  const d = defaultPrefs();
  if (typeof raw !== "object" || raw === null) return d;
  const o = raw as Record<string, unknown>;
  const order = typeof o.order === "object" && o.order !== null ? (o.order as Record<string, unknown>) : {};
  return {
    folded: strings(o.folded),
    closed: strings(o.closed),
    opened: strings(o.opened),
    order: { circle: strings(order.circle), project: strings(order.project), person: strings(order.person) },
  };
}

/** Replaces `into`'s contents with `from`'s, keeping the object every open Map holds. */
export function assignPrefs(into: MapPrefs, from: MapPrefs): void {
  into.folded = [...from.folded];
  into.closed = [...from.closed];
  into.opened = [...from.opened];
  into.order = { circle: [...from.order.circle], project: [...from.order.project], person: [...from.order.person] };
}

/** The key an item is ordered by: a circle by its name, a project by its title, a person by their name. */
export function orderKey(kind: OrderKind, name: string): string {
  return kind === "circle" ? name : normName(name);
}

/** `items` in the saved order; items not in it follow, in the order they came. */
export function inOrder<T>(items: readonly T[], saved: readonly string[], key: (t: T) => string): T[] {
  if (!saved.length) return [...items];
  const at = new Map(saved.map((k, i) => [k, i]));
  return items
    .map((t, i) => ({ t, i, at: at.get(key(t)) }))
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.i - b.i)
    .map((x) => x.t);
}

/**
 * The saved order after a move among siblings. `shown` is the siblings' keys as drawn, `moved` the same
 * keys in their new order. Siblings not yet saved are appended in the order drawn (where they already
 * stood), then the siblings take each other's places, so every other key keeps its place.
 */
export function moveInOrder(saved: readonly string[], shown: readonly string[], moved: readonly string[]): string[] {
  const out = [...saved];
  for (const k of shown) if (!out.includes(k)) out.push(k);
  const slots = out.map((k, i) => (shown.includes(k) ? i : -1)).filter((i) => i >= 0);
  slots.forEach((slot, j) => {
    out[slot] = moved[j]!;
  });
  return out;
}

/** The plan with its circles and projects in the order given on the Map. */
export function orderedPlan(plan: Plan, order: MapPrefs["order"]): Plan {
  if (!order.circle.length && !order.project.length) return plan;
  return {
    ...plan,
    circles: inOrder(plan.circles, order.circle, (c) => orderKey("circle", c.name)),
    projects: inOrder(plan.projects, order.project, (p) => orderKey("project", p.title)),
  };
}
