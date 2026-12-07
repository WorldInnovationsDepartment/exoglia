// A fake of the Obsidian API (only what the plugin uses) and a happy-dom window, to load the BUILT
// main.js headlessly: `new Function("require", "module", "exports", code)` with a require that
// answers only "obsidian". Component semantics follow Obsidian: children load with their parent,
// and unload runs every registered cleanup (events, DOM listeners, intervals).

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { parseFrontMatter, parseNotePanels } from "@exoglia/core";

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

export type AdapterLog = { list: number; stat: number; read: number; paths: string[] };

/** Faults a test injects into file access: reads that wait, reads that fail, writes that fail. */
export type Faults = {
  /** While set, every readBinary waits for it. */
  hold: Promise<void> | null;
  readFails: ((path: string) => boolean) | null;
  writeFails: ((path: string) => boolean) | null;
  listFails: boolean;
};

/** `app.vault.adapter` over a directory on disk (list/stat/readBinary as Obsidian's adapter). */
export function diskAdapter(root: string, log: AdapterLog = { list: 0, stat: 0, read: 0, paths: [] }, faults: Faults = { hold: null, readFails: null, writeFails: null, listFails: false }) {
  return {
    log,
    faults,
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
      log.paths.push(p);
      if (faults.hold) await faults.hold;
      if (faults.readFails?.(p)) throw new Error("EACCES: the file is locked while it syncs");
      const b = readFileSync(join(root, p));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
    async read(p: string) {
      log.read++;
      log.paths.push(p);
      return readFileSync(join(root, p), "utf8");
    },
  };
}

/** Every file under `root` (dot folders skipped), as vault paths. */
function walk(root: string, dir = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const p = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(root, p));
    else out.push(p);
  }
  return out;
}

export type Harness = ReturnType<typeof createHarness>;

