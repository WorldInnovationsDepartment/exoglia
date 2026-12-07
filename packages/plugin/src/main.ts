// exo-dashboards: renders `exo` code blocks as dashboard panels (OpenSpec change
// add-metrics-dashboards). Runs on macOS and in the iPhone app: no Node, no Electron, only
// `obsidian`, the DOM and WebAssembly.
//
// Loading the plugin registers handlers and nothing else: no file is read and the SQL engine is not
// touched until the first panel renders. The Map (OpenSpec change add-life-map) is a view: its plan
// store and its controller are made when Obsidian first shows it, and it never needs the SQL engine.
// Panels read the plan only for a query that names a `plan_` view.
//
// Writes: panels never write. The Map writes only its three task actions (check, add, pull into the
// week), each on an explicit user action, through `vault.process` (design.md decision 17).

import { addIcon, MarkdownRenderChild, Notice, Plugin, type MarkdownPostProcessorContext, type TAbstractFile, type TFile } from "obsidian";
import { isSearchedNotePath, isTrackerLogPath, panelToday, parseFrontMatter, planRows, type PanelRun, type PlanRows } from "@exoglia/core";
import { LazyEngine } from "./engine.ts";
import { decodeUtf8, isDataPath, type VaultAdapterLike } from "./files.ts";
import { echartsRenderer } from "./echarts-renderer.ts";
import { heatmapRenderer } from "./heatmap.ts";
import { EngineError, Panel, type PanelHost, type PropertiesResult } from "./panel.ts";
import { ChartRenderers } from "./renderers.ts";
import { MetricsStore } from "./store.ts";
import { textMeasurer } from "./theme.ts";
import { loadInlinedSqlJs } from "./wasm.ts";
import { MapController, type MapHost } from "./map/controller.ts";
import { PlanStore } from "./map/plan-store.ts";
import { assignPrefs, defaultPrefs, type MapPrefs, parsePrefs } from "./map/prefs.ts";
import { MAP_ICON, MAP_ICON_SVG, MAP_VIEW_TYPE, MapView, type MapViews } from "./map/view.ts";

export type { ChartContext, ChartHandle, ChartOptions, ChartRenderer, DrawnChart, DrawnType } from "./renderers.ts";

/** How often open panels check the files' mtime and size (iCloud changes raise no vault event). */
export const POLL_MS = 30_000;
/** Vault events arrive in bursts (an append can raise several); panels re-run once after the burst. */
const EVENT_DEBOUNCE_MS = 300;

/** A path the plan is read from: a note outside the excluded folders, or a tracker log file. */
const isPlanPath = (p: string): boolean => (p.endsWith(".md") && isSearchedNotePath(p)) || isTrackerLogPath(p);

class PanelChild extends MarkdownRenderChild {
  constructor(
    el: HTMLElement,
    private readonly panel: Panel,
    private readonly plugin: ExoDashboards,
  ) {
    super(el);
  }
  override onload(): void {
    this.plugin.register_(this.panel);
    this.panel.start();
  }
  override onunload(): void {
    this.panel.dispose();
  }
}

type NoteProps = { mtime: number; size: number; result: PropertiesResult; checkedAt: number };

