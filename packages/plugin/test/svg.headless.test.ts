// Headless run of the BUILT main.js for change try-svg-chart-renderer: renderer selection (task 1.2)
// and the SVG renderer on the fixture panels of `Renderer comparison.md` (tasks 2.2-2.4, 2.6-2.8),
// each drawn by both renderers from the same block. Rows still come from core's runPanel; what is
// checked here is what each renderer draws from them.
//
// happy-dom has no layout: widths come from the harness's ResizeObserver, text is measured by
// estimate (the same estimate in both renderers), and colours resolve through happy-dom's var().

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseNotePanels } from "@exoglia/core";
import { buildPlugin, bundleSizes, codeSizes, comparisonReport, PLUGIN_DIR } from "../build.ts";
import { cleanupTemps, git, MAIN_TS, tempDir } from "../../cli/test/helpers/repo.ts";
import { createHarness, until, type Harness } from "./harness.ts";

const ROOT = resolve(PLUGIN_DIR, "..", "..");
const NOW = "2026-11-24T10:00:00.000Z";
const TZ = "Europe/Kyiv";
const NOTE = "Renderer comparison.md";
const THEME = `body {
  --text-normal: #222222; --text-muted: #5c5c5c; --text-faint: #ababab; --text-error: #e93147;
  --background-primary: #ffffff; --background-secondary: #f6f6f6; --background-modifier-border: #e0e0e0;
  --background-modifier-hover: rgba(0, 0, 0, 0.075); --color-accent: hsl(258, 88%, 66%);
  --color-blue: #086ddd; --color-orange: #ec7500; --color-green: #08b94e; --color-purple: #7852ee; --color-cyan: #00bfbc;
  --font-interface: TestSans; --font-ui-small: 13px; --font-ui-smaller: 12px; --radius-m: 8px;
}`;

let code = "";

function makeVault(extra: Record<string, string> = {}): string {
  const root = tempDir("exo-svg-");
  cpSync(join(ROOT, "fixtures", "vault", "Metrics"), join(root, "Metrics"), { recursive: true });
  for (const f of readdirSync(join(PLUGIN_DIR, "test-vault"))) cpSync(join(PLUGIN_DIR, "test-vault", f), join(root, f));
  for (const [f, text] of Object.entries(extra)) writeFileSync(join(root, f), text);
  git(root, ["init", "-q"]);
  return root;
}

function start(root: string, data?: unknown): Harness {
  const hx = createHarness(code, root, { data });
  hx.plugin.debug.now = () => new Date(NOW);
  hx.plugin.debug.tz = TZ;
  const doc = hx.win.document;
  const style = doc.createElement("style");
  style.textContent = `${readFileSync(join(PLUGIN_DIR, "styles.css"), "utf8")}\n${THEME}`;
  doc.head.append(style);
  return hx;
}

const settled = (hx: Harness) => () => hx.plugin.debug.panels().length > 0 && hx.plugin.debug.panels().every((p: any) => p.state !== "loading");
const titleOf = (p: any): string => p.root.querySelector(".exo-panel-title")!.textContent;
const foot = (p: any): string => p.root.querySelector(".exo-panel-foot")!.textContent;
const isSvg = (p: any): boolean => !!p.handle && "svg" in p.handle && !("ec" in p.handle);
const isECharts = (p: any): boolean => !!p.handle && "ec" in p.handle;

beforeAll(async () => {
  const r = await buildPlugin(tempDir("exo-svg-build-"));
  code = readFileSync(r.mainJs, "utf8");
});
afterAll(cleanupTemps);

// ---- What each renderer draws, read back from its output ---------------------------------------

type Drawn = {
  kind: "series" | "pie";
  ticks: number[];
  /** Every text the chart shows, sorted. */
  texts: string[];
  /** Per series: the value drawn at each x index (null: nothing drawn there). */
  series: (number | null)[][];
  goal: number | null;
  current: number[];
  met: number[];
  slices: { value: number }[];
  /** Pixels-to-value tolerance (a zero bar is a 2 px stub). */
  tol: number;
};

function svgTexts(root: Element): string[] {
  return [...root.querySelectorAll("text")]
    .flatMap((t) => {
      // Each text node on its own (a tspan is a separate run of text), lines split.
      return [...t.childNodes].flatMap((c) => (c.textContent ?? "").split("\n"));
    })
    .map((s) => s.trim())
    .filter((s) => s !== "")
    .sort();
}

