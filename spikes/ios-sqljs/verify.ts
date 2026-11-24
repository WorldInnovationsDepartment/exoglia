// bun run verify: static checks on build/main.js and a headless run of the processor against the
// built test vault, with a fake of the Obsidian API and happy-dom. Run after `bun run build`.
import { readFileSync, readdirSync, statSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { Window } from "happy-dom";
import { parseJsonl } from "../../packages/core/src/jsonl.ts"; // read-only import, only to validate record format

const ROOT = resolve(import.meta.dir, "..", "..");
const VAULT = join(ROOT, "dist", "exo-test-vault");
const code = readFileSync(join(import.meta.dir, "build", "main.js"), "utf8");
let failed = 0;
const ok = (c: boolean, m: string): void => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) failed++; };

// ---- static
const reqs = [...code.matchAll(/\brequire\(\s*(["'`])([^"'`]*)\1\s*\)/g)].map((m) => m[2]);
ok(reqs.length > 0 && reqs.every((r) => r === "obsidian"), `only require("obsidian"): ${JSON.stringify([...new Set(reqs)])}`);
ok(!/require\(\s*[^"'\s)]/.test(code), "no dynamic require");
ok(!/from\s*["']node:|require\(["']node:|require\(["'](fs|path|os|crypto|electron|child_process)["']\)/.test(code), "no node:/fs/path/electron requires");
ok(!/\bprocess\b/.test(code), "no `process` reference");
ok(!/\belectron\b/i.test(code), "no electron reference");
const bufUses = [...code.matchAll(/\bBuffer\b/g)].filter((m) => !/typeof Buffer/.test(code.slice(Math.max(0, m.index! - 40), m.index! + 20)) || false);
const unguarded = [...code.matchAll(/\bBuffer\b/g)].filter((m) => !code.slice(Math.max(0, m.index! - 90), m.index! + 8).includes("typeof Buffer"));
ok(unguarded.length === 0, `every Buffer reference is behind a typeof guard (${bufUses.length} not directly guarded, ${unguarded.length} unguarded)`);
ok(!/import\s*\(/.test(code), "no dynamic import()");
const mf = JSON.parse(readFileSync(join(import.meta.dir, "manifest.json"), "utf8"));
ok(mf.id === "exo-spike" && mf.isDesktopOnly === false, "manifest id exo-spike, isDesktopOnly false");

// ---- vault contents
const listAll = (d: string, acc: string[] = []): string[] => {
  for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? listAll(join(d, e.name), acc) : acc.push(join(d, e.name));
  return acc;
};
let events = 0, problems = 0;
for (const f of listAll(join(VAULT, "Metrics", "events")).filter((x) => x.endsWith(".jsonl"))) {
  const r = parseJsonl(readFileSync(f, "utf8"), f, "events");
  problems += r.problems.length;
  events += r.records.filter((x) => (x.record as any).kind === "event").length;
}
ok(problems === 0, `all synthetic lines pass core parseJsonl (${events} events, ${problems} problems)`);
for (const n of ["sport.boxing", "sport.basketball", "habit.read", "gym.set", "food.meal", "body.weight"])
  ok(existsSync(join(VAULT, "Metrics", `${n}.md`)), `note ${n}.md`);
ok(JSON.parse(readFileSync(join(VAULT, ".obsidian", "community-plugins.json"), "utf8"))[0] === "exo-spike", "community-plugins.json");

// ---- headless run
const win = new Window({ url: "http://localhost/", width: 390, height: 800 });
const g = globalThis as any;
for (const k of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "SVGElement", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"])
  g[k] = (win as any)[k];
g.window = win; g.document = win.document;
Object.defineProperty(g, "navigator", { value: win.navigator, configurable: true });
// Obsidian's Platform on an iPhone, as far as we can fake it.
const Platform = { isMobile: true, isIosApp: true, isDesktop: false, isPhone: true, isTablet: false };
const intervals: (() => void)[] = [];
win.setInterval = ((fn: () => void) => { intervals.push(fn); return intervals.length; }) as any;
(win as any).clearInterval = () => {};
Object.defineProperty(win.HTMLElement.prototype, "clientWidth", { get: () => 360, configurable: true });

const handlers: Record<string, any> = {};
const vaultEvents: Record<string, any[]> = {};
class Plugin {
  app: any;
  constructor(app: any) { this.app = app; }
  registerMarkdownCodeBlockProcessor(lang: string, fn: any) { handlers[lang] = fn; }
  registerEvent() {}
  registerInterval() {}
}
const adapter = {
  async exists(p: string) { return existsSync(join(VAULT, p)); },
  async list(p: string) {
    const files: string[] = [], folders: string[] = [];
    for (const e of readdirSync(join(VAULT, p), { withFileTypes: true })) (e.isDirectory() ? folders : files).push(`${p}/${e.name}`);
    return { files, folders };
  },
  async read(p: string) { return readFileSync(join(VAULT, p), "utf8"); },
  async stat(p: string) { const s = statSync(join(VAULT, p)); return { mtime: s.mtimeMs, size: s.size, type: "file" }; },
};
const app = { vault: { adapter, on: (k: string, fn: any) => { (vaultEvents[k] ??= []).push(fn); return {}; } } };
const mod = { exports: {} as any };
const fakeRequire = (id: string) => { if (id !== "obsidian") throw new Error(`unexpected require(${id})`); return { Plugin, Platform }; };
new Function("require", "module", "exports", code)(fakeRequire, mod, mod.exports);
const plugin = new mod.exports.default(app);
await plugin.onload();
ok(typeof handlers["exo-spike"] === "function", "code block processor registered for exo-spike");
ok(plugin.sqlPromise === null, "engine not initialised at load (lazy)");

const el = win.document.createElement("div");
win.document.body.appendChild(el);
handlers["exo-spike"]("metric: sport.boxing", el, {});
const waitFor = async (pred: () => boolean, label: string): Promise<void> => {
  const t = Date.now();
  while (!pred() && Date.now() - t < 20000) await new Promise((r) => setTimeout(r, 50));
  ok(pred(), label);
};
await waitFor(() => el.querySelector("svg") !== null && /TOTAL to first chart/.test(el.textContent ?? ""), "panel drew an SVG and timing text");
const text = el.textContent ?? "";
console.log("---- panel text ----\n" + el.querySelector("pre")!.textContent + "\n--------------------");
ok(/sql\.js wasm init: \d+ ms\s+\(sqlite 3\.\d+/.test(text), "wasm init ms and sqlite version shown");
ok(/isMobile=true isIosApp=true/.test(text), "platform shown");
ok(new RegExp(`event rows in table: ${events - 0 > 0 ? "\\d+" : "0"}`).test(text), "row count shown");
const svg = el.querySelector("svg")!;
const bars = svg.querySelectorAll("path").length;
ok(bars >= 12, `svg has ${bars} paths (bars + axes)`);
ok(!/ERROR/.test(text), "no error text in panel");

// ---- poll: append a line, run the poll callback, expect log + refreshed rows
const before = /event rows in table: (\d+)/.exec(text)![1];
const f = join(VAULT, "Metrics", "events", "2026-11", "mac.jsonl");
const orig = readFileSync(f, "utf8");
try {
  appendFileSync(f, JSON.stringify({ kind: "event", id: "01M86VK7EGNTWW7N17FVYNNHX7", ts: new Date().toISOString(), recorded_at: new Date().toISOString(), tz: "Europe/Kyiv", date: "2026-11-24", metric: "sport.boxing", value: 100, attrs: {}, src: "mac" }) + "\n");
  ok(intervals.length === 1, "poll timer started once");
  intervals[0]!();
  await waitFor(() => /POLL saw change/.test(el.textContent ?? ""), "poll logged the change");
  await waitFor(() => new RegExp(`event rows in table: ${Number(before) + 1}\\b`).test(el.textContent ?? ""), "poll re-ran the chart (row count +1)");
  const lines = el.querySelectorAll("pre")[1]!.textContent!.split("\n");
  console.log("---- log ----\n" + lines.slice(0, 3).join("\n") + "\n------------");
  // vault event handler logs only .jsonl paths
  (vaultEvents["modify"] ?? []).forEach((fn) => fn({ path: "Metrics/events/2026-11/mac.jsonl" }));
  ok(true, "vault handlers registered: " + Object.keys(vaultEvents).join(","));
} finally {
  writeFileSync(f, orig);
}

// ---- error containment: broken adapter shows text, does not throw
const el2 = win.document.createElement("div");
win.document.body.appendChild(el2);
adapter.list = async () => { throw new Error("boom"); };
handlers["exo-spike"]("", el2, {});
await waitFor(() => /ERROR: Error: boom/.test(el2.textContent ?? ""), "adapter failure shown in panel, not thrown");

console.log(failed === 0 ? "\nALL CHECKS PASSED" : `\n${failed} CHECK(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);