export default class ExoDashboards extends Plugin {
  readonly renderers = new ChartRenderers();
  /** Debugging and tests: counters, a clock override and a switch to make the engine fail. */
  readonly debug = {
    /** Number of engine initialisations started; 0 until the first panel renders. */
    engineInits: (): number => this.engine?.inits ?? 0,
    /** Panels currently registered. */
    panels: (): Panel[] => [...this.panels],
    engine: null as LazyEngine | null,
    store: null as MetricsStore | null,
    /** Set to a message to make the next engine start fail with it. */
    failEngine: null as string | null,
    /** Overrides for "now" and the time zone (tests). */
    now: null as (() => Date) | null,
    tz: null as string | null,
    log: [] as string[],
    polls: 0,
    /** The plan store; null until the Map is shown or a query names a `plan_` view. */
    planStore: (): PlanStore | null => this.planStore,
    /** The open Maps. */
    maps: (): MapController[] => [...this.maps],
    mapPolls: 0,
  };
  private engine!: LazyEngine;
  private store!: MetricsStore;
  private readonly panels = new Set<Panel>();
  private readonly results = new Map<string, PanelRun>();
  private readonly notes = new Map<string, NoteProps>();
  private readonly noteReads = new Map<string, Promise<PropertiesResult>>();
  private pollId: number | null = null;
  private debounceId: number | null = null;
  private host!: PanelHost;
  private planStore: PlanStore | null = null;
  private planRowsCache: { version: number; rows: PlanRows } | null = null;
  private readonly maps = new Set<MapController>();
  private readonly mapObservers = new Map<MapController, ResizeObserver>();
  private mapPollId: number | null = null;
  private mapDebounceId: number | null = null;
  /** The Map's folds and order, from the plugin's data file (`map`), shared by every open Map. */
  private readonly mapPrefs: MapPrefs = defaultPrefs();
  private prefsSaveId: number | null = null;
  private prefsLoaded: Promise<void> = Promise.resolve();