/** ECharts: the option it was given (values, axis, goal mark line, styles) and the text it rendered. */
function echartsDrawn(p: any): Drawn {
  const h = p.handle;
  const o = h.ec.getOption();
  const texts = svgTexts(p.body.querySelector("svg"));
  if (h.model.kind === "pie") {
    return { kind: "pie", ticks: [], texts, series: [], goal: null, current: [], met: [], slices: o.series[0].data.map((d: any) => ({ value: d.value })), tol: 0 };
  }
  const y = o.yAxis[0];
  const ticks: number[] = [];
  for (let v = y.min; v <= y.max + 1e-9; v += y.interval) ticks.push(Number(v.toFixed(6)));
  const n = h.layout.n;
  const byId = new Map<string, (number | null)[]>();
  const current = new Set<number>();
  const met: number[] = [];
  const isBar = h.model.m.type === "bar";
  for (const s of o.series) {
    const base = String(s.id).replace(/-current$/, "");
    const vals = byId.get(base) ?? Array.from({ length: n }, () => null);
    s.data.forEach((d: any, i: number) => {
      if (d === "-" || d === null || d === undefined) return;
      const v = typeof d === "object" ? d.value : d;
      vals[i] = v;
      if (isBar && d.itemStyle?.opacity === 0.45) current.add(i);
      if (isBar && o.series.length === 1 && h.model.m.goal !== null && d.itemStyle?.color === h.palette.accent) met.push(i);
    });
    if (String(s.id).endsWith("-current")) current.add(n - 1);
    byId.set(base, vals);
  }
  const goal = o.series[0]?.markLine?.data?.[0]?.yAxis ?? null;
  return { kind: "series", ticks, texts, series: [...byId.values()], goal, current: [...current].sort((a, b) => a - b), met, slices: [], tol: ((y.max - y.min) / h.layout.plotHeight) * 2.5 };
}

/** Absolute points of an M/L/H/V/A path (arcs by their end point). */
function pathPoints(d: string): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  for (const m of d.matchAll(/([MLHVA])([^MLHVAZ]*)/g)) {
    const a = m[2]!.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (m[1] === "M" || m[1] === "L") [x, y] = [a[0]!, a[1]!];
    else if (m[1] === "H") x = a[0]!;
    else if (m[1] === "V") y = a[0]!;
    else [x, y] = [a[5]!, a[6]!];
    out.push({ x, y });
  }
  return out;
}

/** SVG: values recovered from the geometry (bar ends, path points) through the drawn y axis. */
function svgDrawn(p: any): Drawn {
  const h = p.handle;
  const svg: Element = p.body.querySelector("svg.exo-svg");
  const texts = svgTexts(svg);
  if (h.model.kind === "pie") {
    const slices = [...svg.querySelectorAll(".exo-slice")].map((e) => ({ value: Number(e.getAttribute("data-value")) }));
    return { kind: "pie", ticks: [], texts, series: [], goal: null, current: [], met: [], slices, tol: 0 };
  }
  const l = h.layout;
  const tickEls = [...svg.querySelectorAll(".exo-tick-y")];
  const ticks = tickEls.map((e) => Number(e.getAttribute("data-value")));
  const lo = ticks[0]!;
  const hi = ticks[ticks.length - 1]!;
  const yLo = Number(tickEls[0]!.getAttribute("y"));
  const yHi = Number(tickEls[tickEls.length - 1]!.getAttribute("y"));
  const inv = (py: number) => lo + ((py - yLo) / (yHi - yLo)) * (hi - lo);
  const n = l.n;
  const k = h.model.m.series.length;
  const series: (number | null)[][] = Array.from({ length: k }, () => Array.from({ length: n }, () => null));
  const band = l.plotWidth / n;
  const step = n > 1 ? l.plotWidth / (n - 1) : 0;
  const y0 = yLo + ((0 - lo) / (hi - lo)) * (yHi - yLo);
  for (const e of svg.querySelectorAll(".exo-bar")) {
    const pts = pathPoints(e.getAttribute("d")!);
    const xs = pts.map((q) => q.x);
    const i = Math.floor(((Math.min(...xs) + Math.max(...xs)) / 2 - l.left) / band);
    const far = pts.reduce((a, q) => (Math.abs(q.y - y0) > Math.abs(a - y0) ? q.y : a), y0);
    series[Number(e.getAttribute("data-s"))]![i] = inv(far);
  }
  for (const e of [...svg.querySelectorAll(".exo-line"), ...svg.querySelectorAll(".exo-marks .exo-dot")]) {
    const s = Number(e.getAttribute("data-s"));
    const pts = e.tagName.toLowerCase() === "circle" ? [{ x: Number(e.getAttribute("cx")), y: Number(e.getAttribute("cy")) }] : pathPoints(e.getAttribute("d")!);
    for (const q of pts) {
      const i = n === 1 ? 0 : Math.round((q.x - l.left) / step);
      series[s]![i] = inv(q.y);
    }
  }
  const current = new Set<number>();
  for (const e of svg.querySelectorAll(".exo-bar--current")) current.add(Number(e.getAttribute("data-i")));
  if (svg.querySelector(".exo-line--current")) current.add(n - 1);
  const goalLine = svg.querySelector(".exo-goal-line");
  const goal = goalLine ? inv(Number(goalLine.getAttribute("y1")) - 0.5) : null;
  const met = [...svg.querySelectorAll(".exo-bar--met")].map((e) => Number(e.getAttribute("data-i")));
  return { kind: "series", ticks, texts, series, goal, current: [...current].sort((a, b) => a - b), met, slices: [], tol: ((hi - lo) / l.plotHeight) * 2.5 };
}

