// The SVG renderer (change try-svg-chart-renderer) drawn into happy-dom with a fake ChartContext,
// and task 2.5: no colour or font is read or written in its JavaScript.

import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { mapPanelResult, type SeriesChart } from "@exoglia/core";
import { periodLabel } from "../src/format.ts";
import type { ChartContext, ChartOptions } from "../src/renderers.ts";
import { svgRenderer } from "../src/svg-renderer.ts";

const SRC = join(import.meta.dir, "..", "src");
const TODAY = "2026-11-24";

describe("task 2.5: styling only through classes and tokens", () => {
  const files = ["svg-renderer.ts", "svg-geometry.ts"];
  const code = (f: string) => readFileSync(join(SRC, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(|["'`](?:black|white|red|green|blue|gray|grey|orange|purple|yellow|pink|cyan|transparent|currentColor|silver|navy|teal)["'`]/;

  // Text is measured from the box of a hidden span styled like the labels (a size in px for the
  // layout); no font name or colour value ever passes through the code.
  test("the renderer source has no colour literal, no getComputedStyle, no font and no presentation colour", () => {
    for (const f of files) {
      const src = code(f);
      expect({ f, colour: COLOUR.exec(src)?.[0] ?? null }).toEqual({ f, colour: null });
      expect({ f, computed: /getComputedStyle|computedStyle/.test(src) }).toEqual({ f, computed: false });
      expect({ f, font: /fontFamily|font-family|\.font\b|["'`]font(?:-size|-weight|-style)?["'`]/.test(src) }).toEqual({ f, font: false });
      expect({ f, paint: /["'`](?:fill|stroke|color|style|opacity|fill-opacity|stroke-opacity)["'`]\s*[:,]/.test(src) }).toEqual({ f, paint: false });
      expect({ f, token: /\.token\(/.test(src) }).toEqual({ f, token: false });
    }
  });

  test("the scan finds a colour when there is one (the check is not vacuous)", () => {
    expect(COLOUR.test('el(doc, "rect", { fill: "#ff0000" })')).toBe(true);
    expect(COLOUR.test("const c = `rgb(1, 2, 3)`")).toBe(true);
    expect(/getComputedStyle/.test("win.getComputedStyle(el)")).toBe(true);
  });

  test("styles.css paints every class the renderer uses from the tokens", () => {
    const css = readFileSync(join(SRC, "..", "styles.css"), "utf8");
    const used = new Set<string>();
    for (const f of files) for (const m of code(f).matchAll(/exo-[a-z0-9-]+/g)) used.add(m[0]!);
    for (const cls of ["exo-bar", "exo-line", "exo-dot", "exo-slice", "exo-grid", "exo-axis", "exo-goal-line", "exo-goal-plate", "exo-leader", "exo-band", "exo-guide", "exo-hit", "exo-c-accent", "exo-c-neutral", "exo-swatch"]) {
      expect(used.has(cls)).toBe(true);
      expect(css).toMatch(new RegExp(`\\.${cls}\\b[^{]*\\{[^}]*var\\(--exo-|\\.${cls}\\b[^{]*\\{[^}]*(fill|stroke|opacity)`));
    }
    for (let i = 1; i <= 8; i++) expect(css).toContain(`.exo-c-${i} { --exo-mark: var(--exo-series-${i}); }`);
  });
});

// ---- Drawn into happy-dom ----------------------------------------------------------------------

function options(over: Partial<ChartOptions> = {}): ChartOptions {
  return { type: "bar", title: "Boxing minutes per week", unit: "min", goal: null, range: "12w", from: "2026-09-07", to: TODAY, today: TODAY, period: "week", currentLabel: null, ...over };
}

function chart(type: "bar" | "timeseries" | "pie", columns: string[], rows: unknown[][], goal: number | null = null): SeriesChart {
  const r = mapPanelResult(type, columns, rows, { goal, unit: "min" });
  if (!r.ok || r.value.kind !== "series") throw new Error("not a series chart");
  return r.value;
}

function setup(o: ChartOptions, width = 480, height = 200) {
  const win = new Window();
  const doc = win.document as unknown as Document;
  const body = doc.createElement("div");
  doc.body.append(body);
  const selected: (string | null)[] = [];
  let tokenReads = 0;
  const ctx: ChartContext & { selected: (string | null)[] } = {
    options: o,
    width,
    height,
    selected,
    select: (t) => void selected.push(t),
    token: () => {
      tokenReads++;
      return "";
    },
    periodLabel: (l, full) => periodLabel(l, o.period, full),
    reducedMotion: false,
  };
  return { win, doc, body, ctx, tokenReads: () => tokenReads };
}

describe("SVG renderer (happy-dom)", () => {
  let weeks: [string, number][];
  beforeAll(() => {
    weeks = [["2026-W45", 120], ["2026-W46", 0], ["2026-W47", 240], ["2026-W48", 90]];
  });

  test("no element carries a presentation colour, font or inline style; colours are classes", () => {
    const s = setup(options({ goal: 210, currentLabel: "2026-W48", from: "2026-11-02" }));
    const h = svgRenderer.render(s.body, chart("bar", ["week", "minutes"], weeks), s.ctx) as any;
    const svg = s.body.querySelector("svg")!;
    for (const e of svg.querySelectorAll("*")) {
      for (const a of ["fill", "stroke", "style", "color", "font-family", "font-size", "opacity", "fill-opacity", "stroke-width"]) expect({ tag: e.tagName, a, has: e.hasAttribute(a) }).toEqual({ tag: e.tagName, a, has: false });
    }
    expect([...svg.querySelectorAll(".exo-bar")].map((b) => b.getAttribute("class"))).toEqual([
      "exo-bar exo-c-neutral",
      "exo-bar exo-c-neutral",
      "exo-bar exo-c-accent exo-bar--met",
      "exo-bar exo-c-neutral exo-bar--current",
    ]);
    expect(s.tokenReads()).toBe(0); // no token is read (the height is given; colours are CSS)
    h.destroy();
  });

  test("a theme change with unchanged label sizes keeps the same SVG; resize redraws at the new width", () => {
    const s = setup(options({ from: "2026-11-02" }));
    const h = svgRenderer.render(s.body, chart("bar", ["week", "minutes"], weeks), s.ctx) as any;
    const svg = s.body.querySelector("svg");
    h.themeChanged(s.ctx);
    expect(s.body.querySelector("svg")).toBe(svg);
    expect(h.draws).toBe(1);
    h.resize(300, { ...s.ctx, width: 300 });
    expect(s.body.querySelector("svg")!.getAttribute("width")).toBe("300");
    expect(h.draws).toBe(2);
    h.destroy();
    expect(s.body.querySelector(".exo-chart")).toBeNull();
  });

  test("negative values grow down from zero; the axis includes them and zero", () => {
    const s = setup(options({ from: "2026-11-02" }));
    const h = svgRenderer.render(s.body, chart("bar", ["week", "delta"], [["2026-W45", 30], ["2026-W46", -45], ["2026-W47", 10]]), s.ctx) as any;
    const ticks = [...s.body.querySelectorAll(".exo-tick-y")].map((t) => Number(t.getAttribute("data-value")));
    expect(ticks[0]).toBeLessThanOrEqual(-45);
    expect(ticks).toContain(0);
    const axisY = Number(s.body.querySelector(".exo-axis")!.getAttribute("y1"));
    const neg = s.body.querySelector('.exo-bar[data-value="-45"]')!.getAttribute("d")!;
    const ys = [...neg.matchAll(/[VMLA][^VMLAHZ]*?(-?[\d.]+)(?=[VMLAHZ])/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys)).toBeGreaterThan(axisY);
    h.destroy();
  });

  test("a single point: one centred bar or one dot; all zeros: stubs on a 0-1 axis", () => {
    const s = setup(options({ from: TODAY }));
    const one = svgRenderer.render(s.body, chart("bar", ["week", "minutes"], [["2026-W48", 45]]), s.ctx) as any;
    expect(s.body.querySelectorAll(".exo-bar").length).toBe(1);
    one.destroy();
    const t = setup(options({ type: "timeseries", period: "day", from: "2026-11-21" }));
    const dot = svgRenderer.render(t.body, chart("timeseries", ["date", "kg"], [["2026-11-21", 82.4]]), t.ctx) as any;
    expect(t.body.querySelectorAll(".exo-marks .exo-dot").length).toBe(1);
    dot.destroy();
    const z = setup(options({ from: "2026-11-02" }));
    const zeros = svgRenderer.render(z.body, chart("bar", ["week", "minutes"], [["2026-W45", 0], ["2026-W46", 0]]), z.ctx) as any;
    expect([...z.body.querySelectorAll(".exo-tick-y")].map((e) => e.textContent)).toEqual(["0", "1"]);
    expect(z.body.querySelectorAll(".exo-bar").length).toBe(2);
    zeros.destroy();
  });

  test("pie: the stacked bar below the width the labels need, selection by x, readout", () => {
    const rows = [["Boxing", 420], ["Basketball", 300], ["Gym", 260], ["Running", 140], ["Swimming", 90], ["Yoga", 45], ["Climbing", 30]];
    const o = options({ type: "pie", period: null, title: "Training" });
    const wide = setup(o, 640);
    const a = svgRenderer.render(wide.body, chart("pie", ["sport", "minutes"], rows), wide.ctx) as any;
    expect(a.form).toBe("ring");
    a.destroy();
    const narrow = setup(o, 240);
    const b = svgRenderer.render(narrow.body, chart("pie", ["sport", "minutes"], rows), narrow.ctx) as any;
    expect(b.form).toBe("bar");
    const segs = [...narrow.body.querySelectorAll(".exo-slice")];
    expect(segs.length).toBe(6);
    expect(segs.reduce((x, e) => x + Number(e.getAttribute("data-share")), 0)).toBeCloseTo(1, 9);
    narrow.body.querySelector(".exo-chart")!.dispatchEvent(new (narrow.win as any).PointerEvent("pointerdown", { clientX: 5, clientY: 10, pointerType: "touch" }));
    expect(narrow.ctx.selected.at(-1)).toBe("Boxing: 420 min (33%)");
    expect(narrow.body.querySelectorAll(".exo-slice.exo-dim").length).toBe(5);
    b.destroy();
  });
});
