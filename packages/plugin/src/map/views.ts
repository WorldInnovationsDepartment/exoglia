// The Map's regions, drawn from the plan with plain DOM after the approved comps (design.md decision
// 18): the Strategic view (the mind map and its horizons), the Operational view (quarter, month, week,
// today), the Delegated view, a node page for every kind of element, and the blind-spots panel. Each
// region has its four states: loading, empty, error and full (spec "Four states for every region").

import {
  type BlindSpot,
  dayListing,
  delegatedGroups,
  type DelegatedItem,
  dueOn,
  goalDetail,
  isOpen,
  monthListing,
  movedForGoal,
  normName,
  planOutline,
  projectDetail,
  quarterListing,
  type Plan,
  type Task,
  type Ticket,
  weekFocus,
  weekListing,
  type WeekListingLine,
  weekRange,
} from "@exoglia/core";
import type { Measure } from "../theme.ts";
import { clean, daysBetween, fmtDate, periodName, plural, rockParts } from "./fmt.ts";
import { type Element, type MapModel, refs } from "./model.ts";
import type { PlanSnapshot } from "./plan-store.ts";
import {
  button,
  chip,
  code,
  emptyState,
  foldRow,
  fromItem,
  fromTicket,
  group,
  inlineEmpty,
  level,
  levelHead,
  notice,
  refLink,
  rows,
  skHead,
  skRows,
  srcLink,
  status,
  taskRow,
  ticketHead,
  ticketRow,
  urlLink,
} from "./rows.ts";
import { inOrder, type MapPrefs, orderKey } from "./prefs.ts";
import type { Horizon, MapState, Place } from "./state.ts";
import { cachedLayout, drawOutline, drawSkeleton, drawTree, filterTree, horizonTree, type Laid, layTree, OUTLINE_BELOW, yearTree } from "./tree.ts";
import { type Child, el, glyph, outcomeGlyph, projectGlyph, stateGlyph } from "./ui.ts";

/** Widths at which the side panel goes (60rem) and the phone layout starts (40rem). */
export const WIDE = 960;
export const PHONE = 640;
export const PANEL_W = 288;
export const MAX_W = 1680;

export type ViewCtx = {
  doc: Document;
  /** Null until the plan was read once. */
  model: MapModel | null;
  snap: PlanSnapshot | null;
  /** Why the last read failed, or null. */
  error: string | null;
  state: MapState;
  hostWidth: number;
  measure: Measure;
  tz: string;
  /** The text of a note the store read (the active week's Focus line), or null. */
  text: (path: string) => string | null;
  /** Messages under rows, by task reference. */
  rowErrors: ReadonlyMap<string, string>;
  /** Rows whose write is under way. */
  pending: ReadonlySet<string>;
  /** The order given to circles, projects and people on the Map. */
  order: MapPrefs["order"];
  /** The weekly note the Operational view shows in place of the active one, or null for the active week. Never saved. */
  week: string | null;
};

export type Crumb = { label: string; place?: Place; horizon?: Horizon };
export type Drawn = { main: Child[]; side: HTMLElement | null; trail: Crumb[]; laid?: Laid; label: string };

const wide = (c: ViewCtx): boolean => c.hostWidth >= WIDE;
export const regionWidth = (hostWidth: number): number => Math.min(hostWidth, MAX_W) - (hostWidth >= WIDE ? PANEL_W : 0) - 32;
const matches = (c: ViewCtx, ...texts: (string | null | undefined)[]): boolean => {
  const q = c.state.filter.trim().toLowerCase();
  return !q || texts.some((t) => (t ?? "").toLowerCase().includes(q));
};
const VISION: Crumb = { label: "Vision", place: { view: "strategic", node: null } };

// --- notices shared by every region ----------------------------------------------------------------

function readNotices(c: ViewCtx): Child[] {
  const out: Child[] = [];
  if (c.error !== null)
    out.push(
      notice(
        c.doc,
        "error",
        c.snap ? "The plan could not be read, so this is the last map that could." : "The plan could not be read.",
        c.error,
        button(c.doc, "Try again", { "data-act": "retry" }),
      ),
    );
  const bad = c.snap?.unreadable ?? [];
  if (bad.length)
    out.push(
      notice(
        c.doc,
        "error",
        bad.length === 1 ? "One note could not be read, so the Map leaves it out." : `${bad.length} notes could not be read, so the Map leaves them out.`,
        bad.map((b) => `${b.path}: ${b.reason}`).join("; "),
        button(c.doc, "Try again", { "data-act": "retry" }),
      ),
    );
  return out;
}

// --- blind spots ----------------------------------------------------------------------------------

type BlindRow = { title: string; meta: string; place: Place | null; src: { path: string; line: number | null } | null; attention?: boolean };

function blindRow(m: MapModel, b: BlindSpot): BlindRow {
  const p = m.plan;
  const at = (ref: string | null): Place | null => (ref ? { view: "strategic", node: ref } : null);
  const src = b.path ? { path: b.path, line: b.line } : null;
  switch (b.kind) {
    case "goal-nothing-this-quarter": {
      const g = p.goals.find((x) => x.horizon === "year" && x.path === p.now.yearPath && (x.key === b.subject || x.title === b.subject));
      return { title: g?.title ?? b.subject, meta: `Nothing planned in ${periodName(p.now.quarter)}`, place: at(g ? refs.goal(g) : null), src };
    }
    case "circle-empty":
      return { title: b.subject, meta: "No open goal and no project", place: at(refs.circle(b.subject)), src };
    case "serves-nothing": {
      const cm = p.commitments.find((x) => x.path === b.path && x.line === b.line);
      return { title: clean(b.subject), meta: "Serves no year goal and no circle", place: at(cm ? refs.commitment(cm) : null), src };
    }
    case "project-serves-nothing":
    case "project-idle": {
      const pr = p.projects.find((x) => x.title === b.subject);
      const how = pr?.status === "focus" ? "In focus" : "Active";
      return { title: b.subject, meta: b.kind === "project-idle" ? `${how}, no task this week, no ticket moving` : `${how}, serves no year goal`, place: at(pr ? refs.project(pr) : null), src };
    }
    case "period-without-section":
      return { title: `${periodName(b.subject)} has no plan`, meta: b.message.replace(/^.*?; /, "").replace(/^./, (x) => x.toUpperCase()), place: { view: "operational", node: null }, src };
    case "strategy-past-due":
    case "strategy-idle": {
      const s = p.strategies.find((x) => x.path === b.path && x.line === b.line) ?? p.strategies.find((x) => x.text === b.subject);
      const g = s ? m.goalById(s.goalId) : undefined;
      const under = g?.key ?? g?.title ?? "";
      const meta =
        b.kind === "strategy-past-due"
          ? `Past due by ${plural(b.days ?? 0, "day")}${under ? ` under ${under}` : ""}`
          : `Due ${fmtDate(s?.due, p.today)}${under ? ` under ${under}` : ""}, ${/no project/.test(b.message) ? "no project serves it" : "its projects did nothing for two weeks"}`;
      return { title: clean(b.subject), meta, place: at(s ? refs.strategy(s) : null), src };
    }
    case "scheduled-passed": {
      const t = p.tasks.find((x) => x.path === b.path && x.line === b.line);
      return { title: clean(b.subject), meta: `Scheduled ${plural(b.days ?? 0, "day")} ago and still open`, place: at(t ? refs.task(t) : null), src };
    }
    default:
      return { title: b.subject, meta: b.message, place: null, src };
  }
}

const DIRECTION = new Set<BlindSpot["kind"]>(["goal-nothing-this-quarter", "circle-empty", "serves-nothing", "project-serves-nothing", "period-without-section"]);

function blindLink(doc: Document, r: BlindRow): HTMLElement {
  const attrs: Record<string, string | null> = { class: "bs", tabindex: "-1", "data-nav": "", title: r.title };
  if (r.attention) attrs["data-attention-go"] = "";
  else if (r.place?.node) attrs["data-ref"] = r.place.node;
  else if (r.place) attrs["data-view"] = r.place.view;
  else if (r.src) {
    attrs["data-src"] = r.src.path;
    attrs["data-line"] = r.src.line === null ? null : String(r.src.line);
  }
  return el(doc, "li", {}, el(doc, "a", attrs, glyph(doc, "warn", "warn", "Blind spot"), el(doc, "span", { class: "t" }, r.title), el(doc, "span", { class: "m" }, r.meta)));
}

/** The blind spots in two lists: where the plan is heading, and how it is carried out. */
export function blindLists(c: ViewCtx): { count: number; body: HTMLElement[] } {
  const m = c.model!;
  const spots = m.plan.blindSpots;
  const dir = spots.filter((b) => DIRECTION.has(b.kind)).map((b) => blindRow(m, b));
  const exe = spots.filter((b) => !DIRECTION.has(b.kind) && b.kind !== "ticket-attention").map((b) => blindRow(m, b));
  const tickets = spots.filter((b) => b.kind === "ticket-attention").length;
  if (tickets) exe.push({ title: plural(tickets, "delegated ticket"), meta: "Overdue or stalled, worst first in Delegated", place: null, src: null, attention: true });
  const doc = c.doc;
  const body: HTMLElement[] = [];
  if (!dir.length && !exe.length) body.push(inlineEmpty(doc, "No blind spot: every year goal has something this quarter and every project in focus moved."));
  if (dir.length) body.push(el(doc, "h3", {}, `Direction ${dir.length}`), el(doc, "ul", {}, ...dir.map((r) => blindLink(doc, r))));
  if (exe.length) body.push(el(doc, "h3", {}, `Execution ${exe.length}`), el(doc, "ul", {}, ...exe.map((r) => blindLink(doc, r))));
  return { count: dir.length + exe.length, body };
}

