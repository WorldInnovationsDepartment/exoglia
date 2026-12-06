// The Strategic view's mind map (spec "Strategic view", "Horizons of the Strategic view", "What a node
// of the mind map shows", "Mind map on a narrow screen"): the tree of nodes, a tidy layout in columns
// laid out to the region's width, the wires, the fold beads, the same branches as an outline, and the
// skeleton drawn from the layout last shown.

import { isOpen, monthListing, movedForGoal, planOutline, quarterListing, type BlindSpot, type Commitment, type Goal, type Project, type Task } from "@exoglia/core";
import type { Measure } from "../theme.ts";
import { clean, fmtDate, periodName, plural, rockParts } from "./fmt.ts";
import { NO_CIRCLE, refs, type MapModel } from "./model.ts";
import { orderKey } from "./prefs.ts";
import type { CachedLayout, Horizon, LayoutBox, NodeRef } from "./state.ts";
import { el, glyph, projectGlyph, stateGlyph } from "./ui.ts";

export type TreeKind = "vision" | "circle" | "goal" | "five" | "none" | "project" | "task" | "item";

/** One span of a node's meta line. `d` pushes it to the right edge; `late` marks it in the danger colour. */
export type Meta = { text: string; d?: boolean; late?: boolean; cut?: boolean; mark?: [string, string] };

export type TreeNode = {
  /** Unique in the tree: the element's reference, `vision`, or `none:<goal id>`. */
  id: string;
  /** The element the node opens, or null. */
  ref: NodeRef | null;
  kind: TreeKind;
  col: number;
  /** A leading key shown muted (`P1 `). */
  key: string;
  title: string;
  glyph: { name: string; cls: string; label: string } | "project" | "state" | "check";
  status: string;
  meta: Meta[][];
  /** The outline's right column, and its meta line. */
  right: string;
  om: Meta[];
  flag: string | null;
  kids: TreeNode[];
  task?: Task;
  /** Most title lines (default 2). */
  max?: number;
  // Filled by the layout.
  shown?: string;
  lines?: number;
  x?: number;
  y?: number;
  h?: number;
  folded?: boolean;
};

export const YEAR_COLW = [16, 168, 232, 200, 216] as const;
export const HORIZON_COLW = [16, 168, 232, 448] as const;
export const GAP = 32;
export const TOP = 28;
/** A region narrower than this shows the outline (decision 18). */
export const OUTLINE_BELOW = 760;
const TITLE_PX = 13;
const META_PX = 12;

const flagOf = (blind: readonly BlindSpot[], kind: BlindSpot["kind"], ...subjects: (string | null)[]): string | null =>
  blind.find((b) => b.kind === kind && subjects.includes(b.subject))?.message ?? null;

function keyed(g: Goal): { key: string; title: string } {
  if (!g.key) return { key: "", title: g.title };
  const re = new RegExp(`^${g.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`);
  return { key: `${g.key} `, title: g.title.replace(re, "") };
}

function node(p: Partial<TreeNode> & Pick<TreeNode, "id" | "kind" | "col" | "title">): TreeNode {
  return { ref: null, key: "", glyph: { name: "todo", cls: "", label: "" }, status: "", meta: [], right: "", om: [], flag: null, kids: [], ...p };
}

/** What lets a circle or a project be dragged among its siblings (`sib`: the parent's id). */
function orderAttrs(n: TreeNode, sib: string): Record<string, string> {
  const kind = n.kind === "circle" && n.ref !== null ? "circle" : n.kind === "project" ? "project" : null;
  return kind ? { "data-order": kind, "data-order-key": orderKey(kind, n.title), "data-order-sib": sib } : {};
}

// --- the year horizon -----------------------------------------------------------------------------

function taskNode(t: Task): TreeNode {
  return node({ id: refs.task(t), ref: refs.task(t), kind: "task", col: 4, title: clean(t.text), glyph: "check", status: t.status, task: t });
}

