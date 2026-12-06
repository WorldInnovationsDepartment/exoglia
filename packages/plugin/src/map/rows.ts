// The Map's list parts, as in the approved comps: level heads, groups and folded rows as native
// disclosures (they open by pointer and keyboard with no script), rows of one height, ticket rows,
// notices, empty and loading placeholders (spec "Rows", "Four states for every region").

import { isOpen, type DelegatedItem, type Task, type Ticket } from "@exoglia/core";
import { bare, daysBetween, fmtDate, sentence } from "./fmt.ts";
import { refs } from "./model.ts";
import { el, glyph, stateGlyph, type Child } from "./ui.ts";

export function levelHead(doc: Document, name: string, period: string, count: string, focus?: Child): HTMLElement {
  return el(
    doc,
    "header",
    { class: "level-h" },
    el(doc, "h2", {}, name),
    period ? el(doc, "span", { class: "muted" }, period) : null,
    count ? el(doc, "span", { class: "muted" }, count) : null,
    focus !== undefined && focus !== null && focus !== false ? el(doc, "p", { class: "focus" }, el(doc, "b", {}, "Focus"), " ", focus) : null,
  );
}

export function level(doc: Document, head: HTMLElement, ...body: Child[]): HTMLElement {
  return el(doc, "section", { class: "level" }, head, ...body);
}

/** A group: its head is the disclosure's summary, so it folds without script and from the keyboard. */
export function group(doc: Document, id: string, head: Child[], body: Child, open: boolean, headAttrs: Record<string, string> = {}): HTMLElement {
  return el(
    doc,
    "details",
    { class: "group", open, "data-group": id },
    el(doc, "summary", { class: "group-h", "data-nav": "", tabindex: "-1", ...headAttrs }, glyph(doc, "chev", "chev"), ...head),
    body,
  );
}

/** A row that unfolds into more rows (parked tickets, the rest of an inbox). */
export function foldRow(doc: Document, id: string, lead: Child, label: string, rows: HTMLElement[], end: Child = null, cls = "more", open = false): HTMLElement {
  return el(
    doc,
    "li",
    { class: "fold-row" },
    el(
      doc,
      "details",
      { open, "data-group": id },
      el(doc, "summary", { class: `row ${cls}`, "data-nav": "", tabindex: "-1" }, lead, el(doc, "span", { class: "t" }, label), el(doc, "span", { class: "end" }, end, glyph(doc, "chev", "chev"))),
      el(doc, "ul", { class: "rows" }, ...rows),
    ),
  );
}

export const rows = (doc: Document, ...items: Child[]): HTMLElement => el(doc, "ul", { class: "rows" }, ...items);

export const chip = (doc: Document, text: string, title?: string): HTMLElement => el(doc, "span", { class: "chip", title: title ?? null }, text);

/** A link inside the Map: to an element's node page. */
export function refLink(doc: Document, ref: string, text: Child, title: string, cls = "t"): HTMLElement {
  return el(doc, "a", { class: cls, tabindex: "-1", "data-nav": "", "data-ref": ref, title }, text);
}

/** A link to a note (and a line in it). */
export function srcLink(doc: Document, path: string, line: number | null, text: Child, cls = "", nav = false): HTMLElement {
  return el(doc, "a", { class: cls || null, tabindex: nav ? "-1" : "0", "data-nav": nav ? "" : null, "data-src": path, "data-line": line ?? null, title: path }, text);
}

/** A link out to a tracker's page. */
export function urlLink(doc: Document, url: string | null, text: Child, title: string, cls = "t"): HTMLElement {
  return url
    ? el(doc, "a", { class: cls, href: url, target: "_blank", rel: "noopener noreferrer", tabindex: "-1", "data-nav": "", "data-url": url, title }, text)
    : el(doc, "span", { class: cls, title }, text);
}

export type RowOpts = { pending?: boolean; error?: string | null; pull?: boolean; extra?: Child[]; sub?: boolean };

/** A task row: its check, its words leading to its node page, and the row's end. */
export function taskRow(doc: Document, t: Task, end: Child[] = [], o: RowOpts = {}): HTMLElement {
  const ref = refs.task(t);
  const done = t.status === "done";
  const open = isOpen(t.status);
  const check = open || done
    ? el(doc, "button", { class: "check", type: "button", role: "checkbox", "aria-checked": done ? "true" : "false", "aria-label": `Done: ${t.text}`, "data-check": ref, tabindex: "-1" }, stateGlyph(doc, t.status, false))
    : el(doc, "span", { class: "gl" }, stateGlyph(doc, t.status));
  const pull = o.pull && t.place === "inbox" && open
    ? el(doc, "button", { class: "btn btn-quiet act", type: "button", "data-pull": ref, tabindex: "-1", "aria-label": `Pull into the week: ${t.text}` }, glyph(doc, "pull"), el(doc, "span", { class: "lbl" }, "Pull into week"))
    : null;
  return el(
    doc,
    "li",
    { class: `row${done ? " done" : ""}${o.sub ? " sub" : ""}${o.error ? " has-error" : ""}`, "data-task": ref, "aria-busy": o.pending ? "true" : null },
    check,
    refLink(doc, ref, t.text.replace(/\s*\[[a-z]+::[^\]]*\]/g, "").trim(), t.text),
    el(doc, "span", { class: "end" }, ...end, pull),
    o.error ? el(doc, "span", { class: "row-error", role: "alert" }, o.error) : null,
  );
}

