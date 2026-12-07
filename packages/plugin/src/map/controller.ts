// One open Map: its state, the plan it draws, the shell (views, trail, filter, Add task), the region
// and side panel of the current view or node page, pointer and keyboard operation (spec "Keyboard
// operation"), and the three task actions with their rows changing at once and returning on failure.

import { isOpen, type Task } from "@exoglia/core";
import type { Measure } from "../theme.ts";
import { addTask, checkTask, type NoteFiles, notSaved, pullTask } from "./actions.ts";
import { type Element, MapModel, refs } from "./model.ts";
import type { PlanSnapshot, PlanStore } from "./plan-store.ts";
import { type MapPrefs, moveInOrder, orderedPlan } from "./prefs.ts";
import { type Move, Reorder } from "./reorder.ts";
import { type Horizon, MAX_BACK, type MapState, type NodeRef, type Place, VIEWS, type ViewName } from "./state.ts";
import { cachedLayout } from "./tree.ts";
import { el, glyph, stateGlyph } from "./ui.ts";
import { type Crumb, delegated, type Drawn, inbox, inboxTasks, nodePage, operational, strategic, type ViewCtx, weekSteps } from "./views.ts";

export interface MapHost {
  store: PlanStore;
  files: NoteFiles;
  tz(): string;
  /** Opens a note, at a 1-based line when given, beside the Map. */
  openSource(path: string, line: number | null): void;
  openUrl(url: string): void;
  /** The view state changed: Obsidian saves it with the workspace. */
  saveState(): void;
  /** Folds and order, one object shared by every open Map and kept in the plugin's data file. */
  prefs: MapPrefs;
  /** The prefs changed on this Map: save them and redraw the other Maps. */
  savePrefs(from: MapController): void;
  notice(message: string): void;
  measure(el: HTMLElement): Measure;
}

const VIEW_LABEL: Record<ViewName, string> = { strategic: "Strategic", operational: "Operational", delegated: "Delegated", inbox: "Inbox" };
const ACTIONABLE = "[data-check],[data-pull],[data-fold],[data-ref],[data-src],[data-url],[data-view],[data-horizon],[data-by],[data-inbox-by],[data-attention],[data-attention-go],[data-act],[data-crumb],[data-week]";

export class MapController {
  state: MapState;
  /**
   * The weekly note the Operational view shows in place of the active one, or null for the active week.
   * It lives here, not in the state Obsidian saves, so the Map always opens on the active week (spec
   * "The Map opens on the active week").
   */
  week: string | null = null;
  /** For tests: renders so far and the reason of the last one. */
  readonly stats = { renders: 0, loads: 0 };
  private snap: PlanSnapshot | null = null;
  private model: MapModel | null = null;
  private error: string | null = null;
  private width = 0;
  private measureFn: Measure;
  private readonly rowErrors = new Map<string, string>();
  private readonly pending = new Set<string>();
  private disposed = false;
  private keyboard = false;
  private filterTimer: number | null = null;
  private loading: Promise<void> | null = null;
  private crumbs: Crumb[] = [];
  private readonly doc: Document;
  readonly root: HTMLElement;
  private readonly seg: HTMLElement;
  private readonly trail: HTMLOListElement;
  /** Where each page was scrolled to when it was left, for the way back; the page shown last; where the next page starts. */
  private readonly scrolls = new Map<string, number>();
  private shown: string | null = null;
  private scrollTo: number | null = null;
  private readonly filter: HTMLInputElement;
  private readonly addBtn: HTMLButtonElement;
  private readonly body: HTMLElement;
  private readonly region: HTMLElement;
  private addForm: HTMLFormElement | null = null;
  private readonly cleanups: (() => void)[] = [];
  private readonly reorder: Reorder;
  /** The order the model was built with. */
  private modelOrder = "";
  /** A redraw asked for while an item was being dragged (the 30-second poll): drawn when the drag ends. */
  private deferred = false;