function projectNode(m: MapModel, p: Project, col = 3): TreeNode {
  const today = m.plan.today;
  const ms = p.nextMilestone;
  const late = ms !== null && ms.due < today;
  const isToday = ms !== null && ms.due === today;
  const when: Meta | null = ms ? { text: `${late ? "overdue " : ""}${isToday ? "today" : fmtDate(ms.due, today)}`, late: late || isToday } : null;
  const tickets = m.ticketsByProject.get(p.title) ?? 0;
  const counts: Meta[] = [
    ...(p.owner ? [{ text: p.owner.name, cut: true }] : []),
    ...(tickets ? [{ text: plural(tickets, "ticket") }] : []),
    ...(p.inboxTasks ? [{ text: `${p.inboxTasks} inbox` }] : []),
  ];
  const week = m.plan.tasks.filter((t) => t.projectPath === p.path && t.place === "week" && isOpen(t.status) && t.parent === null);
  const meta: Meta[][] = [[ms ? { text: clean(ms.text), cut: true } : { text: "No milestone" }]];
  if (when || counts.length) meta.push([...(when ? [when] : []), ...counts]);
  return node({
    id: refs.project(p),
    ref: refs.project(p),
    kind: "project",
    col,
    title: p.title,
    glyph: "project",
    status: p.status ?? "maintain",
    meta,
    om: ms ? [{ text: clean(ms.text), cut: true }, when!] : [],
    right: week.length ? `${week.length} this week` : p.inboxTasks ? `${p.inboxTasks} inbox` : "",
    flag: flagOf(m.plan.blindSpots, "project-idle", p.title) ?? flagOf(m.plan.blindSpots, "project-serves-nothing", p.title),
    kids: week.map(taskNode),
  });
}

function goalNode(m: MapModel, g: Goal, strategies = true): TreeNode {
  const today = m.plan.today;
  const s = m.plan.strategies.filter((x) => x.goalId === g.id);
  const reached = s.filter((x) => x.status === "done").length;
  const next = s.find((x) => isOpen(x.status));
  const late = next?.due != null && next.due < today;
  const { key, title } = keyed(g);
  const line1: Meta[] = [{ text: s.length ? `${reached} of ${s.length} reached` : "No strategy yet" }, ...(g.due ? [{ text: `by ${fmtDate(g.due, today)}`, d: true }] : [])];
  const nextDate = next?.due ? `${late ? "overdue " : ""}${fmtDate(next.due, today)}` : "";
  const line2: Meta[] = next
    ? [{ text: `Next ${clean(next.text)}`, cut: true }, ...(nextDate ? [{ text: nextDate, d: true, late }] : [])]
    : s.length
      ? [{ text: "Every strategy reached" }]
      : [];
  return node({
    id: refs.goal(g),
    ref: refs.goal(g),
    kind: "goal",
    col: 2,
    key,
    title,
    glyph: { name: "goal", cls: "ink", label: "Year goal" },
    status: g.status,
    meta: strategies && line2.length ? [line1, line2] : [line1],
    right: s.length ? `${reached} of ${s.length}` : "",
    om: next ? [{ text: `Next ${clean(next.text)}`, cut: true }, ...(nextDate ? [{ text: nextDate, late }] : [])] : [],
    flag: flagOf(m.plan.blindSpots, "goal-nothing-this-quarter", g.key, g.title),
  });
}

function circleNode(m: MapModel, name: string, kids: TreeNode[], meta: string, right: string): TreeNode {
  return node({
    id: name === NO_CIRCLE ? "circle:" : refs.circle(name),
    ref: name === NO_CIRCLE ? null : refs.circle(name),
    kind: "circle",
    col: 1,
    title: name,
    glyph: { name: "ring", cls: "ink", label: "Circle" },
    meta: [[{ text: meta }]],
    right,
    flag: flagOf(m.plan.blindSpots, "circle-empty", name),
    kids,
  });
}

const vision = (kids: TreeNode[]): TreeNode => node({ id: "vision", kind: "vision", col: 0, title: "Vision", glyph: { name: "root", cls: "ink", label: "Vision" }, kids });

