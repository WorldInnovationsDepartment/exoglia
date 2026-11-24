// exo-dashboards: renders `exo` code blocks as dashboard panels (OpenSpec change
// add-metrics-dashboards). Runs on macOS and in the iPhone app: no Node, no Electron, only
// `obsidian`, the DOM and WebAssembly.
//
// Loading the plugin registers handlers and nothing else: no file is read and the SQL engine is not
// touched until the first panel renders.

import { MarkdownRenderChild, Plugin, PluginSettingTab, Setting, type App, type MarkdownPostProcessorContext, type TAbstractFile } from "obsidian";
import { panelToday, parseFrontMatter, type PanelRun } from "@exoglia/core";
import { LazyEngine } from "./engine.ts";
import { decodeUtf8, isDataPath, type VaultAdapterLike } from "./files.ts";
import { echartsRenderer } from "./echarts-renderer.ts";
import { heatmapRenderer } from "./heatmap.ts";
import { svgRenderer } from "./svg-renderer.ts";
import { EngineError, Panel, type PanelHost, type PropertiesResult } from "./panel.ts";
import { ChartRenderers, type ChartRenderer, type DrawnType } from "./renderers.ts";
import { MetricsStore } from "./store.ts";
import { loadInlinedSqlJs } from "./wasm.ts";

export type { ChartContext, ChartHandle, ChartOptions, ChartRenderer, DrawnChart, DrawnType } from "./renderers.ts";

/** How often open panels check the files' mtime and size (iCloud changes raise no vault event). */
export const POLL_MS = 30_000;
/** Vault events arrive in bursts (an append can raise several); panels re-run once after the burst. */
const EVENT_DEBOUNCE_MS = 300;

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

/** The types two renderers can draw (change try-svg-chart-renderer). */
const CHART_TYPES: readonly DrawnType[] = ["timeseries", "bar", "pie"];
/** Named renderers for CHART_TYPES; a build may leave one out (the size comparison stubs it to null). */
const CHART_RENDERERS: readonly [string, ChartRenderer | null][] = [
  ["echarts", echartsRenderer],
  ["svg", svgRenderer],
];

export type Settings = {
  /** The "Chart renderer" setting: the default renderer for timeseries, bar and pie. */
  renderer: string;
};
export const DEFAULT_SETTINGS: Settings = { renderer: "echarts" };

class ExoSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: ExoDashboards,
  ) {
    super(app, plugin);
  }
  override display(): void {
    this.containerEl.replaceChildren();
    new Setting(this.containerEl)
      .setName("Chart renderer")
      .setDesc("Draws timeseries, bar and pie panels. A panel's renderer field overrides it.")
      .addDropdown((d) => {
        for (const name of this.plugin.renderers.names()) d.addOption(name, name === "svg" ? "SVG" : name === "echarts" ? "ECharts" : name);
        d.setValue(this.plugin.renderers.defaultName);
        d.onChange((v) => void this.plugin.setDefaultRenderer(v));
      });
  }
}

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
    /** Panel queries run (result cache misses); resize and theme changes must not add to it. */
    queries: 0,
  };
  /** Saved in data.json. Not `settings`: Obsidian's Plugin declares that name for its own settings API. */
  prefs: Settings = { ...DEFAULT_SETTINGS };
  private engine!: LazyEngine;
  private store!: MetricsStore;
  private readonly panels = new Set<Panel>();
  private readonly results = new Map<string, PanelRun>();
  private readonly notes = new Map<string, NoteProps>();
  private readonly noteReads = new Map<string, Promise<PropertiesResult>>();
  private pollId: number | null = null;
  private debounceId: number | null = null;
  private host!: PanelHost;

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
      queried: () => void this.debug.queries++,
    };

    // ECharts and the hand-written SVG renderer both draw timeseries, bar and pie; the setting
    // picks the default and a panel's `renderer` field overrides it. The heatmap is SVG only.
    for (const [name, r] of CHART_RENDERERS) if (r) this.renderers.register(CHART_TYPES, r, name);
    this.renderers.register("heatmap", heatmapRenderer);
    this.renderers.defaultName = this.prefs.renderer;
    this.addSettingTab(new ExoSettingTab(this.app, this));

    this.registerMarkdownCodeBlockProcessor("exo", (source, el, ctx) => this.renderBlock(source, el, ctx));

    // Refresh triggers (design decision 3).
    const onVault = (file: TAbstractFile | null, oldPath?: string): void => {
      const paths = [file?.path, oldPath].filter((p): p is string => typeof p === "string");
      if (!paths.some(isDataPath)) return;
      this.store.markStale();
      this.scheduleRefresh();
    };
    this.registerEvent(this.app.vault.on("modify", (f) => onVault(f)));
    this.registerEvent(this.app.vault.on("create", (f) => onVault(f)));
    this.registerEvent(this.app.vault.on("delete", (f) => onVault(f)));
    this.registerEvent(this.app.vault.on("rename", (f, old) => onVault(f, old)));
    this.registerEvent(this.app.workspace.on("file-open", () => this.refreshAll(true)));
    this.registerEvent(this.app.workspace.on("css-change", () => this.panels.forEach((p) => p.themeChanged())));
    this.registerDomEvent(document, "visibilitychange", () => {
      if (document.visibilityState === "visible") this.refreshAll(true);
    });

    // Last, so that everything above is registered synchronously: panels drawn before the saved
    // setting arrives are redrawn with it.
    try {
      const saved: unknown = await this.loadData();
      const name = saved && typeof saved === "object" ? (saved as Partial<Settings>).renderer : undefined;
      if (typeof name === "string" && name !== this.prefs.renderer) {
        this.prefs.renderer = name;
        this.renderers.defaultName = name;
        for (const p of this.panels) p.rendererChanged();
      }
    } catch {
      /* defaults */
    }
  }

  override onunload(): void {
    this.stopPoll();
    if (this.debounceId !== null) window.clearTimeout(this.debounceId);
    this.debounceId = null;
    for (const p of [...this.panels]) p.dispose();
    this.panels.clear();
    this.results.clear();
    this.notes.clear();
    this.store?.close();
  }

  /** The "Chart renderer" setting changed: save it and redraw open panels from their last result. */
  async setDefaultRenderer(name: string): Promise<void> {
    this.prefs.renderer = name;
    this.renderers.defaultName = name;
    for (const p of this.panels) p.rendererChanged();
    try {
      await this.saveData(this.prefs);
    } catch (e) {
      this.trace(`saving settings failed: ${e instanceof Error ? e.message : String(e)}`);
    }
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

  private now(): Date {
    return this.debug.now ? this.debug.now() : new Date();
  }

  /** The device's time zone (the CLI uses `exo.tz` or the system zone; see the README). */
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