function blindSide(c: ViewCtx): { side: HTMLElement | null; top: HTMLElement | null } {
  const doc = c.doc;
  let count = "";
  let body: Child[];
  if (c.model === null) body = c.error !== null ? [inlineEmpty(doc, "Blind spots appear once the plan is read.")] : [skRows(doc, 6)];
  else if (c.model.plan.root === null) body = [inlineEmpty(doc, "Blind spots appear once the plan exists.")];
  else {
    const b = blindLists(c);
    count = String(b.count);
    body = b.body;
  }
  if (wide(c)) return { side: el(doc, "aside", { class: "panel", "aria-label": "Blind spots" }, el(doc, "div", { class: "panel-h" }, el(doc, "h2", {}, "Blind spots"), el(doc, "span", { class: "n" }, count)), ...body), top: null };
  if (c.model === null || c.model.plan.root === null) return { side: null, top: null };
  return {
    side: null,
    top: el(
      doc,
      "details",
      { class: "bs-phone", open: c.state.blindOpen, "data-group": "blind" },
      el(doc, "summary", { "data-nav": "", tabindex: "-1" }, glyph(doc, "chev", "chev"), el(doc, "h2", {}, "Blind spots"), el(doc, "span", { class: "n" }, count)),
      el(doc, "div", {}, ...body),
    ),
  };
}

// --- the Strategic view ---------------------------------------------------------------------------

function horizonSwitch(c: ViewCtx): HTMLElement {
  const p = c.model?.plan;
  const names: [Horizon, string][] = [
    ["year", "Year"],
    ["quarter", p ? periodName(p.now.quarter) : "Quarter"],
    ["month", p ? periodName(p.now.month) : "Month"],
  ];
  return el(
    c.doc,
    "nav",
    { class: "seg", "aria-label": "Horizon" },
    ...names.map(([h, label]) => el(c.doc, "button", { type: "button", "data-horizon": h, "aria-current": c.state.horizon === h ? "page" : null }, label)),
  );
}

/** On the map the trail is the vision alone: the node last visited stays lit on the map, but the trail only names the page shown. */
function strategicTrail(): Crumb[] {
  return [{ label: "Vision" }];
}

export function strategic(c: ViewCtx): Drawn {
  const doc = c.doc;
  const { side, top } = blindSide(c);
  const outline = regionWidth(c.hostWidth) <= OUTLINE_BELOW;
  if (c.model === null) {
    const main: Child[] =
      c.error !== null
        ? [el(doc, "div", { class: "region-head" }, el(doc, "h1", {}, "Plan")), ...readNotices(c)]
        : [
            el(doc, "div", { class: "region-head", "aria-busy": "true" }, el(doc, "span", { class: "sk t", style: "width:120px" }), el(doc, "div", { class: "ledes" }, el(doc, "p", { class: "lede" }, el(doc, "span", { class: "sk", style: "width:60%" })))),
            status(doc, "Reading the plan"),
            drawSkeleton(doc, c.state.layout && c.state.layout.horizon === c.state.horizon ? c.state.layout : null, outline),
          ];
    return { main, side, trail: [{ label: "Plan" }], label: "Map" };
  }
  const m = c.model;
  const p = m.plan;
  if (p.root === null)
    return {
      main: [
        ...readNotices(c),
        emptyState(
          doc,
          "none",
          "No plan yet",
          "No note declares the vision, so the map has nothing to grow from. Ask the plan skill to migrate your lists: it proposes the vision, the circles, this year’s goals and the projects, and writes each one after your yes.",
        ),
      ],
      side,
      trail: [{ label: "Plan" }],
      label: "Map",
    };
  const h = c.state.horizon;
  const year = p.years.find((y) => y.path === p.now.yearPath) ?? null;
  const tools = el(
    doc,
    "div",
    { class: "tools" },
    horizonSwitch(c),
    h === "year" ? button(doc, "Fold to projects", { "data-act": "fold-projects" }, true) : null,
    button(doc, "Unfold all", { "data-act": "unfold" }, true),
  );
  let ledes: Child[];
  if (h === "year") {
    const values = p.root.values.length ? p.root.values : p.values;
    ledes = [
      year?.statement ? el(doc, "p", { class: "lede" }, year.statement) : el(doc, "p", { class: "lede" }, year ? `${p.now.year} has no goal statement yet.` : `${p.now.year} has no year note yet. Scaffold it with exo plan period new ${p.now.year}.`),
      values.length ? el(doc, "p", { class: "lede" }, `Values: ${values.join(", ")}.`) : null,
    ];
  } else {
    const id = h === "quarter" ? p.now.quarter : p.now.month;
    const name = periodName(id);
    const section = h === "quarter" ? quarterListing(p, id).section : monthListing(p, id).section;
    const items = h === "quarter" ? quarterListing(p, id).commitments : monthListing(p, id).rocks;
    const word = h === "quarter" ? "commitment" : "rock";
    ledes = section
      ? [
          el(doc, "p", { class: "lede" }, `${name}, ${fmtDate(section.start, p.today)} to ${fmtDate(section.end, p.today)}: ${plural(items.length, word)}, ${items.filter((i) => i.status === "done").length} done.`),
          el(doc, "p", { class: "lede" }, section.focus ? `Focus: ${section.focus}.` : `No focus is written for ${name}.`),
        ]
      : [el(doc, "p", { class: "lede" }, `${name} has no section in the year note. Scaffold it with exo plan period new ${id}.`)];
  }
  const head = el(doc, "div", { class: "region-head" }, el(doc, "h1", {}, `Plan ${p.now.year}`), tools, el(doc, "div", { class: "ledes" }, ...ledes));
  const root = filterTree(h === "year" ? yearTree(m) : horizonTree(m, h), c.state.filter);
  const folded = new Set(c.state.folded);
  const main: Child[] = [head, ...readNotices(c), top];
  let laid: Laid | undefined;
  if (outline) main.push(drawOutline(doc, root, folded, c.state.selected));
  else {
    laid = layTree(root, h, regionWidth(c.hostWidth), folded, c.measure);
    main.push(drawTree(doc, laid, h, c.state.selected));
  }
  if (c.state.filter && root.kids.length === 0) main.push(inlineEmpty(doc, `Nothing on the map holds “${c.state.filter}”.`));
  return { main, side, trail: strategicTrail(), laid, label: "Map" };
}

export { cachedLayout };

// --- the Operational view -------------------------------------------------------------------------

function servesChip(c: ViewCtx, servesId: string | null, circle: string | null): HTMLElement {
  const g = c.model!.goalById(servesId);
  return g ? chip(c.doc, g.key ?? g.title, g.title) : chip(c.doc, circle ?? "No goal");
}

function movedMark(c: ViewCtx, servesId: string | null): HTMLElement {
  const doc = c.doc;
  const mv = servesId ? movedForGoal(c.model!.plan, servesId, c.model!.plan.today) : { tasks: [], tickets: [] };
  return mv.tasks.length + mv.tickets.length > 0
    ? el(doc, "span", {}, glyph(doc, "moved", "done"), el(doc, "span", { class: "lbl" }, "moved"))
    : el(doc, "span", {}, glyph(doc, "still", "warn"), el(doc, "span", { class: "lbl" }, "not moving"));
}

const weekNumber = (w: string): string => `Week ${Number(w.slice(6))}`;
const range = (c: ViewCtx, start: string, end: string): string => `${fmtDate(start, c.model!.plan.today)} to ${fmtDate(end, c.model!.plan.today)}`;

function rowErr(c: ViewCtx, t: Task): string | null {
  return c.rowErrors.get(refs.task(t)) ?? c.rowErrors.get(`${t.path}|${t.text}`) ?? null;
}

function weekRows(c: ViewCtx, tasks: Task[]): HTMLElement[] {
  const byParent = new Map<string, Task[]>();
  for (const t of tasks) if (t.parent !== null) byParent.set(t.parent, [...(byParent.get(t.parent) ?? []), t]);
  const out: HTMLElement[] = [];
  const add = (t: Task, sub: boolean): void => {
    out.push(taskRow(c.doc, t, t.due ? [el(c.doc, "span", { class: t.due < c.model!.plan.today ? "late" : null }, `due ${fmtDate(t.due, c.model!.plan.today)}`)] : [], { sub, pending: c.pending.has(refs.task(t)), error: rowErr(c, t) }));
    for (const k of byParent.get(t.handle) ?? []) add(k, true);
  };
  for (const t of tasks) if (t.parent === null || !tasks.some((x) => x.handle === t.parent)) add(t, t.parent !== null);
  return out;
}