/** Vision → circles → year goals (and projects serving none, and five-year goals) → projects → this week's tasks. */
export function yearTree(m: MapModel): TreeNode {
  const outline = planOutline(m.plan);
  const kids = outline.circles.map((c) => {
    const k: TreeNode[] = [
      ...c.goals.map((g) => ({ ...goalNode(m, g), kids: g.projects.map((p) => projectNode(m, p)) })),
      ...c.projects.map((p) => projectNode(m, p)),
      ...c.vision
        .filter((g) => g.horizon === "five-year")
        .map((g) => node({ id: refs.goal(g), ref: refs.goal(g), kind: "five", col: 2, title: g.title, glyph: { name: "five", cls: "", label: "Five-year goal" }, meta: [[{ text: "Five-year goal" }]], right: "5 years", max: 1 })),
    ];
    const nGoals = c.goals.length;
    const nProjects = c.projects.length + c.goals.reduce((a, g) => a + g.projects.length, 0);
    const some = nGoals + nProjects > 0;
    return circleNode(m, c.circle, k, some ? `${plural(nGoals, "goal")}, ${plural(nProjects, "project")}` : "Nothing planned", some ? plural(nGoals + nProjects, "branch", "branches") : "");
  });
  if (outline.unplaced.length) kids.push(circleNode(m, NO_CIRCLE, outline.unplaced.map((p) => projectNode(m, p)), plural(outline.unplaced.length, "project"), ""));
  return vision(kids);
}

function itemNode(m: MapModel, c: Commitment): TreeNode {
  const done = c.status === "done";
  const moved = !done && c.servesId !== null && (() => {
    const mv = movedForGoal(m.plan, c.servesId, m.plan.today);
    return mv.tasks.length + mv.tickets.length > 0;
  })();
  const { kind, text } = rockParts(c.text);
  const word = done ? "done" : moved ? "moved" : "not moving";
  return node({
    id: refs.commitment(c),
    ref: refs.commitment(c),
    kind: "item",
    col: 3,
    key: kind ? `${kind} ` : "",
    title: text,
    glyph: "state",
    status: done ? "done" : "todo",
    meta: [[done ? { text: "Done" } : { text: word, mark: moved ? ["moved", "done"] : ["still", "warn"] }]],
    right: word,
  });
}

/**
 * The quarter or the month: the same circles and year goals, each goal carrying what the period
 * commits to it, or one dashed node saying nothing is planned. One that serves no goal hangs from its
 * circle.
 */
export function horizonTree(m: MapModel, h: Exclude<Horizon, "year">): TreeNode {
  const p = m.plan;
  const items = h === "quarter" ? quarterListing(p, p.now.quarter).commitments : monthListing(p, p.now.month).rocks;
  const name = periodName(h === "quarter" ? p.now.quarter : p.now.month);
  const word = h === "quarter" ? "commitment" : "rock";
  const outline = planOutline(p);
  const kids = outline.circles.map((c) => {
    const k: TreeNode[] = c.goals.map((g) => {
      const mine = items.filter((i) => i.servesId === g.id);
      return {
        ...goalNode(m, g, false),
        kids: mine.length ? mine.map((i) => itemNode(m, i)) : [node({ id: `none:${g.id}`, kind: "none", col: 3, title: `Nothing planned in ${name}`, glyph: { name: "none", cls: "", label: "" }, max: 1 })],
      };
    });
    k.push(...items.filter((i) => i.servesId === null && i.circle === c.circle).map((i) => itemNode(m, i)));
    const n = items.filter((i) => i.circle === c.circle).length;
    return circleNode(m, c.circle, k, n ? plural(n, word) : c.goals.length ? `Nothing in ${name}` : "Nothing planned", n ? plural(n, word) : "");
  });
  const loose = items.filter((i) => i.circle === null || !p.circles.some((c) => c.name === i.circle));
  if (loose.length) kids.push(circleNode(m, NO_CIRCLE, loose.map((i) => itemNode(m, i)), plural(loose.length, word), ""));
  return vision(kids);
}