  constructor(
    private readonly host: MapHost,
    readonly container: HTMLElement,
    state: MapState,
  ) {
    this.state = state;
    this.adoptPrefs();
    this.doc = container.ownerDocument;
    const doc = this.doc;
    container.classList.add("exo-map-host");
    this.measureFn = host.measure(container);
    this.seg = el(doc, "nav", { class: "seg", "aria-label": "Views" });
    for (const [i, v] of VIEWS.entries())
      this.seg.append(el(doc, "button", { type: "button", "data-view": v }, VIEW_LABEL[v], v === "inbox" ? el(doc, "span", { class: "n", "data-count": "" }) : null, " ", el(doc, "kbd", {}, String(i + 1))));
    this.trail = el(doc, "ol", { class: "trail" });
    this.filter = el(doc, "input", { type: "search", name: "filter", placeholder: "Filter", autocomplete: "off", spellcheck: "false" });
    this.filter.value = state.filter;
    this.addBtn = el(doc, "button", { class: "btn btn-primary", type: "button", "data-act": "add", "aria-expanded": "false" }, glyph(doc, "plus"), el(doc, "span", { class: "label" }, "Add task"), el(doc, "kbd", {}, "N"));
    this.region = el(doc, "main", { class: "region" });
    this.body = el(doc, "div", { class: "body" }, this.region);
    this.root = el(
      doc,
      "div",
      { class: "exo-map" },
      el(
        doc,
        "header",
        { class: "bar" },
        this.seg,
        el(doc, "nav", { class: "crumbs", "aria-label": "Trail" }, this.trail),
        el(doc, "div", { class: "bar-end" }, el(doc, "label", { class: "field" }, glyph(doc, "search"), el(doc, "span", { class: "sr" }, "Filter the map"), this.filter, el(doc, "kbd", {}, "/")), this.addBtn),
      ),
      this.body,
    );
    container.replaceChildren(this.root);
    this.on(this.root, "click", (e) => this.onClick(e as MouseEvent));
    this.on(this.root, "keydown", (e) => this.onKey(e as KeyboardEvent));
    this.on(this.root, "pointerdown", () => (this.keyboard = false));
    this.on(this.root, "focusin", (e) => this.onFocus(e as FocusEvent));
    this.on(this.root, "toggle", (e) => this.onToggle(e), true);
    this.on(this.filter, "input", () => this.onFilter());
    this.on(this.root, "submit", (e) => this.onSubmit(e as SubmitEvent));
    this.reorder = new Reorder(this.root, this.body, () => this.root.parentElement, (m) => this.onReorder(m), () => {
      if (this.deferred) this.render();
    });
    this.cleanups.push(() => this.reorder.dispose());
    this.render();
    void this.load();
  }

  private on(t: EventTarget, type: string, fn: (e: Event) => void, capture = false): void {
    t.addEventListener(type, fn, capture);
    this.cleanups.push(() => t.removeEventListener(type, fn, capture));
  }

  dispose(): void {
    this.disposed = true;
    if (this.filterTimer !== null) this.doc.defaultView?.clearTimeout(this.filterTimer);
    for (const f of this.cleanups.splice(0)) f();
    this.root.remove();
  }

  /** The state Obsidian restored (after a restart, or a pane's history). Folds come from the prefs, not the tab. */
  replaceState(s: MapState): void {
    this.state = s;
    this.adoptPrefs();
    this.filter.value = s.filter;
    this.render();
  }

  /** The prefs changed elsewhere (another Map, or the data file synced from another device). */
  prefsChanged(): void {
    if (this.disposed) return;
    this.adoptPrefs();
    this.buildModel();
    this.render();
  }

  private adoptPrefs(): void {
    const p = this.host.prefs;
    this.state.folded = [...p.folded];
    this.state.closed = [...p.closed];
    this.state.opened = [...p.opened];
  }

  /** Folds changed on this Map: they go to the prefs, which every Map and every device shares. */
  private saveFolds(): void {
    const p = this.host.prefs;
    p.folded = [...this.state.folded];
    p.closed = [...this.state.closed];
    p.opened = [...this.state.opened];
    this.host.savePrefs(this);
  }

  /** The model of the plan read last, with circles and projects in the order given on the Map. */
  private buildModel(): void {
    const order = JSON.stringify(this.host.prefs.order);
    if (!this.snap || (this.model && order === this.modelOrder)) return;
    this.model = new MapModel(orderedPlan(this.snap.plan, this.host.prefs.order), this.snap.people);
    this.modelOrder = order;
  }

  /** A circle, project or person was moved among its siblings. */
  private onReorder(m: Move): void {
    const p = this.host.prefs;
    p.order = { ...p.order, [m.kind]: moveInOrder(p.order[m.kind], m.shown, m.moved) };
    this.host.savePrefs(this);
    this.buildModel();
    this.render();
  }

  /** The plan as the files are now; `force` re-checks every file first. */
  refresh(force: boolean): Promise<void> {
    if (force) this.host.store.markStale();
    return this.load();
  }

  /** The leaf's width changed. */
  onWidth(width: number): void {
    const w = Math.round(width);
    if (w <= 0 || w === this.width) return;
    this.width = w;
    this.render();
  }

  /** A theme change: the measured widths of text may have changed. */
  themeChanged(): void {
    this.measureFn = this.host.measure(this.container);
    this.render();
  }

  get ready(): boolean {
    return this.snap !== null || this.error !== null;
  }

  private load(): Promise<void> {
    if (this.loading) return this.loading;
    const p = (async () => {
      this.stats.loads++;
      try {
        const snap = await this.host.store.ready();
        if (snap !== this.snap) {
          this.snap = snap;
          this.model = null;
          this.buildModel();
          // A week stepped to that is gone, or that has become the active one, gives way to the active week.
          const w = snap.plan.weeks;
          if (this.week !== null && (this.week === w.active || !w.notes.some((n) => n.path === this.week))) this.week = null;
        }
        this.error = null;
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
      }
      if (!this.disposed) this.render();
    })().finally(() => {
      this.loading = null;
    });
    this.loading = p;
    return p;
  }

