// The concrete palette for the ECharts renderer, resolved from the `--exo-*` tokens of styles.css
// (rules 5-7). Every colour comes from a token through ChartContext.token() and is normalised to
// sRGB hex; the font family is the panel's computed one (Obsidian's interface font, as concrete
// names); the font size is the computed size of `--exo-size-smaller`. Nothing here names a colour
// or a font: when a token is missing the fallback is another token, and in the end `currentColor`
// (the panel's text colour).
//
// This is the only module that writes a font family into a chart option.

import { estimateTextWidth } from "./chart-math.ts";
import { normaliseColour } from "./colour.ts";
import type { ChartContext } from "./renderers.ts";

export type Palette = {
  text: string;
  muted: string;
  faint: string;
  rule: string;
  background: string;
  accent: string;
  neutral: string;
  selection: string;
  /** --exo-series-1 .. --exo-series-8 (Mermaid's, then Pele's, then the extended palette). */
  series: string[];
  /** Concrete family names from the panel's computed style; "" leaves ECharts' default. */
  family: string;
  /** px. */
  fontSize: number;
};

const CURRENT = "currentColor";

/** Reads the palette for a chart drawn into `el` (the panel body). Never throws. */
export function readPalette(el: HTMLElement, ctx: ChartContext): Palette {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  const tok = (name: string): string | null => {
    try {
      return normaliseColour(ctx.token(name), doc);
    } catch {
      return null;
    }
  };
  const text = tok("--exo-text") ?? CURRENT;
  const muted = tok("--exo-text-muted") ?? text;
  const faint = tok("--exo-text-faint") ?? muted;
  const accent = tok("--exo-accent") ?? tok("--exo-series-1") ?? text;
  const series = Array.from({ length: 8 }, (_, i) => tok(`--exo-series-${i + 1}`) ?? (i === 0 ? accent : muted));
  let family = "";
  let fontSize = 0;
  try {
    const cs = win?.getComputedStyle(el);
    family = (cs?.getPropertyValue("font-family") ?? "").trim();
    fontSize = probeFontSize(el);
  } catch {
    /* defaults below */
  }
  if (!(fontSize > 0)) fontSize = pxOf(safe(() => ctx.token("--exo-size-smaller"))) ?? 12;
  return {
    text,
    muted,
    faint,
    rule: tok("--exo-rule") ?? faint,
    background: tok("--exo-background") ?? "transparent",
    accent,
    neutral: tok("--exo-neutral") ?? faint,
    selection: tok("--exo-selection") ?? tok("--exo-rule") ?? faint,
    series,
    family,
    fontSize,
  };
}

function safe(f: () => string): string {
  try {
    return f();
  } catch {
    return "";
  }
}

function pxOf(s: string): number | null {
  const m = /^\s*([\d.]+)px\s*$/.exec(s);
  return m ? Number(m[1]) : null;
}

/** The computed px size of `--exo-size-smaller` in `el` (0 when the engine cannot tell). */
function probeFontSize(el: HTMLElement): number {
  const doc = el.ownerDocument;
  const probe = doc.createElement("span");
  probe.className = "exo-chart-probe";
  el.append(probe);
  try {
    return pxOf(doc.defaultView?.getComputedStyle(probe).fontSize ?? "") ?? 0;
  } finally {
    probe.remove();
  }
}

/** The CSS font shorthand the canvas measures with (null without a computed family). */
function fontOf(p: Palette): string | null {
  return p.family ? `${p.fontSize}px ${p.family}` : null;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Text width in px: measured on a canvas when there is one, else estimated. */
export function textWidth(text: string, p: Palette, doc: Document | null): number {
  const font = fontOf(p);
  if (!font) return estimateTextWidth(text, p.fontSize);
  if (measureCtx === undefined) {
    try {
      measureCtx = (doc?.createElement("canvas").getContext("2d") as CanvasRenderingContext2D | null) ?? null;
    } catch {
      measureCtx = null;
    }
  }
  if (measureCtx) {
    try {
      measureCtx.font = font;
      const w = measureCtx.measureText(text).width;
      if (Number.isFinite(w) && w > 0) return Math.ceil(w);
    } catch {
      /* estimate */
    }
  }
  return estimateTextWidth(text, p.fontSize);
}

export type Measure = (text: string, px: number, weight: number) => number;

/**
 * Text width in px for the Map's mind map, in `el`'s computed font family at a given size and
 * weight, measured on a canvas. Without a canvas or a computed family (a headless run) the width is
 * estimated at 0.55 em a character, so a layout still comes out the same every time.
 */
export function textMeasurer(el: HTMLElement): Measure {
  const doc = el.ownerDocument;
  let family = "";
  try {
    family = (doc.defaultView?.getComputedStyle(el).getPropertyValue("font-family") ?? "").trim();
  } catch {
    family = "";
  }
  let ctx: CanvasRenderingContext2D | null = null;
  if (family) {
    try {
      ctx = (doc.createElement("canvas").getContext("2d") as CanvasRenderingContext2D | null) ?? null;
    } catch {
      ctx = null;
    }
  }
  const cache = new Map<string, number>();
  return (text, px, weight) => {
    const key = `${px}\u0000${weight}\u0000${text}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    let w = Math.ceil(text.length * px * 0.55);
    if (ctx) {
      try {
        ctx.font = `${weight} ${px}px ${family}`;
        const m = ctx.measureText(text).width;
        if (Number.isFinite(m) && m > 0) w = m * 1.03;
      } catch {
        /* keep the estimate */
      }
    }
    if (cache.size > 4000) cache.clear();
    cache.set(key, w);
    return w;
  };
}

/**
 * The ECharts theme: everything that is not data (text, axes, gridlines, legend). Reapplied with
 * `setTheme` on a theme change. Data colours (bars, lines, slices) are in the option.
 */
export function echartsTheme(p: Palette): Record<string, unknown> {
  const textStyle: Record<string, unknown> = { color: p.muted, fontSize: p.fontSize };
  if (p.family) textStyle.fontFamily = p.family;
  const label = { color: p.muted, fontSize: p.fontSize };
  return {
    color: p.series,
    backgroundColor: "transparent",
    textStyle,
    categoryAxis: {
      axisLine: { show: true, lineStyle: { color: p.rule, width: 1 } },
      axisTick: { show: false },
      axisLabel: label,
      splitLine: { show: false },
    },
    valueAxis: {
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: label,
      splitLine: { show: true, lineStyle: { color: p.rule, width: 1, type: "solid" } },
    },
    legend: { textStyle: { color: p.muted, fontSize: p.fontSize } },
  };
}