/** Keeps the nodes whose words hold `q`, with their branches and the chain above them. */
export function filterTree(root: TreeNode, q: string): TreeNode {
  const needle = q.trim().toLowerCase();
  if (!needle) return root;
  const hit = (n: TreeNode): boolean => `${n.key}${n.title}`.toLowerCase().includes(needle);
  const walk = (n: TreeNode): TreeNode | null => {
    if (n.kind !== "vision" && hit(n)) return n;
    const kids = n.kids.map(walk).filter((k): k is TreeNode => k !== null);
    return kids.length || n.kind === "vision" ? { ...n, kids } : null;
  };
  return walk(root) ?? { ...root, kids: [] };
}

// --- layout ---------------------------------------------------------------------------------------

/** Column widths for a region `width` wide: the base widths, the extra going to the last two columns (one for a horizon). */
export function columnWidths(horizon: Horizon, width: number): number[] {
  const base: number[] = [...(horizon === "year" ? YEAR_COLW : HORIZON_COLW)];
  const total = base.reduce((a, b) => a + b, 0) + GAP * (base.length - 1);
  let extra = Math.floor(width - total);
  if (extra === 0) return base;
  if (horizon !== "year") {
    base[3] = Math.max(240, Math.min(base[3]! + extra, 760));
    return base;
  }
  // Narrower than the base: the last two columns give way down to 160px each, then the map scrolls.
  extra = Math.max(extra, -(200 - 160) - (216 - 160));
  const a = Math.trunc(extra / 2);
  base[3] = Math.min(base[3]! + a, 440);
  base[4] = Math.min(base[4]! + extra - a, 456);
  return base;
}

function wrap(t: string, w: number, px: number, weight: number, measure: Measure): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of t.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next, px, weight) <= w || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The text cut at a word with an ellipsis so it fits in `max` lines of `w` px; the full text stays in the title attribute. */
export function fit(t: string, w: number, px: number, max: number, weight: number, measure: Measure): { text: string; lines: number } {
  const lines = wrap(t, w, px, weight, measure);
  if (lines.length <= max) return { text: t, lines: Math.max(1, lines.length) };
  const kept = lines.slice(0, max);
  let last = kept[max - 1]!;
  while (last.includes(" ") && measure(`${last}…`, px, weight) > w) last = last.slice(0, last.lastIndexOf(" "));
  kept[max - 1] = `${last.replace(/[\s,;:—-]+$/, "")}…`;
  return { text: kept.join(" "), lines: max };
}

export type Laid = { root: TreeNode; colw: number[]; width: number; height: number; boxes: LayoutBox[] };

const nodeHeight = (n: TreeNode): number => (n.kind === "vision" ? 28 : 8 + 20 * (n.lines ?? 1) + 16 * n.meta.length);

/** Places every node: each level in its column, a parent level with its first child, siblings stacked. */
export function layTree(root: TreeNode, horizon: Horizon, width: number, folded: ReadonlySet<string>, measure: Measure): Laid {
  const colw = columnWidths(horizon, width);
  const colX = (c: number): number => colw.slice(0, c).reduce((a, b) => a + b, 0) + c * GAP;
  const prepare = (n: TreeNode): void => {
    n.folded = n.kind !== "vision" && n.kids.length > 0 && folded.has(n.id);
    if (n.kind !== "vision") {
      const w = colw[n.col]! - 36 - (n.flag ? 18 : 0);
      const r = fit(`${n.key}${n.title}`, w, TITLE_PX, n.max ?? 2, n.kind === "circle" ? 600 : 400, measure);
      n.shown = r.text.slice(n.key.length);
      n.lines = r.lines;
    }
    if (!n.folded) n.kids.forEach(prepare);
  };
  prepare(root);
  const boxes: LayoutBox[] = [];
  const lay = (n: TreeNode, y: number): number => {
    n.x = colX(n.col);
    n.y = y;
    n.h = nodeHeight(n);
    boxes.push({ id: n.id, x: n.x, y: n.y, w: colw[n.col]!, lines: n.kind === "vision" ? 1 : (n.lines ?? 1) + n.meta.length });
    let bottom = y + n.h;
    if (n.kids.length && !n.folded) {
      let cy = y;
      let last = 0;
      for (const k of n.kids) {
        last = k.kind === "circle" ? 20 : 8;
        cy = lay(k, cy) + last;
      }
      bottom = Math.max(bottom, cy - last);
    }
    return bottom;
  };
  const bottom = lay(root, 0);
  const lastCol = colw.length - 1;
  return { root, colw, width: colX(lastCol) + colw[lastCol]!, height: bottom + TOP + 16, boxes };
}