  // --- drawing -----------------------------------------------------------------------------------

  private ctx(): ViewCtx {
    return {
      doc: this.doc,
      model: this.model,
      snap: this.snap,
      error: this.error,
      state: this.state,
      hostWidth: this.width || 1280,
      measure: this.measureFn,
      tz: this.host.tz(),
      text: (path) => this.host.store.text(path),
      rowErrors: this.rowErrors,
      pending: this.pending,
      order: this.host.prefs.order,
      week: this.week,
    };
  }

  render(): void {
    if (this.disposed) return;
    // Redrawing under a dragged item would drop it; the drag's end draws.
    if (this.reorder?.active) {
      this.deferred = true;
      return;
    }
    this.deferred = false;
    this.stats.renders++;
    const active = this.doc.activeElement as HTMLElement | null;
    const focusKey = active && this.body.contains(active) ? keyOf(active) : null;
    this.keepUnsavedFolds();
    const c = this.ctx();
    const s = this.state;
    const scroller = this.root.parentElement;
    const top = scroller?.scrollTop ?? 0;
    const page = pageOf(s);
    if (this.shown !== null && this.shown !== page) this.scrolls.set(this.shown, top);
    const d: Drawn = s.node ? nodePage(c) : s.view === "operational" ? operational(c) : s.view === "delegated" ? delegated(c) : s.view === "inbox" ? inbox(c) : strategic(c);
    // The Inbox tab names how many tasks wait (change add-map-inbox-view, decision 8).
    const n = this.seg.querySelector<HTMLElement>("[data-count]");
    if (n) n.textContent = this.model ? ` ${inboxTasks(this.model.plan).length}` : "";
    for (const b of this.seg.querySelectorAll<HTMLElement>("[data-view]")) {
      if (b.dataset.view === s.view && s.node === null) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    this.drawTrail(d.trail);
    this.region.className = `region${!s.node && s.view === "strategic" ? " map" : ""}`;
    this.region.replaceChildren(...d.main.filter((x): x is Node | string => x !== null && x !== undefined && x !== false));
    this.body.replaceChildren(this.region, ...(d.side ? [d.side] : []));
    this.body.className = d.side ? "body" : "body solo";
    for (const x of this.body.querySelectorAll<HTMLDetailsElement>("details[data-group]")) x.dataset.drawn = x.open ? "open" : "closed";
    this.root.dataset.view = s.node ? "node" : s.view;
    if (d.laid) {
      const layout = cachedLayout(d.laid, s.horizon);
      const before = JSON.stringify(s.layout);
      s.layout = layout;
      if (JSON.stringify(layout) !== before) this.host.saveState();
    }
    // The first row is where Tab enters; the focused row keeps focus across a redraw.
    const items = this.items();
    const back = focusKey ? items.find((x) => keyOf(x) === focusKey) : undefined;
    if (back) this.focusItem(back, this.keyboard, false);
    else if (items[0]) items[0].tabIndex = 0;
    // A redraw keeps the reader's place (a tap on a phone must not jump to the top); another page starts at
    // its top, and the way back returns to where that page was left.
    if (scroller) scroller.scrollTop = this.shown === page ? top : (this.scrollTo ?? 0);
    this.scrollTo = null;
    this.shown = page;
  }

  private drawTrail(trail: Crumb[]): void {
    this.crumbs = trail;
    const doc = this.doc;
    this.trail.replaceChildren(
      ...trail.map((t, i) => {
        const last = i === trail.length - 1;
        const up = !last && i < trail.length - 2;
        return el(
          doc,
          "li",
          { class: up ? "up" : null },
          i > 0 ? glyph(doc, "chev") : null,
          last || !t.place ? el(doc, "span", { "aria-current": last ? "page" : null, title: t.label }, t.label) : el(doc, "a", { tabindex: "0", "data-crumb": String(i), title: t.label }, t.label),
        );
      }),
    );
  }

  // --- moving around -----------------------------------------------------------------------------

  /** Goes to a view or a node page, remembering where "back" returns. */
  go(place: Place, horizon?: Horizon): void {
    const s = this.state;
    const same = s.view === place.view && s.node === place.node && (horizon === undefined || horizon === s.horizon);
    if (!same) {
      s.back = [...s.back, { view: s.view, node: s.node }].slice(-MAX_BACK);
      s.view = place.view;
      s.node = place.node;
      if (horizon) s.horizon = horizon;
      if (place.node) s.selected = place.node;
    }
    this.changed(true);
  }

  back(): void {
    const prev = this.state.back.pop();
    if (!prev) return;
    this.scrollTo = this.scrolls.get(pageOf(prev)) ?? 0;
    this.state.view = prev.view;
    this.state.node = prev.node;
    if (prev.node) this.state.selected = prev.node;
    this.changed(true);
  }

  private changed(moved: boolean): void {
    this.host.saveState();
    this.render();
    if (moved && this.keyboard) {
      const first = this.items()[0];
      if (first) this.focusItem(first, true);
    }
  }

  /** The rows and links the arrow keys move between, in order, skipping those in closed groups. */
  items(): HTMLElement[] {
    return [...this.body.querySelectorAll<HTMLElement>("[data-nav]")].filter((x) => visible(x));
  }

  /** Focuses a row; `scroll` false keeps the scroll position (focus given back after a redraw). */
  private focusItem(x: HTMLElement, kb: boolean, scroll = true): void {
    for (const o of this.body.querySelectorAll<HTMLElement>("[data-nav]")) if (o !== x) o.tabIndex = -1;
    for (const o of this.body.querySelectorAll(".kb")) o.classList.remove("kb");
    x.tabIndex = 0;
    if (kb) rowOf(x).classList.add("kb");
    x.focus({ preventScroll: !scroll });
  }

  private current(): HTMLElement | null {
    const a = this.doc.activeElement as HTMLElement | null;
    if (!a || !this.body.contains(a)) return null;
    return a.closest<HTMLElement>("[data-nav]") ?? rowOf(a).querySelector<HTMLElement>("[data-nav]");
  }

  private move(step: number): void {
    const items = this.items();
    if (!items.length) return;
    const cur = this.current();
    const i = cur ? items.indexOf(cur) : -1;
    const next = items[i < 0 ? (step > 0 ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, i + step))]!;
    this.focusItem(next, true);
  }