// --- stepping between weeks (change add-map-week-navigation) -----------------------------------------

/** The weekly notes the week level steps through, oldest first: back to the first, forward to the active note, or to the next week's note when it exists. Null without an active note. */
export function weekSteps(p: Plan): { notes: string[]; active: number; last: number } | null {
  const notes = p.weeks.notes.map((n) => n.path);
  const active = p.weeks.active === null ? -1 : notes.indexOf(p.weeks.active);
  if (active < 0) return null;
  const up = p.weeks.upcoming === null ? -1 : notes.indexOf(p.weeks.upcoming);
  return { notes, active, last: up === active + 1 ? up : active };
}

/** Back, forward and This week, for the week shown. */
function weekStepper(c: ViewCtx, shown: string): HTMLElement | null {
  const doc = c.doc;
  const s = weekSteps(c.model!.plan);
  if (s === null) return null;
  const i = s.notes.indexOf(shown);
  const step = (dir: "prev" | "next", label: string, key: string, off: boolean): HTMLElement =>
    el(doc, "button", { type: "button", class: `btn btn-quiet step ${dir}`, "data-week": dir, "data-nav": off ? null : "", tabindex: "-1", disabled: off, "aria-label": label, title: `${label} (${key})` }, glyph(doc, "chev", "chev"));
  return el(
    doc,
    "nav",
    { class: "week-step", "aria-label": "Weeks" },
    step("prev", "Previous week", "[", i <= 0),
    step("next", "Next week", "]", i < 0 || i >= s.last),
    i === s.active ? null : el(doc, "button", { type: "button", class: "btn btn-quiet now", "data-week": "now", "data-nav": "", tabindex: "-1", title: "Back to the active week" }, "This week"),
  );
}

/** Puts the stepper into a level head, before its Focus line. */
function withStepper(c: ViewCtx, head: HTMLElement, shown: string): HTMLElement {
  const nav = weekStepper(c, shown);
  if (nav) head.insertBefore(nav, head.querySelector(".focus"));
  return head;
}

const OUTCOME_WORDS: Record<WeekListingLine["outcome"], string> = { done: "done", dropped: "dropped", carried: "carried", open: "left open" };

/** A line of a week other than the active one: its outcome, its words leading to the line in its note, and where a carried line went. Nothing on it acts. */
function pastRow(doc: Document, l: WeekListingLine, sub: boolean): HTMLElement {
  return el(
    doc,
    "li",
    { class: `row past${l.outcome === "done" ? " done" : ""}${sub ? " sub" : ""}`, "data-outcome": l.outcome },
    el(doc, "span", { class: "gl" }, outcomeGlyph(doc, l.outcome)),
    srcLink(doc, l.path, l.line, l.text, "t", true),
    el(doc, "span", { class: "end" }, l.outcome === "carried" && l.carriedTo ? chip(doc, `→ ${l.carriedTo.slice(5)}`, `Carried to ${weekNumber(l.carriedTo).toLowerCase()}`) : null),
  );
}

