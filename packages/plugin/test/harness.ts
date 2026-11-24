// A fake of the Obsidian API (only what the plugin uses) and a happy-dom window, to load the BUILT
// main.js headlessly: `new Function("require", "module", "exports", code)` with a require that
// answers only "obsidian". Component semantics follow Obsidian: children load with their parent,
// and unload runs every registered cleanup (events, DOM listeners, intervals).

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { parseNotePanels } from "@exoglia/core";

type Cleanup = () => void;

export class Component {
  _loaded = false;
  _children: Component[] = [];
  _cleanups: Cleanup[] = [];
  load(): void {
    if (this._loaded) return;
    this._loaded = true;
    this.onload();
    for (const c of [...this._children]) c.load();
  }
  unload(): void {
    if (!this._loaded) return;
    this._loaded = false;
    for (const c of this._children.splice(0).reverse()) c.unload();
    for (const f of this._cleanups.splice(0).reverse()) f();
    this.onunload();
  }
  onload(): void {}
  onunload(): void {}
  addChild<T extends Component>(c: T): T {
    this._children.push(c);
    if (this._loaded) c.load();
    return c;
  }
  register(cb: Cleanup): void {
    this._cleanups.push(cb);
  }
  registerEvent(ref: { off(): void }): void {
    this.register(() => ref.off());
  }
  registerDomEvent(el: EventTarget, type: string, cb: EventListener): void {
    el.addEventListener(type, cb);
    this.register(() => el.removeEventListener(type, cb));
  }
  registerInterval(id: number): number {
    this.register(() => (globalThis as any).window.clearInterval(id));
    return id;
  }
}

class Events {
  listeners = new Map<string, Set<(...a: any[]) => void>>();
  on(name: string, cb: (...a: any[]) => void): { off(): void } {
    let s = this.listeners.get(name);
    if (!s) this.listeners.set(name, (s = new Set()));
    s.add(cb);
    return { off: () => s!.delete(cb) };
  }
  trigger(name: string, ...args: any[]): void {
    for (const cb of [...(this.listeners.get(name) ?? [])]) cb(...args);
  }
  count(): number {
    let n = 0;
    for (const s of this.listeners.values()) n += s.size;
    return n;
  }
}

export type AdapterLog = { list: number; stat: number; read: number };