/** The signal of a ticket: overdue first, then due soon, then stalled. */
function signal(doc: Document, signals: readonly string[], due: string | null, today: string): HTMLElement {
  if (signals.includes("overdue") && due)
    return el(doc, "span", { class: "sig late" }, glyph(doc, "clock", "danger", "Overdue"), el(doc, "span", { class: "lbl" }, `overdue ${daysBetween(due, today)}d`));
  if (signals.includes("due-soon")) return el(doc, "span", { class: "sig" }, glyph(doc, "clock", "warn", "Due soon"), el(doc, "span", { class: "lbl" }, due === today ? "due today" : `due ${fmtDate(due, today)}`));
  if (signals.includes("stalled")) return el(doc, "span", { class: "sig stall" }, glyph(doc, "pause", "warn", "Stalled"), el(doc, "span", { class: "lbl" }, "stalled"));
  return el(doc, "span");
}

export type TicketLike = { key: string | null; title: string; state: string; stateType: string; days: number | null; due: string | null; signals: readonly string[]; url: string | null; path: string | null; line: number | null };

export const fromItem = (i: DelegatedItem, url: string | null): TicketLike => ({ key: i.key, title: i.title, state: i.state, stateType: i.stateType, days: i.days, due: i.due, signals: i.signals, url, path: i.path, line: i.line });
export const fromTicket = (t: Ticket): TicketLike => ({ key: t.key, title: t.title, state: t.state, stateType: t.stateType, days: t.daysInState, due: t.due, signals: t.signals, url: t.url, path: t.task?.path ?? null, line: t.task?.line ?? null });

/** A ticket row: state, key, title (to the tracker), the who column, state, signal and days in state. */
export function ticketRow(doc: Document, t: TicketLike, who: string, today: string): HTMLElement {
  const title = bare(t.title);
  const link = t.url ? urlLink(doc, t.url, title, title) : t.path ? srcLink(doc, t.path, t.line, title, "t", true) : el(doc, "span", { class: "t", title }, title);
  return el(
    doc,
    "li",
    { class: "row tk", "data-key": t.key ?? null },
    stateGlyph(doc, t.stateType),
    el(doc, "span", { class: "key" }, t.key ?? "task"),
    link,
    el(doc, "span", { class: "col who", title: who }, who),
    el(doc, "span", { class: "col st" }, sentence(t.state)),
    signal(doc, t.signals, t.due, today),
    el(doc, "span", { class: "days" }, t.days === null ? "" : `${t.days}d`, el(doc, "span", { class: "unit" }, " in state")),
  );
}

export function ticketHead(doc: Document, who: string): HTMLElement {
  return el(
    doc,
    "div",
    { class: "row tk tk-head", "aria-hidden": "true" },
    el(doc, "span"),
    el(doc, "span", {}, "Key"),
    el(doc, "span", {}, "Title"),
    el(doc, "span", {}, who),
    el(doc, "span", {}, "State"),
    el(doc, "span"),
    el(doc, "span", { class: "days" }, "In state"),
  );
}

export function notice(doc: Document, kind: "error" | "warn", title: string, body: Child, action?: HTMLElement | null): HTMLElement {
  return el(
    doc,
    "div",
    { class: `exo-notice${kind === "warn" ? " warn" : ""}`, role: kind === "error" ? "alert" : "status" },
    glyph(doc, kind === "error" ? "error" : "warn", kind === "error" ? "danger" : "warn"),
    el(doc, "div", {}, el(doc, "b", {}, title), body ? el(doc, "p", {}, body) : null),
    action ?? null,
  );
}

export const inlineEmpty = (doc: Document, ...body: Child[]): HTMLElement => el(doc, "p", { class: "inline-empty" }, ...body);
export const code = (doc: Document, text: string): HTMLElement => el(doc, "code", {}, text);

export function emptyState(doc: Document, glyphName: string, title: string, body: Child, action?: HTMLElement | null): HTMLElement {
  return el(doc, "div", { class: "empty" }, glyph(doc, glyphName), el(doc, "h2", {}, title), el(doc, "p", {}, body), action ?? null);
}

export function button(doc: Document, label: string, attrs: Record<string, string | boolean | null> = {}, quiet = false): HTMLButtonElement {
  return el(doc, "button", { class: `btn${quiet ? " btn-quiet" : ""}`, type: "button", ...attrs }, label);
}

/** Loading placeholders shaped like rows. */
export function skRows(doc: Document, n: number, widths = [62, 48, 70, 55, 66]): HTMLElement {
  return el(
    doc,
    "div",
    { "aria-hidden": "true" },
    ...Array.from({ length: n }, (_, i) => el(doc, "div", { class: "sk-row" }, el(doc, "span", { class: "sk-glyph" }), el(doc, "span", { class: "sk", style: `width:${widths[i % widths.length]}%` }), el(doc, "span", { class: "sk" }))),
  );
}

export const skHead = (doc: Document, w: number): HTMLElement => el(doc, "header", { class: "level-h", "aria-hidden": "true" }, el(doc, "span", { class: "sk t", style: `width:${w}px` }));
export const status = (doc: Document, text: string): HTMLElement => el(doc, "p", { class: "sr", role: "status" }, text);