  /** The element a row stands for. */
  private elementOf(x: HTMLElement | null): Element | null {
    if (!x || !this.model) return null;
    const ref = x.dataset.ref ?? rowOf(x).querySelector<HTMLElement>("[data-ref]")?.dataset.ref ?? x.dataset.check ?? null;
    return ref && ref !== "vision" ? this.model.resolve(ref) : null;
  }

  /** ←: up the cascade, to what the focused row (or the page) serves. */
  private stepUp(): void {
    const m = this.model;
    if (!m) return;
    const page = m.resolve(this.state.node);
    const row = this.elementOf(this.current());
    let from: Element | null = row ?? page;
    if (row && page && m.parent(row) === page.ref) from = page;
    if (!from) return;
    const up = m.parent(from);
    if (up) this.go({ view: this.state.view, node: up });
    else this.go({ view: "strategic", node: null });
  }

  /** →: down the cascade, to the focused row's page. */
  private stepDown(): void {
    const cur = this.current();
    if (!cur) return;
    if (cur.tagName === "SUMMARY") {
      const d = cur.parentElement as HTMLDetailsElement;
      if (!d.open) d.open = true;
      return;
    }
    const e = this.elementOf(cur);
    if (e && e.ref !== this.state.node) this.go({ view: this.state.view, node: e.ref });
  }

  // --- events ------------------------------------------------------------------------------------

  private onFocus(e: FocusEvent): void {
    const t = e.target as HTMLElement;
    const item = t.closest<HTMLElement>("[data-nav]");
    if (!item || !this.body.contains(item)) return;
    for (const o of this.body.querySelectorAll<HTMLElement>("[data-nav]")) if (o !== item) o.tabIndex = -1;
    item.tabIndex = 0;
    if (!this.keyboard) for (const o of this.body.querySelectorAll(".kb")) o.classList.remove("kb");
  }

  private onToggle(e: Event): void {
    const d = e.target as HTMLDetailsElement;
    if (d.tagName !== "DETAILS") return;
    if (this.noteFold(d)) this.saveFolds();
  }

  /**
   * Takes a disclosure's open state into the folds. Returns true when the shared folds changed (the
   * blind-spots disclosure is saved with the tab instead). A group the filter opened is not the user's
   * fold: opening it is not saved (change add-map-inbox-view).
   */
  private noteFold(d: HTMLDetailsElement): boolean {
    const id = d.dataset.group;
    const s = this.state;
    if (id === "blind") {
      if (s.blindOpen !== d.open) {
        s.blindOpen = d.open;
        this.host.saveState();
      }
      return false;
    }
    if (!id) return false;
    if (d.dataset.auto !== undefined && d.open) return false;
    const closed = new Set(s.closed);
    const opened = new Set(s.opened);
    if (d.open) {
      closed.delete(id);
      opened.add(id);
    } else {
      closed.add(id);
      opened.delete(id);
    }
    if (closed.size !== s.closed.length || opened.size !== s.opened.length || [...closed].some((x) => !s.closed.includes(x)) || [...opened].some((x) => !s.opened.includes(x))) {
      s.closed = [...closed];
      s.opened = [...opened];
      return true;
    }
    return false;
  }