/** `app.vault.adapter` over a directory on disk (list/stat/readBinary as Obsidian's adapter). */
export function diskAdapter(root: string, log: AdapterLog = { list: 0, stat: 0, read: 0 }) {
  return {
    log,
    async list(p: string) {
      log.list++;
      const files: string[] = [];
      const folders: string[] = [];
      for (const e of readdirSync(join(root, p), { withFileTypes: true })) (e.isDirectory() ? folders : files).push(`${p}/${e.name}`);
      return { files, folders };
    },
    async stat(p: string) {
      log.stat++;
      if (!existsSync(join(root, p))) return null;
      const s = statSync(join(root, p));
      return { type: s.isDirectory() ? "folder" : "file", mtime: s.mtimeMs, ctime: s.ctimeMs, size: s.size };
    },
    async readBinary(p: string) {
      log.read++;
      const b = readFileSync(join(root, p));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
    async read(p: string) {
      log.read++;
      return readFileSync(join(root, p), "utf8");
    },
  };
}

export type Harness = ReturnType<typeof createHarness>;

/** Installs a happy-dom window as the global DOM and loads `code` (main.js) against the fake API. */
export function createHarness(code: string, vaultRoot: string, opts: { data?: unknown } = {}) {
  const win = new Window({ url: "http://localhost/", width: 800, height: 900 });
  const g = globalThis as any;
  const saved: Record<string, unknown> = {};
  for (const k of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "getComputedStyle", "ResizeObserver"]) {
    saved[k] = g[k];
    Object.defineProperty(g, k, { value: k === "window" ? win : (win as any)[k], configurable: true, writable: true });
  }
  // Track intervals so the test can prove the poll stops and nothing is left after unload.
  const intervals = new Set<number>();
  const realSet = win.setInterval.bind(win);
  const realClear = win.clearInterval.bind(win) as (id: unknown) => void;
  (win as any).setInterval = (fn: () => void, ms: number) => {
    const id = realSet(fn, ms) as unknown as number;
    intervals.add(id);
    return id;
  };
  (win as any).clearInterval = (id: number) => {
    intervals.delete(id);
    realClear(id);
  };

  // happy-dom has no layout and its ResizeObserver never fires. This one reports `layout.width` for
  // an attached element (0 for a detached one, as a browser would) when observation starts and
  // whenever the test calls `resizeAll`.
  const layout = { width: 640 };
  const observers = new Set<{ cb: (e: any[]) => void; els: Set<Element> }>();
  const report = (o: { cb: (e: any[]) => void; els: Set<Element> }, el: Element) =>
    o.cb([{ target: el, contentRect: { width: el.isConnected ? layout.width : 0, height: 0 } }]);
  class FakeResizeObserver {
    private o: { cb: (e: any[]) => void; els: Set<Element> };
    constructor(cb: (e: any[]) => void) {
      this.o = { cb, els: new Set() };
      observers.add(this.o);
    }
    observe(el: Element) {
      this.o.els.add(el);
      setTimeout(() => this.o.els.has(el) && report(this.o, el), 0);
    }
    unobserve(el: Element) {
      this.o.els.delete(el);
    }
    disconnect() {
      this.o.els.clear();
      observers.delete(this.o);
    }
  }
  (win as any).ResizeObserver = FakeResizeObserver;
  g.ResizeObserver = FakeResizeObserver;
  /** Every observed element gets a new width (a window or pane resize). */
  function resizeAll(width: number): void {
    layout.width = width;
    for (const o of [...observers]) for (const el of [...o.els]) report(o, el);
  }

  const processors: Record<string, (src: string, el: HTMLElement, ctx: any) => void> = {};
  class MarkdownRenderChild extends Component {
    containerEl: HTMLElement;
    constructor(el: HTMLElement) {
      super();
      this.containerEl = el;
    }
  }
  // Plugin data (data.json) and the settings tab: what loadData returns, what saveData wrote.
  const store = { data: opts.data ?? null, saved: [] as unknown[] };
  const settingTabs: any[] = [];
  class Plugin extends Component {
    app: any;
    manifest: any;
    constructor(app: any, manifest: any) {
      super();
      this.app = app;
      this.manifest = manifest;
    }
    registerMarkdownCodeBlockProcessor(lang: string, fn: any) {
      processors[lang] = fn;
      this.register(() => delete processors[lang]);
    }
    async loadData() {
      return store.data === null ? null : JSON.parse(JSON.stringify(store.data));
    }
    async saveData(d: unknown) {
      store.data = JSON.parse(JSON.stringify(d));
      store.saved.push(store.data);
    }
    addSettingTab(tab: any) {
      settingTabs.push(tab);
      this.register(() => settingTabs.splice(settingTabs.indexOf(tab), 1));
    }
  }
  class PluginSettingTab {
    app: any;
    plugin: any;
    containerEl: HTMLElement;
    constructor(app: any, plugin: any) {
      this.app = app;
      this.plugin = plugin;
      this.containerEl = win.document.createElement("div") as unknown as HTMLElement;
    }
  }
  /** Settings rows as plain DOM: a name, a description and a select for a dropdown. */
  class Setting {
    settingEl: HTMLElement;
    constructor(containerEl: HTMLElement) {
      this.settingEl = win.document.createElement("div") as unknown as HTMLElement;
      this.settingEl.className = "setting-item";
      containerEl.append(this.settingEl);
    }
    setName(t: string) {
      const n = win.document.createElement("div");
      n.className = "setting-item-name";
      n.textContent = t;
      this.settingEl.append(n as any);
      return this;
    }
    setDesc(t: string) {
      const n = win.document.createElement("div");
      n.className = "setting-item-description";
      n.textContent = t;
      this.settingEl.append(n as any);
      return this;
    }
    addDropdown(cb: (d: any) => void) {
      const select = win.document.createElement("select") as any;
      this.settingEl.append(select);
      let handler: ((v: string) => void) | null = null;
      select.addEventListener("change", () => handler?.(select.value));
      cb({
        selectEl: select,
        addOption(v: string, label: string) {
          const o = win.document.createElement("option") as any;
          o.value = v;
          o.textContent = label;
          select.append(o);
          return this;
        },
        setValue(v: string) {
          select.value = v;
          return this;
        },
        onChange(fn: (v: string) => void) {
          handler = fn;
          return this;
        },
      });
      return this;
    }
  }
  const obsidian = { Plugin, MarkdownRenderChild, Component, PluginSettingTab, Setting };

  const adapterLog: AdapterLog = { list: 0, stat: 0, read: 0 };
  const adapter = diskAdapter(vaultRoot, adapterLog);
  const vault = Object.assign(new Events(), { adapter });
  const workspace = new Events();
  const app = { vault, workspace };

  const mod = { exports: {} as any };
  const requires: string[] = [];
  const fakeRequire = (id: string) => {
    requires.push(id);
    if (id !== "obsidian") throw new Error(`unexpected require(${id})`);
    return obsidian;
  };
  new Function("require", "module", "exports", code)(fakeRequire, mod, mod.exports);
  const PluginClass = mod.exports.default;
  const plugin = new PluginClass(app, { id: "exo-dashboards" });

  /** A rendered note: a view component owning its panels' render children. */
  function openNote(path: string, opts: { attach?: boolean } = {}) {
    const text = readFileSync(join(vaultRoot, path), "utf8");
    const parsed = parseNotePanels(text, path);
    const view = new Component();
    view.load();
    const note = win.document.createElement("div");
    note.className = "markdown-rendered";
    const intro = win.document.createElement("p");
    intro.textContent = "Text of the note before the panels.";
    note.append(intro);
    if (opts.attach !== false) win.document.body.append(note);
    workspace.trigger("file-open", { path });
    const blocks: unknown[] = [];
    for (const p of parsed.panels) {
      const el = win.document.createElement("div");
      el.className = "block-language-exo";
      note.append(el);
      blocks.push(el);
      const proc = processors["exo"];
      if (!proc) throw new Error("no exo processor registered");
      proc(p.source, el as unknown as HTMLElement, {
        sourcePath: path,
        frontmatter: parsed.properties,
        addChild: (c: Component) => view.addChild(c),
      });
    }
    const outro = win.document.createElement("p");
    outro.textContent = "Text of the note after the panels.";
    note.append(outro);
    return {
      view,
      note,
      blocks,
      panels: parsed.panels,
      close() {
        view.unload();
        note.remove();
      },
    };
  }

  function restore(): void {
    for (const [k, v] of Object.entries(saved)) Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
    try {
      win.happyDOM.abort();
    } catch {
      /* ignore */
    }
  }

  return { win, plugin, app, vault, workspace, adapter, adapterLog, processors, intervals, requires, openNote, restore, layout, resizeAll, observers, store, settingTabs };
}

/** Waits until `pred` holds (or throws after `ms`). */
export async function until(pred: () => boolean, what: string, ms = 15000): Promise<void> {
  const t = Date.now();
  while (!pred()) {
    if (Date.now() - t > ms) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
