// Unit tests for what runs without Obsidian: file listing, decoding, the lazy engine, the store's
// caching, text formatting, periods, the values and table DOM, the panel shell with a fake host,
// and a lint that keeps colours and fonts in the token block of styles.css.

import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Window } from "happy-dom";
import { loadSqlJs, parseNotePanels, runPanel, type PanelRun, type SqlJsStatic, type ValuesChart } from "@exoglia/core";
import { listMetricsFiles as cliListMetricsFiles } from "../../cli/src/files.ts";
import { loadVault, openDb } from "../../cli/src/store.ts";
import { cleanupTemps, tempDir } from "../../cli/test/helpers/repo.ts";
import { LazyEngine } from "../src/engine.ts";
import { decodeUtf8, isDataPath, listMetricsFiles } from "../src/files.ts";
import { dataAsOfText, foldNotices, humanLabel, panelNotices, periodLabel, rangeText } from "../src/format.ts";
import { EngineError, Panel, type PanelHost } from "../src/panel.ts";
import { ChartRenderers, currentPeriodLabel, periodOf } from "../src/renderers.ts";
import { MetricsStore } from "../src/store.ts";
import { renderTable } from "../src/table.ts";
import { renderValues } from "../src/values.ts";
import { diskAdapter } from "./harness.ts";
import { defaultState, parseState, VIEWS } from "../src/map/state.ts";

const PLUGIN = resolve(import.meta.dir, "..");
const ROOT = resolve(PLUGIN, "..", "..");
const FIXTURES = join(ROOT, "fixtures", "vault");
const wasm = (): Uint8Array => new Uint8Array(readFileSync(join(PLUGIN, "node_modules", "sql.js", "dist", "sql-wasm.wasm")));
let SQL: SqlJsStatic | null = null;
const sql = async (): Promise<SqlJsStatic> => (SQL ??= await loadSqlJs(wasm()));

afterAll(cleanupTemps);

function copyFixtures(): string {
  const root = tempDir("exo-plugin-unit-");
  cpSync(join(FIXTURES, "Metrics"), join(root, "Metrics"), { recursive: true });
  return root;
}

describe("files", () => {
  test("lists the same event, registry and note files as the CLI, ignoring everything else", async () => {
    const root = copyFixtures();
    for (const junk of ["Metrics/events/2026-13/mac.jsonl", "Metrics/events/2026-11/Bad Name.jsonl", "Metrics/events/2026-11/notes.txt", "Metrics/registry/sub/x.jsonl", "Metrics/events/stray.jsonl"]) {
      mkdirSync(join(root, junk, ".."), { recursive: true });
      writeFileSync(join(root, junk), "{}\n");
    }
    const mine = await listMetricsFiles(diskAdapter(root));
    const cli = cliListMetricsFiles(root);
    const expected = [...cli.events.map((f) => f.path), ...cli.registry.map((f) => f.path), ...cli.notes.map((f) => f.path)].sort();
    expect(mine.map((f) => f.path)).toEqual(expected);
    expect(mine.filter((f) => f.kind === "notes").length).toBe(6); // dashboards/ is not a metric note folder
  });

  test("a vault without Metrics/ lists nothing", async () => {
    expect(await listMetricsFiles(diskAdapter(tempDir()))).toEqual([]);
  });

  test("isDataPath: events and registry only", () => {
    expect(isDataPath("Metrics/events/2026-11/mac.jsonl")).toBe(true);
    expect(isDataPath("Metrics/registry/mac.jsonl")).toBe(true);
    expect(isDataPath("Metrics/events")).toBe(true);
    expect(isDataPath("Metrics/sport.boxing.md")).toBe(false);
    expect(isDataPath("Metrics/eventsx/a.jsonl")).toBe(false);
  });

  test("decodeUtf8 flags invalid bytes like the CLI", () => {
    expect(decodeUtf8(new TextEncoder().encode("ok ✓"))).toEqual({ text: "ok ✓", utf8Valid: true });
    expect(decodeUtf8(new Uint8Array([0x61, 0xff, 0x62])).utf8Valid).toBe(false);
  });
});

describe("LazyEngine", () => {
  test("loads once, on demand; a failure is reported and retried on the next call", async () => {
    let loads = 0;
    const e = new LazyEngine(async () => {
      loads++;
      return {} as SqlJsStatic;
    });
    expect(e.inits).toBe(0);
    expect(e.started).toBe(false);
    e.failNext = "boom";
    await expect(e.get()).rejects.toThrow("boom");
    expect(e.inits).toBe(1);
    expect(e.initialised).toBe(false);
    const [a, b] = await Promise.all([e.get(), e.get()]);
    expect(a).toBe(b);
    expect(e.inits).toBe(2);
    expect(loads).toBe(1);
    await e.get();
    expect(e.inits).toBe(2);
  });
});