  /**
   * Before a redraw replaces the disclosures: a fold the user made whose `toggle` event has not run yet
   * (the browser fires it after the click, and it never reaches the Map once its element is replaced)
   * is taken into the folds. Opening the first group of a short page adds a scrollbar, the width
   * changes, and the redraw would otherwise close the group again. Only a disclosure whose state
   * differs from how it was drawn counts, so folds that came from another Map or device are kept.
   */
  private keepUnsavedFolds(): void {
    let changed = false;
    for (const d of this.body.querySelectorAll<HTMLDetailsElement>("details[data-group][data-drawn]")) {
      if (d.open !== (d.dataset.drawn === "open") && this.noteFold(d)) changed = true;
    }
    if (changed) this.saveFolds();
  }

  private onFilter(): void {
    const win = this.doc.defaultView!;
    if (this.filterTimer !== null) win.clearTimeout(this.filterTimer);
    this.filterTimer = win.setTimeout(() => {
      this.filterTimer = null;
      this.state.filter = this.filter.value;
      this.host.saveState();
      this.render();
    }, 120);
  }

  /** Applies the filter now (Enter in the field, and tests). */
  applyFilter(value: string): void {
    this.filter.value = value;
    this.state.filter = value;
    this.host.saveState();
    this.render();
  }

  private onClick(e: MouseEvent): void {
    const t = (e.target as HTMLElement).closest<HTMLElement>(ACTIONABLE);
    // The root carries data-view for the styles, not as a control: a click that reaches only the root
    // (a group's head, a folded row, a gap) keeps its default, so a disclosure opens and closes.
    if (!t || t === this.root || !this.root.contains(t)) return;
    const d = t.dataset;
    if (d.check !== undefined) {
      e.preventDefault();
      void this.toggleTask(d.check);
    } else if (d.pull !== undefined) {
      e.preventDefault();
      void this.pull(d.pull);
    } else if (d.fold !== undefined) {
      e.preventDefault();
      this.toggleFold(d.fold);
    } else if (d.url !== undefined) {
      e.preventDefault();
      this.host.openUrl(d.url);
    } else if (d.src !== undefined) {
      e.preventDefault();
      this.host.openSource(d.src, d.line ? Number(d.line) : null);
    } else if (d.ref !== undefined) {
      e.preventDefault();
      if (d.ref === "vision") {
        const root = this.model?.plan.root;
        if (this.state.node || this.state.view !== "strategic") this.go({ view: "strategic", node: null });
        else if (root) this.host.openSource(root.path, null);
      } else this.go({ view: this.state.view, node: d.ref });
    } else if (d.view !== undefined) {
      e.preventDefault();
      this.go({ view: d.view as ViewName, node: null });
    } else if (d.horizon !== undefined) {
      e.preventDefault();
      this.state.horizon = d.horizon as Horizon;
      this.changed(false);
    } else if (d.by !== undefined) {
      this.state.by = d.by as MapState["by"];
      this.changed(false);
    } else if (d.inboxBy !== undefined) {
      this.state.inboxBy = d.inboxBy as MapState["inboxBy"];
      this.changed(false);
    } else if (d.attention !== undefined) {
      this.state.attention = !this.state.attention;
      this.changed(false);
    } else if (d.attentionGo !== undefined) {
      e.preventDefault();
      this.state.attention = true;
      this.go({ view: "delegated", node: null });
    } else if (d.crumb !== undefined) {
      e.preventDefault();
      const c = this.crumbs[Number(d.crumb)];
      if (c?.place) this.go(c.place, c.horizon);
    } else if (d.week !== undefined) {
      e.preventDefault();
      if (d.week === "now") this.showWeek(null);
      else this.stepWeek(d.week === "prev" ? -1 : 1);
    } else if (d.act !== undefined) this.act(d.act);
  }

  /** Steps the week level one weekly note back or forward, within the limits the stepper shows. */
  stepWeek(dir: -1 | 1): void {
    const s = this.model ? weekSteps(this.model.plan) : null;
    if (s === null || this.state.view !== "operational" || this.state.node !== null) return;
    const i = s.notes.indexOf(this.week ?? s.notes[s.active]!);
    const j = i + dir;
    if (i < 0 || j < 0 || j > s.last) return;
    this.showWeek(j === s.active ? null : s.notes[j]!);
  }

  /** Shows a weekly note on the week level; null shows the active week. */
  showWeek(path: string | null): void {
    if (path === this.week) return;
    this.week = path;
    this.render();
    // Focus stays on the stepper, so the next step is one key away.
    const nav = this.body.querySelector<HTMLElement>(".week-step");
    if (nav && this.keyboard && !(nav.contains(this.doc.activeElement) && !(this.doc.activeElement as HTMLButtonElement).disabled)) {
      const btn = [...nav.querySelectorAll<HTMLButtonElement>("button")].find((b) => !b.disabled) ?? null;
      if (btn) this.focusItem(btn, true, false);
    }
  }

  private act(a: string): void {
    if (a === "add") this.toggleAdd();
    else if (a === "add-close") this.toggleAdd(false);
    else if (a === "back") this.back();
    else if (a === "retry") void this.refresh(true);
    else if (a === "unfold") {
      this.state.folded = [];
      this.saveFolds();
      this.changed(false);
    } else if (a === "fold-projects" && this.model) {
      this.state.folded = this.model.plan.projects.map((p) => refs.project(p));
      this.saveFolds();
      this.changed(false);
    }
  }

