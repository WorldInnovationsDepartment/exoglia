// One panel: the shell of design decision 10 (title left, body of a fixed height, one footer line;
// states loading, empty, error, full) and its refresh cycle. No `obsidian` import here: main.ts
// wraps a Panel in a MarkdownRenderChild, and tests drive it with a plain DOM.
//
// Every step runs inside this panel's own guard: whatever fails (YAML, binding, the validator,
// SQL, the engine, reading the vault, a renderer) is shown in this panel only.

import { parsePanelBlock, runPanel, type PanelRun, type PanelSource, type PanelSpec } from "@exoglia/core";
import { h } from "./dom.ts";
import { dataAsOfText, foldNotices, panelNotices, periodLabel, rangeText } from "./format.ts";
import {
  currentPeriodLabel,
  isDrawnType,
  periodOf,
  type ChartContext,
  type ChartHandle,
  type ChartOptions,
  type ChartRenderer,
  type ChartRenderers,
  type DrawnChart,
} from "./renderers.ts";
import { renderTable } from "./table.ts";
import { renderValues } from "./values.ts";

export type PanelState = "loading" | "empty" | "error" | "full";

/** An engine start failure, told apart from other failures so the panel can say what failed. */
export class EngineError extends Error {}

export type PropertiesResult = { ok: true; properties: Record<string, unknown> } | { ok: false; message: string };

/** What a panel needs from the plugin. */
export interface PanelHost {
  store: {
    ready(maxAgeMs?: number): Promise<void>;
    snapshot(): { source: PanelSource; version: number } | null;
    readonly version: number;
  };
  /** The note's properties, read with core's front matter parser (what `exo panel` binds). */
  properties(path: string, maxAgeMs?: number): Promise<PropertiesResult>;
  /** The last properties read for the note, without waiting (for a synchronous first paint). */
  peekProperties(path: string): PropertiesResult | undefined;
  /** Results by (data version, today, properties, block text). */
  results: Map<string, PanelRun>;
  renderers: ChartRenderers;
  today(): string;
  now(): Date;
  unregister(panel: Panel): void;
  /** Called each time a panel runs its query (a result cache miss); counts queries for tests. */
  queried?(): void;
}

/** Re-check files at most this often when panels are merely re-created (Live Preview). */
export const RECREATE_MAX_AGE_MS = 2000;
const RESULT_CACHE_MAX = 300;
/**
 * The last laid-out width per note and block. Live Preview re-creates a block detached (width 0):
 * a drawn panel paints its cached result at the remembered width at once, and the ResizeObserver
 * corrects it when the block is attached, instead of showing the loading placeholder again.
 */
const lastWidths = new Map<string, number>();
const WIDTHS_MAX = 300;

type Outcome = { kind: "run"; run: PanelRun; version: number } | { kind: "failure"; message: string };

export function resultKey(version: number, today: string, properties: Record<string, unknown>, block: string): string {
  let props: string;
  try {
    props = JSON.stringify(properties);
  } catch {
    props = String(Math.random()); // not cacheable
  }
  return `${version}\u0001${today}\u0001${props}\u0001${block}`;
}

function cacheResult(cache: Map<string, PanelRun>, key: string, run: PanelRun): void {
  cache.delete(key);
  cache.set(key, run);
  while (cache.size > RESULT_CACHE_MAX) cache.delete(cache.keys().next().value!);
}

function outcomeSignature(o: Outcome): string {
  if (o.kind === "failure") return `failure\u0001${o.message}`;
  const r = o.run;
  if (!r.ok) return JSON.stringify(["error", r.code, r.message, r.dataAsOf, r.notices.map((n) => n.message)]);
  return JSON.stringify(["ok", r.panel, r.params, r.columns, r.rows, r.truncated, r.dataAsOf, r.notices.map((n) => n.message)]);
}

export class Panel {
  readonly root: HTMLElement;
  readonly body: HTMLElement;
  readonly foot: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly doc: Document;
  private readonly spec: PanelSpec | null;
  state: PanelState = "loading";
  /** The run currently shown (null before the first result or after a failure). */
  lastRun: PanelRun | null = null;
  /** The data version of what is shown. */
  shownVersion = -1;
  /** How many times the body content was replaced (tests: a refresh with equal rows changes nothing). */
  paints = 0;
  private shownSig: string | null = null;
  private pendingDraw: Outcome | null = null;
  private handle: ChartHandle | null = null;
  private handleType: string | null = null;
  private handleRenderer: ChartRenderer | null = null;
  private width = 0;
  private footBase = "";
  private footTitle = "";
  private selection: string | null = null;
  private running = false;
  private again = false;
  private ro: ResizeObserver | null = null;
  disposed = false;