function pastRows(doc: Document, lines: WeekListingLine[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  const add = (l: WeekListingLine, sub: boolean): void => {
    out.push(pastRow(doc, l, sub));
    for (const k of lines) if (k.parent === l.handle) add(k, true);
  };
  for (const l of lines) if (l.parent === null || !lines.some((x) => x.handle === l.parent)) add(l, l.parent !== null);
  return out;
}

/** The week level for a weekly note other than the active one: as it stands in its file, read-only. */
function pastWeek(c: ViewCtx, path: string): HTMLElement {
  const doc = c.doc;
  const p = c.model!.plan;
  const text = c.text(path);
  const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
  if (text === null) return level(doc, withStepper(c, levelHead(doc, name, "", ""), path), inlineEmpty(doc, glyph(doc, "none"), "This weekly note could not be read."));
  const l = weekListing(p, path, text);
  const title = l.style === "iso" && l.week ? weekNumber(l.week) : l.name;
  const dates = l.start && l.end ? range(c, l.start, l.end) : "";
  const counts = (["done", "dropped", "carried", "open"] as const).filter((k) => l.counts[k] > 0).map((k) => `${l.counts[k]} ${OUTCOME_WORDS[k]}`).join(", ");
  const head = levelHead(doc, title, dates, counts || "no tasks", l.focus ?? el(doc, "span", { class: "muted" }, "not written"));
  const parts: Child[] = [];
  if (!l.hasSection) parts.push(inlineEmpty(doc, glyph(doc, "none"), el(doc, "span", {}, "This note has no task section.")));
  else {
    const shown = l.lines.filter((x) => matches(c, x.text, x.label, x.project));
    const labels: string[] = [];
    for (const x of shown) {
      const k = x.label ?? x.project ?? "No label";
      if (!labels.includes(k)) labels.push(k);
    }
    for (const k of labels) {
      const ls = shown.filter((x) => (x.label ?? x.project ?? "No label") === k);
      parts.push(group(doc, `past:${k}`, [el(doc, "span", { class: "name" }, k), el(doc, "span", { class: "n" }, String(ls.length))], rows(doc, ...pastRows(doc, ls)), !c.state.closed.includes(`past:${k}`)));
    }
    if (!l.lines.length) parts.push(inlineEmpty(doc, "This week held no task."));
    else if (!shown.length) parts.push(inlineEmpty(doc, `No task of this week holds “${c.state.filter}”.`));
  }
  return el(doc, "section", { class: "level past-week", "data-week-path": path }, withStepper(c, head, path), ...parts);
}

export function operational(c: ViewCtx): Drawn {
  const doc = c.doc;
  const { side, top } = blindSide(c);
  if (c.model === null) {
    const main: Child[] =
      c.error !== null
        ? readNotices(c)
        : [status(doc, "Reading the quarter, month, week and today"), ...[96, 80, 88, 64].map((w, i) => el(doc, "section", { class: "level" }, skHead(doc, w), skRows(doc, [2, 6, 5, 1][i]!)))];
    return { main, side, trail: [VISION, { label: "Operational" }], label: "Map" };
  }
  const p = c.model.plan;
  const today = p.today;
  const main: Child[] = [...readNotices(c), top];

  // Quarter.
  const q = quarterListing(p, p.now.quarter);
  const qName = periodName(p.now.quarter);
  if (q.section) {
    const items = q.commitments.filter((x) => matches(c, x.text, x.serves));
    main.push(
      level(
        doc,
        levelHead(doc, `Quarter ${qName}`, range(c, q.section.start, q.section.end), `${plural(q.commitments.length, "commitment")}, ${q.commitments.filter((x) => x.status === "done").length} done`, q.section.focus ?? el(doc, "span", { class: "muted" }, "not written")),
        items.length
          ? rows(doc, ...items.map((x) => el(doc, "li", { class: `row${x.status === "done" ? " done" : ""}` }, stateGlyph(doc, x.status), refLink(doc, refs.commitment(x), clean(x.text), clean(x.text)), el(doc, "span", { class: "end" }, servesChip(c, x.servesId, x.circle), movedMark(c, x.servesId)))))
          : inlineEmpty(doc, q.commitments.length ? `No ${qName} commitment holds “${c.state.filter}”.` : `${qName} has no commitments yet. Write them under its section in the year note.`),
      ),
    );
  } else
    main.push(level(doc, levelHead(doc, `Quarter ${qName}`, "", "no section"), inlineEmpty(doc, glyph(doc, "none"), el(doc, "span", {}, `${p.now.year} has no ${qName} section yet. Scaffold it with `, code(doc, `exo plan period new ${p.now.quarter}`), ", then write its focus and commitments."))));

  // Month.
  const mo = monthListing(p, p.now.month);
  const mName = periodName(p.now.month);
  if (mo.section) {
    const items = mo.rocks.filter((x) => matches(c, x.text, x.serves));
    main.push(
      level(
        doc,
        levelHead(doc, mName, range(c, mo.section.start, mo.section.end), plural(mo.rocks.length, "rock"), mo.section.focus ?? undefined),
        items.length
          ? rows(
              doc,
              ...items.map((x) => {
                const r = rockParts(x.text);
                const words = frag(doc, r.kind ? el(doc, "span", { class: "kind" }, r.kind) : null, r.kind ? " " : null, r.text);
                return el(doc, "li", { class: `row${x.status === "done" ? " done" : ""}` }, stateGlyph(doc, x.status), refLink(doc, refs.commitment(x), words, clean(x.text)), el(doc, "span", { class: "end" }, servesChip(c, x.servesId, x.circle), movedMark(c, x.servesId)));
              }),
            )
          : inlineEmpty(doc, mo.rocks.length ? `No ${mName} rock holds “${c.state.filter}”.` : `${mName} has no rocks yet.`),
      ),
    );
  } else main.push(level(doc, levelHead(doc, mName, "", "no rocks"), inlineEmpty(doc, glyph(doc, "none"), el(doc, "span", {}, `${mName} has no rocks. Scaffold it with `, code(doc, `exo plan period new ${p.now.month}`), "."))));

  // Week: the active one, or the one the user stepped to.
  const w = p.weeks;
  if (c.week !== null && c.week !== w.active && w.notes.some((n) => n.path === c.week)) main.push(pastWeek(c, c.week));
  else if (w.active === null || w.activeWeek === null)
    main.push(level(doc, levelHead(doc, weekNumber(w.current), "", "no note"), inlineEmpty(doc, glyph(doc, "none"), el(doc, "span", {}, "No weekly note yet. Create it with ", code(doc, "exo week new"), "."))));
  else {
    const wr = weekRange(w.activeWeek);
    const all = p.tasks.filter((t) => t.path === w.active && t.place === "week");
    const open = all.filter((t) => isOpen(t.status) && matches(c, t.text, t.label, t.project));
    const done = all.filter((t) => t.status === "done" && matches(c, t.text, t.label, t.project));
    const text = c.text(w.active);
    const focus = text === null ? null : weekFocus(text, w.active, p.root?.tasksHeading).text;
    const parts: Child[] = [];
    if (!w.currentHasNote && !w.ahead)
      parts.push(
        notice(
          doc,
          "warn",
          `${weekNumber(w.current)} has no note yet.`,
          frag(doc, `Showing the open tasks of ${weekNumber(w.activeWeek).toLowerCase()} until it exists. Create it with `, code(doc, "exo week new"), "."),
        ),
      );
    const labels: string[] = [];
    for (const t of open) {
      const l = t.label ?? t.project ?? "No label";
      if (!labels.includes(l)) labels.push(l);
    }
    for (const l of labels) {
      const ts = open.filter((t) => (t.label ?? t.project ?? "No label") === l);
      parts.push(group(doc, `week:${l}`, [el(doc, "span", { class: "name" }, l), el(doc, "span", { class: "n" }, String(ts.length))], rows(doc, ...weekRows(c, ts)), !c.state.closed.includes(`week:${l}`)));
    }
    if (!open.length) parts.push(inlineEmpty(doc, c.state.filter ? `No open task of the week holds “${c.state.filter}”.` : "Every task of the week is closed. Pull one from an inbox, or add one."));
    if (done.length)
      parts.push(group(doc, "week:done", [el(doc, "span", { class: "name" }, "Done"), el(doc, "span", { class: "n" }, String(done.length))], rows(doc, ...done.map((t) => taskRow(doc, t, t.project ? [chip(doc, t.project)] : [], { pending: c.pending.has(refs.task(t)), error: rowErr(c, t) }))), c.state.opened.includes("week:done")));
    // What waits in the inboxes: a count and the way to the Inbox view, never its rows (change add-map-inbox-view).
    const waiting = inboxTasks(p);
    if (waiting.length) {
      const boxes = new Set(waiting.map((t) => t.projectPath ?? "")).size;
      parts.push(
        el(
          doc,
          "p",
          { class: "inbox-line" },
          glyph(doc, "todo"),
          el(doc, "span", {}, `${plural(waiting.length, "task waits", "tasks wait")} in ${plural(boxes, "inbox", "inboxes")}`),
          el(doc, "button", { class: "btn btn-quiet", type: "button", "data-view": "inbox", "data-nav": "", tabindex: "-1" }, "Open Inbox", " ", el(doc, "kbd", {}, "4")),
        ),
      );
    }
    main.push(
      level(
        doc,
        withStepper(c, levelHead(doc, weekNumber(w.activeWeek), `${fmtDate(wr.start, today)} to ${fmtDate(wr.end, today)}`, `${all.filter((t) => isOpen(t.status)).length} open, ${all.filter((t) => t.status === "done").length} done`, focus ?? el(doc, "span", { class: "muted" }, "not written yet")), w.active),
        ...parts,
      ),
    );
  }

  // Today.
  const day = dayListing(p, today);
  const due = dueOn(p, today);
  const dayName = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
  const todayRows: HTMLElement[] = [
    ...day.tasks.filter((t) => matches(c, t.text)).map((t) => taskRow(doc, t, t.project ? [chip(doc, t.project)] : [], { pending: c.pending.has(refs.task(t)), error: rowErr(c, t) })),
    ...due.tasks.filter((t) => matches(c, t.text)).map((t) => taskRow(doc, t, [...(t.project ? [chip(doc, t.project)] : []), el(doc, "span", {}, "due today")], { pending: c.pending.has(refs.task(t)), error: rowErr(c, t) })),
    ...due.milestones
      .filter((ms) => matches(c, ms.text, ms.project))
      .map((ms) => {
        const pr = c.model!.projectByPath(ms.projectPath);
        return el(
          doc,
          "li",
          { class: "row" },
          glyph(doc, "ms", "", "Milestone"),
          pr ? refLink(doc, refs.project(pr), clean(ms.text), clean(ms.text)) : srcLink(doc, ms.path, ms.line, clean(ms.text), "t", true),
          el(doc, "span", { class: "end" }, chip(doc, ms.project), el(doc, "span", {}, "due today")),
        );
      }),
    ...due.tickets.filter((t) => matches(c, t.title, t.key)).map((t) => ticketRow(doc, fromTicket(t), t.assignee?.name ?? "Unassigned", today)),
  ];
  const count = [day.tasks.length ? `${day.tasks.length} scheduled` : "", due.tasks.length + due.milestones.length + due.tickets.length ? `${due.tasks.length + due.milestones.length + due.tickets.length} due` : ""].filter(Boolean).join(", ") || "0 scheduled";
  main.push(
    level(
      doc,
      levelHead(doc, "Today", `${dayName}, ${fmtDate(today, today)}`, count),
      todayRows.length ? rows(doc, ...todayRows) : null,
      !day.tasks.length ? inlineEmpty(doc, "No task is scheduled for today. A week task lands here with ", code(doc, `[scheduled:: ${today}]`), " on its line.") : null,
    ),
  );
  return { main, side, trail: [VISION, { label: String(p.now.year), place: { view: "strategic", node: null }, horizon: "year" }, { label: qName, place: { view: "strategic", node: null }, horizon: "quarter" }, { label: "Operational" }], label: "Map" };
}

function frag(doc: Document, ...children: Child[]): DocumentFragment {
  const f = doc.createDocumentFragment();
  for (const ch of children) if (ch !== null && ch !== undefined && ch !== false) f.append(typeof ch === "string" ? doc.createTextNode(ch) : ch);
  return f;
}

// --- the Delegated view ---------------------------------------------------------------------------

const attention = (i: DelegatedItem): boolean => i.signals.includes("overdue") || i.signals.includes("due-soon");
const rank = (i: DelegatedItem): number => (i.signals.includes("overdue") ? 0 : i.signals.includes("due-soon") ? 1 : i.signals.includes("stalled") ? 2 : 3);
const byRank = (a: DelegatedItem, b: DelegatedItem): number => rank(a) - rank(b) || (b.days ?? 0) - (a.days ?? 0);

export function delegated(c: ViewCtx): Drawn {
  const doc = c.doc;
  const trail = [VISION, { label: "Delegated" }];
  if (c.model === null) {
    const main: Child[] =
      c.error !== null
        ? [el(doc, "div", { class: "region-head" }, el(doc, "h1", {}, "Delegated")), ...readNotices(c)]
        : [
            el(doc, "div", { class: "region-head", "aria-hidden": "true" }, el(doc, "span", { class: "sk t", style: "width:110px" })),
            status(doc, "Reading the tracker logs"),
            ...[140, 120, 132].map((w, i) => el(doc, "div", { class: "group", "aria-hidden": "true" }, el(doc, "div", { class: "group-h" }, el(doc, "span", { class: "sk t", style: `width:${w}px` })), skRows(doc, [5, 4, 3][i]!, [70, 55, 64, 48, 60]))),
          ];
    return { main, side: null, trail, label: "Map" };
  }
  const m = c.model;
  const p = m.plan;
  const today = p.today;
  const by = c.state.by;
  const urls = new Map<string, string | null>(p.tracker.tickets.map((t) => [`${t.source}\u0000${t.key}`, t.url]));
  const urlOf = (i: DelegatedItem): string | null => (i.key && i.source ? (urls.get(`${i.source}\u0000${i.key}`) ?? null) : null);
  const allItems = m.delegated;
  const main: Child[] = [];
  const people = new Set(allItems.map((i) => normName(i.person.name))).size;
  main.push(el(doc, "div", { class: "region-head" }, el(doc, "h1", {}, "Delegated"), allItems.length ? el(doc, "span", { class: "muted" }, `${allItems.length} open, held by ${plural(people, "person", "people")}`) : null));
  main.push(...readNotices(c));
  for (const s of p.tracker.sources.filter((x) => x.stale))
    main.push(
      notice(
        doc,
        "warn",
        s.hours === null ? `${s.source} was never read in full.` : `${s.source} was last read in full ${Math.round(s.hours)} hours ago.`,
        "Its rows may be out of date. The hourly refresh writes why a read failed to its log.",
      ),
    );
  const skipped = p.tracker.problems;
  if (skipped.length)
    main.push(
      notice(
        doc,
        "error",
        skipped.length === 1 ? "One line of the tracker log was skipped." : `${skipped.length} lines of the tracker log were skipped.`,
        `${skipped
          .slice(0, 3)
          .map((x) => x.message.replace(/^([^:]+):(\d+): /, "$1, line $2: "))
          .join("; ")}${skipped.length > 3 ? `; and ${skipped.length - 3} more` : ""}. Every other row is drawn.`,
      ),
    );
  if (!allItems.length && !c.state.attention) {
    main.push(
      emptyState(
        doc,
        "todo",
        "Nothing is delegated",
        frag(doc, "Tickets that someone else holds, and that you created or watch, appear here after the hourly refresh reads your trackers. A project lists its trackers in its ", code(doc, "tracker"), " property."),
        p.trackers ? button(doc, "Open Trackers", { "data-src": p.trackers.path }) : null,
      ),
    );
    return { main, side: null, trail, label: "Map" };
  }
  const fresh = el(
    doc,
    "div",
    { class: "fresh" },
    ...p.tracker.sources.map((s) => {
      const hhmm = s.lastPull ? new Date(s.lastPull).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: c.tz }) : "never";
      return el(doc, "span", {}, s.stale ? glyph(doc, "warn", "warn", "Stale") : null, s.stale ? `${s.source} read ${s.hours === null ? "never" : `${Math.round(s.hours)} h ago`}` : `${s.source} read ${hhmm}`);
    }),
  );
  main.push(
    el(
      doc,
      "div",
      { class: "toolbar" },
      el(doc, "div", { class: "seg", role: "group", "aria-label": "Group by" }, ...(["person", "project", "state"] as const).map((b) => el(doc, "button", { type: "button", "data-by": b, "aria-pressed": by === b ? "true" : "false" }, b === "person" ? "Person" : b === "project" ? "Project" : "State"))),
      el(doc, "button", { class: "btn btn-quiet", type: "button", "data-attention": "", "aria-pressed": c.state.attention ? "true" : "false" }, "Attention only"),
      fresh,
    ),
  );
  const who = by === "person" ? "Project" : "Person";
  const colOf = (i: DelegatedItem): string => (by === "person" ? (i.project ?? "No project") : i.person.name);
  // People and projects stand in the order given on the Map; the rest by size, as `exo plan delegated` lists them.
  const kind = by === "state" ? null : by;
  const groups = inOrder(
    delegatedGroups(p, m.people, by, c.state.attention)
      .map((g) => ({ ...g, items: g.items.filter((i) => matches(c, i.title, i.key, i.person.name, i.project)) }))
      .filter((g) => g.items.length),
    kind ? c.order[kind] : [],
    (g) => (kind ? orderKey(kind, g.group) : g.group),
  );
  if (!groups.length) {
    main.push(inlineEmpty(doc, c.state.filter ? `No delegated row holds “${c.state.filter}”.` : "Nothing delegated needs attention: no ticket is overdue, due soon or stalled."));
    return { main, side: null, trail, label: "Map" };
  }
  main.push(ticketHead(doc, who));
  const park = by !== "state";
  const shown = (i: DelegatedItem): boolean => !park || i.kind === "task" || i.stateType === "started" || attention(i);
  const row = (i: DelegatedItem): HTMLElement => ticketRow(doc, fromItem(i, urlOf(i)), colOf(i), today);
  const label = (g: { group: string }): string => (by === "state" ? g.group.charAt(0).toUpperCase() + g.group.slice(1) : g.group);
  const active = groups.filter((g) => g.items.some(shown));
  const quiet = groups.filter((g) => !g.items.some(shown));
  for (const g of active) {
    const inWork = g.items.filter(shown).sort(byRank);
    const parked = g.items.filter((i) => !shown(i)).sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
    const over = g.items.filter((i) => i.signals.includes("overdue")).length;
    const stall = g.items.filter((i) => i.signals.includes("stalled")).length;
    const sum = el(
      doc,
      "span",
      { class: "sum" },
      over ? el(doc, "span", {}, glyph(doc, "clock", "danger"), String(over), el(doc, "span", { class: "lbl" }, " overdue")) : null,
      stall ? el(doc, "span", {}, glyph(doc, "pause", "warn"), String(stall), el(doc, "span", { class: "lbl" }, " stalled")) : null,
    );
    const id = `del:${by}:${g.group}`;
    main.push(
      group(
        doc,
        id,
        [el(doc, "span", { class: "name" }, label(g)), el(doc, "span", { class: "n" }, String(g.items.length)), sum],
        rows(doc, ...inWork.map(row), parked.length ? foldRow(doc, `${id}:parked`, glyph(doc, "backlog"), `${plural(parked.length, "ticket")} to do or in backlog`, parked.map(row), null, "more", c.state.opened.includes(`${id}:parked`)) : null),
        !c.state.closed.includes(id),
        kind ? { "data-order": kind, "data-order-key": orderKey(kind, g.group), "data-order-sib": `del:${by}` } : {},
      ),
    );
  }
  if (quiet.length)
    main.push(
      group(
        doc,
        `del:${by}:quiet`,
        [el(doc, "span", { class: "name" }, "Nothing in work"), el(doc, "span", { class: "n" }, by === "person" ? plural(quiet.length, "person", "people") : plural(quiet.length, "group"))],
        rows(
          doc,
          ...quiet.map((g) =>
            foldRow(doc, `del:${by}:quiet:${g.group}`, glyph(doc, "backlog"), label(g), [...g.items].sort((a, b) => (b.days ?? 0) - (a.days ?? 0)).map(row), el(doc, "span", {}, plural(g.items.length, "ticket"), el(doc, "span", { class: "lbl" }, " to do or in backlog")), "person", c.state.opened.includes(`del:${by}:quiet:${g.group}`)),
          ),
        ),
        !c.state.closed.includes(`del:${by}:quiet`),
      ),
    );
  return { main, side: null, trail, label: "Map" };
}