/** The cached layout for the view state: the loading skeleton of the next start draws it. */
export function cachedLayout(l: Laid, horizon: Horizon): CachedLayout {
  return { horizon, width: l.width, height: l.height, boxes: l.boxes };
}

// --- drawing --------------------------------------------------------------------------------------

const SVG = "http://www.w3.org/2000/svg";

function lit(root: TreeNode, selected: string | null): { on: Set<string>; sel: string | null } {
  const on = new Set<string>();
  if (selected === null) return { on, sel: null };
  const path: TreeNode[] = [];
  const find = (n: TreeNode): boolean => {
    path.push(n);
    if (n.id === selected) return true;
    for (const k of n.kids) if (find(k)) return true;
    path.pop();
    return false;
  };
  if (!find(root)) return { on, sel: null };
  for (const n of path) on.add(n.id);
  const down = (n: TreeNode): void => {
    on.add(n.id);
    if (!n.folded) n.kids.forEach(down);
  };
  down(path[path.length - 1]!);
  return { on, sel: selected };
}

function metaLine(doc: Document, parts: Meta[], cls: string): HTMLElement {
  return el(
    doc,
    "span",
    { class: cls },
    ...parts.map((p) =>
      el(
        doc,
        "span",
        { class: [p.d ? "d" : "", p.late ? "late" : "", p.cut ? "trunc" : "", p.mark ? "mk" : ""].filter(Boolean).join(" ") || null, title: p.cut ? p.text : null },
        p.mark ? glyph(doc, p.mark[0], p.mark[1]) : null,
        p.text,
      ),
    ),
  );
}

function nodeGlyph(doc: Document, n: TreeNode): DocumentFragment {
  if (n.glyph === "project") return projectGlyph(doc, n.status);
  if (n.glyph === "state") return stateGlyph(doc, n.status);
  if (n.glyph === "check") return stateGlyph(doc, n.status);
  return glyph(doc, n.glyph.name, n.glyph.cls, n.glyph.label);
}

/** A task's check: a checkbox button whose glyph is the task's state. */
export function checkButton(doc: Document, t: Task, label: string): HTMLButtonElement {
  const done = t.status === "done";
  return el(doc, "button", { class: "check", type: "button", role: "checkbox", "aria-checked": done ? "true" : "false", "aria-label": `Done: ${label}`, "data-check": refs.task(t), tabindex: "-1" }, stateGlyph(doc, t.status, false));
}

function wires(doc: Document, n: TreeNode, colw: number[], on: Set<string>, out: SVGElement): void {
  if (!n.kids.length || n.folded) return;
  const px = n.x! + colw[n.col]!;
  const py = n.y! + 14;
  const sx = px + 22;
  for (const k of n.kids) {
    const cx = k.x!;
    const cy = k.y! + 14;
    const dy = cy - py;
    let d: string;
    if (Math.abs(dy) < 1) d = `M${px} ${py}H${cx}`;
    else {
      const r = Math.min(6, Math.abs(dy) / 2);
      const s = Math.sign(dy);
      d = `M${px} ${py}H${sx - r}Q${sx} ${py} ${sx} ${py + s * r}V${cy - s * r}Q${sx} ${cy} ${sx + r} ${cy}H${cx}`;
    }
    const path = doc.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    if (on.has(n.id) && on.has(k.id)) path.setAttribute("class", "on");
    out.append(path);
    wires(doc, k, colw, on, out);
  }
}

const HEADS: Record<Horizon, string[]> = {
  year: ["", "Circles", "Year goals", "Projects", "This week"],
  quarter: ["", "Circles", "Year goals", "Commitments"],
  month: ["", "Circles", "Year goals", "Rocks"],
};