  constructor(
    private readonly host: PanelHost,
    readonly block: string,
    container: HTMLElement,
    readonly sourcePath: string,
  ) {
    this.doc = container.ownerDocument;
    const parsed = parsePanelBlock(block);
    this.spec = parsed.ok ? parsed.value : null;
    const type = this.spec?.type ?? "unknown";
    this.root = h(this.doc, "div", `exo-panel exo-type-${type}${this.spec?.goal != null ? " exo-has-goal" : ""}`);
    const head = h(this.doc, "div", "exo-panel-head");
    this.titleEl = h(this.doc, "div", "exo-panel-title", this.spec?.title ?? "");
    head.append(this.titleEl);
    if (!this.spec?.title) head.classList.add("exo-hidden");
    this.body = h(this.doc, "div", "exo-panel-body");
    this.foot = h(this.doc, "div", "exo-panel-foot");
    this.root.append(head, this.body, this.foot);
    container.append(this.root);
    this.setState("loading");
    this.body.append(h(this.doc, "div", "exo-placeholder"));
  }

  /** First paint (from the result cache when possible), then a refresh; and the ResizeObserver. */
  start(): void {
    try {
      const props = this.host.peekProperties(this.sourcePath);
      const snap = this.host.store.snapshot();
      if (props?.ok && snap) {
        const hit = this.host.results.get(resultKey(snap.version, this.host.today(), props.properties, this.block));
        if (hit) this.show({ kind: "run", run: hit, version: snap.version });
      }
    } catch {
      /* the refresh below reports it */
    }
    this.observe();
    void this.refresh(RECREATE_MAX_AGE_MS);
  }