describe("MetricsStore", () => {
  test("builds once, rebuilds only on an mtime/size change, re-reads only the changed file", async () => {
    const root = copyFixtures();
    const adapter = diskAdapter(root);
    let t = 0;
    const store = new MetricsStore(adapter, sql, () => t);
    await store.ready();
    const files = (await listMetricsFiles(adapter)).length;
    expect(store.stats).toEqual({ builds: 1, reads: files, checks: 1 });
    expect(store.version).toBe(1);

    await store.ready(5000); // young enough: no check at all
    expect(store.stats.checks).toBe(1);
    t = 10_000;
    await store.ready(5000); // old: checks, nothing changed
    expect(store.stats).toEqual({ builds: 1, reads: files, checks: 2 });
    expect(await store.changed()).toBe(false);

    appendFileSync(join(root, "Metrics/events/2026-11/relay.jsonl"), "not json\n");
    expect(await store.changed()).toBe(true);
    store.markStale();
    await store.ready(5000);
    expect(store.stats.builds).toBe(2);
    expect(store.stats.reads).toBe(files + 1);
    expect(store.version).toBe(2);
    expect(store.snapshot()!.source.notices.map((n) => n.code)).toContain("invalid-json");
    store.close();
  });

  test("the source gives the same panel rows as the CLI's loadVault + openDb", async () => {
    const root = copyFixtures();
    const store = new MetricsStore(diskAdapter(root), sql);
    await store.ready();
    const vault = loadVault(root);
    const db = await openDb(vault);
    try {
      for (const note of ["Metrics/dashboards/Sport.md", "Metrics/dashboards/November.md"]) {
        const parsed = parseNotePanels(readFileSync(join(root, note), "utf8"), note);
        for (const p of parsed.panels) {
          const args = { block: p.source, properties: parsed.properties, today: "2026-11-24" };
          const mine = runPanel({ ...args, source: store.snapshot()!.source });
          const cli = runPanel({ ...args, source: { db, dataAsOf: vault.dataAsOf, notices: vault.problems } });
          expect(JSON.stringify(mine)).toBe(JSON.stringify(cli));
        }
      }
    } finally {
      db.close();
      store.close();
    }
  });

  test("an engine failure rejects ready() and the next call retries", async () => {
    const engine = new LazyEngine(sql);
    engine.failNext = "no wasm";
    const store = new MetricsStore(diskAdapter(copyFixtures()), () => engine.get());
    await expect(store.ready()).rejects.toThrow("no wasm");
    await store.ready();
    expect(store.snapshot()).not.toBeNull();
    store.close();
  });
});

describe("format", () => {
  test("data-as-of stamp in local time", () => {
    const now = new Date(2026, 10, 24, 12, 0);
    expect(dataAsOfText(new Date(2026, 10, 24, 9, 5).toISOString(), now)).toBe("Data as of 09:05 today");
    expect(dataAsOfText(new Date(2026, 10, 20, 18, 30).toISOString(), now)).toBe("Data as of Fri 20 Nov, 18:30");
    expect(dataAsOfText(new Date(2024, 0, 3, 7, 0).toISOString(), now)).toBe("Data as of 3 Jan 2024, 07:00");
    expect(dataAsOfText(null, now)).toBe("No data yet");
  });
  test("notices name the skipped line and the truncation", () => {
    const n = panelNotices([{ code: "bad-json", message: "Metrics/events/2026-11/mac.jsonl:3: invalid JSON" }], true);
    expect(n).toEqual(["Metrics/events/2026-11/mac.jsonl:3: invalid JSON (line skipped)", "Showing the first 5,000 rows; the result was truncated"]);
    expect(foldNotices(n)).toBe("Metrics/events/2026-11/mac.jsonl:3: invalid JSON (line skipped) (+1 more)");
    expect(foldNotices([])).toBe("");
  });
  test("labels, ranges and periods", () => {
    expect(humanLabel("top_kg")).toBe("Top kg");
    expect(humanLabel("minutes")).toBe("Minutes");
    expect(rangeText("2026-11-01", "2026-11-30")).toBe("Nov 1-30");
    expect(rangeText("2025-12-01", "2026-01-31")).toBe("Dec 1-Jan 31 (2025-2026)");
    expect(periodLabel("2026-W47", "week")).toBe("Nov 16");
    expect(periodLabel("2026-W47", "week", true)).toBe("Nov 16-22");
    expect(periodLabel("2026-11", "month")).toBe("Nov");
    expect(periodLabel("2026-11", "month", true)).toBe("Nov 2026");
    expect(periodLabel("2026-11-24", "day", true)).toBe("Tue Nov 24");
    expect(periodLabel("boxing", null)).toBe("boxing");
  });
  test("periodOf and the current period", () => {
    expect(periodOf("week", [])).toBe("week");
    expect(periodOf("x", ["2026-W47"])).toBe("week");
    expect(periodOf("x", ["2026-11"])).toBe("month");
    expect(periodOf("x", [null, "2026-11-02"])).toBe("day");
    expect(periodOf("exercise", ["bench"])).toBeNull();
    expect(currentPeriodLabel("week", "2026-11-24")).toBe("2026-W48");
    expect(currentPeriodLabel("month", "2026-11-24")).toBe("2026-11");
  });
});

