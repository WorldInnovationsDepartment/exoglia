// Throwaway iOS feasibility spike. No Node or Electron APIs: only `obsidian`, DOM, WebAssembly.
import { Plugin, Platform } from "obsidian";
import type { MarkdownPostProcessorContext } from "obsidian";
import initSqlJs from "sql.js";
import type { Database, SqlJsStatic } from "sql.js";
import * as echarts from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import { SQL_WASM_BASE64 } from "../generated/sql-wasm";

echarts.use([BarChart, GridComponent, TooltipComponent, SVGRenderer]);

const EVENTS_DIR = "Metrics/events";
const POLL_MS = 5000;
const LOG_MAX = 60;
const DEFAULT_METRIC = "sport.boxing";

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
const ms = (n: number): string => `${n.toFixed(0)} ms`;
const clock = (t: number = Date.now()): string => {
  const d = new Date(t);
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const errText = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}\n${(e.stack ?? "").split("\n").slice(0, 4).join("\n")}` : String(e));

interface FileState { mtime: number; size: number }
interface Stats {
  platform: string; wasmInitMs: number | null; readMs: number; queryMs: number; chartMs: number;
  totalMs: number; rows: number; lines: number; skipped: number; files: number; sqlite: string; at: string;
}
interface Panel {
  el: HTMLElement; metric: string; statsEl: HTMLElement; logEl: HTMLElement; chartEl: HTMLElement;
  chart: echarts.ECharts | null; stats: Partial<Stats>; busy: boolean; first: number;
}

interface Adapter {
  list(p: string): Promise<{ files: string[]; folders: string[] }>;
  read(p: string): Promise<string>;
  stat(p: string): Promise<{ mtime: number; size: number } | null>;
  exists(p: string): Promise<boolean>;
}

export default class ExoSpike extends Plugin {
  private SQL: SqlJsStatic | null = null;
  private sqlPromise: Promise<SqlJsStatic> | null = null;
  private wasmInitMs: number | null = null;
  private sqliteVersion = "?";
  private panels = new Set<Panel>();
  private log: string[] = [];
  private known = new Map<string, FileState>();
  private pollTimer: number | null = null;
  private pollCount = 0;
  private lastPoll = "never";

  async onload(): Promise<void> {
    // Cheap registrations only: no wasm work, no file reads at load.
    this.registerMarkdownCodeBlockProcessor("exo-spike", (src, el, ctx) => this.render(src, el, ctx));
    const vault = this.app.vault;
    for (const kind of ["modify", "create", "delete"] as const) {
      this.registerEvent(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (vault as any).on(kind, (f: { path: string }) => {
          if (f && typeof f.path === "string" && f.path.endsWith(".jsonl")) this.note(`vault.${kind} ${f.path}`);
        }),
      );
    }
  }

  onunload(): void {
    if (this.pollTimer !== null) window.clearInterval(this.pollTimer);
    this.panels.forEach((p) => p.chart?.dispose());
    this.panels.clear();
  }

  private get adapter(): Adapter {
    return this.app.vault.adapter as unknown as Adapter;
  }

  private note(msg: string): void {
    this.log.unshift(`${clock()}  ${msg}`);
    if (this.log.length > LOG_MAX) this.log.length = LOG_MAX;
    this.panels.forEach((p) => this.paintLog(p));
  }

  private paintLog(p: Panel): void {
    p.logEl.textContent = `Change log (newest first). Last poll ${this.lastPoll} (#${this.pollCount}, every ${POLL_MS / 1000}s)\n` +
      (this.log.length ? this.log.join("\n") : "(nothing yet)");
  }

  private paintStats(p: Panel, extra = ""): void {
    const s = p.stats;
    const lines = [
      `platform: ${s.platform}`,
      `sql.js wasm init: ${s.wasmInitMs === null || s.wasmInitMs === undefined ? "n/a" : ms(s.wasmInitMs)}  (sqlite ${this.sqliteVersion})`,
      `files read: ${s.files}  (${s.lines} lines, ${s.skipped} skipped)  in ${s.readMs === undefined ? "?" : ms(s.readMs)}`,
      `query: ${s.queryMs === undefined ? "?" : ms(s.queryMs)}   chart draw: ${s.chartMs === undefined ? "?" : ms(s.chartMs)}`,
      `TOTAL to first chart: ${s.totalMs === undefined ? "?" : ms(s.totalMs)}`,
      `event rows in table: ${s.rows}   metric: ${p.metric}   data as of ${s.at}`,
    ];
    if (extra) lines.push(extra);
    p.statsEl.textContent = lines.join("\n");
  }

  private platformText(): string {
    const P = Platform as unknown as Record<string, boolean>;
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "?";
    return `isMobile=${P.isMobile} isIosApp=${P.isIosApp} isDesktop=${P.isDesktop} isPhone=${P.isPhone} isTablet=${P.isTablet} wasm=${typeof WebAssembly !== "undefined"}\n  UA: ${ua}`;
  }

  private ensureSql(): Promise<SqlJsStatic> {
    if (this.SQL) return Promise.resolve(this.SQL);
    if (!this.sqlPromise) {
      const t = now();
      this.sqlPromise = (async () => {
        const bin = atob(SQL_WASM_BASE64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const SQL = await initSqlJs({ wasmBinary: bytes.buffer as ArrayBuffer, useOldExtensionFunctions: false });
        this.wasmInitMs = now() - t;
        const db = new SQL.Database();
        this.sqliteVersion = String(db.exec("select sqlite_version()")[0]?.values[0]?.[0]);
        db.close();
        this.SQL = SQL;
        return SQL;
      })();
      this.sqlPromise.catch(() => { this.sqlPromise = null; }); // allow a retry on the next render
    }
    return this.sqlPromise;
  }

  private async listJsonl(dir: string, out: string[] = []): Promise<string[]> {
    if (!(await this.adapter.exists(dir))) return out;
    const l = await this.adapter.list(dir);
    for (const f of l.files) if (f.endsWith(".jsonl")) out.push(f);
    for (const d of l.folders) await this.listJsonl(d, out);
    return out.sort();
  }

  private render(source: string, el: HTMLElement, _ctx: MarkdownPostProcessorContext): void {
    try {
      const m = /^\s*metric:\s*(\S+)/m.exec(source);
      const box = document.createElement("div");
      box.className = "exo-spike";
      const title = document.createElement("div");
      title.className = "exo-spike-h";
      title.textContent = "exo-spike panel";
      const statsEl = document.createElement("pre");
      const chartEl = document.createElement("div");
      chartEl.className = "exo-spike-chart";
      const hint = document.createElement("div");
      hint.textContent = "Tap a bar: a tooltip should appear.";
      const logEl = document.createElement("pre");
      box.append(title, statsEl, chartEl, hint, logEl);
      el.appendChild(box);
      const p: Panel = {
        el: box, metric: m?.[1] ?? DEFAULT_METRIC, statsEl, logEl, chartEl, chart: null,
        stats: { platform: this.platformText() }, busy: false, first: now(),
      };
      this.panels.add(p);
      this.paintLog(p);
      statsEl.textContent = "Loading... (initialising sql.js on first render)";
      void this.refresh(p, true);
      this.startPoll();
    } catch (e) {
      const d = document.createElement("pre");
      d.className = "exo-spike-err";
      d.textContent = `render failed: ${errText(e)}`;
      el.appendChild(d);
    }
  }

  private async refresh(p: Panel, first: boolean): Promise<void> {
    if (p.busy) return;
    p.busy = true;
    const t0 = first ? p.first : now();
    let db: Database | null = null;
    try {
      const SQL = await this.ensureSql();
      p.stats.wasmInitMs = this.wasmInitMs;

      const tr = now();
      const files = await this.listJsonl(EVENTS_DIR);
      const texts: string[] = [];
      for (const f of files) {
        texts.push(await this.adapter.read(f));
        const st = await this.adapter.stat(f);
        if (st) this.known.set(f, { mtime: st.mtime, size: st.size });
      }
      p.stats.readMs = now() - tr;
      p.stats.files = files.length;

      db = new SQL.Database();
      db.run("create table events (id text, date text, metric text, value real)");
      const ins = db.prepare("insert into events values (?,?,?,?)");
      let lines = 0, skipped = 0, rows = 0;
      db.run("begin");
      for (const text of texts) {
        for (const line of text.split("\n")) {
          if (line.trim() === "") continue;
          lines++;
          try {
            const r = JSON.parse(line);
            if (r.kind === "event") { ins.run([r.id, r.date, r.metric, Number(r.value)]); rows++; }
          } catch { skipped++; }
        }
      }
      db.run("commit");
      ins.free();
      p.stats.lines = lines; p.stats.skipped = skipped; p.stats.rows = rows;

      const tq = now();
      const stmt = db.prepare(
        "select strftime('%G-W%V', date) as week, sum(value) as minutes from events where metric = :m group by week order by week",
      );
      stmt.bind({ ":m": p.metric });
      const weeks: string[] = [];
      const minutes: number[] = [];
      while (stmt.step()) {
        const r = stmt.get();
        weeks.push(String(r[0]));
        minutes.push(Number(r[1]));
      }
      stmt.free();
      p.stats.queryMs = now() - tq;

      const tc = now();
      if (!p.chart) {
        p.chart = echarts.init(p.chartEl, undefined, { renderer: "svg", width: Math.max(p.chartEl.clientWidth, 300), height: 260 });
      }
      p.chart.setOption({
        animation: false,
        grid: { left: 44, right: 12, top: 16, bottom: 44 },
        tooltip: { trigger: "axis", triggerOn: "mousemove|click", confine: true },
        xAxis: { type: "category", data: weeks, axisLabel: { rotate: 45, fontSize: 10 } },
        yAxis: { type: "value", name: "min" },
        series: [{ type: "bar", data: minutes }],
      }, true);
      p.stats.chartMs = now() - tc;
      p.stats.totalMs = now() - t0;
      p.stats.at = clock();
      this.paintStats(p, first ? "" : "(refreshed by poll)");
    } catch (e) {
      p.statsEl.textContent = "";
      const d = document.createElement("pre");
      d.className = "exo-spike-err";
      d.textContent = `ERROR: ${errText(e)}\n\nplatform: ${p.stats.platform}`;
      p.statsEl.appendChild(d);
    } finally {
      try { db?.close(); } catch { /* ignore */ }
      p.busy = false;
    }
  }

  private startPoll(): void {
    if (this.pollTimer !== null) return;
    this.pollTimer = window.setInterval(() => { void this.poll(); }, POLL_MS);
    this.registerInterval(this.pollTimer);
  }

  private async poll(): Promise<void> {
    try {
      for (const p of [...this.panels]) if (!p.el.isConnected) { p.chart?.dispose(); this.panels.delete(p); }
      if (this.panels.size === 0 || [...this.panels].some((p) => p.busy)) return;
      this.pollCount++;
      this.lastPoll = clock();
      const files = await this.listJsonl(EVENTS_DIR);
      let changed = false;
      for (const f of files) {
        const st = await this.adapter.stat(f);
        if (!st) continue;
        const old = this.known.get(f);
        let fileChanged = false;
        if (old && (old.mtime !== st.mtime || old.size !== st.size)) {
          this.note(`POLL saw change ${f}: size ${old.size}->${st.size}, mtime ${clock(old.mtime)}->${clock(st.mtime)}`);
          fileChanged = true;
        } else if (!old) {
          this.note(`POLL saw new file ${f} (size ${st.size})`);
          fileChanged = true;
        }
        if (fileChanged) changed = true;
        if (fileChanged) this.known.set(f, { mtime: st.mtime, size: st.size });
      }
      for (const f of [...this.known.keys()]) {
        if (!files.includes(f)) { this.note(`POLL saw file gone ${f}`); this.known.delete(f); changed = true; }
      }
      this.panels.forEach((p) => this.paintLog(p));
      if (changed) for (const p of this.panels) await this.refresh(p, false);
    } catch (e) {
      this.note(`poll error: ${errText(e).split("\n")[0]}`);
    }
  }
}