  /** Re-runs the panel; the old content stays until the new result is ready. Never throws. */
  async refresh(maxAgeMs = 0): Promise<void> {
    if (this.disposed) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      let age = maxAgeMs;
      do {
        this.again = false;
        const outcome = await this.compute(age);
        age = 0;
        if (this.disposed) return;
        this.show(outcome);
      } while (this.again && !this.disposed);
    } catch (e) {
      this.showFailure(`the panel failed: ${message(e)}`);
    } finally {
      this.running = false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.ro?.disconnect();
    } catch {
      /* ignore */
    }
    this.ro = null;
    this.destroyHandle();
    this.host.unregister(this);
  }

  /** The workspace `css-change` event: drawn panels re-read their colours. */
  themeChanged(): void {
    if (!this.handle) return;
    try {
      this.handle.themeChanged(this.chartContext());
    } catch (e) {
      this.showFailure(`the chart failed: ${message(e)}`);
    }
  }

  /** The default renderer changed (the setting): redraw the shown result, without a query. */
  rendererChanged(): void {
    if (this.disposed) return;
    const o: Outcome | null = this.pendingDraw ?? (this.lastRun ? { kind: "run", run: this.lastRun, version: this.shownVersion } : null);
    if (!o) return;
    this.shownSig = null;
    this.show(o);
  }

  get connected(): boolean {
    return this.root.isConnected;
  }

  // -------------------------------------------------------------------------------------------

  private async compute(maxAgeMs: number): Promise<Outcome> {
    try {
      await this.host.store.ready(maxAgeMs);
    } catch (e) {
      if (e instanceof EngineError) return { kind: "failure", message: `The SQL engine could not start: ${e.message}` };
      return { kind: "failure", message: `Could not read the metrics files: ${message(e)}` };
    }
    const props = await this.host.properties(this.sourcePath, maxAgeMs);
    if (!props.ok) return { kind: "failure", message: props.message };
    // From here on synchronous: the source cannot be swapped while the query runs.
    const snap = this.host.store.snapshot();
    if (!snap) return { kind: "failure", message: "The metrics data is not loaded" };
    const today = this.host.today();
    const key = resultKey(snap.version, today, props.properties, this.block);
    let run = this.host.results.get(key);
    if (!run) {
      run = runPanel({ source: snap.source, block: this.block, properties: props.properties, today });
      this.host.queried?.();
      cacheResult(this.host.results, key, run);
    }
    return { kind: "run", run, version: snap.version };
  }

  private show(o: Outcome): void {
    try {
      this.paint(o);
    } catch (e) {
      this.showFailure(`the panel failed to draw: ${message(e)}`);
    }
  }

  private paint(o: Outcome): void {
    const sig = outcomeSignature(o);
    if (o.kind === "run") {
      this.lastRun = o.run;
      this.shownVersion = o.version;
    } else this.lastRun = null;
    if (sig === this.shownSig && this.pendingDraw === null) {
      this.setFooter(o); // the stamp's wording may depend on the clock
      return;
    }

    if (o.kind === "failure") return this.paintMessage("error", o.message, o, sig);
    const run = o.run;
    if (run.panel?.title) {
      this.titleEl.textContent = run.panel.title;
      this.titleEl.parentElement?.classList.remove("exo-hidden");
    }
    if (!run.ok) return this.paintMessage("error", run.message, o, sig);
    if (run.rows.length === 0) return this.paintMessage("empty", `No data in this range: ${rangeText(run.params.from, run.params.to)}`, o, sig);

    const chart = run.chart;
    if (chart.kind === "values") return this.replaceBody(renderValues(this.doc, chart), "full", o, sig);
    if (chart.kind === "table") return this.replaceBody(renderTable(this.doc, chart.columns, chart.rows), "full", o, sig);

    // Drawn types: the panel's `renderer`, else the plugin's default (the "Chart renderer" setting).
    const pick = this.host.renderers.resolve(run.panel.type, run.panel.renderer ?? null);
    if (!pick.ok) return this.paintMessage("error", pick.message, o, sig);
    const renderer = pick.renderer;
    if (!renderer) return this.replaceBody(renderTable(this.doc, run.columns, run.rows), "full", o, sig, ["Chart not drawn yet; showing the rows"]);
    if (this.width === 0) this.width = this.measure() || (lastWidths.get(this.widthKey()) ?? 0);
    if (this.width === 0) {
      // Not laid out yet (a code block is rendered before it is attached): draw on the first real width.
      this.pendingDraw = o;
      this.setFooter(o);
      return;
    }
    this.pendingDraw = null;
    const drawn = chart as DrawnChart;
    if (this.handle && this.handleType === run.panel.type && this.handleRenderer === renderer && this.state === "full") {
      this.handle.update(drawn, this.chartContext(run));
      this.paints++;
    } else {
      this.destroyHandle();
      this.body.replaceChildren();
      this.body.classList.add("exo-drawn");
      this.handle = renderer.render(this.body, drawn, this.chartContext(run));
      this.handleType = run.panel.type;
      this.handleRenderer = renderer;
      this.paints++;
    }
    this.setState("full");
    this.shownSig = sig;
    this.setFooter(o);
  }

  private paintMessage(state: PanelState, text: string, o: Outcome, sig: string): void {
    const box = h(this.doc, "div", `exo-message exo-message-${state}`, text);
    if (state === "error") box.setAttribute("role", "alert");
    this.replaceBody(box, state, o, sig);
  }

  private replaceBody(node: HTMLElement, state: PanelState, o: Outcome, sig: string, extra: string[] = []): void {
    this.destroyHandle();
    this.pendingDraw = null;
    this.body.classList.remove("exo-drawn");
    this.body.replaceChildren(node); // one swap: the old content stays until the new is ready
    this.paints++;
    this.setState(state);
    this.shownSig = sig;
    this.setFooter(o, extra);
  }

  private showFailure(text: string): void {
    try {
      this.destroyHandle();
      this.pendingDraw = null;
      this.body.classList.remove("exo-drawn");
      const box = h(this.doc, "div", "exo-message exo-message-error", text);
      box.setAttribute("role", "alert");
      this.body.replaceChildren(box);
      this.setState("error");
      this.shownSig = null;
      this.footBase = "";
      this.renderFooter();
    } catch {
      /* nothing more we can do inside this panel */
    }
  }

  private setState(s: PanelState): void {
    this.state = s;
    this.root.setAttribute("data-state", s);
    this.root.setAttribute("aria-busy", s === "loading" ? "true" : "false");
  }

  private setFooter(o: Outcome, extra: string[] = []): void {
    if (o.kind === "failure") {
      this.footBase = "";
      this.footTitle = "";
    } else {
      const r = o.run;
      const notices = [...panelNotices(r.notices, r.ok ? r.truncated : false), ...extra];
      const parts = [dataAsOfText(r.dataAsOf, this.host.now()), foldNotices(notices)].filter((p) => p !== "");
      this.footBase = parts.join(" · ");
      this.footTitle = notices.join("\n");
    }
    this.renderFooter();
  }

  private renderFooter(): void {
    const text = this.selection ?? this.footBase;
    if (this.foot.textContent !== text) this.foot.textContent = text;
    if (this.selection === null && this.footTitle) this.foot.setAttribute("title", this.footTitle);
    else this.foot.removeAttribute("title");
  }

  private destroyHandle(): void {
    const handle = this.handle;
    this.handle = null;
    this.handleType = null;
    this.handleRenderer = null;
    this.selection = null;
    if (handle) {
      try {
        handle.destroy();
      } catch {
        /* ignore */
      }
    }
  }

  private measure(): number {
    try {
      return Math.round(this.body.getBoundingClientRect().width);
    } catch {
      return 0;
    }
  }

  private chartContext(run: PanelRun | null = this.lastRun): ChartContext {
    const ok = run && run.ok ? run : null;
    const chart = ok?.chart;
    const labels = chart?.kind === "series" ? chart.labels : chart?.kind === "heatmap" ? chart.days.map((d) => d.date) : [];
    const period = chart?.kind === "series" ? periodOf(chart.xName, chart.labels) : chart?.kind === "heatmap" ? "day" : null;
    const today = ok?.params.today ?? this.host.today();
    const cur = period ? currentPeriodLabel(period, today) : null;
    const type = ok?.panel.type ?? this.spec?.type ?? "bar";
    const options: ChartOptions = {
      type: isDrawnType(type) ? type : "bar",
      title: ok?.panel.title ?? this.spec?.title ?? null,
      unit: ok?.panel.unit ?? this.spec?.unit ?? null,
      goal: ok?.params.goal ?? null,
      range: ok?.panel.range ?? this.spec?.range ?? "",
      from: ok?.params.from ?? "",
      to: ok?.params.to ?? "",
      today,
      period,
      currentLabel: cur !== null && labels.includes(cur) ? cur : null,
    };
    const win = this.doc.defaultView;
    return {
      options,
      width: this.width,
      height: this.body.clientHeight || 0,
      select: (text) => {
        if (this.disposed) return;
        this.selection = text;
        this.renderFooter();
      },
      token: (name) => {
        try {
          return (win?.getComputedStyle(this.root).getPropertyValue(name) ?? "").trim();
        } catch {
          return "";
        }
      },
      periodLabel: (label, full) => periodLabel(label, period, full),
      reducedMotion: !!win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    };
  }

  private observe(): void {
    const RO = (this.doc.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null)?.ResizeObserver ?? globalThis.ResizeObserver;
    if (typeof RO !== "function") return;
    this.ro = new RO((entries) => {
      const w = Math.round(entries[entries.length - 1]?.contentRect.width ?? 0);
      this.onWidth(w);
    });
    this.ro.observe(this.body);
  }

  private widthKey(): string {
    return `${this.sourcePath}\u0001${this.block}`;
  }

  /** ResizeObserver callback (also called by tests): width 0 is ignored (detached or hidden). */
  onWidth(w: number): void {
    if (this.disposed || w <= 0) return;
    const changed = w !== this.width;
    this.width = w;
    lastWidths.delete(this.widthKey());
    lastWidths.set(this.widthKey(), w);
    while (lastWidths.size > WIDTHS_MAX) lastWidths.delete(lastWidths.keys().next().value!);
    try {
      if (this.pendingDraw) this.show(this.pendingDraw);
      else if (changed && this.handle) this.handle.resize(w, this.chartContext());
    } catch (e) {
      this.showFailure(`the chart failed: ${message(e)}`);
    }
    // Back on screen after being detached while the data changed: catch up.
    if (this.shownVersion !== -1 && this.shownVersion !== this.host.store.version) void this.refresh();
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