  override async onload(): Promise<void> {
    const adapter = this.app.vault.adapter as unknown as VaultAdapterLike;
    this.engine = new LazyEngine(loadInlinedSqlJs, (m) => this.trace(m));
    this.store = new MetricsStore(adapter, async () => {
      if (this.debug.failEngine !== null) {
        this.engine.failNext = this.debug.failEngine;
        this.debug.failEngine = null;
      }
      try {
        return await this.engine.get();
      } catch (e) {
        throw new EngineError(e instanceof Error ? e.message : String(e));
      }
    }, undefined, async () => {
      const snap = await this.plan().ready();
      if (this.planRowsCache?.version !== snap.version) this.planRowsCache = { version: snap.version, rows: planRows(snap.plan) };
      return this.planRowsCache;
    });
    this.debug.engine = this.engine;
    this.debug.store = this.store;

    this.host = {
      store: this.store,
      properties: (path, maxAge) => this.noteProperties(path, maxAge ?? 0),
      peekProperties: (path) => this.notes.get(path)?.result,
      results: this.results,
      renderers: this.renderers,
      today: () => panelToday(this.now(), this.timeZone()),
      now: () => this.now(),
      unregister: (p) => this.unregister(p),
    };

    // Design decision 4: ECharts draws timeseries, bar and pie; the heatmap is hand-written SVG.
    this.renderers.register(["timeseries", "bar", "pie"], echartsRenderer);
    this.renderers.register("heatmap", heatmapRenderer);

    this.registerMarkdownCodeBlockProcessor("exo", (source, el, ctx) => this.renderBlock(source, el, ctx));

    // The Map: a view, a command and a ribbon icon. Nothing of it runs until the view is shown, except
    // reading its folds and order from the plugin's small data file; a Map open before they arrive takes
    // them when they do.
    this.prefsLoaded = this.loadMapPrefs().then(() => {
      for (const m of this.maps) m.prefsChanged();
    });
    const views: MapViews = { open: (view, el, state) => this.mapOpened(view, el, state), close: (view) => this.mapClosed(view) };
    addIcon(MAP_ICON, MAP_ICON_SVG);
    this.registerView(MAP_VIEW_TYPE, (leaf) => new MapView(leaf, views));
    this.addCommand({ id: "open-map", name: "Open Exo-Map", callback: () => void this.openMap() });
    this.addRibbonIcon(MAP_ICON, "Open Exo-Map", () => void this.openMap());
    this.addCommand({ id: "reset-map-order", name: "Reset the order of circles, projects and people on the Exo-Map", callback: () => this.resetMapOrder() });

    // Refresh triggers (design decision 3).
    const onVault = (file: TAbstractFile | null, oldPath?: string): void => {
      const paths = [file?.path, oldPath].filter((p): p is string => typeof p === "string");
      if (this.planStore && paths.some(isPlanPath)) {
        this.planStore.markStale();
        this.scheduleMapRefresh();
        if (this.panels.size) this.scheduleRefresh();
      }
      if (!paths.some(isDataPath)) return;
      this.store.markStale();
      this.scheduleRefresh();
    };
    this.registerEvent(this.app.vault.on("modify", (f) => onVault(f)));
    this.registerEvent(this.app.vault.on("create", (f) => onVault(f)));
    this.registerEvent(this.app.vault.on("delete", (f) => onVault(f)));
    this.registerEvent(this.app.vault.on("rename", (f, old) => onVault(f, old)));
    this.registerEvent(this.app.metadataCache.on("changed", (f) => onVault(f)));
    this.registerEvent(this.app.workspace.on("file-open", () => this.refreshAll(true)));
    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        this.panels.forEach((p) => p.themeChanged());
        this.maps.forEach((m) => m.themeChanged());
      }),
    );
    this.registerDomEvent(document, "visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      this.refreshAll(true);
      this.refreshMaps();
    });
  }

  override onunload(): void {
    this.stopPoll();
    this.stopMapPoll();
    if (this.prefsSaveId !== null) {
      window.clearTimeout(this.prefsSaveId);
      this.prefsSaveId = null;
      void this.writeMapPrefs();
    }
    if (this.debounceId !== null) window.clearTimeout(this.debounceId);
    this.debounceId = null;
    if (this.mapDebounceId !== null) window.clearTimeout(this.mapDebounceId);
    this.mapDebounceId = null;
    for (const m of [...this.maps]) {
      this.mapObservers.get(m)?.disconnect();
      m.dispose();
    }
    this.maps.clear();
    this.mapObservers.clear();
    for (const p of [...this.panels]) p.dispose();
    this.panels.clear();
    this.results.clear();
    this.notes.clear();
    this.store?.close();
  }

  /** Renders one `exo` block. Never throws: a failure here is shown in place of the panel. */
  private renderBlock(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    try {
      const panel = new Panel(this.host, source, el, ctx.sourcePath);
      ctx.addChild(new PanelChild(el, panel, this));
    } catch (e) {
      try {
        const box = el.ownerDocument.createElement("div");
        box.className = "exo-panel exo-message exo-message-error";
        box.textContent = `exo panel failed: ${e instanceof Error ? e.message : String(e)}`;
        el.append(box);
      } catch {
        /* leave the block empty rather than break the note */
      }
    }
  }

  /** @internal Called by the render child when it loads. */
  register_(p: Panel): void {
    this.panels.add(p);
    this.startPoll();
  }

  private unregister(p: Panel): void {
    this.panels.delete(p);
    if (this.panels.size === 0) this.stopPoll();
  }

  /** Re-runs every open panel; `force` makes the store re-check every file first. */
  refreshAll(force: boolean): void {
    if (this.panels.size === 0) return;
    if (force) {
      this.store.markStale();
      this.notes.forEach((n) => (n.checkedAt = 0));
    }
    for (const p of this.panels) if (p.connected) void p.refresh();
  }

  private scheduleRefresh(): void {
    if (this.debounceId !== null) window.clearTimeout(this.debounceId);
    this.debounceId = window.setTimeout(() => {
      this.debounceId = null;
      this.refreshAll(true);
    }, EVENT_DEBOUNCE_MS);
  }

  // Poll: only while at least one panel is in the DOM.
  private startPoll(): void {
    if (this.pollId !== null) return;
    this.pollId = window.setInterval(() => void this.poll(), POLL_MS);
    this.registerInterval(this.pollId);
  }

  private stopPoll(): void {
    if (this.pollId !== null) window.clearInterval(this.pollId);
    this.pollId = null;
  }

  /** @internal One poll tick (public for tests). */
  async poll(): Promise<void> {
    for (const p of [...this.panels]) if (!p.connected && p.disposed) this.panels.delete(p);
    if (![...this.panels].some((p) => p.connected)) {
      if (this.panels.size === 0) this.stopPoll();
      return;
    }
    this.debug.polls++;
    try {
      if (await this.store.changed()) this.refreshAll(true);
      else if (this.planStore && this.maps.size === 0 && (await this.planStore.changed())) {
        this.planStore.markStale();
        this.refreshAll(false);
      }
    } catch (e) {
      this.trace(`poll failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The note's front matter through core's parser, cached by the note's mtime and size. */
  private noteProperties(path: string, maxAgeMs: number): Promise<PropertiesResult> {
    const known = this.notes.get(path);
    if (known && Date.now() - known.checkedAt < maxAgeMs) return Promise.resolve(known.result);
    const inflight = this.noteReads.get(path);
    if (inflight) return inflight;
    const p = (async (): Promise<PropertiesResult> => {
      const adapter = this.app.vault.adapter as unknown as VaultAdapterLike;
      try {
        const st = await adapter.stat(path);
        if (!st) return { ok: true, properties: {} }; // not on disk (yet): no properties
        const cached = this.notes.get(path);
        if (cached && cached.mtime === st.mtime && cached.size === st.size) {
          cached.checkedAt = Date.now();
          return cached.result;
        }
        const fm = parseFrontMatter(decodeUtf8(await adapter.readBinary(path)).text, path);
        const result: PropertiesResult =
          fm.problems.length > 0 ? { ok: false, message: fm.problems[0]!.message } : { ok: true, properties: fm.data ?? {} };
        this.notes.set(path, { mtime: st.mtime, size: st.size, result, checkedAt: Date.now() });
        return result;
      } catch (e) {
        return { ok: false, message: `Could not read the note ${path}: ${e instanceof Error ? e.message : String(e)}` };
      } finally {
        this.noteReads.delete(path);
      }
    })();
    this.noteReads.set(path, p);
    return p;
  }

  // --- the Map -------------------------------------------------------------------------------------

  /** The plan store, made the first time the Map or a `plan_` query needs it. */
  private plan(): PlanStore {
    if (this.planStore) return this.planStore;
    const vault = this.app.vault;
    const cache = this.app.metadataCache;
    this.planStore = new PlanStore({
      adapter: vault.adapter as unknown as VaultAdapterLike,
      markdownFiles: () => vault.getMarkdownFiles().map((f) => ({ path: f.path, mtime: f.stat.mtime, size: f.stat.size })),
      frontmatter: (path) => {
        const f = this.fileAt(path);
        const c = f ? cache.getFileCache(f) : null;
        return c ? (c.frontmatter ?? null) : undefined;
      },
      today: () => panelToday(this.now(), this.timeZone()),
      now: () => this.now().toISOString(),
    });
    return this.planStore;
  }

  private fileAt(path: string): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(path);
    return f !== null && "extension" in f && "stat" in f ? (f as TFile) : null;
  }

  private mapHost(): MapHost {
    const vault = this.app.vault;
    return {
      store: this.plan(),
      files: {
        read: async (path) => {
          const f = this.fileAt(path);
          return f ? vault.read(f) : null;
        },
        process: async (path, fn) => {
          const f = this.fileAt(path);
          if (!f) throw new Error(`${path} no longer exists`);
          await vault.process(f, fn);
        },
        create: async (path, text) => {
          await vault.create(path, text);
        },
      },
      tz: () => this.timeZone(),
      openSource: (path, line) => void this.openSource(path, line),
      openUrl: (url) => {
        window.open(url, "_blank");
      },
      saveState: () => void this.app.workspace.requestSaveLayout(),
      prefs: this.mapPrefs,
      savePrefs: (from) => this.saveMapPrefs(from),
      notice: (m) => {
        new Notice(m);
      },
      measure: (el) => textMeasurer(el),
    };
  }

  // --- the Map's folds and order -------------------------------------------------------------------

  private async loadMapPrefs(): Promise<void> {
    let data: unknown = null;
    try {
      data = await this.loadData();
    } catch (e) {
      this.trace(`map prefs not read: ${e instanceof Error ? e.message : String(e)}`);
    }
    assignPrefs(this.mapPrefs, parsePrefs(typeof data === "object" && data !== null ? (data as Record<string, unknown>).map : null));
  }

  /** Saves the prefs a moment after the last change, and redraws the other open Maps at once. */
  private saveMapPrefs(from: MapController | null): void {
    for (const m of this.maps) if (m !== from) m.prefsChanged();
    if (this.prefsSaveId !== null) window.clearTimeout(this.prefsSaveId);
    this.prefsSaveId = window.setTimeout(() => {
      this.prefsSaveId = null;
      void this.writeMapPrefs();
    }, 400);
  }

  private async writeMapPrefs(): Promise<void> {
    try {
      // Never write before the saved prefs were read, or a fold made in the first moment would replace them.
      await this.prefsLoaded;
      const data: unknown = await this.loadData();
      const rest = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
      await this.saveData({ ...rest, map: this.mapPrefs });
    } catch (e) {
      new Notice(`Exo-Map: folds and order not saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The data file changed outside (synced from another device): the Maps take its folds and order. */
  override async onExternalSettingsChange(): Promise<void> {
    await this.loadMapPrefs();
    for (const m of this.maps) m.prefsChanged();
  }

  private resetMapOrder(): void {
    this.mapPrefs.order = { circle: [], project: [], person: [] };
    this.saveMapPrefs(null);
    new Notice("Exo-Map: circles, projects and people are back in their own order");
  }

  /** Opens the Map: the open one, or a new tab. */
  async openMap(): Promise<void> {
    const ws = this.app.workspace;
    const leaf = ws.getLeavesOfType(MAP_VIEW_TYPE)[0] ?? ws.getLeaf("tab");
    if (leaf.view?.getViewType() !== MAP_VIEW_TYPE) await leaf.setViewState({ type: MAP_VIEW_TYPE, active: true });
    await ws.revealLeaf(leaf);
  }

  private async openSource(path: string, line: number | null): Promise<void> {
    const f = this.fileAt(path);
    if (!f) {
      new Notice(`${path} does not exist`);
      return;
    }
    await this.app.workspace.getLeaf("tab").openFile(f, line ? { eState: { line: line - 1 } } : undefined);
  }

  private mapOpened(_view: MapView, el: HTMLElement, state: Parameters<MapViews["open"]>[2]): MapController {
    const ctl = new MapController(this.mapHost(), el, state);
    this.maps.add(ctl);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) ctl.onWidth(e.contentRect.width);
    });
    ro.observe(el);
    this.mapObservers.set(ctl, ro);
    this.startMapPoll();
    return ctl;
  }

  private mapClosed(view: MapView): void {
    const ctl = view.controller;
    if (ctl) {
      this.mapObservers.get(ctl)?.disconnect();
      this.mapObservers.delete(ctl);
      this.maps.delete(ctl);
    }
    if (this.maps.size === 0) this.stopMapPoll();
  }

  private refreshMaps(): void {
    for (const m of this.maps) void m.refresh(true);
  }

  private scheduleMapRefresh(): void {
    if (this.mapDebounceId !== null) window.clearTimeout(this.mapDebounceId);
    this.mapDebounceId = window.setTimeout(() => {
      this.mapDebounceId = null;
      this.refreshMaps();
    }, EVENT_DEBOUNCE_MS);
  }

  private startMapPoll(): void {
    if (this.mapPollId !== null) return;
    this.mapPollId = window.setInterval(() => void this.pollMaps(), POLL_MS);
    this.registerInterval(this.mapPollId);
  }

  private stopMapPoll(): void {
    if (this.mapPollId !== null) window.clearInterval(this.mapPollId);
    this.mapPollId = null;
  }

  /** @internal One Map poll tick (public for tests): iCloud changes raise no vault event. */
  async pollMaps(): Promise<void> {
    if (!this.planStore || this.maps.size === 0) return;
    this.debug.mapPolls++;
    try {
      if (await this.planStore.changed()) {
        this.refreshMaps();
        if (this.panels.size) this.refreshAll(false);
      }
    } catch (e) {
      this.trace(`map poll failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private now(): Date {
    return this.debug.now ? this.debug.now() : new Date();
  }

  /** The device's time zone (the CLI uses `exo.tz` or the system zone; see docs/operations.md). */
  private timeZone(): string {
    if (this.debug.tz) return this.debug.tz;
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }

  private trace(msg: string): void {
    this.debug.log.push(msg);
    if (this.debug.log.length > 100) this.debug.log.shift();
    console.debug(`exo-dashboards: ${msg}`);
  }
}