/** Differences between what the two renderers draw for one block; empty when they agree. */
function differences(a: Drawn, b: Drawn): string[] {
  const out: string[] = [];
  const same = (what: string, x: unknown, y: unknown) => {
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push(`${what}: ${JSON.stringify(x)} vs ${JSON.stringify(y)}`);
  };
  same("kind", a.kind, b.kind);
  same("y ticks", a.ticks, b.ticks);
  // ECharts shortens a pie label that does not fit ("Boxing pad..."); the SVG pie shows the stacked
  // bar with whole names instead. A shortened text matches the whole text it starts with.
  const whole = (t: string, other: string[]) => (t.endsWith("...") ? (other.find((o) => o.startsWith(t.slice(0, -3))) ?? t) : t);
  same("texts", a.texts.map((t) => whole(t, b.texts)).sort(), b.texts.map((t) => whole(t, a.texts)).sort());
  same("current period", a.current, b.current);
  same("bars meeting the goal", [...a.met].sort((x, y) => x - y), [...b.met].sort((x, y) => x - y));
  same("slices", a.slices, b.slices);
  const tol = Math.max(a.tol, b.tol, 1e-6);
  if ((a.goal === null) !== (b.goal === null) || (a.goal !== null && Math.abs(a.goal - b.goal!) > tol)) out.push(`goal: ${a.goal} vs ${b.goal}`);
  same("series count", a.series.length, b.series.length);
  a.series.forEach((s, si) =>
    s.forEach((v, i) => {
      const w = b.series[si]?.[i] ?? null;
      if ((v === null) !== (w === null) || (v !== null && Math.abs(v - w!) > tol)) out.push(`series ${si} at ${i}: ${v} vs ${w}`);
    }),
  );
  return out;
}

// ---- Task 1.2: choosing the renderer -------------------------------------------------------------

const SELECTION_NOTE = [
  "# Renderer selection",
  "",
  "```exo",
  "type: bar",
  "title: Default",
  "unit: min",
  "sql: select strftime('%G-W%V', :today) as week, 45 as minutes",
  "```",
  "",
  "```exo",
  "type: bar",
  "title: Override",
  "renderer: svg",
  "unit: min",
  "sql: select strftime('%G-W%V', :today) as week, 45 as minutes",
  "```",
  "",
  "```exo",
  "type: bar",
  "title: Unknown",
  "renderer: canvas",
  "sql: select strftime('%G-W%V', :today) as week, 45 as minutes",
  "```",
  "",
  "```exo",
  "type: timeseries",
  "title: Neighbour",
  "sql: select date(:today, '-1 days') as date, 3 as n union all select :today, 4",
  "```",
  "",
].join("\n");

