// Reordering on the Map: a circle, a project or a person is dragged among its siblings (the circles of
// the vision, the projects under one goal or circle, the groups of the Delegated view). With a mouse
// the drag starts after a few pixels of movement, so a click still opens; on a touch screen it starts
// after a long press, so a swipe still scrolls. A line shows where the item will land. Alt+↑ and Alt+↓
// move the focused item from the keyboard (spec "Keyboard operation").
//
// A reorderable element carries `data-order` (circle, project or person), `data-order-key` (its key in
// the saved order) and `data-order-sib` (its parent: siblings share it).

import type { OrderKind } from "./prefs.ts";

export type Move = { kind: OrderKind; key: string; shown: string[]; moved: string[] };

/** Mouse movement that starts a drag; touch movement that cancels a press (it is a scroll); the long press. */
const MOUSE_SLOP = 5;
const TOUCH_SLOP = 8;
const LONG_PRESS_MS = 400;
const EDGE = 48;
/** The click a browser sends right after the release that ends a drag; a later click is the user's. */
const CLICK_AFTER_DROP_MS = 80;

type Press = { handle: HTMLElement; id: number; x: number; y: number; touch: boolean; timer: number | null };
type Drag = { handle: HTMLElement; id: number; kind: OrderKind; key: string; sibs: HTMLElement[]; at: number; line: HTMLElement };

export class Reorder {
  private press: Press | null = null;
  private drag: Drag | null = null;
  private suppressUntil = 0;
  private readonly cleanups: (() => void)[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly body: HTMLElement,
    private readonly scroller: () => HTMLElement | null,
    private readonly drop: (m: Move) => void,
    /** A drag ended without a move (cancelled, or dropped where it was). */
    private readonly ended: () => void = () => {},
  ) {
    this.on(root, "pointerdown", (e) => this.onDown(e as PointerEvent));
    this.on(root, "pointermove", (e) => this.onMove(e as PointerEvent));
    this.on(root, "pointerup", (e) => this.onUp(e as PointerEvent));
    this.on(root, "pointercancel", () => this.cancel());
    this.on(root, "lostpointercapture", () => this.cancel());
    // While a drag is under way the page must not scroll under the finger, and the long press must not
    // open a menu or select text; the click that ends a drag must not open or fold what was dragged.
    this.on(root, "touchmove", (e) => {
      if (this.drag) e.preventDefault();
    }, { passive: false });
    this.on(root, "contextmenu", (e) => {
      if (this.press || this.drag) e.preventDefault();
    });
    this.on(root, "click", (e) => {
      if (this.now() < this.suppressUntil) {
        e.preventDefault();
        e.stopPropagation();
        this.suppressUntil = 0;
      }
    }, true);
  }

  get active(): boolean {
    return this.drag !== null;
  }

  dispose(): void {
    this.cancel();
    for (const f of this.cleanups.splice(0)) f();
  }

  /** Alt+↑/↓: moves the item `from` stands in by one place. False when it cannot move that way. */
  step(from: HTMLElement, by: -1 | 1): boolean {
    const handle = handleOf(from);
    if (!handle) return false;
    const sibs = this.siblings(handle);
    const i = sibs.indexOf(handle);
    const j = i + by;
    if (i < 0 || j < 0 || j >= sibs.length) return false;
    const shown = sibs.map(keyOf);
    const moved = [...shown];
    [moved[i], moved[j]] = [moved[j]!, moved[i]!];
    this.drop({ kind: handle.dataset.order as OrderKind, key: keyOf(handle), shown, moved });
    return true;
  }

  private on(t: EventTarget, type: string, fn: (e: Event) => void, opts: boolean | AddEventListenerOptions = false): void {
    t.addEventListener(type, fn, opts);
    this.cleanups.push(() => t.removeEventListener(type, fn, opts));
  }

  private now(): number {
    return this.root.ownerDocument.defaultView?.performance.now() ?? Date.now();
  }

  private siblings(handle: HTMLElement): HTMLElement[] {
    const { order, orderSib } = handle.dataset;
    return [...this.body.querySelectorAll<HTMLElement>("[data-order]")].filter((x) => x.dataset.order === order && x.dataset.orderSib === orderSib);
  }

  private onDown(e: PointerEvent): void {
    if (e.button !== 0 || this.drag || this.press) return;
    const t = e.target as HTMLElement;
    // The controls inside a row keep their own job: a fold bead, a check, a pull, a link out.
    if (t.closest("button, input, select, textarea, [data-check], [data-fold], [data-pull], [data-url], [data-src]")) return;
    const handle = t.closest<HTMLElement>("[data-order]");
    if (!handle || !this.body.contains(handle) || this.siblings(handle).length < 2) return;
    const touch = e.pointerType !== "mouse";
    const win = this.root.ownerDocument.defaultView!;
    const press: Press = { handle, id: e.pointerId, x: e.clientX, y: e.clientY, touch, timer: null };
    if (touch) press.timer = win.setTimeout(() => this.start(press, press.y), LONG_PRESS_MS);
    this.press = press;
  }