/** The mind map: positioned nodes over an SVG of wires, with a fold bead on each node that has branches. */
export function drawTree(doc: Document, l: Laid, horizon: Horizon, selected: string | null, heads?: string[]): HTMLElement {
  const { root, colw, width, height } = l;
  const { on, sel } = lit(root, selected);
  const tree = el(doc, "div", { class: "tree", role: "tree", "aria-label": "Plan as a mind map", style: `width:${width}px;height:${height}px` });
  const svg = doc.createElementNS(SVG, "svg") as SVGSVGElement;
  svg.setAttribute("class", "wires");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const g = doc.createElementNS(SVG, "g") as SVGElement;
  g.setAttribute("transform", `translate(0 ${TOP})`);
  wires(doc, root, colw, on, g);
  svg.append(g);
  tree.append(svg);
  const colX = (c: number): number => colw.slice(0, c).reduce((a, b) => a + b, 0) + c * GAP;
  (heads ?? HEADS[horizon]).forEach((h, i) => {
    if (h) tree.append(el(doc, "span", { class: "col-h", style: `left:${colX(i) + 4}px` }, h));
  });
  const walk = (n: TreeNode, level: number, up: string): void => {
    const style = `left:${n.x}px;top:${n.y! + TOP}px;width:${colw[n.col]}px;height:${n.h}px`;
    const expanded = n.kids.length ? (n.folded ? "false" : "true") : null;
    const common = { role: "treeitem", "aria-level": level, "aria-expanded": expanded, "data-id": n.id, style };
    if (n.kind === "vision") {
      tree.append(el(doc, "a", { class: "node vision", ...common, tabindex: "-1", "data-nav": "", "data-ref": "vision", title: "Vision" }, nodeGlyph(doc, n)));
    } else if (n.kind === "task" && n.task) {
      tree.append(
        el(
          doc,
          "div",
          { class: `node task${n.status === "done" ? " done" : ""}`, ...common, "aria-selected": sel === n.id ? "true" : null },
          checkButton(doc, n.task, n.title),
          el(doc, "a", { class: "t", tabindex: "-1", "data-nav": "", "data-ref": n.ref, title: n.title }, n.shown ?? n.title),
        ),
      );
    } else {
      const flag = n.flag ? el(doc, "span", { class: "flag", title: n.flag }, glyph(doc, "warn", "warn", `Blind spot: ${n.flag}`)) : null;
      const a = el(
        doc,
        n.ref || n.kind === "none" ? "a" : "div",
        {
          class: `node ${n.kind}`,
          ...common,
          "aria-selected": sel === n.id ? "true" : null,
          tabindex: n.ref ? "-1" : null,
          "data-nav": n.ref ? "" : null,
          "data-ref": n.ref,
          title: `${n.key}${n.title}`,
          ...orderAttrs(n, up),
        },
        nodeGlyph(doc, n),
        el(doc, "span", { class: "l1" }, el(doc, "span", { class: "t" }, n.key ? el(doc, "span", { class: "key" }, n.key) : null, n.shown ?? n.title), flag),
        ...n.meta.map((m) => metaLine(doc, m, "m")),
      );
      tree.append(a);
      if (n.kids.length)
        tree.append(
          el(
            doc,
            "button",
            {
              class: "fold node-fold",
              type: "button",
              tabindex: "-1",
              "aria-expanded": expanded,
              "aria-label": `${n.folded ? "Unfold" : "Fold"} ${n.key}${n.title}`,
              "data-fold": n.id,
              style: `left:${n.x! + colw[n.col]! + 1}px;top:${n.y! + TOP + 6}px`,
            },
            glyph(doc, "chev", "chev"),
          ),
        );
    }
    if (!n.folded) n.kids.forEach((k) => walk(k, level + 1, n.id));
  };
  walk(root, 1, "");
  return el(doc, "div", { class: "tree-scroll" }, tree);
}