/** Installs a happy-dom window as the global DOM and loads `code` (main.js) against the fake API. */
export function createHarness(code: string, vaultRoot: string) {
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
  // Views, leaves and the workspace: a view type's factory, leaves that hold one view each, the
  // saved state a restart hands back, notes opened from the Map, links opened in the browser.
  const viewTypes = new Map<string, (leaf: any) => any>();
  const commands = new Map<string, { id: string; name: string; callback: () => unknown }>();
  const ribbon: { icon: string; title: string; click: () => unknown }[] = [];
  const notices: string[] = [];
  const opened: { path: string; line: number | null }[] = [];
  const urls: string[] = [];
  const leaves: any[] = [];
  let layoutSaves = 0;

  class View extends Component {
    app: any;
    leaf: any;
    containerEl: HTMLElement;
    constructor(leaf: any) {
      super();
      this.leaf = leaf;
      this.app = leaf.app;
      this.containerEl = win.document.createElement("div") as unknown as HTMLElement;
      this.containerEl.className = "workspace-leaf-content";
    }
    getViewType(): string {
      return "empty";
    }
    getDisplayText(): string {
      return "";
    }
    getIcon(): string {
      return "";
    }
    getState(): Record<string, unknown> {
      return {};
    }
    async setState(_state: unknown, _result: unknown): Promise<void> {}
    async onOpen(): Promise<void> {}
    async onClose(): Promise<void> {}
  }
  class ItemView extends View {
    contentEl: HTMLElement;
    constructor(leaf: any) {
      super(leaf);
      const head = win.document.createElement("div");
      head.className = "view-header";
      this.contentEl = win.document.createElement("div") as unknown as HTMLElement;
      this.contentEl.className = "view-content";
      (this.containerEl as any).append(head, this.contentEl);
    }
  }
  class WorkspaceLeaf {
    view: any = null;
    containerEl: HTMLElement;
    constructor(readonly app: any) {
      this.containerEl = win.document.createElement("div") as unknown as HTMLElement;
      this.containerEl.className = "workspace-leaf";
      (win.document.body as any).append(this.containerEl);
    }
    async setViewState(vs: { type: string; state?: unknown; active?: boolean }): Promise<void> {
      await this.close();
      const make = viewTypes.get(vs.type);
      if (!make) return;
      const v = make(this);
      this.view = v;
      this.containerEl.append(v.containerEl);
      v.load();
      await v.onOpen();
      if (vs.state !== undefined) await v.setState(vs.state, { history: false });
    }
    getViewState(): { type: string; state: Record<string, unknown> } {
      return { type: this.view?.getViewType() ?? "empty", state: this.view?.getState() ?? {} };
    }
    async openFile(file: { path: string }, openState?: { eState?: { line?: number } }): Promise<void> {
      opened.push({ path: file.path, line: openState?.eState?.line ?? null });
    }
    async close(): Promise<void> {
      if (!this.view) return;
      const v = this.view;
      this.view = null;
      await v.onClose();
      v.unload();
      v.containerEl.remove();
    }
    async detach(): Promise<void> {
      await this.close();
      this.containerEl.remove();
      const i = leaves.indexOf(this);
      if (i >= 0) leaves.splice(i, 1);
    }
  }
  class Notice {
    constructor(message: string) {
      notices.push(message);
    }
    hide(): void {}
  }

  /** The plugin's data file (`data.json` in its folder): what `saveData` wrote last, and each save. */
  const pluginData: { value: unknown; saves: unknown[] } = { value: null, saves: [] };
  class Plugin extends Component {
    app: any;
    manifest: any;
    constructor(app: any, manifest: any) {
      super();
      this.app = app;
      this.manifest = manifest;
    }
    async loadData(): Promise<unknown> {
      return pluginData.value === null ? null : JSON.parse(JSON.stringify(pluginData.value));
    }
    async saveData(d: unknown): Promise<void> {
      pluginData.value = JSON.parse(JSON.stringify(d));
      pluginData.saves.push(pluginData.value);
    }
    registerMarkdownCodeBlockProcessor(lang: string, fn: any) {
      processors[lang] = fn;
      this.register(() => delete processors[lang]);
    }
    registerView(type: string, make: (leaf: any) => any) {
      viewTypes.set(type, make);
      this.register(() => {
        viewTypes.delete(type);
        for (const l of leaves) if (l.view?.getViewType() === type) void l.close();
      });
    }
    addCommand(cmd: { id: string; name: string; callback: () => unknown }) {
      commands.set(cmd.id, cmd);
      this.register(() => commands.delete(cmd.id));
      return cmd;
    }
    addRibbonIcon(icon: string, title: string, click: () => unknown) {
      const r = { icon, title, click };
      ribbon.push(r);
      this.register(() => ribbon.splice(ribbon.indexOf(r), 1));
      return win.document.createElement("div");
    }
  }
  /** Icons the plugin registered with addIcon, by id. */
  const icons = new Map<string, string>();
  const addIcon = (id: string, svg: string) => void icons.set(id, svg);
  const obsidian = { Plugin, MarkdownRenderChild, Component, ItemView, View, WorkspaceLeaf, Notice, addIcon };

  const adapterLog: AdapterLog = { list: 0, stat: 0, read: 0, paths: [] };
  const faults: Faults = { hold: null, readFails: null, writeFails: null, listFails: false };
  const adapter = diskAdapter(vaultRoot, adapterLog, faults);
  /** Paths the metadata cache has not indexed yet (getFileCache answers null). */
  const unindexed = new Set<string>();
  /** Every write through the vault: process, create, modify. */
  const writes: string[] = [];
  const fileOf = (path: string) => {
    const abs = join(vaultRoot, path);
    if (!existsSync(abs) || !statSync(abs).isFile()) return null;
    const st = statSync(abs);
    const name = path.slice(path.lastIndexOf("/") + 1);
    const dot = name.lastIndexOf(".");
    return { path, name, basename: dot > 0 ? name.slice(0, dot) : name, extension: dot > 0 ? name.slice(dot + 1) : "", stat: { mtime: st.mtimeMs, ctime: st.ctimeMs, size: st.size }, parent: null };
  };
  const vault: any = Object.assign(new Events(), {
    adapter,
    getMarkdownFiles() {
      if (faults.listFails) throw new Error("the vault index is not ready");
      return walk(vaultRoot)
        .filter((p) => p.endsWith(".md"))
        .map(fileOf)
        .filter((f) => f !== null);
    },
    getAbstractFileByPath(path: string) {
      return fileOf(path);
    },
    getFileByPath(path: string) {
      return fileOf(path);
    },
    async read(file: { path: string }) {
      if (faults.readFails?.(file.path)) throw new Error("EACCES: the file is locked while it syncs");
      return readFileSync(join(vaultRoot, file.path), "utf8");
    },
    async cachedRead(file: { path: string }) {
      return readFileSync(join(vaultRoot, file.path), "utf8");
    },
    async process(file: { path: string }, fn: (data: string) => string) {
      if (faults.writeFails?.(file.path)) throw new Error("EPERM: the note could not be written");
      const abs = join(vaultRoot, file.path);
      const before = readFileSync(abs, "utf8");
      const after = fn(before);
      if (after !== before) {
        writeFileSync(abs, after);
        writes.push(file.path);
        vault.trigger("modify", fileOf(file.path));
      }
      return after;
    },
    async create(path: string, data: string) {
      if (faults.writeFails?.(path)) throw new Error("EPERM: the note could not be written");
      const abs = join(vaultRoot, path);
      if (existsSync(abs)) throw new Error("File already exists.");
      writeFileSync(abs, data);
      writes.push(path);
      const f = fileOf(path);
      vault.trigger("create", f);
      return f;
    },
  });
  const metadataCache: any = Object.assign(new Events(), {
    getFileCache(file: { path: string }) {
      if (unindexed.has(file.path)) return null;
      const abs = join(vaultRoot, file.path);
      if (!existsSync(abs)) return null;
      const fm = parseFrontMatter(readFileSync(abs, "utf8"), file.path);
      return fm.data ? { frontmatter: fm.data } : {};
    },
  });
  const workspace: any = Object.assign(new Events(), {
    getLeaf(_newLeaf?: unknown) {
      const l = new WorkspaceLeaf(app);
      leaves.push(l);
      return l;
    },
    getLeavesOfType(type: string) {
      return leaves.filter((l) => l.view?.getViewType() === type);
    },
    async revealLeaf(_leaf: unknown) {},
    requestSaveLayout() {
      layoutSaves++;
    },
    onLayoutReady(cb: () => void) {
      cb();
    },
  });
  const app = { vault, workspace, metadataCache };
  (win as any).open = (url: string) => {
    urls.push(url);
    return null;
  };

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

  /** Runs a registered command by id. */
  async function runCommand(id: string): Promise<void> {
    const c = commands.get(id);
    if (!c) throw new Error(`no command ${id}`);
    await c.callback();
  }

  return {
    win,
    plugin,
    app,
    vault,
    workspace,
    metadataCache,
    adapter,
    adapterLog,
    faults,
    unindexed,
    writes,
    processors,
    intervals,
    requires,
    openNote,
    restore,
    layout,
    resizeAll,
    observers,
    viewTypes,
    commands,
    ribbon,
    icons,
    notices,
    opened,
    urls,
    leaves,
    runCommand,
    layoutSaves: () => layoutSaves,
    pluginData,
  };
}

/** Waits until `pred` holds (or throws after `ms`). */
export async function until(pred: () => boolean, what: string, ms = 15000): Promise<void> {
  const t = Date.now();
  while (!pred()) {
    if (Date.now() - t > ms) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