describe("DOM", () => {
  const doc = new Window().document as unknown as Document;

  test("values: a dash for a missing value, the unit only next to a number, the goal bar", () => {
    const chart: ValuesChart = {
      kind: "values",
      items: [{ label: "minutes", value: 180 }, { label: "top_kg", value: null }],
      goal: { target: 210, current: 180, remaining: 30, reached: false, text: "180 of 210, 30 remaining" },
      unit: "min",
    };
    const el = renderValues(doc, chart);
    expect([...el.querySelectorAll(".exo-value-figure")].map((e) => e.textContent)).toEqual(["180", "—"]);
    expect(el.querySelectorAll(".exo-value-unit").length).toBe(1);
    expect(el.querySelector(".exo-goal-text")!.textContent).toBe("180 of 210, 30 remaining");
    expect((el.querySelector(".exo-goal-tick") as HTMLElement).style.left).toBe("100%");
    expect((el.querySelector(".exo-goal-fill") as HTMLElement).style.width).toMatch(/^85\.7\d*%$/);
    const over = renderValues(doc, { ...chart, goal: { target: 200, current: 250, remaining: 0, reached: true, text: "250 of 200, goal reached" } });
    expect(over.querySelector(".exo-goal")!.className).toContain("exo-goal-reached");
    expect((over.querySelector(".exo-goal-tick") as HTMLElement).style.left).toBe("80%");
  });

  test("table: header, numeric columns right-aligned, NULL as a dash", () => {
    const el = renderTable(doc, ["date", "minutes"], [["2026-11-02", 90], ["2026-11-05", null]]);
    expect([...el.querySelectorAll("th")].map((e) => [e.textContent, e.className])).toEqual([["Date", ""], ["Minutes", "exo-num"]]);
    expect([...el.querySelectorAll("td")].map((e) => e.textContent)).toEqual(["2026-11-02", "90", "2026-11-05", "—"]);
  });
});

describe("Panel shell with a fake host", () => {
  function host(over: Partial<PanelHost> = {}): PanelHost & { runs: number } {
    const h: PanelHost & { runs: number } = {
      runs: 0,
      store: { ready: async () => {}, snapshot: () => null, version: 0 },
      properties: async () => ({ ok: true, properties: {} }),
      peekProperties: () => undefined,
      results: new Map<string, PanelRun>(),
      renderers: new ChartRenderers(),
      today: () => "2026-11-24",
      now: () => new Date(2026, 10, 24, 12),
      unregister: () => {},
      ...over,
    };
    return h;
  }

  test("the shell exists with a loading state before anything runs, and the type sets the body class", () => {
    const doc = new Window().document as unknown as Document;
    const el = doc.createElement("div");
    const p = new Panel(host(), "type: values\ntitle: T\ngoal: 10\nsql: select 1 as x", el, "n.md");
    expect(p.state).toBe("loading");
    expect(p.root.className).toBe("exo-panel exo-type-values exo-has-goal");
    expect(p.root.getAttribute("data-state")).toBe("loading");
    expect(p.body.querySelector(".exo-placeholder")).not.toBeNull();
  });

  test("an engine failure is an error in the panel", async () => {
    const doc = new Window().document as unknown as Document;
    const p = new Panel(host({ store: { ready: async () => { throw new EngineError("no wasm"); }, snapshot: () => null, version: 0 } }), "type: table\nsql: select 1", doc.createElement("div"), "n.md");
    await p.refresh();
    expect(p.state).toBe("error");
    expect(p.body.textContent).toBe("The SQL engine could not start: no wasm");
  });

  test("bad front matter is an error in the panel", async () => {
    const doc = new Window().document as unknown as Document;
    const p = new Panel(host({ properties: async () => ({ ok: false, message: "n.md:2: invalid YAML front matter: x" }) }), "type: table\nsql: select 1", doc.createElement("div"), "n.md");
    await p.refresh();
    expect(p.state).toBe("error");
    expect(p.body.textContent).toBe("n.md:2: invalid YAML front matter: x");
  });

  test("a renderer that throws is contained in its panel", async () => {
    const root = copyFixtures();
    const store = new MetricsStore(diskAdapter(root), sql);
    const renderers = new ChartRenderers();
    renderers.register("bar", { render: () => { throw new Error("draw failed"); } });
    const doc = new Window().document as unknown as Document;
    const h = host({ store, renderers });
    const bad = new Panel(h, "type: bar\nsql: select week, count(*) as n from events group by week", doc.createElement("div"), "n.md");
    const good = new Panel(h, "type: table\nsql: select count(*) as n from events", doc.createElement("div"), "n.md");
    bad.onWidth(300);
    await Promise.all([bad.refresh(), good.refresh()]);
    expect(bad.state).toBe("error");
    expect(bad.body.textContent).toBe("the panel failed to draw: draw failed");
    expect(good.state).toBe("full");
    store.close();
  });
});