  private toggleFold(id: string): void {
    const f = new Set(this.state.folded);
    if (f.has(id)) f.delete(id);
    else f.add(id);
    this.state.folded = [...f];
    this.saveFolds();
    this.changed(false);
    const bead = [...this.body.querySelectorAll<HTMLElement>("[data-fold]")].find((x) => x.dataset.fold === id);
    const row = bead ? (bead.closest(".o-row")?.querySelector<HTMLElement>("[data-nav]") ?? [...this.body.querySelectorAll<HTMLElement>("[data-id]")].find((x) => x.dataset.id === id)) : null;
    if (row && this.keyboard) this.focusItem(row, true);
  }

  private onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select")) {
      if (e.key === "Escape") {
        e.preventDefault();
        if (t === this.filter) {
          this.applyFilter("");
          this.filter.blur();
          this.keyboard = true;
          this.move(1);
        } else this.toggleAdd(false);
      } else if (e.key === "Enter" && t === this.filter) {
        e.preventDefault();
        this.applyFilter(this.filter.value);
      } else if (e.key === "ArrowDown" && t === this.filter) {
        e.preventDefault();
        this.keyboard = true;
        this.move(1);
      }
      return;
    }
    if (e.metaKey || e.ctrlKey) return;
    this.keyboard = true;
    const cur = this.current();
    let handled = true;
    switch (e.key) {
      case "ArrowDown":
      case "j":
        // Alt+↓ moves a circle, project or person down among its siblings.
        if (e.altKey && e.key === "ArrowDown") {
          if (cur) this.reorder.step(cur, 1);
        } else this.move(1);
        break;
      case "ArrowUp":
      case "k":
        if (e.altKey && e.key === "ArrowUp") {
          if (cur) this.reorder.step(cur, -1);
        } else this.move(-1);
        break;
      case "ArrowRight":
      case "l":
        this.stepDown();
        break;
      case "ArrowLeft":
      case "h":
        if (e.altKey) this.back();
        else this.stepUp();
        break;
      case "Backspace":
        this.back();
        break;
      case "Enter":
        if (cur && cur.tagName !== "SUMMARY" && cur.tagName !== "BUTTON") cur.click();
        else handled = false;
        break;
      case " ":
      case "x": {
        const check = cur ? (cur.dataset.check !== undefined ? cur : rowOf(cur).querySelector<HTMLElement>("[data-check]")) : null;
        if (check) void this.toggleTask(check.dataset.check!);
        else if (e.key === " " && cur && cur.tagName !== "SUMMARY" && cur.tagName !== "BUTTON") {
          const id = rowOf(cur).dataset.id;
          if (id && this.state.view === "strategic" && !this.state.node) this.toggleFold(id);
        } else handled = false;
        break;
      }
      case "o":
        this.openSourceOf(cur);
        break;
      case "p": {
        const pull = cur ? rowOf(cur).querySelector<HTMLElement>("[data-pull]") : null;
        const e2 = this.elementOf(cur);
        if (pull) void this.pull(pull.dataset.pull!);
        else if (e2?.kind === "task" && e2.task.place === "inbox") void this.pull(e2.ref);
        else if (!cur && this.model?.resolve(this.state.node)?.kind === "task") void this.pull(this.state.node!);
        break;
      }
      case "n":
        this.toggleAdd(true);
        break;
      case "[":
      case "]":
        if (this.state.view === "operational" && this.state.node === null) this.stepWeek(e.key === "[" ? -1 : 1);
        else handled = false;
        break;
      case "/":
        this.filter.focus();
        this.filter.select();
        break;
      case "1":
      case "2":
      case "3":
      case "4":
        this.go({ view: VIEWS[Number(e.key) - 1]!, node: null });
        break;
      case "Escape":
        if (this.addForm) this.toggleAdd(false);
        else handled = false;
        break;
      default:
        handled = false;
    }
    if (handled) e.preventDefault();
  }

  /** `o`: the focused row's source (or the page's): a note at its line, or a ticket's page. */
  private openSourceOf(cur: HTMLElement | null): void {
    const row = cur ? rowOf(cur) : null;
    const url = cur?.dataset.url ?? row?.querySelector<HTMLElement>("[data-url]")?.dataset.url;
    if (url) return this.host.openUrl(url);
    const src = cur?.dataset.src !== undefined ? cur : row?.querySelector<HTMLElement>("[data-src]");
    if (src?.dataset.src) return this.host.openSource(src.dataset.src, src.dataset.line ? Number(src.dataset.line) : null);
    const e = this.elementOf(cur) ?? this.model?.resolve(this.state.node) ?? null;
    const at = e && this.model ? this.model.source(e) : null;
    if (at) this.host.openSource(at.path, at.line);
  }

  // --- the three task actions --------------------------------------------------------------------

  private task(ref: NodeRef): Task | null {
    const e = this.model?.resolve(ref);
    return e?.kind === "task" ? e.task : null;
  }

  private rowsFor(ref: NodeRef): HTMLElement[] {
    return [...this.body.querySelectorAll<HTMLElement>("[data-check]")].filter((x) => x.dataset.check === ref);
  }

  private fail(t: Task, message: string): void {
    for (const k of [refs.task(t), `${t.path}|${t.text}`, `pos:${t.path}:${t.line}`]) this.rowErrors.set(k, message);
    this.host.notice(message);
  }

  private clearErrors(t: Task): void {
    for (const k of [refs.task(t), `${t.path}|${t.text}`, `pos:${t.path}:${t.line}`]) this.rowErrors.delete(k);
  }

  /** Check or uncheck: the row flips at once, and flips back with a message when the note cannot be written. */
  async toggleTask(ref: NodeRef): Promise<void> {
    const t = this.task(ref);
    // Only a line of the active week or of an inbox is ever written: past weekly notes are history.
    if (!t || !this.model || this.pending.has(ref) || !(isOpen(t.status) || t.status === "done") || t.place === "history") return;
    const plan = this.model.plan;
    this.clearErrors(t);
    this.pending.add(ref);
    const active = this.doc.activeElement;
    const hadFocus = this.keyboard && active !== null && this.rowsFor(ref).some((b) => rowOf(b).contains(active));
    const next = t.status === "done" ? "todo" : "done";
    const flipped = this.rowsFor(ref).map((b) => {
      const was = { checked: b.getAttribute("aria-checked"), glyph: [...b.childNodes] };
      b.setAttribute("aria-checked", next === "done" ? "true" : "false");
      b.replaceChildren(stateGlyph(this.doc, next, false));
      rowOf(b).classList.toggle("done", next === "done");
      rowOf(b).setAttribute("aria-busy", "true");
      return { b, was };
    });
    const r = await checkTask(this.host.files, plan, t, plan.today);
    this.pending.delete(ref);
    if (!r.ok) {
      for (const { b, was } of flipped) {
        b.setAttribute("aria-checked", was.checked ?? "false");
        b.replaceChildren(...was.glyph);
        rowOf(b).classList.toggle("done", t.status === "done");
        rowOf(b).removeAttribute("aria-busy");
      }
      this.fail(t, notSaved(r, t.path));
    }
    await this.refresh(true);
    if (hadFocus) this.refocusTask(t);
  }

  /** After a keyboard check the row may have moved (to the done tasks): open its group and keep focus on it. */
  private refocusTask(t: Task): void {
    const suffix = `|${t.path}|${t.text}`;
    const check = [...this.body.querySelectorAll<HTMLElement>("[data-check]")].find((x) => x.dataset.check?.endsWith(suffix));
    if (!check) return;
    for (let d = check.closest("details"); d; d = d.parentElement?.closest("details") ?? null) if (!d.open) d.open = true;
    const row = rowOf(check);
    this.focusItem(row.querySelector<HTMLElement>("[data-nav]") ?? check, true);
  }

  /** Pull into the week: the row leaves the inbox at once and comes back with a message on failure. */
  async pull(ref: NodeRef): Promise<void> {
    const t = this.task(ref);
    if (!t || !this.model || this.pending.has(ref) || t.place !== "inbox") return;
    const plan = this.model.plan;
    this.clearErrors(t);
    this.pending.add(ref);
    const row = [...this.body.querySelectorAll<HTMLElement>("[data-pull]")].find((x) => x.dataset.pull === ref);
    const li = row ? rowOf(row) : null;
    li?.classList.add("moving");
    li?.setAttribute("aria-busy", "true");
    const r = await pullTask(this.host.files, plan, t, plan.today);
    this.pending.delete(ref);
    if (!r.ok) {
      li?.classList.remove("moving");
      li?.removeAttribute("aria-busy");
      this.fail(t, notSaved(r, r.code === "no-week" ? (plan.weeks.active ?? t.path) : t.path));
    } else this.host.notice(`Pulled into ${r.note.slice(r.note.lastIndexOf("/") + 1).replace(/\.md$/, "")}`);
    await this.refresh(true);
  }

  // --- Add task ------------------------------------------------------------------------------------

  toggleAdd(open = !this.addForm): void {
    if (!open) {
      this.addForm?.remove();
      this.addForm = null;
      this.addBtn.setAttribute("aria-expanded", "false");
      this.addBtn.focus();
      return;
    }
    if (this.addForm) {
      this.addForm.querySelector<HTMLInputElement>("input[name=text]")?.focus();
      return;
    }
    const doc = this.doc;
    const m = this.model;
    const page = m?.resolve(this.state.node) ?? null;
    const here = page ? (m!.chain(page).find((x) => x.kind === "project") ?? m!.chain(page).find((x) => x.kind === "circle") ?? null) : null;
    const projects = (m?.plan.projects ?? []).filter((p) => p.status !== "dropped");
    const select = el(
      doc,
      "select",
      { name: "where" },
      el(doc, "option", { value: "" }, "No project"),
      el(doc, "optgroup", { label: "Projects" }, ...projects.map((p) => el(doc, "option", { value: `p:${p.path}`, selected: here?.kind === "project" && here.project.path === p.path }, p.title))),
      el(doc, "optgroup", { label: "Circles" }, ...(m?.plan.circles ?? []).map((c) => el(doc, "option", { value: `c:${c.name}`, selected: here?.kind === "circle" && here.name === c.name }, c.name))),
    );
    const text = el(doc, "input", { name: "text", type: "text", placeholder: "A task for this week", autocomplete: "off", required: true });
    this.addForm = el(
      doc,
      "form",
      { class: "exo-add", "aria-label": "Add a task" },
      el(doc, "label", { class: "field grow" }, el(doc, "span", { class: "sr" }, "Task"), text),
      el(doc, "label", { class: "field" }, el(doc, "span", { class: "sr" }, "Project or circle"), select),
      el(doc, "label", { class: "field" }, el(doc, "span", { class: "sr" }, "Due"), el(doc, "input", { name: "due", type: "date" })),
      el(doc, "label", { class: "field" }, el(doc, "span", { class: "sr" }, "Owner"), el(doc, "input", { name: "owner", type: "text", placeholder: "Owner", autocomplete: "off" })),
      el(doc, "button", { class: "btn btn-primary", type: "submit" }, el(doc, "span", { class: "label" }, "Add")),
      el(doc, "button", { class: "btn btn-quiet", type: "button", "data-act": "add-close" }, "Cancel"),
      el(doc, "p", { class: "form-msg", role: "status" }),
    );
    this.root.insertBefore(this.addForm, this.body);
    this.addBtn.setAttribute("aria-expanded", "true");
    text.focus();
  }

  private async onSubmit(e: SubmitEvent): Promise<void> {
    const form = e.target as HTMLFormElement;
    if (form !== this.addForm) return;
    e.preventDefault();
    await this.submitAdd();
  }

  /** Writes the task the form holds (also the tests' entry point). */
  async submitAdd(): Promise<boolean> {
    const form = this.addForm;
    const m = this.model;
    if (!form || !m) return false;
    const val = (n: string): string => (form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name=${n}]`)?.value ?? "").trim();
    const msg = form.querySelector<HTMLElement>(".form-msg")!;
    const input = form.querySelector<HTMLInputElement>("input[name=text]")!;
    const where = val("where");
    const project = where.startsWith("p:") ? m.plan.projects.find((p) => p.path === where.slice(2)) : undefined;
    const circle = where.startsWith("c:") ? where.slice(2) : undefined;
    form.setAttribute("aria-busy", "true");
    const r = await addTask(this.host.files, m.plan, { text: val("text"), project, circle, due: val("due") || undefined, owner: val("owner") || undefined }, m.plan.today);
    form.removeAttribute("aria-busy");
    if (!r.ok) {
      msg.textContent = r.code === "changed" ? notSaved(r, m.plan.weeks.active ?? "") : `Not added: ${r.message}`;
      input.setAttribute("aria-invalid", "true");
      return false;
    }
    this.host.notice(`Added to ${r.note.slice(r.note.lastIndexOf("/") + 1).replace(/\.md$/, "")}`);
    this.toggleAdd(false);
    await this.refresh(true);
    return true;
  }
}

/** The row an item belongs to: the unit that is marked when it has keyboard focus. */
function rowOf(x: HTMLElement): HTMLElement {
  return x.closest<HTMLElement>(".row, .o-row, .node, .bs, .group-h, .node-acts, li") ?? x;
}

/** False for an element inside a closed disclosure (its own summary excepted). */
function visible(x: HTMLElement): boolean {
  let n: HTMLElement | null = x;
  while (n) {
    const det: HTMLDetailsElement | null = n.parentElement?.closest("details") ?? null;
    if (!det) return true;
    const summary: HTMLElement | null = n.closest("summary");
    const isOwnSummary = summary !== null && summary.parentElement === det;
    if (!det.open && !isOwnSummary) return false;
    n = det;
  }
  return true;
}

/** What identifies a row across a redraw. */
/** A page of the Map, for its scroll position: a node page or a view. */
function pageOf(p: { view: string; node: string | null }): string {
  return p.node ? `page ${p.node}` : `view ${p.view}`;
}

function keyOf(x: HTMLElement | null): string | null {
  if (!x) return null;
  const d = x.dataset;
  if (d.ref) return `ref:${d.ref}`;
  if (d.check) return `check:${d.check}`;
  if (d.url) return `url:${d.url}`;
  if (d.src) return `src:${d.src}:${d.line ?? ""}`;
  if (d.week) return `week:${d.week}`;
  const g = x.parentElement?.dataset.group;
  if (x.tagName === "SUMMARY" && g) return `group:${g}`;
  return null;
}