// --- the Inbox view (change add-map-inbox-view) ----------------------------------------------------

/** Rows an opened inbox group shows before the rest fold into one "N more" row. */
export const INBOX_PAGE = 8;
export const UNSORTED = "Unsorted";

/** The open tasks of every inbox: what `exo plan tasks --place inbox` lists (design, decision 2). */
export function inboxTasks(p: Plan): Task[] {
  return p.tasks.filter((t) => t.place === "inbox" && isOpen(t.status));
}

type InboxGroup = { id: string; title: string; path: string | null; status: string | null; circle: string | null; tasks: Task[] };

/** One group per project, by the order given on the Map and then by size; the tasks of no project last, as Unsorted. */
function inboxGroups(c: ViewCtx, tasks: readonly Task[]): InboxGroup[] {
  const m = c.model!;
  const by = new Map<string, InboxGroup>();
  for (const t of tasks) {
    const key = t.projectPath ?? "";
    let g = by.get(key);
    if (!g) {
      const pr = t.projectPath ? m.projectByPath(t.projectPath) : undefined;
      g = t.projectPath
        ? { id: `inboxv:${t.projectPath}`, title: pr?.title ?? t.project ?? t.projectPath, path: t.projectPath, status: pr?.status ?? null, circle: pr?.circle ?? t.circle, tasks: [] }
        : { id: "inboxv:unsorted", title: UNSORTED, path: null, status: null, circle: null, tasks: [] };
      by.set(key, g);
    }
    g.tasks.push(t);
  }
  const projects = inOrder(
    [...by.values()].filter((g) => g.path !== null).sort((a, b) => b.tasks.length - a.tasks.length),
    c.order.project,
    (g) => orderKey("project", g.title),
  );
  const unsorted = by.get("");
  return unsorted ? [...projects, unsorted] : projects;
}

const ageOf = (d: number | null): string => (d === null ? "" : d === 0 ? "today" : `${d}d`);

/** The row's end: ticket key, owner, due (marked when past), age, and the project where the list mixes them. */
function inboxMeta(c: ViewCtx, t: Task, where: boolean): Child[] {
  const doc = c.doc;
  const today = c.model!.plan.today;
  const late = t.due !== null && t.due < today;
  return [
    where ? chip(doc, t.project ?? (t.circle ? `${UNSORTED} · ${t.circle}` : UNSORTED)) : !t.project && t.circle ? chip(doc, t.circle) : null,
    t.ticket ? el(doc, "span", { class: "key" }, t.ticket.key) : null,
    t.owner ? el(doc, "span", {}, t.owner.name) : null,
    t.due
      ? late
        ? el(doc, "span", { class: "sig late" }, glyph(doc, "clock", "danger", "Overdue"), el(doc, "span", { class: "lbl" }, `overdue ${daysBetween(t.due, today)}d`))
        : el(doc, "span", {}, `due ${fmtDate(t.due, today)}`)
      : null,
    t.ageDays !== null ? el(doc, "span", { class: "days", title: t.ageFrom ? `waiting since ${t.ageFrom}` : null }, ageOf(t.ageDays)) : null,
  ];
}

function inboxRow(c: ViewCtx, t: Task, sub: boolean, where = false): HTMLElement {
  return taskRow(c.doc, t, inboxMeta(c, t, where), { pull: true, sub, pending: c.pending.has(refs.task(t)), error: rowErr(c, t) });
}

