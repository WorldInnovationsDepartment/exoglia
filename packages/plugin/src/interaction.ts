// Selection by pointer, touch and keyboard for the drawn panels (rules 24, 25). The whole plot is
// the hit area: a mouse selects what is under it; a finger selects on touch and scrubs while it
// drags sideways (vertical swipes scroll the note: the element has `touch-action: pan-y`). The
// selection is written to the panel's footer through ChartContext.select, never a floating
// tooltip. It is cleared when the mouse leaves, on a pointer down outside the chart, when the note
// scrolls, and with Escape. Arrow keys move it while the chart has focus.

export type Pick = { x: number; y: number };

export interface SelectionTarget {
  /** The index under the point (relative to the element's top left), or null for none. */
  pick(p: Pick): number | null;
  /** Number of selectable items (keyboard). */
  count(): number;
  /** Keyboard steps for ArrowLeft / ArrowRight (default 1) and ArrowUp / ArrowDown (default 1). */
  horizontalStep?: number;
  verticalStep?: number;
  /** Shows the selection (index) or clears it (null). */
  apply(index: number | null): void;
  /** Index the keyboard starts from when nothing is selected (default: the last). */
  startIndex?(): number;
}

export class Selection {
  index: number | null = null;
  private readonly off: (() => void)[] = [];

  constructor(
    private readonly el: HTMLElement,
    private readonly target: SelectionTarget,
  ) {
    const doc = el.ownerDocument;
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, type: K | string, fn: (e: any) => void, opts?: AddEventListenerOptions): void => {
      t.addEventListener(type, fn, opts);
      this.off.push(() => t.removeEventListener(type, fn, opts));
    };
    on(el, "pointerdown", (e: PointerEvent) => this.fromPointer(e));
    on(el, "pointermove", (e: PointerEvent) => {
      // A mouse hovers; a finger or pen only scrubs while down.
      if (e.pointerType === "mouse" || e.buttons > 0 || e.pressure > 0) this.fromPointer(e);
    });
    on(el, "pointerleave", (e: PointerEvent) => {
      if (e.pointerType === "mouse") this.set(null);
    });
    on(el, "keydown", (e: KeyboardEvent) => this.onKey(e));
    on(el, "blur", () => this.set(null));
    // Outside pointer downs and scrolling clear (capture: scroll does not bubble).
    on(doc, "pointerdown", (e: Event) => {
      if (this.index !== null && !el.contains(e.target as Node | null)) this.set(null);
    }, { capture: true });
    on(doc, "scroll", () => {
      if (this.index !== null) this.set(null);
    }, { capture: true, passive: true });
  }

  /** Selects `index` (clamped) or clears with null; re-applies when it is unchanged. */
  set(index: number | null): void {
    const n = this.target.count();
    const i = index === null || n === 0 ? null : Math.min(n - 1, Math.max(0, index));
    this.index = i;
    this.target.apply(i);
  }

  /** After a redraw: keep the selection when it is still valid. */
  refresh(): void {
    if (this.index !== null && this.index >= this.target.count()) this.index = null;
    if (this.index !== null) this.target.apply(this.index);
  }

  destroy(): void {
    for (const f of this.off.splice(0)) f();
  }

  private fromPointer(e: PointerEvent): void {
    let r: { left: number; top: number };
    try {
      r = this.el.getBoundingClientRect();
    } catch {
      r = { left: 0, top: 0 };
    }
    const i = this.target.pick({ x: e.clientX - r.left, y: e.clientY - r.top });
    if (i !== this.index) this.set(i);
  }

  private onKey(e: KeyboardEvent): void {
    const n = this.target.count();
    if (n === 0) return;
    const start = this.index ?? (this.target.startIndex?.() ?? n - 1);
    const hs = this.target.horizontalStep ?? 1;
    const v = this.target.verticalStep ?? 1;
    let next: number | null;
    switch (e.key) {
      case "ArrowLeft":
        next = this.index === null ? start : start - hs;
        break;
      case "ArrowRight":
        next = this.index === null ? start : start + hs;
        break;
      case "ArrowUp":
        next = this.index === null ? start : start - v;
        break;
      case "ArrowDown":
        next = this.index === null ? start : start + v;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = n - 1;
        break;
      case "Escape":
        next = null;
        break;
      default:
        return;
    }
    e.preventDefault();
    this.set(next);
  }
}