describe("renderer selection (task 1.2)", () => {
  test("with the default setting (echarts), renderer: svg uses the SVG renderer and its neighbours ECharts; renderer: canvas is an error naming the renderers", async () => {
    const hx = start(makeVault({ "Renderer selection.md": SELECTION_NOTE }));
    try {
      hx.plugin.load();
      expect(hx.plugin.renderers.defaultName).toBe("echarts");
      expect(hx.plugin.renderers.names()).toEqual(["echarts", "svg"]);
      const note = hx.openNote("Renderer selection.md");
      await until(settled(hx), "settled");
      const [def, over, unknown, neighbour] = hx.plugin.debug.panels();
      expect(isECharts(def)).toBe(true);
      expect(isSvg(over)).toBe(true);
      expect(over.root.querySelector(".exo-chart.exo-svg-chart > svg.exo-svg")).not.toBeNull();
      expect(isECharts(neighbour)).toBe(true);
      expect(unknown.state).toBe("error");
      expect(unknown.root.querySelector(".exo-message").textContent).toBe('unknown renderer "canvas"; the available renderers are echarts, svg');
      expect(unknown.root.querySelector(".exo-message").getAttribute("role")).toBe("alert");
      expect([def, over, neighbour].map((p: any) => p.state)).toEqual(["full", "full", "full"]);
      expect(note.note.textContent).toContain("Text of the note after the panels.");
      note.close();
    } finally {
      hx.plugin.unload();
      hx.restore();
    }
  }, 60_000);

  test("the setting picks the default; changing it redraws open panels without a query and saves it", async () => {
    const hx = start(makeVault({ "Renderer selection.md": SELECTION_NOTE }), { renderer: "svg" });
    try {
      hx.plugin.load();
      await until(() => hx.plugin.renderers.defaultName === "svg", "saved setting loaded");
      const note = hx.openNote("Renderer selection.md");
      await until(settled(hx), "settled");
      const [def, over, , neighbour] = hx.plugin.debug.panels();
      expect([isSvg(def), isSvg(over), isSvg(neighbour)]).toEqual([true, true, true]);

      // The settings tab: one dropdown "Chart renderer" with both names.
      const tab = hx.settingTabs[0];
      tab.display();
      expect(tab.containerEl.querySelector(".setting-item-name").textContent).toBe("Chart renderer");
      const select = tab.containerEl.querySelector("select");
      expect([...select.querySelectorAll("option")].map((o: any) => o.value)).toEqual(["echarts", "svg"]);
      expect(select.value).toBe("svg");
      const queries = hx.plugin.debug.queries;
      select.value = "echarts";
      select.dispatchEvent(new hx.win.Event("change"));
      await until(() => hx.store.saved.length > 0, "saved");
      expect(hx.store.saved.at(-1)).toEqual({ renderer: "echarts" });
      expect(isECharts(def)).toBe(true);
      expect(isSvg(over)).toBe(true); // the panel's own renderer wins
      expect(isECharts(neighbour)).toBe(true);
      expect(hx.plugin.debug.queries).toBe(queries);
      note.close();
    } finally {
      hx.plugin.unload();
      hx.restore();
    }
  }, 60_000);
});

// ---- Tasks 2.2-2.8 on the comparison note ------------------------------------------------------