describe("theme tokens", () => {
  const css = readFileSync(join(PLUGIN, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // One token block per surface: the panels (.exo-panel) and the Map (.exo-map).
  const block = (cls: string): string => new RegExp(`(?:^|\\n)\\.${cls}\\s*\\{[^}]*--exo-text:[^}]*\\}`).exec(css)?.[0] ?? "";
  const panelBlock = block("exo-panel");
  const mapBlock = block("exo-map");
  const rest = css.replace(panelBlock, "").replace(mapBlock, "");
  const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color-mix)\(|\b(?:black|white|red|green|blue|gray|grey|orange|purple|yellow|pink|cyan)\b(?!-)/;
  const declarations = (b: string): string[] => b.split("\n").filter((l) => /^\s*--exo-[\w-]+\s*:/.test(l));

  test("tokens are declared once per surface, from Obsidian variables", () => {
    expect(panelBlock).not.toBe("");
    expect(mapBlock).not.toBe("");
    expect((css.match(/--exo-text:/g) ?? []).length).toBe(2);
    for (const line of declarations(panelBlock).filter((l) => !/--exo-h-/.test(l))) expect(line).toMatch(/var\(--/);
    // The Map's colours and fonts are Obsidian variables; only sizes, durations and an easing are literal.
    for (const line of declarations(mapBlock)) {
      if (/var\(--/.test(line)) continue;
      expect(line).toMatch(/^\s*--exo-[\w-]+:\s*(?:-?[\d.]+(?:px|ms)?|cubic-bezier\([\d.,\s]+\));\s*$/);
    }
  });

  test("outside the token blocks: no literal colour or font family, and only --exo-* variables", () => {
    expect(COLOUR.test(rest.replace(/var\([^)]*\)/g, ""))).toBe(false);
    expect([...rest.matchAll(/font-family:\s*([^;]+);/g)].map((m) => m[1]!.trim())).toEqual(["var(--exo-font)", "var(--exo-font)"]);
    const used = [...rest.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!);
    expect(used.filter((v) => !v.startsWith("--exo-"))).toEqual([]);
  });

  test("no colour or font family in the plugin's code", () => {
    // ECharts needs a concrete font family, so theme.ts (and only theme.ts) may pass one to the
    // chart option; there it must come from the computed style: no quoted family name, no literal
    // assigned to fontFamily, no CSS font-family declaration.
    const LITERAL_FAMILY = /font-family\s*:|fontFamily\s*[:=]\s*["'`]|["'`][^"'`\n]*\b(?:sans-serif|serif|monospace|system-ui|ui-sans-serif|-apple-system|cursive|fantasy|Inter|Arial|Helvetica|Roboto|Segoe)\b/;
    const files = (dir: string): string[] =>
      readdirSync(join(PLUGIN, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : e.name.endsWith(".ts") ? [`${dir}/${e.name}`] : []));
    let checked = 0;
    for (const f of files("src")) {
      checked++;
      const src = readFileSync(join(PLUGIN, f), "utf8").replace(/\/\/.*$/gm, "");
      const font = f === "src/theme.ts" ? LITERAL_FAMILY.test(src) : /fontFamily|font-family/.test(src);
      expect({ f, colour: /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\bcolor-mix\(/.test(src), font }).toEqual({ f, colour: false, font: false });
    }
    expect(checked).toBeGreaterThanOrEqual(26); // the renderers and the Map are covered too
  });
});

describe("Map state: the Inbox view (change add-map-inbox-view 2.1)", () => {
  test("the Inbox view is the fourth view, and its grouping defaults to circle", () => {
    expect(VIEWS).toEqual(["strategic", "operational", "delegated", "inbox"]);
    expect(defaultState().inboxBy).toBe("circle");
  });

  test("an unknown grouping parses to circle, and a saved Inbox view grouped by project parses back unchanged", () => {
    expect(parseState({ inboxBy: "person" }).inboxBy).toBe("circle");
    expect(parseState({ inboxBy: 3 }).inboxBy).toBe("circle");
    const saved = { ...defaultState(), view: "inbox", inboxBy: "project", by: "state" };
    const back = parseState(JSON.parse(JSON.stringify(saved)));
    expect(back).toMatchObject({ view: "inbox", inboxBy: "project", by: "state" });
  });
});
