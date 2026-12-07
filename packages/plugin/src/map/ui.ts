// Plain DOM for the Map: one element builder and the glyphs. A glyph's shape is the state and colour
// only repeats it (spec "State is never shown by colour alone"); a label for assistive technology
// travels with it.

type Attrs = Record<string, string | number | boolean | null | undefined>;
export type Child = Node | string | null | undefined | false;

/** An element with attributes and children; `false`, `null` and `undefined` children are skipped. */
export function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") e.className = String(v);
    else if (k === "text") e.textContent = String(v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  append(e, ...children);
  return e;
}

export function append(parent: Element | DocumentFragment, ...children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    parent.append(typeof c === "string" ? parent.ownerDocument!.createTextNode(c) : c);
  }
}

export function frag(doc: Document, ...children: Child[]): DocumentFragment {
  const f = doc.createDocumentFragment();
  append(f, ...children);
  return f;
}

const SVG = "http://www.w3.org/2000/svg";

// Each glyph: its shapes on a 16-unit grid. `f:` marks a filled shape.
const GLYPHS: Record<string, string[]> = {
  todo: ["c:8,8,5.75"],
  backlog: ["c:8,8,5.75,dash"],
  started: ["c:8,8,5.75", "f:M8 4.25a3.75 3.75 0 0 1 0 7.5z"],
  done: ["c:8,8,5.75", "M5.4 8.2l1.8 1.8 3.4-3.7"],
  cancel: ["c:8,8,5.75", "M5.6 10.4l4.8-4.8"],
  root: ["c:8,8,5.75", "fc:8,8,2.4"],
  ring: ["c:8,8,5.75", "c:8,8,2.6"],
  goal: ["M8 2.25 13.75 8 8 13.75 2.25 8z"],
  five: ["M8 2.25 13.75 8 8 13.75 2.25 8z", "M4.75 8h6.5"],
  none: ["M8 2.25 13.75 8 8 13.75 2.25 8z,dash"],
  ms: ["M8 3.25 12.75 8 8 12.75 3.25 8z"],
  "ms-done": ["M8 3.25 12.75 8 8 12.75 3.25 8z", "f:M8 5.5 10.5 8 8 10.5 5.5 8z"],
  "p-focus": ["r:2.75,2.75,10.5,10.5,2.5", "fr:5.25,5.25,5.5,5.5,1.2"],
  "p-active": ["r:2.75,2.75,10.5,10.5,2.5", "M5.5 10.5h5"],
  "p-maintain": ["r:2.75,2.75,10.5,10.5,2.5"],
  warn: ["M8 2.6 13.9 13H2.1z", "M8 6.6v3", "fc:8,11.3,.85"],
  clock: ["c:8,8,5.75", "M8 5v3.2l2.1 1.3"],
  pause: ["M6 4.5v7M10 4.5v7"],
  moved: ["M4.5 11.5l7-7M6.5 4.5h5v5"],
  still: ["M3.5 8h9"],
  chev: ["M6 3.5 10.5 8 6 12.5"],
  search: ["c:7,7,4.25", "M10.2 10.2 13.5 13.5"],
  plus: ["M8 3.25v9.5M3.25 8h9.5"],
  pull: ["M8 2.5v7M5 6.5l3 3 3-3M2.75 10.5v2.75h10.5V10.5"],
  error: ["c:8,8,5.75", "M8 5v3.5", "fc:8,10.9,.85"],
  out: ["M9.5 2.75h3.75V6.5M13.25 2.75 8 8M11.5 9.5v3.75H2.75V4.5H6.5"],
};

function shape(doc: Document, spec: string): SVGElement {
  const dash = spec.endsWith(",dash");
  const s = dash ? spec.slice(0, -5) : spec;
  let node: SVGElement;
  const fill = s.startsWith("f");
  const body = fill ? s.slice(1) : s;
  if (body.startsWith("c:")) {
    const [cx, cy, r] = body.slice(2).split(",");
    node = doc.createElementNS(SVG, "circle") as SVGElement;
    node.setAttribute("cx", cx!);
    node.setAttribute("cy", cy!);
    node.setAttribute("r", r!);
  } else if (body.startsWith("r:")) {
    const [x, y, w, h, rx] = body.slice(2).split(",");
    node = doc.createElementNS(SVG, "rect") as SVGElement;
    for (const [k, v] of [["x", x], ["y", y], ["width", w], ["height", h], ["rx", rx]] as const) node.setAttribute(k, v!);
  } else {
    node = doc.createElementNS(SVG, "path") as SVGElement;
    node.setAttribute("d", body.startsWith(":") ? body.slice(1) : body.replace(/^:/, ""));
  }
  if (fill) node.setAttribute("class", "fill");
  if (dash) node.setAttribute("stroke-dasharray", s.startsWith("c:") ? "2 2.5" : "2 2.2");
  return node;
}

/** A glyph (and, with a label, its text for assistive technology). */
export function glyph(doc: Document, name: string, cls = "", label = ""): DocumentFragment {
  const svg = doc.createElementNS(SVG, "svg") as SVGSVGElement;
  svg.setAttribute("class", `g ${cls}`.trim());
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const s of GLYPHS[name] ?? GLYPHS.todo!) svg.append(shape(doc, s));
  const f = doc.createDocumentFragment();
  f.append(svg);
  if (label) f.append(el(doc, "span", { class: "sr", text: label }));
  return f;
}

const STATE: Record<string, [string, string, string]> = {
  backlog: ["backlog", "", "Backlog"],
  todo: ["todo", "", "To do"],
  started: ["started", "started", "In progress"],
  done: ["done", "done", "Done"],
  dropped: ["cancel", "", "Dropped"],
  cancelled: ["cancel", "", "Cancelled"],
  carried: ["moved", "", "Carried"],
};

const OUTCOME: Record<string, [string, string, string]> = {
  done: ["done", "done", "Done"],
  dropped: ["cancel", "", "Dropped"],
  carried: ["moved", "", "Carried"],
  open: ["todo", "", "Left open"],
};

/** The glyph of what became of a line of a past week, with its label. */
export function outcomeGlyph(doc: Document, outcome: string): DocumentFragment {
  const [n, c, l] = OUTCOME[outcome] ?? OUTCOME.open!;
  return glyph(doc, n, c, l);
}

/** The glyph of a task's or ticket's state, with its label. */
export function stateGlyph(doc: Document, state: string, withLabel = true): DocumentFragment {
  const [n, c, l] = STATE[state] ?? STATE.todo!;
  return glyph(doc, n, c, withLabel ? l : "");
}

export function projectGlyph(doc: Document, status: string | null): DocumentFragment {
  const s = status ?? "maintain";
  return glyph(doc, s === "focus" ? "p-focus" : s === "active" ? "p-active" : "p-maintain", "ink", `Project, ${s}`);
}
