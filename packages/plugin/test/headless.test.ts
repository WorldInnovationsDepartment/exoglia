// Headless run of the BUILT main.js (task 2.1-3.3, 4.4): bun builds the plugin into a temp
// directory, the bundle is loaded against a fake Obsidian API and happy-dom, and real fixture notes
// are rendered through the registered `exo` processor. Rows are compared with `exo panel --json`
// run from source on the same files with the same "now" and time zone.
//
// What this cannot show: real layout (widths, heights, fonts), real theme variables, iOS WebKit,
// Obsidian's own Live Preview behaviour. See packages/plugin/README section in the root README.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, cpSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readerNotice, rowsToObjects } from "@exoglia/core";
import { bundleProblems, buildPlugin, PLUGIN_DIR } from "../build.ts";
import { cleanupTemps, git, MAIN_TS, tempDir } from "../../cli/test/helpers/repo.ts";
import { createHarness, until, type Harness } from "./harness.ts";

const ROOT = resolve(PLUGIN_DIR, "..", "..");
const NOW = "2026-11-24T10:00:00.000Z";
const TZ = "Europe/Kyiv";
const DASHBOARDS = ["Metrics/dashboards/Sport.md", "Metrics/dashboards/November.md", "Panel states.md", "Chart gallery.md"];

let code = "";
let buildInfo = { bytes: 0, gzipBytes: 0 };

/** A git vault with the fixture Metrics/ and the plugin's test notes (the CLI needs a git work tree). */
function makeVault(): string {
  const root = tempDir("exo-plugin-");
  cpSync(join(ROOT, "fixtures", "vault", "Metrics"), join(root, "Metrics"), { recursive: true });
  for (const f of readdirSync(join(PLUGIN_DIR, "test-vault"))) cpSync(join(PLUGIN_DIR, "test-vault", f), join(root, f));
  git(root, ["init", "-q"]);
  return root;
}