/** Each top-level task with its subtasks under it, as one cluster of rows. */
function inboxClusters(c: ViewCtx, tasks: readonly Task[]): { rows: HTMLElement[]; n: number }[] {
  const byParent = new Map<string, Task[]>();
  for (const t of tasks) if (t.parent !== null) byParent.set(t.parent, [...(byParent.get(t.parent) ?? []), t]);
  const out: { rows: HTMLElement[]; n: number }[] = [];
  const add = (t: Task, sub: boolean, into: { rows: HTMLElement[]; n: number }): void => {
    into.rows.push(inboxRow(c, t, sub));
    into.n++;
    for (const k of byParent.get(t.handle) ?? []) add(k, true, into);
  };
  for (const t of tasks)
    if (t.parent === null || !tasks.some((x) => x.handle === t.parent)) {
      const cl = { rows: [] as HTMLElement[], n: 0 };
      add(t, t.parent !== null, cl);
      out.push(cl);
    }
  return out;
}

/** A project's inbox as one group: folded until opened, open while the filter holds a match in it (not saved). */
function inboxGroup(c: ViewCtx, g: InboxGroup, inWeek: ReadonlySet<string>): HTMLElement {
  const doc = c.doc;
  const ages = g.tasks.map((t) => t.ageDays).filter((d): d is number => d !== null);
  const clusters = inboxClusters(c, g.tasks);
  const shown = clusters.slice(0, INBOX_PAGE);
  const rest = clusters.slice(INBOX_PAGE);
  const restN = rest.reduce((n, x) => n + x.n, 0);
  const moreId = `inboxv-more:${g.path ?? "unsorted"}`;
  const head: Child[] = [
    el(doc, "span", { class: "name" }, g.title),
    g.path ? chip(doc, g.status ?? "maintain") : null,
    el(doc, "span", { class: "n" }, String(g.tasks.length)),
    el(
      doc,
      "span",
      { class: "sum" },
      g.path && inWeek.has(g.path) ? el(doc, "span", { class: "in-week" }, glyph(doc, "moved", "", "In the week"), el(doc, "span", { class: "lbl" }, " this week")) : null,
      ages.length ? el(doc, "span", { class: "muted" }, `oldest ${ageOf(Math.max(...ages))}`) : null,
    ),
  ];
  const auto = c.state.filter.trim() !== "" && !c.state.opened.includes(g.id);
  const body = rows(
    doc,
    ...shown.flatMap((x) => x.rows),
    rest.length ? foldRow(doc, moreId, glyph(doc, "todo"), `${restN} more`, rest.flatMap((x) => x.rows), null, "more", c.state.opened.includes(moreId) || auto) : null,
  );
  const d = group(doc, g.id, head, body, auto || c.state.opened.includes(g.id));
  if (auto) d.dataset.auto = "";
  return d;
}

export function inbox(c: ViewCtx): Drawn {
  const doc = c.doc;
  const trail = [VISION, { label: "Inbox" }];
  if (c.model === null) {
    const main: Child[] =
      c.error !== null
        ? [el(doc, "div", { class: "region-head" }, el(doc, "h1", {}, "Inbox")), ...readNotices(c)]
        : [
            el(doc, "div", { class: "region-head", "aria-hidden": "true" }, el(doc, "span", { class: "sk t", style: "width:90px" })),
            status(doc, "Reading the inboxes"),
            ...[120, 100, 132].map((w, i) => el(doc, "div", { class: "group", "aria-hidden": "true" }, el(doc, "div", { class: "group-h" }, el(doc, "span", { class: "sk t", style: `width:${w}px` })), skRows(doc, [3, 2, 4][i]!))),
          ];
    return { main, side: null, trail, label: "Map" };
  }
  const p = c.model.plan;
  const by = c.state.inboxBy;
  const allTasks = inboxTasks(p);
  const allGroups = inboxGroups(c, allTasks);
  const main: Child[] = [];
  main.push(el(doc, "div", { class: "region-head" }, el(doc, "h1", {}, "Inbox"), allTasks.length ? el(doc, "span", { class: "muted" }, `${plural(allTasks.length, "task")} in ${plural(allGroups.length, "inbox", "inboxes")}`) : null));
  main.push(...readNotices(c));
  if (!allTasks.length) {
    main.push(emptyState(doc, "todo", "Every inbox is empty", "Nothing waits in a project’s inbox or in Plan/INBOX.md. A task added without a day lands in its project’s inbox.", button(doc, "Add task", { "data-act": "add" })));
    return { main, side: null, trail, label: "Map" };
  }
  const tasks = allTasks.filter((t) => matches(c, t.text, t.ticket?.key, t.project, t.owner?.name));
  main.push(
    el(
      doc,
      "div",
      { class: "toolbar" },
      el(doc, "div", { class: "seg", role: "group", "aria-label": "Group by" }, ...(["circle", "project", "age"] as const).map((b) => el(doc, "button", { type: "button", "data-inbox-by": b, "aria-pressed": by === b ? "true" : "false" }, b === "circle" ? "Circle" : b === "project" ? "Project" : "Oldest first"))),
      el(doc, "span", { class: "muted" }, c.state.filter.trim() ? `${tasks.length} of ${allTasks.length} match` : `${allTasks.length} waiting`),
    ),
  );
  if (!tasks.length) {
    main.push(inlineEmpty(doc, `No inbox task holds “${c.state.filter}”.`));
    return { main, side: null, trail, label: "Map" };
  }
  if (by === "age") {
    const sorted = [...tasks].sort((a, b) => (a.ageDays === null ? 1 : 0) - (b.ageDays === null ? 1 : 0) || (b.ageDays ?? 0) - (a.ageDays ?? 0));
    main.push(rows(doc, ...sorted.map((t) => inboxRow(c, t, false, true))));
    return { main, side: null, trail, label: "Map" };
  }
  const inWeek = new Set(p.tasks.filter((t) => t.place === "week" && t.path === p.weeks.active && isOpen(t.status) && t.projectPath).map((t) => t.projectPath!));
  const groups = inboxGroups(c, tasks);
  if (by === "project") {
    main.push(...groups.map((g) => inboxGroup(c, g, inWeek)));
    return { main, side: null, trail, label: "Map" };
  }
  // By circle: each circle a section of its projects' groups, in the order given on the Map; Unsorted last.
  const names = inOrder(
    p.circles.map((x) => x.name),
    c.order.circle,
    (n) => orderKey("circle", n),
  );
  const projectGroups = groups.filter((g) => g.path !== null);
  const sections: [string, InboxGroup[]][] = names.map((n) => [n, projectGroups.filter((g) => g.circle === n)]);
  const loose = projectGroups.filter((g) => g.circle === null || !names.includes(g.circle));
  if (loose.length) sections.push(["No circle", loose]);
  for (const [name, gs] of sections) {
    if (!gs.length) continue;
    const n = gs.reduce((k, g) => k + g.tasks.length, 0);
    main.push(el(doc, "section", { class: "level inbox-circle" }, levelHead(doc, name, "", `${plural(n, "task")} in ${plural(gs.length, "inbox", "inboxes")}`), ...gs.map((g) => inboxGroup(c, g, inWeek))));
  }
  const unsorted = groups.find((g) => g.path === null);
  if (unsorted) main.push(el(doc, "section", { class: "level inbox-circle" }, levelHead(doc, UNSORTED, "", plural(unsorted.tasks.length, "task")), inboxGroup(c, unsorted, inWeek)));
  return { main, side: null, trail, label: "Map" };
}

// --- node pages -----------------------------------------------------------------------------------

type Prop = [string, Child];

function propsList(doc: Document, props: Prop[]): HTMLElement {
  return el(doc, "dl", { class: "props" }, ...props.flatMap(([k, v]) => [el(doc, "dt", {}, k), el(doc, "dd", {}, v ?? "None")]));
}

const noteName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

function nodeHead(doc: Document, g: Child, title: string, sub: string): HTMLElement {
  return el(doc, "div", { class: "node-head" }, el(doc, "span", { class: "gl" }, g), el(doc, "h1", {}, title), el(doc, "p", {}, sub));
}

function movedSection(c: ViewCtx, goalId: string | null, name: string): HTMLElement {
  const doc = c.doc;
  const p = c.model!.plan;
  const head = levelHead(doc, "Moved in the last two weeks", "", "");
  if (goalId === null) return level(doc, head, inlineEmpty(doc, "It serves no year goal, so nothing can move for it."));
  const mv = movedForGoal(p, goalId, p.today);
  if (!mv.tasks.length && !mv.tickets.length) return level(doc, head, inlineEmpty(doc, `Nothing moved for ${name} in the last two weeks: no task of its projects was done and no ticket changed state.`));
  return level(
    doc,
    levelHead(doc, "Moved in the last two weeks", "", `${plural(mv.tasks.length, "task")} done, ${plural(mv.tickets.length, "ticket")} moved`),
    rows(
      doc,
      ...mv.tasks.map((t) => taskRow(doc, t, [...(t.project ? [chip(doc, t.project)] : []), ...(t.closedOn ? [el(doc, "span", {}, fmtDate(t.closedOn, p.today))] : [])])),
      ...mv.tickets.map((t) => ticketRow(doc, fromTicket(t), t.assignee?.name ?? "Unassigned", p.today)),
    ),
  );
}