describe("SVG renderer on the comparison note", () => {
  let hx: Harness;
  let root: string;
  beforeAll(() => {
    root = makeVault();
    hx = start(root);
    hx.plugin.load();
  });
  afterAll(() => {
    hx.plugin.unload();
    hx.restore();
  });
  const pairs = () => {
    const ps = hx.plugin.debug.panels().filter((p: any) => p.connected);
    const out: [any, any][] = [];
    for (let i = 0; i + 1 < ps.length; i += 2) out.push([ps[i], ps[i + 1]]);
    return out;
  };
  const byTitle = (t: string) => hx.plugin.debug.panels().filter((p: any) => p.connected).find((p: any) => titleOf(p) === t);

  test("the note holds the five pairs of the design and a long-label pie, each block once per renderer", async () => {
    const note = hx.openNote(NOTE);
    await until(settled(hx), "settled");
    const ps = pairs();
    expect(ps.length).toBe(6);
    for (const [e, s] of ps) {
      expect(isECharts(e)).toBe(true);
      expect(isSvg(s)).toBe(true);
      expect(titleOf(e).replace(" (ECharts)", "")).toBe(titleOf(s).replace(" (SVG)", ""));
      expect(e.lastRun.rows).toEqual(s.lastRun.rows);
      expect([e.state, s.state]).toEqual(["full", "full"]);
      // Rule 1: title, chart, one footer line; nothing else in the panel.
      expect([...s.root.children].map((c: any) => c.className.split(" ")[0])).toEqual(["exo-panel-head", "exo-panel-body", "exo-panel-foot"]);
      expect(s.root.querySelector(".exo-chart").getAttribute("role")).toBe("img");
      expect(s.root.querySelector(".exo-chart").getAttribute("aria-label")).toBe(e.root.querySelector(".exo-chart").getAttribute("aria-label").replace("(ECharts)", "(SVG)"));
    }
    note.close();
  }, 60_000);

  test("2.2 bars: from zero, a gap for the missing week, a stub for the zero, goal line and label, accent for weeks that met it, the current week lighter", async () => {
    const note = hx.openNote(NOTE);
    await until(settled(hx), "settled");
    const bar = byTitle("Boxing minutes per week (SVG)");
    const svg = bar.body.querySelector("svg");
    const l = bar.handle.layout;
    expect(l.n).toBe(12);
    const bars = [...svg.querySelectorAll(".exo-bar")];
    expect(bars.length).toBe(11); // W43 has no row: a gap
    const vals = bars.map((b: any) => Number(b.getAttribute("data-value")));
    expect(vals).toEqual([195, 225, 150, 0, 260, 120, 210, 300, 180, 240, 90]);
    expect(svg.querySelectorAll(".exo-bar--met").length).toBe(5);
    expect([...svg.querySelectorAll(".exo-bar.exo-c-neutral")].length).toBe(6);
    const current = [...svg.querySelectorAll(".exo-bar--current")];
    expect(current.map((b: any) => b.getAttribute("data-i"))).toEqual(["11"]);
    // Heights: the bar end sits at the value on the drawn axis; a zero is a 2 px stub.
    const d = svgDrawn(bar);
    expect(d.ticks).toEqual([0, 100, 200, 300]);
    const expected = [195, 225, 150, 0, 260, 120, null, 210, 300, 180, 240, 90];
    d.series[0]!.forEach((v, i) => (expected[i] === null ? expect(v).toBeNull() : expect(Math.abs(v! - expected[i]!)).toBeLessThan(d.tol)));
    expect(Math.abs(d.goal! - 210)).toBeLessThan(d.tol);
    expect(svg.querySelector(".exo-goal-label").textContent).toBe("Goal 210");
    expect(svg.textContent).not.toMatch(/W\d\d/);
    expect(svg.textContent).not.toContain("min");

    const two = byTitle("Boxing and basketball per week (SVG)").body.querySelector("svg");
    expect(two.querySelectorAll(".exo-bar.exo-c-1").length).toBe(8);
    expect(two.querySelectorAll(".exo-bar.exo-c-2").length).toBe(8);
    expect(two.querySelectorAll(".exo-goal-line").length).toBe(0);
    expect([...two.querySelectorAll(".exo-legend-text")].map((t: any) => t.textContent)).toEqual(["boxing", "basketball"]);
    expect(two.querySelectorAll(".exo-bar--current").length).toBe(2);
    note.close();
  }, 60_000);

  test("2.3 lines: each exercise is one path (plus its lighter current segment), a missing week breaks the line, up to five series with a legend", async () => {
    const note = hx.openNote(NOTE);
    await until(settled(hx), "settled");
    const p = byTitle("Top kg per exercise (SVG)");
    const svg = p.body.querySelector("svg");
    const main = [...svg.querySelectorAll(".exo-line:not(.exo-line--current)")];
    expect(main.length).toBe(5);
    expect(new Set(main.map((e: any) => e.getAttribute("data-s"))).size).toBe(5);
    const names = p.handle.model.m.series.map((s: any) => s.name);
    const ohp = names.indexOf("Overhead press");
    const segments = (e: any) => (e.getAttribute("d").match(/M/g) ?? []).length;
    expect(segments(main[ohp])).toBeGreaterThan(1); // the skipped weeks break it
    for (const [i, e] of main.entries()) if (i !== ohp) expect(segments(e)).toBe(1);
    const missing = p.handle.model.m.series[ohp].values.findIndex((v: any) => v === null);
    expect(svgDrawn(p).series[ohp]![missing]).toBeNull();
    expect([...svg.querySelectorAll(".exo-legend-text")].map((t: any) => t.textContent)).toEqual(names);
    expect(svg.querySelectorAll(".exo-line--current").length).toBe(5);
    // Stroke width and caps come from CSS (2 px), not attributes.
    expect(main.every((e: any) => !e.hasAttribute("stroke-width") && !e.hasAttribute("stroke"))).toBe(true);
    // The daily line joins across missing days (rule 16) with a dot on each measurement.
    const w = byTitle("Body weight (SVG)").body.querySelector("svg");
    expect(w.querySelectorAll(".exo-line:not(.exo-line--current)").length).toBe(1);
    expect((w.querySelector(".exo-line").getAttribute("d").match(/M/g) ?? []).length).toBe(1);
    expect(w.querySelectorAll(".exo-marks .exo-dot").length).toBe(byTitle("Body weight (SVG)").lastRun.rows.length);
    note.close();
  }, 60_000);

  test("2.4 pie: seven categories give five slices and Other, six segments whose shares sum to the total, as a ring and as a stacked bar", async () => {
    const note = hx.openNote(NOTE);
    await until(settled(hx), "settled");
    for (const t of ["Training minutes by sport (SVG)", "Training minutes by kind of session (SVG)"]) {
      const p = byTitle(t);
      const svg = p.body.querySelector("svg");
      const segs = [...svg.querySelectorAll(".exo-slice")];
      expect(segs.length).toBe(6);
      const total = p.lastRun.rows.reduce((a: number, r: any[]) => a + r[1], 0);
      expect(segs.reduce((a: number, e: any) => a + Number(e.getAttribute("data-value")), 0)).toBe(total);
      expect(segs.reduce((a: number, e: any) => a + Number(e.getAttribute("data-share")), 0)).toBeCloseTo(1, 9);
      expect(segs.at(-1)!.getAttribute("class")).toContain("exo-c-neutral"); // Other
      expect(svg.textContent).toContain("Other");
    }
    const ring = byTitle("Training minutes by sport (SVG)");
    const long = byTitle("Training minutes by kind of session (SVG)");
    expect(ring.handle.form).toBe("ring");
    expect(ring.body.querySelectorAll(".exo-slice-name").length).toBe(6); // direct labels
    expect(long.handle.form).toBe("bar"); // the long names do not fit beside the ring
    const x = [...long.body.querySelectorAll(".exo-slice")].map((e: any) => [Number(e.getAttribute("x")), Number(e.getAttribute("width"))]);
    expect(x[0]![0]).toBe(0);
    expect(x.at(-1)![0]! + x.at(-1)![1]!).toBeCloseTo(long.handle.layout.width, 1);
    // Narrower: the ring gives way to the stacked bar.
    hx.resizeAll(260);
    await until(() => ring.handle.form === "bar", "ring falls back when narrow");
    expect(ring.body.querySelectorAll(".exo-slice").length).toBe(6);
    hx.resizeAll(640);
    await until(() => ring.handle.form === "ring", "ring again");
    note.close();
  }, 60_000);

  test("2.6 reading values: the hit rectangle, nearest x, band or guide line, readout in the footer as ECharts writes it, leave and outside tap clear, arrow keys", async () => {
    const note = hx.openNote(NOTE);
    await until(settled(hx), "settled");
    const ec = byTitle("Boxing minutes per week (ECharts)");
    const bar = byTitle("Boxing minutes per week (SVG)");
    const chart = bar.root.querySelector(".exo-chart");
    expect(chart.style.touchAction).toBe("pan-y");
    const hit = bar.body.querySelector("rect.exo-hit");
    expect([hit.getAttribute("width"), hit.getAttribute("height")]).toEqual([String(bar.handle.layout.width), String(bar.handle.layout.height)]);
    const l = bar.handle.layout;
    const band = l.plotWidth / l.n;
    const move = (el: any, i: number, type = "pointermove", pointerType = "mouse") =>
      el.dispatchEvent(new hx.win.PointerEvent(type, { clientX: l.left + band * (i + 0.5) + 3, clientY: l.top + 10, pointerType, bubbles: true }));
    // A move over the hit rectangle bubbles to the chart.
    move(hit, 10);
    expect(foot(bar)).toBe("Nov 16-22: 240 min, goal 210");
    move(ec.root.querySelector(".exo-chart"), 10);
    expect(foot(ec)).toBe(foot(bar));
    expect(bar.body.querySelectorAll(".exo-band").length).toBe(1);
    expect(bar.body.querySelectorAll(".exo-bar.exo-dim").length).toBe(10);
    move(hit, 6);
    expect(foot(bar)).toBe("Oct 19-25: no data");
    chart.dispatchEvent(new hx.win.PointerEvent("pointerleave", { pointerType: "mouse" }));
    expect(foot(bar)).toMatch(/^Data as of /);
    expect(bar.body.querySelectorAll(".exo-band, .exo-dim").length).toBe(0);
    // A finger: the tap stays after lifting; a tap outside clears.
    move(hit, 3, "pointerdown", "touch");
    chart.dispatchEvent(new hx.win.PointerEvent("pointerleave", { pointerType: "touch" }));
    expect(foot(bar)).toBe("Sep 28-Oct 4: 0 min, goal 210");
    hx.win.document.body.dispatchEvent(new hx.win.PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    expect(foot(bar)).toMatch(/^Data as of /);
    chart.dispatchEvent(new hx.win.KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(foot(bar)).toBe("Nov 23-29 (so far): 90 min, goal 210");
    chart.dispatchEvent(new hx.win.KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(foot(bar)).toBe("Nov 16-22: 240 min, goal 210");
    chart.dispatchEvent(new hx.win.KeyboardEvent("keydown", { key: "Escape" }));
    expect(foot(bar)).toMatch(/^Data as of /);

    // A line: the nearest point, a thin guide line and a dot per series.
    const lines = byTitle("Top kg per exercise (SVG)");
    const ll = lines.handle.layout;
    const step = ll.plotWidth / (ll.n - 1);
    lines.root.querySelector(".exo-chart").dispatchEvent(new hx.win.PointerEvent("pointermove", { clientX: ll.left + step * 10 + step * 0.4, clientY: ll.top + 5, pointerType: "mouse" }));
    expect(lines.body.querySelectorAll(".exo-guide").length).toBe(1);
    expect(lines.body.querySelectorAll(".exo-dot--selected").length).toBe(5);
    const ecLines = byTitle("Top kg per exercise (ECharts)");
    ecLines.handle.selection.set(10);
    expect(foot(lines)).toBe(foot(ecLines));
    expect(foot(lines)).toMatch(/^Nov 16-22: /);

    // The pie: a slice by angle (ring) or by x (stacked bar), with the same readout as ECharts.
    const pie = byTitle("Training minutes by sport (SVG)");
    const pl = pie.handle.layout;
    pie.root.querySelector(".exo-chart").dispatchEvent(new hx.win.PointerEvent("pointerdown", { clientX: pl.cx + 2, clientY: pl.cy - pl.r * 0.8, pointerType: "touch" }));
    expect(foot(pie)).toBe("Boxing: 420 min (33%)");
    const long = byTitle("Training minutes by kind of session (SVG)");
    long.root.querySelector(".exo-chart").dispatchEvent(new hx.win.PointerEvent("pointerdown", { clientX: long.handle.layout.width - 2, clientY: 10, pointerType: "touch" }));
    expect(foot(long)).toBe("Other (2 categories): 75 min (5.8%)");
    note.close();
  }, 60_000);

  test("2.7 resize recomputes geometry and css-change re-measures labels; neither runs a query, and a theme change keeps the same SVG", async () => {
    const note = hx.openNote(NOTE);
    await until(settled(hx), "settled");
    const svgPanels = hx.plugin.debug.panels().filter((p: any) => p.connected && isSvg(p));
    expect(svgPanels.length).toBe(6);
    const queries = hx.plugin.debug.queries;
    expect(queries).toBeGreaterThan(0);
    const builds = hx.plugin.debug.store.stats.builds;
    const before = svgPanels.map((p: any) => p.body.querySelector("svg"));
    const draws = svgPanels.map((p: any) => p.handle.draws);
    hx.workspace.trigger("css-change");
    // Colours are CSS variables and the label sizes did not change: nothing is redrawn.
    expect(svgPanels.map((p: any) => p.body.querySelector("svg"))).toEqual(before);
    expect(svgPanels.map((p: any) => p.handle.draws)).toEqual(draws);
    hx.resizeAll(360);
    await until(() => svgPanels.every((p: any) => p.body.querySelector("svg").getAttribute("width") === "360"), "resized");
    const bar = svgPanels[0];
    expect(bar.handle.layout.width).toBe(360);
    expect(bar.handle.layout.plotWidth).toBeLessThan(360);
    hx.resizeAll(640);
    await until(() => svgPanels.every((p: any) => p.body.querySelector("svg").getAttribute("width") === "640"), "resized back");
    expect(hx.plugin.debug.queries).toBe(queries);
    expect(hx.plugin.debug.store.stats.builds).toBe(builds);
    note.close();
    for (const p of svgPanels) expect(p.handle).toBeNull();
    for (const s of before) expect(s.isConnected).toBe(false);
  }, 60_000);

  test("2.8 every pair draws the same values: ticks and axis range, texts, series values, goal, current period, goal colours, slices", async () => {
    const note = hx.openNote(NOTE);
    await until(settled(hx), "settled");
    for (const width of [640, 330]) {
      hx.resizeAll(width);
      await until(() => hx.plugin.debug.panels().every((p: any) => p.handle?.layout?.width === width), `width ${width}`);
      for (const [e, s] of pairs()) {
        const a = echartsDrawn(e);
        const b = svgDrawn(s);
        if (a.kind === "series") expect(a.series.flat().filter((v) => v !== null).length).toBeGreaterThan(0);
        // The two pies differ in form only: with labels beside a ring or in a legend, the same texts.
        expect({ panel: titleOf(s), width, diff: differences(a, b) }).toEqual({ panel: titleOf(s), width, diff: [] });
      }
    }
    hx.resizeAll(640);
    note.close();
  }, 60_000);

  test("2.8 the comparison fails when one renderer's drawing is altered", async () => {
    const note = hx.openNote(NOTE);
    await until(settled(hx), "settled");
    const [e, s] = pairs()[0]!;
    expect(differences(echartsDrawn(e), svgDrawn(s))).toEqual([]);
    // Move one SVG bar's end 30 px: the comparison names that bar.
    const b = s.body.querySelectorAll(".exo-bar")[2];
    const d = b.getAttribute("d");
    b.setAttribute("d", d.replace(/V([\d.]+)/, (_m: string, v: string) => `V${Number(v) - 30}`));
    expect(differences(echartsDrawn(e), svgDrawn(s)).some((x) => x.startsWith("series 0 at 2:"))).toBe(true);
    // And the SVG renderer given altered data (one value 50 more): the comparison names it.
    const c = s.lastRun.chart;
    s.handle.update({ ...c, series: c.series.map((x: any) => ({ ...x, values: x.values.map((v: any, i: number) => (i === 0 ? v + 50 : v)) })) }, s.chartContext());
    expect(differences(echartsDrawn(e), svgDrawn(s)).some((x) => x.startsWith("series 0 at 0:"))).toBe(true);
    note.close();
  }, 60_000);
});


// ---- Task 3.1: the comparison note and the numbers the build prints ----------------------------

describe("comparison note and build numbers (task 3.1)", () => {
  test("every panel of the comparison note passes `exo panel`, with the rows the plugin shows", async () => {
    const root = makeVault();
    const text = readFileSync(join(root, NOTE), "utf8");
    const panels = parseNotePanels(text, NOTE).panels;
    expect(panels.length).toBe(12);
    expect(panels.filter((p) => /\nrenderer: echarts\n/.test(`\n${p.source}`)).length).toBe(6);
    expect(panels.filter((p) => /\nrenderer: svg\n/.test(`\n${p.source}`)).length).toBe(6);
    const hx = start(root);
    try {
      hx.plugin.load();
      const note = hx.openNote(NOTE);
      await until(settled(hx), "settled");
      const shown = hx.plugin.debug.panels().filter((p: any) => p.connected);
      for (const p of panels) {
        const proc = Bun.spawn(["bun", MAIN_TS, "--vault", root, "--json", "panel", `${NOTE}#${p.index}`], {
          env: { ...process.env, EXO_NOW: NOW, TZ, EXO_NO_SYNC: "1" },
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
        expect({ panel: p.index, code, err }).toEqual({ panel: p.index, code: 0, err: "" });
        const cli = JSON.parse(out);
        expect(cli.status).toBe("ok");
        expect(cli.rows.length).toBeGreaterThan(0);
        expect(cli.columns).toEqual(shown[p.index - 1].lastRun.columns);
        expect(cli.rows.map((r: any) => cli.columns.map((c: string) => r[c]))).toEqual(shown[p.index - 1].lastRun.rows);
      }
      note.close();
    } finally {
      hx.plugin.unload();
      hx.restore();
    }
  }, 120_000);

  test("the build reports main.js with ECharts only, SVG only and both, and the lines each renderer owns", async () => {
    const sizes = await bundleSizes();
    expect(sizes.svg.bytes).toBeLessThan(sizes.echarts.bytes);
    expect(sizes.echarts.bytes).toBeLessThan(sizes.both.bytes);
    expect(sizes.svg.gzipBytes).toBeLessThan(sizes.echarts.gzipBytes);
    const code = codeSizes();
    for (const n of [code.echarts.code, code.echarts.tests, code.svg.code, code.svg.tests, code.shared]) expect(n).toBeGreaterThan(100);
    const report = comparisonReport(sizes, code);
    expect(report).toMatch(/ECharts only +\d+ bytes .*gzip +\d+ bytes/);
    expect(report).toMatch(/SVG only +\d+ bytes/);
    expect(report).toMatch(/both +\d+ bytes/);
    expect(report).toMatch(/ECharts +code \d+, tests \d+/);
    expect(report).toMatch(/SVG +code \d+, tests \d+/);
    // The release script prints it.
    expect(readFileSync(join(PLUGIN_DIR, "build.ts"), "utf8")).toContain("console.log(comparisonReport(await bundleSizes(), codeSizes()));");
  }, 120_000);
});