  private onMove(e: PointerEvent): void {
    const p = this.press;
    if (p && !this.drag && e.pointerId === p.id) {
      const dist = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (p.touch && dist > TOUCH_SLOP) this.clearPress();
      else if (!p.touch && dist > MOUSE_SLOP) this.start(p, e.clientY);
      return;
    }
    if (this.drag && e.pointerId === this.drag.id) {
      e.preventDefault();
      this.autoScroll(e.clientY);
      this.place(e.clientY);
    }
  }

  private onUp(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) {
      this.clearPress();
      return;
    }
    const shown = d.sibs.map(keyOf);
    const from = shown.indexOf(d.key);
    const moved = shown.filter((k) => k !== d.key);
    moved.splice(d.at, 0, d.key);
    this.suppressUntil = this.now() + CLICK_AFTER_DROP_MS;
    this.end();
    if (moved.some((k, i) => k !== shown[i]) && from >= 0) this.drop({ kind: d.kind, key: d.key, shown, moved });
    else this.ended();
  }

  private start(p: Press, y: number): void {
    this.clearPress();
    if (!p.handle.isConnected) return;
    const sibs = this.siblings(p.handle);
    const doc = this.root.ownerDocument;
    const line = doc.createElement("div");
    line.className = "drop-line";
    line.setAttribute("aria-hidden", "true");
    this.body.append(line);
    this.drag = { handle: p.handle, id: p.id, kind: p.handle.dataset.order as OrderKind, key: keyOf(p.handle), sibs, at: 0, line };
    blockOf(p.handle).classList.add("dragging");
    this.root.classList.add("reordering");
    try {
      p.handle.setPointerCapture(p.id);
    } catch {
      // The pointer is gone already: the next event cancels.
    }
    this.place(y);
  }

  /** The place under the pointer: before the first sibling whose middle lies below it. */
  private place(y: number): void {
    const d = this.drag!;
    const others = d.sibs.filter((x) => x !== d.handle);
    const boxes = others.map((x) => blockOf(x).getBoundingClientRect());
    let at = boxes.findIndex((b) => y < b.top + b.height / 2);
    if (at < 0) at = others.length;
    d.at = at;
    const base = this.body.getBoundingClientRect();
    const mine = blockOf(d.handle).getBoundingClientRect();
    const top = at < boxes.length ? boxes[at]!.top - 3 : (boxes[boxes.length - 1]?.bottom ?? mine.bottom) + 1;
    d.line.style.transform = `translate(${Math.round(mine.left - base.left)}px, ${Math.round(top - base.top)}px)`;
    d.line.style.width = `${Math.round(mine.width)}px`;
  }

  private autoScroll(y: number): void {
    const s = this.scroller();
    if (!s) return;
    const r = s.getBoundingClientRect();
    if (y < r.top + EDGE) s.scrollTop -= Math.ceil((r.top + EDGE - y) / 4);
    else if (y > r.bottom - EDGE) s.scrollTop += Math.ceil((y - (r.bottom - EDGE)) / 4);
  }

  private clearPress(): void {
    if (this.press?.timer != null) this.root.ownerDocument.defaultView?.clearTimeout(this.press.timer);
    this.press = null;
  }

  private end(): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    d.line.remove();
    blockOf(d.handle).classList.remove("dragging");
    this.root.classList.remove("reordering");
    try {
      if (d.handle.hasPointerCapture(d.id)) d.handle.releasePointerCapture(d.id);
    } catch {
      // Released already.
    }
  }

  private cancel(): void {
    this.clearPress();
    if (this.drag) {
      this.suppressUntil = this.now() + CLICK_AFTER_DROP_MS;
      this.end();
      this.ended();
    }
  }
}

const keyOf = (x: HTMLElement): string => x.dataset.orderKey ?? "";

/** The reorderable item a focused element stands in: the node, the outline row or the group head. */
export function handleOf(x: HTMLElement): HTMLElement | null {
  return x.closest<HTMLElement>("[data-order]");
}

/** What moves with an item: an outline row with its branch, a group with its rows, a node alone. */
function blockOf(x: HTMLElement): HTMLElement {
  return x.classList.contains("o-row") || x.tagName === "SUMMARY" ? (x.parentElement ?? x) : x;
}