/** The same branches as an indented outline: one row per node, the same folds. */
export function drawOutline(doc: Document, root: TreeNode, folded: ReadonlySet<string>, selected: string | null): HTMLElement {
  const item = (n: TreeNode, level: number, up: string): HTMLElement => {
    // The vision is the root: it never folds (as on the mind map), and its circles hang under it.
    const root = n.kind === "vision";
    const isFolded = !root && n.kids.length > 0 && folded.has(n.id);
    const fold = root
      ? null
      : n.kids.length
      ? el(doc, "button", { class: "fold", type: "button", tabindex: "-1", "aria-expanded": isFolded ? "false" : "true", "aria-label": `${isFolded ? "Unfold" : "Fold"} ${n.key}${n.title}`, "data-fold": n.id }, glyph(doc, "chev", "chev"))
      : el(doc, "span");
    const lead = n.kind === "task" && n.task ? checkButton(doc, n.task, n.title) : el(doc, "span", { class: "gl" }, nodeGlyph(doc, n));
    const flag = n.flag ? glyph(doc, "warn", "warn", `Blind spot: ${n.flag}`) : null;
    const right = flag || n.right ? el(doc, "span", { class: "r" }, flag, n.flag ? "" : n.right) : el(doc, "span");
    const link = n.ref || n.kind === "vision"
      ? el(doc, "a", { class: "t", tabindex: "-1", "data-nav": "", "data-ref": n.ref ?? "vision", title: `${n.key}${n.title}` }, n.key ? el(doc, "span", { class: "muted" }, n.key) : null, n.title)
      : el(doc, "span", { class: "t" }, n.title);
    const row = el(
      doc,
      "div",
      { class: `o-row ${n.kind}${n.status === "done" ? " done" : ""}`, "aria-selected": selected === n.id ? "true" : null, "data-id": n.id, ...orderAttrs(n, up) },
      fold,
      lead,
      link,
      right,
      n.om.length ? metaLine(doc, n.om, "om") : null,
    );
    const kids = n.kids.length && !isFolded ? el(doc, "ul", { role: "group" }, ...n.kids.map((k) => item(k, level + 1, n.id))) : null;
    return el(doc, "li", { role: "treeitem", "aria-level": level, "aria-expanded": n.kids.length ? (isFolded ? "false" : "true") : null }, row, kids);
  };
  return el(doc, "ul", { class: "o-tree", role: "tree", "aria-label": "Plan as an outline" }, item(root, 1, ""));
}

/** The loading skeleton: the layout last shown, a placeholder per node; generic bars before any layout is known. */
export function drawSkeleton(doc: Document, layout: CachedLayout | null, outline: boolean): HTMLElement {
  if (layout === null || outline) {
    const widths = [40, 60, 75, 55, 70, 80, 65, 45, 70, 60, 75, 50, 66, 58];
    const indent = [0, 1, 2, 3, 3, 4, 2, 1, 2, 3, 4, 1, 2, 2];
    return el(
      doc,
      "div",
      { class: "sk-outline", "aria-hidden": "true" },
      ...widths.map((w, i) => el(doc, "div", { class: "sk-row", style: `padding-left:${indent[i]! * 16}px` }, el(doc, "span", { class: "sk-glyph" }), el(doc, "span", { class: "sk", style: `width:${w}%` }), el(doc, "span"))),
    );
  }
  const tree = el(doc, "div", { class: "tree", style: `width:${layout.width}px;height:${layout.height}px` });
  for (const b of layout.boxes) {
    const w = Math.round(b.w * (b.id.startsWith("task:") ? 0.8 : 0.66));
    tree.append(
      el(
        doc,
        "span",
        { class: "sk-node", "data-id": b.id, style: `left:${b.x}px;top:${b.y + TOP}px` },
        ...Array.from({ length: Math.max(1, Math.min(b.lines, 4)) }, (_, i) => el(doc, "span", { class: i === 0 ? "sk t" : "sk", style: `width:${i === 0 ? w : Math.round(w * 0.7)}px` })),
      ),
    );
  }
  return el(doc, "div", { class: "tree-scroll", "aria-hidden": "true" }, tree);
}