function projectRows(c: ViewCtx, list: readonly { path: string; title: string; status: string | null; nextMilestone: { due: string } | null }[]): HTMLElement {
  const doc = c.doc;
  const today = c.model!.plan.today;
  return rows(
    doc,
    ...list.map((pr) =>
      el(
        doc,
        "li",
        { class: "row" },
        projectGlyph(doc, pr.status),
        refLink(doc, `project:${pr.path}`, pr.title, pr.title),
        el(doc, "span", { class: "end" }, el(doc, "span", {}, pr.status ?? "maintain"), pr.nextMilestone ? el(doc, "span", { class: pr.nextMilestone.due < today ? "late" : null }, `next ${fmtDate(pr.nextMilestone.due, today)}`) : null),
      ),
    ),
  );
}

function nodeTrail(c: ViewCtx, e: Element): Crumb[] {
  const m = c.model!;
  return [VISION, ...m.chain(e).map((x) => ({ label: m.label(x), place: { view: c.state.view, node: x.ref } }))];
}

export function nodePage(c: ViewCtx): Drawn {
  const doc = c.doc;
  const ref = c.state.node!;
  if (c.model === null) {
    const main: Child[] =
      c.error !== null
        ? readNotices(c)
        : [
            el(doc, "div", { class: "node-head", "aria-hidden": "true" }, el(doc, "span", { class: "sk", style: "width:20px;height:20px" }), el(doc, "span", { class: "sk t", style: "width:180px;height:18px" })),
            status(doc, "Reading the element"),
            ...[80, 72, 56, 64].map((w, i) => el(doc, "section", { class: "level", "aria-hidden": "true" }, skHead(doc, w), skRows(doc, [4, 1, 5, 4][i]!, [64, 50, 72, 58, 46]))),
          ];
    const side = wide(c) && c.error === null ? el(doc, "aside", { class: "panel", "aria-label": "Properties", "aria-hidden": "true" }, skRows(doc, 6)) : null;
    return { main, side, trail: [VISION, { label: "Reading" }], label: "Map" };
  }
  const m = c.model;
  const e = m.resolve(ref);
  if (e === null)
    return {
      main: [
        ...readNotices(c),
        notice(doc, "error", "This element is gone.", "It was renamed, moved or deleted after the Map read it. Step back, or find it again on the map.", button(doc, "Back", { "data-act": "back" })),
      ],
      side: null,
      trail: [VISION, { label: "Gone" }],
      label: "Map",
    };
  const p = m.plan;
  const today = p.today;
  const src = m.source(e);
  const noteProp: Prop = ["Note", src ? srcLink(doc, src.path, src.line, src.line ? `${noteName(src.path)}, line ${src.line}` : noteName(src.path)) : "None"];
  const goalLink = (id: string | null): Child => {
    const g = m.goalById(id);
    return g ? refLink(doc, refs.goal(g), g.title, g.title, "") : "No year goal";
  };
  const circleLink = (name: string | null): Child => (name ? refLink(doc, refs.circle(name), name, name, "") : "No circle");
  let head: HTMLElement;
  let props: Prop[];
  const body: Child[] = [];
  switch (e.kind) {
    case "circle": {
      const oc = planOutline(p).circles.find((x) => x.circle === e.name);
      const goals = oc?.goals ?? [];
      const projects = p.projects.filter((x) => x.circle === e.name);
      const five = (oc?.vision ?? []).filter((g) => g.horizon === "five-year");
      const someday = (oc?.vision ?? []).filter((g) => g.horizon === "someday");
      head = nodeHead(doc, glyph(doc, "ring", "ink", "Circle"), e.name, "Circle of life");
      props = [["Year goals", String(goals.length)], ["Projects", String(projects.length)], ["Five-year", String(five.length)], noteProp];
      const goalRows = (list: typeof goals): HTMLElement =>
        rows(
          doc,
          ...list.map((g) => {
            const s = p.strategies.filter((x) => x.goalId === g.id);
            return el(doc, "li", { class: "row" }, glyph(doc, "goal", "ink", "Year goal"), refLink(doc, refs.goal(g), g.title, g.title), el(doc, "span", { class: "end" }, s.length ? `${s.filter((x) => x.status === "done").length} of ${s.length} reached` : ""));
          }),
        );
      if (!goals.length && !projects.length && !five.length && !someday.length)
        body.push(level(doc, levelHead(doc, "Nothing planned", "", ""), inlineEmpty(doc, `Nothing is planned in ${e.name}: no year goal, no project and no vision goal. A year goal is a heading in the year note with `, code(doc, `[circle:: ${e.name}]`), ".")));
      if (goals.length) body.push(level(doc, levelHead(doc, `Year goals ${p.now.year}`, "", plural(goals.length, "goal")), goalRows(goals)));
      if (projects.length) body.push(level(doc, levelHead(doc, "Projects", "", plural(projects.length, "project")), projectRows(c, projects)));
      const vrows = (list: typeof five, name: string): HTMLElement =>
        rows(doc, ...list.map((g) => el(doc, "li", { class: "row" }, glyph(doc, name === "five" ? "five" : "goal", "", name === "five" ? "Five-year goal" : "Someday goal"), refLink(doc, refs.goal(g), g.title, g.title), el(doc, "span", { class: "end" }, g.due ? fmtDate(g.due, today) : ""))));
      if (five.length) body.push(level(doc, levelHead(doc, "Five years", "", ""), vrows(five, "five")));
      if (someday.length) body.push(level(doc, levelHead(doc, "Someday", "", ""), vrows(someday, "someday")));
      break;
    }
    case "goal": {
      const g = e.goal;
      const d = goalDetail(p, g);
      const reached = d.strategies.filter((s) => s.status === "done").length;
      head = nodeHead(doc, glyph(doc, g.horizon === "five-year" ? "five" : "goal", "ink", g.horizon === "year" ? "Year goal" : g.horizon === "five-year" ? "Five-year goal" : "Someday goal"), g.title, `${g.horizon === "year" ? `Year goal ${g.year ?? ""}`.trim() : g.horizon === "five-year" ? "Five-year goal" : "Someday goal"}${g.circle ? ` of the ${g.circle} circle` : ""}${g.due ? `, due ${fmtDate(g.due, today)}` : ""}`);
      props = [["Status", g.status], ["Circle", circleLink(g.circle)], ["Due", g.due ? fmtDate(g.due, today) : "None"], ["Reached", d.strategies.length ? `${reached} of ${d.strategies.length}` : "No strategy"], noteProp];
      if (g.horizon === "year") {
        body.push(
          level(
            doc,
            levelHead(doc, "Strategies", "", d.strategies.length ? `${reached} of ${d.strategies.length} reached` : "none"),
            d.strategies.length
              ? rows(
                  doc,
                  ...d.strategies.map((s) => {
                    const late = isOpen(s.status) && s.due !== null && s.due < today;
                    return el(doc, "li", { class: `row${s.status === "done" ? " done" : ""}` }, stateGlyph(doc, s.status), refLink(doc, refs.strategy(s), clean(s.text), clean(s.text)), el(doc, "span", { class: "end" }, s.due ? el(doc, "span", { class: late ? "late" : null }, `${late ? `overdue ${daysBetween(s.due, today)}d, ` : ""}${fmtDate(s.due, today)}`) : null));
                  }),
                )
              : inlineEmpty(doc, "No strategy yet. Strategies are the checkboxes under the goal's heading in the year note."),
          ),
        );
        body.push(
          level(
            doc,
            levelHead(doc, "Commitments and rocks", "", plural(d.commitments.length, "line")),
            d.commitments.length
              ? rows(doc, ...d.commitments.map((x) => el(doc, "li", { class: `row${x.status === "done" ? " done" : ""}` }, stateGlyph(doc, x.status), refLink(doc, refs.commitment(x), clean(x.text), clean(x.text)), el(doc, "span", { class: "end" }, chip(doc, periodName(x.period))))))
              : inlineEmpty(doc, `Nothing in ${periodName(p.now.quarter)} or its months serves ${g.key ?? g.title} yet.`),
          ),
        );
        body.push(level(doc, levelHead(doc, "Projects", "", plural(d.projects.length, "project")), d.projects.length ? projectRows(c, d.projects) : inlineEmpty(doc, "No project serves this goal. A project serves it with its serves property.")));
        body.push(movedSection(c, g.id, g.key ?? g.title));
      }
      break;
    }
    case "strategy": {
      const s = e.strategy;
      const g = m.goalById(s.goalId);
      const late = isOpen(s.status) && s.due !== null && s.due < today;
      head = nodeHead(doc, stateGlyph(doc, s.status), clean(s.text), `Strategy of ${g?.title ?? s.goal}${s.due ? `, ${late ? "overdue since" : "due"} ${fmtDate(s.due, today)}` : ""}`);
      props = [["Goal", goalLink(s.goalId)], ["Status", s.status], ["Due", s.due ? fmtDate(s.due, today) : "None"], noteProp];
      const ps = p.projects.filter((x) => x.servesId === s.goalId);
      body.push(level(doc, levelHead(doc, `Projects of ${g?.key ?? g?.title ?? "its goal"}`, "", plural(ps.length, "project")), ps.length ? projectRows(c, ps) : inlineEmpty(doc, "No project serves its goal.")));
      body.push(movedSection(c, s.goalId, g?.key ?? g?.title ?? "its goal"));
      break;
    }
    case "commitment": {
      const x = e.commitment;
      const g = m.goalById(x.servesId);
      const what = x.kind === "rock" ? `${periodName(x.period)} rock` : `${periodName(x.period)} commitment`;
      head = nodeHead(doc, stateGlyph(doc, x.status), clean(x.text), `${what}${g ? `, serves ${g.key ?? g.title}` : ", serves no year goal"}`);
      props = [["Period", periodName(x.period)], ["Serves", goalLink(x.servesId)], ["Circle", circleLink(x.circle)], ["Status", x.status], noteProp];
      body.push(movedSection(c, x.servesId, g?.key ?? g?.title ?? ""));
      break;
    }
    case "project": {
      const pr = e.project;
      const d = projectDetail(p, pr);
      const g = m.goalById(pr.servesId);
      head = nodeHead(doc, projectGlyph(doc, pr.status), pr.title, g ? `Serves ${g.key ?? g.title}${pr.circle ? `, ${pr.circle} circle` : ""}` : `${pr.circle ? `${pr.circle} circle, ` : ""}serves no year goal`);
      const trackerLinks = pr.tracker.length
        ? frag(
            doc,
            ...pr.tracker.flatMap((u, i) => {
              const k = /\/team\/([A-Za-z0-9]+)/.exec(u) ?? /\/browse\/([A-Za-z0-9-]+)/.exec(u) ?? /\/projects?\/([A-Za-z0-9-]+)/.exec(u);
              return [i ? ", " : "", urlLink(doc, u, k ? k[1]! : u, u, "")];
            }),
          )
        : "None";
      const inboxOpen = d.tasks.filter((t) => t.place === "inbox");
      props = [
        ["Status", pr.status ?? "maintain"],
        ["Serves", goalLink(pr.servesId)],
        ["Circle", circleLink(pr.circle)],
        ["Owner", pr.owner ? pr.owner.name : "You"],
        ["Tracker", trackerLinks],
        ["Inbox", srcLink(doc, pr.inbox, null, inboxOpen.length ? `${plural(inboxOpen.length, "line")} in ${noteName(pr.inbox)}` : noteName(pr.inbox))],
        noteProp,
      ];
      const ms = d.milestones;
      const next = ms.findIndex((x) => isOpen(x.status));
      body.push(
        level(
          doc,
          levelHead(doc, "Roadmap", "", ms.length ? plural(ms.length, "milestone") : "no milestone"),
          ms.length
            ? rows(
                doc,
                ...ms.map((x, i) =>
                  el(
                    doc,
                    "li",
                    { class: `row${x.status === "done" ? " done" : ""}` },
                    glyph(doc, x.status === "done" ? "ms-done" : "ms", x.status === "done" ? "done" : "", x.status === "done" ? "Milestone reached" : "Milestone"),
                    srcLink(doc, x.path, x.line, clean(x.text), "t", true),
                    el(doc, "span", { class: "end" }, i === next ? chip(doc, "next") : null, x.due ? el(doc, "span", { class: i === next && x.due <= today ? "late" : null }, x.due === today && isOpen(x.status) ? "due today" : fmtDate(x.due, today)) : null),
                  ),
                ),
              )
            : inlineEmpty(doc, glyph(doc, "none"), el(doc, "span", {}, "No milestone yet. Add the next one with ", code(doc, `exo plan milestone add "${pr.title}" "…" --due ${p.now.year}-12-31`), ".")),
        ),
      );
      const week = d.tasks.filter((t) => t.place === "week");
      body.push(level(doc, levelHead(doc, "This week", p.weeks.activeWeek ? weekNumber(p.weeks.activeWeek) : "", `${week.length} open`), week.length ? rows(doc, ...weekRows(c, week)) : inlineEmpty(doc, "No task this week. Pull one from the inbox below, or add one.")));
      const inboxRows = inboxOpen.map((t) => taskRow(doc, t, [], { pull: true, pending: c.pending.has(refs.task(t)), error: rowErr(c, t) }));
      body.push(
        level(
          doc,
          levelHead(doc, "Inbox", "", inboxOpen.length ? plural(inboxOpen.length, "line") : "empty"),
          inboxOpen.length
            ? rows(doc, ...inboxRows.slice(0, 8), inboxRows.length > 8 ? foldRow(doc, `inbox:${pr.path}`, glyph(doc, "todo"), `${inboxRows.length - 8} more in the inbox`, inboxRows.slice(8), null, "more", c.state.opened.includes(`inbox:${pr.path}`)) : null)
            : inlineEmpty(doc, `Nothing waits in ${pr.title}’s inbox.`),
        ),
      );
      const others = d.tickets.filter((t) => !t.own);
      const mine = d.tickets.filter((t) => t.own);
      const tRow = (t: Ticket): HTMLElement => ticketRow(doc, fromTicket(t), t.assignee?.name ?? "Unassigned", today);
      body.push(
        level(
          doc,
          levelHead(doc, "Tickets", "", d.tickets.length ? `${d.tickets.length} open` : "none"),
          d.tickets.length
            ? frag(
                doc,
                others.length ? group(doc, `tickets:${pr.path}:others`, [el(doc, "span", { class: "name" }, "Held by others"), el(doc, "span", { class: "n" }, String(others.length))], rows(doc, ...others.map(tRow)), !c.state.closed.includes(`tickets:${pr.path}:others`)) : null,
                mine.length ? group(doc, `tickets:${pr.path}:mine`, [el(doc, "span", { class: "name" }, "Mine"), el(doc, "span", { class: "n" }, String(mine.length))], rows(doc, ...mine.map(tRow)), c.state.opened.includes(`tickets:${pr.path}:mine`)) : null,
              )
            : inlineEmpty(doc, pr.tracker.length ? "No open ticket of its trackers is watched." : "No tracker is linked, so no ticket can show here. Add the project’s board to its tracker property."),
        ),
      );
      break;
    }
    case "task": {
      const t = e.task;
      const pr = m.projectByPath(t.projectPath);
      const place = t.place === "week" ? "This week" : t.place === "inbox" ? "Inbox" : "An earlier week";
      head = nodeHead(doc, stateGlyph(doc, t.status), clean(t.text), `${place}${pr ? `, ${pr.title}` : t.circle ? `, ${t.circle}` : ""}`);
      const ticket = t.ticket ? p.tracker.tickets.find((x) => x.key === t.ticket!.key && (t.ticket!.source === null || x.source === t.ticket!.source)) : undefined;
      props = [
        ["Project", pr ? refLink(doc, refs.project(pr), pr.title, pr.title, "") : "None"],
        ["Place", place],
        ["Label", t.label ?? "None"],
        ["Scheduled", t.scheduled ? fmtDate(t.scheduled, today) : "None"],
        ["Due", t.due ? fmtDate(t.due, today) : "None"],
        ["Owner", t.owner ? t.owner.name : "You"],
        ["Ticket", t.ticket ? (ticket?.url ? urlLink(doc, ticket.url, t.ticket.key, t.ticket.key, "") : t.ticket.key) : "None"],
        noteProp,
      ];
      const open = isOpen(t.status);
      const err = rowErr(c, t);
      body.push(
        el(
          doc,
          "div",
          { class: "node-acts" },
          open || t.status === "done"
            ? el(doc, "button", { class: "btn", type: "button", role: "checkbox", "aria-checked": t.status === "done" ? "true" : "false", "data-check": refs.task(t), "aria-busy": c.pending.has(refs.task(t)) ? "true" : null }, stateGlyph(doc, t.status, false), el(doc, "span", { class: "label" }, t.status === "done" ? "Done" : "Mark done"))
            : null,
          t.place === "inbox" && open ? el(doc, "button", { class: "btn", type: "button", "data-pull": refs.task(t) }, glyph(doc, "pull"), el(doc, "span", { class: "label" }, "Pull into week")) : null,
          src ? el(doc, "button", { class: "btn btn-quiet", type: "button", "data-src": src.path, "data-line": src.line ?? null }, glyph(doc, "out"), el(doc, "span", { class: "label" }, "Open the line")) : null,
        ),
      );
      if (err) body.push(el(doc, "p", { class: "row-error", role: "alert" }, err));
      const kids = p.tasks.filter((x) => x.parent === t.handle && x.path === t.path);
      if (kids.length) body.push(level(doc, levelHead(doc, "Subtasks", "", plural(kids.length, "task")), rows(doc, ...kids.map((k) => taskRow(doc, k, [], { pending: c.pending.has(refs.task(k)), error: rowErr(c, k) })))));
      break;
    }
  }
  const main: Child[] = [...readNotices(c), head];
  const side = wide(c) ? el(doc, "aside", { class: "panel", "aria-label": "Properties" }, el(doc, "div", { class: "panel-h" }, el(doc, "h2", {}, "Properties")), propsList(doc, props)) : null;
  if (!side) main.push(el(doc, "div", { class: "props-phone" }, propsList(doc, props)));
  main.push(...body);
  return { main, side, trail: nodeTrail(c, e), label: m.label(e) };
}

export { frag };