type CliPanel = Record<string, any>;
async function exoPanel(root: string, target: string): Promise<CliPanel> {
  const p = Bun.spawn(["bun", MAIN_TS, "--vault", root, "--json", "panel", target], {
    env: { ...process.env, EXO_NOW: NOW, TZ, EXO_NO_SYNC: "1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return JSON.parse(out);
}

function expectSameAsCli(run: any, cli: CliPanel, where: string): void {
  expect({ where, status: run.ok ? "ok" : "error" }).toEqual({ where, status: cli.status });
  expect(run.dataAsOf).toBe(cli.data_as_of);
  expect(run.notices.map(readerNotice)).toEqual(cli.notices);
  if (cli.status === "ok") {
    expect(run.columns).toEqual(cli.columns);
    expect(rowsToObjects(run.columns, run.rows)).toEqual(cli.rows);
    expect(run.params).toEqual(cli.params);
    expect(run.truncated).toBe(cli.truncated);
    expect(JSON.parse(JSON.stringify(run.chart))).toEqual(cli.chart);
  } else {
    expect({ where, code: run.code, message: run.message }).toEqual({ where, code: cli.code, message: cli.message });
  }
}

function start(root: string): Harness {
  const hx = createHarness(code, root);
  hx.plugin.debug.now = () => new Date(NOW);
  hx.plugin.debug.tz = TZ;
  return hx;
}

const settled = (hx: Harness) => () => hx.plugin.debug.panels().every((p: any) => p.state !== "loading");

beforeAll(async () => {
  const out = tempDir("exo-plugin-build-");
  const r = await buildPlugin(out);
  buildInfo = r;
  code = readFileSync(r.mainJs, "utf8");
  console.log(`main.js ${r.bytes} bytes, gzip ${r.gzipBytes} bytes`);
});
afterAll(cleanupTemps);

describe("bundle", () => {
  test("only require('obsidian'), nothing from Node or Electron, under 2.5 MB", () => {
    expect(bundleProblems(code)).toEqual([]);
    expect(/\bprocess\./.test(code)).toBe(false);
    expect(buildInfo.bytes).toBeLessThan(2.5 * 1024 * 1024);
    const hx = start(makeVault());
    try {
      expect([...new Set(hx.requires)]).toEqual(["obsidian"]);
    } finally {
      hx.restore();
    }
  });
});

describe("headless plugin", () => {
  let root: string;
  let hx: Harness;
  const domListeners = { added: 0, removed: 0 };

  beforeAll(() => {
    root = makeVault();
    hx = start(root);
    const doc = hx.win.document as any;
    const add = doc.addEventListener.bind(doc);
    const remove = doc.removeEventListener.bind(doc);
    doc.addEventListener = (...a: any[]) => {
      domListeners.added++;
      return add(...a);
    };
    doc.removeEventListener = (...a: any[]) => {
      domListeners.removed++;
      return remove(...a);
    };
    hx.plugin.load();
  });
  afterAll(() => hx.restore());

  test("loading the plugin and opening a note without panels never starts the engine or reads a file", async () => {
    expect(typeof hx.processors["exo"]).toBe("function");
    const note = hx.openNote("No panels.md");
    hx.win.document.dispatchEvent(new hx.win.Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 100));
    expect(hx.plugin.debug.engineInits()).toBe(0);
    expect(hx.plugin.debug.engine.started).toBe(false);
    expect(hx.adapterLog).toEqual({ list: 0, stat: 0, read: 0, paths: [] });
    expect(hx.intervals.size).toBe(0); // no panel, no poll
    note.close();
  });

  test("every fixture dashboard panel holds the same rows as `exo panel --json`", async () => {
    let refs = 0;
    for (const path of DASHBOARDS) {
      const note = hx.openNote(path);
      await until(settled(hx), `${path} settled`);
      expect(hx.plugin.debug.engineInits()).toBe(1);
      const panels = hx.plugin.debug.panels();
      expect(panels.length).toBe(note.panels.length);
      for (const [i, p] of panels.entries()) {
        const cli = await exoPanel(root, `${path}#${i + 1}`);
        expectSameAsCli(p.lastRun, cli, `${path}#${i + 1}`);
        if (cli.status === "ok") refs++;
      }
      note.close();
    }
    expect(refs).toBeGreaterThanOrEqual(5); // task 3.1: five reference queries
  }, 120_000);

  test("a values panel: number, unit, label, goal bar with target tick and core's progress text", async () => {
    const note = hx.openNote("Panel states.md");
    await until(settled(hx), "settled");
    const [values] = hx.plugin.debug.panels();
    const root = values.root as HTMLElement;
    expect(values.state).toBe("full");
    expect(root.querySelector(".exo-panel-title")!.textContent).toBe("Boxing in November");
    const figures = [...root.querySelectorAll(".exo-value-figure")].map((e) => e.textContent);
    const labels = [...root.querySelectorAll(".exo-value-label")].map((e) => e.textContent);
    const rows = values.lastRun.rows[0];
    expect(figures).toEqual([String(rows[0]), String(rows[1])]);
    expect(labels).toEqual(["Minutes", "Sessions"]);
    expect(root.querySelector(".exo-value-unit")!.textContent).toBe("min");
    expect(root.querySelector(".exo-goal-tick")).not.toBeNull();
    expect(root.querySelector(".exo-goal-text")!.textContent).toBe(values.lastRun.chart.goal.text);
    expect(values.lastRun.chart.goal.text).toMatch(/^\d+ of 400, (\d+ remaining|goal reached)$/);
    expect(root.querySelector(".exo-panel-foot")!.textContent).toMatch(/^Data as of /);
    // Shell: title, body, footer and nothing else.
    expect([...root.children].map((c) => c.className)).toEqual(["exo-panel-head", "exo-panel-body", "exo-panel-foot"]);
    note.close();
  });

  test("a table panel is a native table with the result's rows", async () => {
    const note = hx.openNote("Metrics/dashboards/November.md");
    await until(settled(hx), "settled");
    const [table] = hx.plugin.debug.panels();
    const t = (table.root as HTMLElement).querySelector("table")!;
    expect(t).not.toBeNull();
    expect([...t.querySelectorAll("thead th")].map((e) => e.textContent)).toEqual(["Date", "Minutes"]);
    const body = [...t.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
    expect(body).toEqual(table.lastRun.rows.map((r: unknown[]) => r.map(String)));
    expect(body.length).toBeGreaterThan(0);
    note.close();
  });

  test("a broken type and a syntax error stay inside their panels; the table panel and the note render", async () => {
    const note = hx.openNote("Metrics/dashboards/November.md");
    await until(settled(hx), "settled");
    const [ok, bad, syntax] = hx.plugin.debug.panels();
    expect(ok.state).toBe("full");
    expect(bad.state).toBe("error");
    expect(bad.root.querySelector(".exo-message")!.textContent).toContain('unknown panel type "bad-type"');
    expect(syntax.state).toBe("error");
    expect(syntax.root.querySelector(".exo-message")!.textContent).toBe('near "as": syntax error');
    expect(note.note.textContent).toContain("Text of the note before the panels.");
    expect(note.note.textContent).toContain("Text of the note after the panels.");
    note.close();
  });

  test("a delete statement, a syntax error, empty and truncated results, and a drawn chart type", async () => {
    const note = hx.openNote("Panel states.md");
    await until(settled(hx), "settled");
    const byTitle = new Map<string, any>(hx.plugin.debug.panels().map((p: any) => [p.root.querySelector(".exo-panel-title")!.textContent, p]));
    const del: any = byTitle.get("Delete");
    expect(del.state).toBe("error");
    expect(del.root.querySelector(".exo-message")!.textContent).toMatch(/^only read queries are allowed/);
    expect(byTitle.get("Syntax error")!.state).toBe("error");
    expect(byTitle.get("Latest events")!.state).toBe("full");
    const empty: any = byTitle.get("Nothing logged");
    expect(empty.state).toBe("empty");
    expect(empty.root.querySelector(".exo-message")!.textContent).toBe("No data in this range: Nov 1-30");
    const big: any = byTitle.get("Six thousand rows");
    expect(big.lastRun.rows.length).toBe(5000);
    expect(big.lastRun.truncated).toBe(true);
    expect(big.root.querySelectorAll("tbody tr").length).toBe(5000);
    expect(big.root.querySelector(".exo-panel-foot")!.textContent).toContain("Showing the first 5,000 rows; the result was truncated");
    // A drawn type: drawn (task 4.3), no longer the fallback table.
    const bar: any = byTitle.get("Boxing per week");
    expect(bar.state).toBe("full");
    expect(bar.root.querySelector("table")).toBeNull();
    expect(bar.root.querySelector(".exo-chart[role=img] svg")).not.toBeNull();
    expect(bar.root.querySelector(".exo-panel-foot")!.textContent).not.toContain("Chart not drawn yet");
    note.close();
  });

  test("Live Preview re-creating a block paints the cached result at once, with no loading state", async () => {
    const a = hx.openNote("Metrics/dashboards/Sport.md");
    await until(settled(hx), "settled");
    const builds = hx.plugin.debug.store.stats.builds;
    a.close();
    const b = hx.openNote("Metrics/dashboards/Sport.md");
    // Synchronously after the processor ran: already full (from the result cache).
    expect(hx.plugin.debug.panels().map((p: any) => p.state)).toEqual(["full", "full", "full", "full"]);
    await new Promise((r) => setTimeout(r, 100));
    expect(hx.plugin.debug.store.stats.builds).toBe(builds); // nothing changed, nothing rebuilt
    b.close();
  });

  test("appending a line and firing the poll updates an open panel in place", async () => {
    const note = hx.openNote("Metrics/dashboards/Sport.md");
    await until(settled(hx), "settled");
    expect(hx.intervals.size).toBe(1); // the poll runs while a panel is in the DOM
    const panel = hx.plugin.debug.panels()[2]; // "Boxing this week", values
    const rootEl = panel.root;
    const before = panel.root.querySelector(".exo-value-figure")!.textContent;
    const paints = panel.paints;
    const builds = hx.plugin.debug.store.stats.builds;
    const reads = hx.plugin.debug.store.stats.reads;
    const file = join(root, "Metrics", "events", "2026-11", "mac.jsonl");
    appendFileSync(
      file,
      JSON.stringify({
        kind: "event", id: "01M8ZZZZZZZZZZZZZZZZZZZZZ1", ts: "2026-11-24T08:00:00.000Z", recorded_at: "2026-11-24T08:05:00.000Z",
        tz: TZ, date: "2026-11-24", metric: "sport.boxing", value: 45, attrs: {}, src: "mac",
      }) + "\n",
    );
    let sawEmpty = false;
    await hx.plugin.poll();
    await until(() => {
      if (panel.body.childElementCount === 0 || panel.state === "loading") sawEmpty = true;
      return panel.root.querySelector(".exo-value-figure")!.textContent !== before;
    }, "values panel updated");
    expect(sawEmpty).toBe(false); // old content kept until the new result was ready
    expect(panel.root).toBe(rootEl); // same panel, not re-created
    expect(hx.plugin.debug.panels()[2]).toBe(panel);
    expect(panel.paints).toBe(paints + 1);
    expect(hx.plugin.debug.store.stats.builds).toBe(builds + 1);
    expect(hx.plugin.debug.store.stats.reads).toBe(reads + 1); // only the changed file was re-read
    const local = new Date("2026-11-24T08:05:00.000Z");
    const hm = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
    expect(panel.root.querySelector(".exo-panel-foot")!.textContent).toMatch(new RegExp(`^Data as of (${hm} today|\\w{3} \\d+ Nov, ${hm})$`));
    expectSameAsCli(panel.lastRun, await exoPanel(root, "Metrics/dashboards/Sport.md#3"), "after append");

    // A vault event under Metrics/events/ does the same (debounced).
    appendFileSync(
      file,
      JSON.stringify({
        kind: "event", id: "01M8ZZZZZZZZZZZZZZZZZZZZZ2", ts: "2026-11-24T09:00:00.000Z", recorded_at: "2026-11-24T09:05:00.000Z",
        tz: TZ, date: "2026-11-24", metric: "sport.boxing", value: 15, attrs: {}, src: "mac",
      }) + "\n",
    );
    const mid = panel.root.querySelector(".exo-value-figure")!.textContent;
    hx.vault.trigger("modify", { path: "Metrics/events/2026-11/mac.jsonl" });
    hx.vault.trigger("modify", { path: "Notes/elsewhere.md" }); // ignored
    await until(() => panel.root.querySelector(".exo-value-figure")!.textContent !== mid, "vault event updated the panel");
    expect(Number(panel.root.querySelector(".exo-value-figure")!.textContent)).toBe(Number(mid) + 15);
    note.close();
    expect(hx.intervals.size).toBe(0); // no panel in the DOM, no poll
  }, 60_000);

  test("unloading the plugin leaves no listener, interval, processor or panel behind", async () => {
    const note = hx.openNote("Metrics/dashboards/Sport.md");
    await until(settled(hx), "settled");
    expect(hx.vault.count()).toBeGreaterThan(0);
    hx.plugin.unload();
    expect(hx.vault.count()).toBe(0);
    expect(hx.workspace.count()).toBe(0);
    expect(hx.intervals.size).toBe(0);
    expect(Object.keys(hx.processors)).toEqual([]);
    expect(hx.plugin.debug.panels()).toEqual([]);
    expect(domListeners.removed).toBe(domListeners.added);
    note.close(); // the note's render children unloading after the plugin must not throw
  });
});

describe("torn line", () => {
  test("panels render from the valid lines and name the skipped line, as `exo panel` does", async () => {
    const root = makeVault();
    const file = join(root, "Metrics", "events", "2026-11", "mac.jsonl");
    const lines = readFileSync(file, "utf8").split("\n");
    lines.splice(2, 0, '{"kind":"event","id":"01M6TORN'); // line 3 is torn
    writeFileSync(file, lines.join("\n"));
    const hx = start(root);
    try {
      hx.plugin.load();
      const note = hx.openNote("Metrics/dashboards/Sport.md");
      await until(settled(hx), "settled");
      for (const [i, p] of hx.plugin.debug.panels().entries()) {
        expectSameAsCli(p.lastRun, await exoPanel(root, `Metrics/dashboards/Sport.md#${i + 1}`), `torn #${i + 1}`);
        expect(p.state).toBe("full");
        const foot = p.root.querySelector(".exo-panel-foot")!;
        expect(foot.textContent).toContain("Metrics/events/2026-11/mac.jsonl:3");
        expect(foot.textContent).toContain("(line skipped)");
      }
      note.close();
    } finally {
      hx.plugin.unload();
      hx.restore();
    }
  }, 60_000);
});

describe("engine failure", () => {
  test("a failed engine start shows in every panel, the note renders, and the next refresh retries", async () => {
    const hx = start(makeVault());
    try {
      hx.plugin.load();
      hx.plugin.debug.failEngine = "simulated init failure";
      const note = hx.openNote("Metrics/dashboards/Sport.md");
      await until(settled(hx), "settled");
      for (const p of hx.plugin.debug.panels()) {
        expect(p.state).toBe("error");
        expect(p.root.querySelector(".exo-message")!.textContent).toBe("The SQL engine could not start: simulated init failure");
      }
      expect(note.note.textContent).toContain("Text of the note after the panels.");
      expect(hx.plugin.debug.engineInits()).toBe(1);
      hx.plugin.refreshAll(true);
      await until(() => hx.plugin.debug.panels().every((p: any) => p.state === "full"), "retry succeeded");
      expect(hx.plugin.debug.engineInits()).toBe(2);
      note.close();
    } finally {
      hx.plugin.unload();
      hx.restore();
    }
  }, 60_000);
});

describe("chart renderer interface", () => {
  test("a registered renderer gets the mapped chart, options, width, footer selection, resize, theme and destroy", async () => {
    const root = makeVault();
    const hx = start(root);
    const calls: { kind: string; ctx?: any; chart?: any; width?: number }[] = [];
    try {
      hx.plugin.load();
      hx.plugin.renderers.register(["bar", "timeseries", "heatmap", "pie"], {
        render(el: HTMLElement, chart: any, ctx: any) {
          calls.push({ kind: "render", chart, ctx });
          el.setAttribute("role", "img");
          return {
            update: (c: any, x: any) => calls.push({ kind: "update", chart: c, ctx: x }),
            resize: (w: number) => calls.push({ kind: "resize", width: w }),
            themeChanged: () => calls.push({ kind: "theme" }),
            destroy: () => calls.push({ kind: "destroy" }),
          };
        },
      });
      const note = hx.openNote("Metrics/dashboards/Sport.md", { attach: false });
      await new Promise((r) => setTimeout(r, 300));
      const bar = hx.plugin.debug.panels()[0];
      expect(calls.filter((c) => c.kind === "render").length).toBe(0); // width unknown: not drawn yet
      bar.onWidth(0); // ignored
      expect(calls.length).toBe(0);
      hx.win.document.body.append(note.note);
      for (const p of hx.plugin.debug.panels()) p.onWidth(480);
      await until(() => calls.filter((c) => c.kind === "render").length === 3, "three drawn panels rendered");
      const r = calls.find((c) => c.kind === "render" && c.ctx.options.type === "bar")!;
      expect(r.ctx.width).toBe(480);
      expect(r.chart.kind).toBe("series");
      expect(r.chart.series.map((s: any) => s.name)).toEqual(["boxing", "basketball"]);
      expect(r.ctx.options).toMatchObject({ type: "bar", unit: "min", goal: null, range: "6w", today: "2026-11-24", period: "week" });
      expect(r.ctx.options.from).toBe("2026-10-19");
      expect(r.ctx.periodLabel("2026-W47")).toBe("Nov 16");
      expect(r.ctx.periodLabel("2026-W47", true)).toBe("Nov 16-22");
      const heat = calls.find((c) => c.kind === "render" && c.ctx.options.type === "heatmap")!;
      expect(heat.ctx.options.period).toBe("day");
      expect(bar.state).toBe("full");
      // Rule 25: the selected value goes in the footer line.
      r.ctx.select("Nov 16-22: 120 min");
      expect(bar.foot.textContent).toBe("Nov 16-22: 120 min");
      r.ctx.select(null);
      expect(bar.foot.textContent).toMatch(/^Data as of /);
      bar.onWidth(360);
      expect(calls.some((c) => c.kind === "resize" && c.width === 360)).toBe(true);
      hx.workspace.trigger("css-change");
      expect(calls.filter((c) => c.kind === "theme").length).toBe(3);
      // A data change: update, not a new render.
      appendFileSync(
        join(root, "Metrics", "events", "2026-11", "mac.jsonl"),
        JSON.stringify({
          kind: "event", id: "01M8ZZZZZZZZZZZZZZZZZZZZZ3", ts: "2026-11-24T08:00:00.000Z", recorded_at: "2026-11-24T08:05:00.000Z",
          tz: TZ, date: "2026-11-24", metric: "sport.boxing", value: 30, attrs: {}, src: "mac",
        }) + "\n",
      );
      await hx.plugin.poll();
      await until(() => calls.some((c) => c.kind === "update" && c.ctx.options.type === "bar"), "bar updated");
      const u = calls.find((c) => c.kind === "update" && c.ctx.options.type === "bar")!;
      expect(u.ctx.options.currentLabel).toBe("2026-W48");
      expect(calls.filter((c) => c.kind === "render").length).toBe(3);
      note.close();
      expect(calls.filter((c) => c.kind === "destroy").length).toBe(3);
    } finally {
      hx.plugin.unload();
      hx.restore();
    }
  }, 60_000);
});

describe("drawn panels (task 4.3)", () => {
  // A stand-in for an Obsidian theme: the variables styles.css reads, with an oklch accent as some
  // themes have. happy-dom resolves var() in custom properties but has no layout and no canvas, so
  // widths come from the harness's ResizeObserver and colours are normalised by arithmetic.
  const THEME = (accent: string) => `body {
    --text-normal: #222222; --text-muted: #5c5c5c; --text-faint: #ababab; --text-error: #e93147;
    --background-primary: #ffffff; --background-secondary: #f6f6f6; --background-modifier-border: #e0e0e0;
    --background-modifier-hover: rgba(0, 0, 0, 0.075); --color-accent: ${accent};
    --color-blue: #086ddd; --color-orange: #ec7500; --color-green: #08b94e; --color-purple: #7852ee; --color-cyan: #00bfbc;
    --font-interface: TestSans, TestFallback; --font-ui-small: 13px; --font-ui-smaller: 12px; --radius-m: 8px;
  }`;
  const ACCENT = "oklch(0.6 0.2 290)";
  const ACCENT_2 = "hsl(20, 90%, 50%)";
  let hx: Harness;
  let themeEl: HTMLStyleElement;
  let toHex: (c: any) => string;
  let parseColour: (s: string) => any;
  const hex = (css: string) => toHex(parseColour(css));

  beforeAll(async () => {
    ({ toHex, parseColour } = await import("../src/colour.ts"));
    hx = start(makeVault());
    const doc = hx.win.document;
    const css = doc.createElement("style");
    css.textContent = readFileSync(join(PLUGIN_DIR, "styles.css"), "utf8");
    themeEl = doc.createElement("style") as unknown as HTMLStyleElement;
    themeEl.textContent = THEME(ACCENT);
    doc.head.append(css, themeEl as any);
    hx.plugin.load();
  });
  afterAll(() => {
    hx.plugin.unload();
    hx.restore();
  });

  const byTitle = () => new Map<string, any>(hx.plugin.debug.panels().map((p: any) => [p.root.querySelector(".exo-panel-title")!.textContent, p]));
  const fills = (p: any) => [...p.body.querySelectorAll("svg path")].map((e: any) => e.getAttribute("fill"));
  const foot = (p: any) => p.root.querySelector(".exo-panel-foot")!.textContent as string;

  test("every drawn type in the gallery is SVG with role img and a one-sentence label, not the fallback table", async () => {
    const note = hx.openNote("Chart gallery.md");
    await until(settled(hx), "gallery settled");
    const panels = hx.plugin.debug.panels();
    expect(panels.length).toBe(10);
    for (const p of panels) {
      const title = p.root.querySelector(".exo-panel-title")!.textContent;
      expect({ title, state: p.state }).toEqual({ title, state: "full" });
      expect(p.root.querySelector("table")).toBeNull();
      const chart = p.root.querySelector(".exo-chart")!;
      expect(chart.getAttribute("role")).toBe("img");
      expect(chart.getAttribute("tabindex")).toBe("0");
      expect(chart.getAttribute("aria-label")).toMatch(/^(Bar chart|Line chart|Pie chart|Calendar heatmap) of [^.]*(\d|kg|min|no values)[^]*\.$/);
      expect(chart.querySelector("svg")).not.toBeNull();
      expect(foot(p)).not.toContain("Chart not drawn yet");
      expect(foot(p)).toMatch(/^Data as of /);
    }
    const ts = byTitle().get("Body weight");
    expect(ts.root.querySelector(".exo-chart").getAttribute("aria-label")).toMatch(/^Line chart of Body weight from .* to Tue Nov 24; latest Tue Nov 24 \(so far\): \d+(\.\d)? kg\.$/);
    note.close();
  }, 30_000);

  test("the 12-week bar: eleven bars and a gap, goal line, accent for weeks that met the goal, the current week lighter", async () => {
    const note = hx.openNote("Chart gallery.md");
    await until(settled(hx), "settled");
    const bar = byTitle().get("Boxing minutes per week");
    const handle = bar.handle;
    expect(handle.layout.n).toBe(12); // W37..W48, W43 included as a gap
    const accent = hex(ACCENT);
    const neutral = hex("color-mix(in srgb, #5c5c5c 50%, #ababab)"); // --exo-neutral
    const f = fills(bar);
    expect(f.filter((x) => x === accent).length).toBe(5); // 225, 260, 210, 300, 240
    expect(f.filter((x) => x === neutral).length).toBe(6); // 195, 150, 0 (a stub), 120, 180 and the current 90
    const current = [...bar.body.querySelectorAll("svg path")].filter((e: any) => e.getAttribute("fill-opacity") === "0.45");
    expect(current.length).toBe(1);
    const text = bar.body.querySelector("svg").textContent;
    expect(text).toContain("Goal 210");
    expect(text).not.toMatch(/W\d\d/); // rule 12: no ISO weeks
    expect(text).not.toContain("min"); // rule 11: no unit on ticks
    const ticks = [...bar.body.querySelectorAll("svg text")].map((t: any) => t.textContent).filter((t: string) => /^[\d,.K]+$/.test(t));
    expect(ticks[0]).toBe("0");
    expect(ticks.length).toBeLessThanOrEqual(5);
    note.close();
  }, 30_000);

  test("pointer selection writes the readout to the footer; the missing week reads as no data; leaving restores the stamp", async () => {
    const note = hx.openNote("Chart gallery.md");
    await until(settled(hx), "settled");
    const bar = byTitle().get("Boxing minutes per week");
    const l = bar.handle.layout;
    const chart = bar.root.querySelector(".exo-chart");
    const band = l.plotWidth / l.n;
    const move = (i: number, type = "pointermove", pointerType = "mouse") =>
      chart.dispatchEvent(new hx.win.PointerEvent(type, { clientX: l.left + band * (i + 0.5), clientY: l.top + 10, pointerType, bubbles: true }));
    move(10);
    expect(foot(bar)).toBe("Nov 16-22: 240 min, goal 210");
    move(6);
    expect(foot(bar)).toBe("Oct 19-25: no data"); // W43: the generator skips it
    move(11);
    expect(foot(bar)).toBe("Nov 23-29 (so far): 90 min, goal 210");
    // The selected period is emphasised: the others recede.
    expect([...bar.body.querySelectorAll("svg path")].some((e: any) => e.getAttribute("fill-opacity") === "0.55")).toBe(true);
    chart.dispatchEvent(new hx.win.PointerEvent("pointerleave", { pointerType: "mouse" }));
    expect(foot(bar)).toMatch(/^Data as of /);
    // A finger: tap selects and the selection stays after the finger lifts; a tap elsewhere clears.
    move(3, "pointerdown", "touch");
    chart.dispatchEvent(new hx.win.PointerEvent("pointerleave", { pointerType: "touch" }));
    expect(foot(bar)).toBe("Sep 28-Oct 4: 0 min, goal 210");
    hx.win.document.body.dispatchEvent(new hx.win.PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    expect(foot(bar)).toMatch(/^Data as of /);
    // Keyboard, then scrolling the note clears.
    chart.dispatchEvent(new hx.win.KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(foot(bar)).toBe("Nov 23-29 (so far): 90 min, goal 210");
    chart.dispatchEvent(new hx.win.KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(foot(bar)).toBe("Nov 16-22: 240 min, goal 210");
    hx.win.document.dispatchEvent(new hx.win.Event("scroll"));
    expect(foot(bar)).toMatch(/^Data as of /);
    // Pie and heatmap select the same way.
    const pie = byTitle().get("Training minutes by sport");
    const pl = pie.handle.layout;
    pie.root.querySelector(".exo-chart").dispatchEvent(new hx.win.PointerEvent("pointerdown", { clientX: pl.cx + 2, clientY: pl.cy - pl.r / 2, pointerType: "touch" }));
    expect(foot(pie)).toBe("Boxing: 420 min (33%)");
    note.close();
  }, 30_000);

  test("a theme change recolours in place: no query, no rebuild, no repaint of the panel", async () => {
    const note = hx.openNote("Chart gallery.md");
    await until(settled(hx), "settled");
    const bar = byTitle().get("Boxing minutes per week");
    const heat = byTitle().get("Training sessions per day");
    const builds = hx.plugin.debug.store.stats.builds;
    const checks = hx.plugin.debug.store.stats.checks;
    const paints = hx.plugin.debug.panels().map((p: any) => p.paints);
    const runs = hx.plugin.debug.panels().map((p: any) => p.lastRun);
    const handles = hx.plugin.debug.panels().map((p: any) => p.handle);
    const heatSvg = heat.body.querySelector("svg");
    expect(fills(bar).filter((x) => x === hex(ACCENT)).length).toBe(5);
    themeEl.textContent = THEME(ACCENT_2);
    hx.workspace.trigger("css-change");
    expect(fills(bar).filter((x) => x === hex(ACCENT_2)).length).toBe(5);
    expect(fills(bar).filter((x) => x === hex(ACCENT)).length).toBe(0);
    expect(hx.plugin.debug.store.stats.builds).toBe(builds);
    expect(hx.plugin.debug.store.stats.checks).toBe(checks);
    expect(hx.plugin.debug.panels().map((p: any) => p.paints)).toEqual(paints);
    expect(hx.plugin.debug.panels().map((p: any) => p.lastRun)).toEqual(runs);
    expect(hx.plugin.debug.panels().map((p: any) => p.handle)).toEqual(handles); // not re-created
    expect(heat.body.querySelector("svg")).toBe(heatSvg); // the heatmap is CSS variables: untouched
    themeEl.textContent = THEME(ACCENT);
    hx.workspace.trigger("css-change");
    note.close();
  }, 30_000);

  test("resizing redraws at the new width; the heatmap shows 26 weeks when narrow; closing disposes every chart", async () => {
    const note = hx.openNote("Chart gallery.md");
    await until(settled(hx), "settled");
    const bar = byTitle().get("Boxing minutes per week");
    const heat = byTitle().get("Training sessions per day");
    expect(bar.body.querySelector("svg").getAttribute("width")).toBe("640");
    expect(heat.handle.layout.weeks).toBeGreaterThan(26);
    hx.resizeAll(320); // a phone's note column
    await until(() => bar.body.querySelector("svg")?.getAttribute("width") === "320", "bar resized");
    expect(bar.handle.layout.width).toBe(320);
    expect(heat.handle.layout.weeks).toBe(26);
    expect(heat.handle.layout.pitch).toBeGreaterThanOrEqual(11); // readable cells, not a shrunk year
    const handles = hx.plugin.debug.panels().map((p: any) => p.handle);
    const ec = handles.filter((h: any) => "ec" in h);
    expect(ec.length).toBe(9); // every panel but the heatmap
    note.close();
    for (const h of handles) expect(h.root.isConnected).toBe(false);
    for (const h of ec) expect(h.ec).toBeNull(); // echarts.dispose() ran
    expect(hx.plugin.debug.panels()).toEqual([]);
    hx.resizeAll(640);
  }, 30_000);

  test("the heatmap: one cell per day shown, no data and zero distinct, today outlined, a legend of the steps", async () => {
    const note = hx.openNote("Chart gallery.md");
    await until(settled(hx), "settled");
    const heat = byTitle().get("Training sessions per day");
    const l = heat.handle.layout;
    const days = Math.round((Date.parse(l.end) - Date.parse(l.first)) / 86_400_000) + 1;
    const cells = heat.body.querySelectorAll("rect[data-date]");
    expect(cells.length).toBe(days);
    expect(l.end).toBe("2026-11-24");
    const today = heat.body.querySelector('rect[data-date="2026-11-24"]');
    expect(today.getAttribute("class")).toBe("exo-heat-cell exo-heat-none exo-heat-today"); // the generator skips today
    const none = heat.body.querySelectorAll("rect[data-date].exo-heat-none").length;
    const zero = heat.body.querySelectorAll("rect[data-date].exo-heat-zero").length;
    expect(none).toBeGreaterThan(0);
    expect(zero).toBeGreaterThan(0);
    const run = heat.lastRun.chart.days.filter((d: any) => d.date >= l.first && d.date <= l.end);
    expect(zero).toBe(run.filter((d: any) => d.value === 0).length);
    expect(none).toBe(days - run.length);
    for (let s = 1; s <= 4; s++) expect(heat.body.querySelectorAll(`rect[data-date].exo-heat-${s}`).length).toBeGreaterThan(0);
    const legend = [...heat.body.querySelectorAll(".exo-heat-legend-text")].map((t: any) => t.textContent);
    expect(legend.slice(0, 2)).toEqual(["no data", "0"]);
    expect(legend.length).toBeGreaterThanOrEqual(6);
    // Weekday rows start on Monday.
    const mon = heat.body.querySelector('rect[data-date="2026-11-23"]');
    const tue = heat.body.querySelector('rect[data-date="2026-11-24"]');
    expect(Number(tue.getAttribute("y"))).toBeGreaterThan(Number(mon.getAttribute("y")));
    expect(Number(mon.getAttribute("y"))).toBeLessThan(Number(heat.body.querySelector('rect[data-date="2026-11-22"]').getAttribute("y")));
    note.close();
  }, 30_000);

  test("a renderer that throws stays in its panel; the other panels and the note render", async () => {
    const saved = hx.plugin.renderers.get("pie");
    hx.plugin.renderers.register("pie", { render: () => { throw new Error("simulated draw failure"); } });
    try {
      const note = hx.openNote("Chart gallery.md");
      await until(settled(hx), "settled");
      const pie = byTitle().get("Training minutes by sport");
      expect(pie.state).toBe("error");
      expect(pie.root.querySelector(".exo-message").textContent).toBe("the panel failed to draw: simulated draw failure");
      expect(hx.plugin.debug.panels().filter((p: any) => p.connected && p.state === "full").length).toBe(9);
      expect(note.note.textContent).toContain("Text of the note after the panels.");
      note.close();
    } finally {
      hx.plugin.renderers.register("pie", saved);
    }
  }, 30_000);
});
