// Colour normalisation for the ECharts renderer. ECharts needs concrete sRGB colours: its hover
// states, colour lifts and text measurement cannot resolve `var()`, and zrender's own parser knows
// neither `oklch()` nor the space-separated syntax that modern engines return from
// getComputedStyle. A theme token arrives here as the computed text of a custom property (its
// `var()` references already substituted) and leaves as `#rrggbb` or `#rrggbbaa`.
//
// The common CSS colour syntaxes are converted by arithmetic (works anywhere, also headless); the
// rest (named colours, `color-mix()`, `lab()`...) are painted to a 1×1 canvas and read back. When
// no canvas is available the raw text is returned: SVG still paints it, only ECharts' own colour
// arithmetic would be unavailable, and the renderer never relies on that.

export type Rgba = [r: number, g: number, b: number, a: number];

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const byte = (x: number): number => Math.round(clamp01(x) * 255);

/** `[r, g, b, a]` (0-255 channels, alpha 0-1) as `#rrggbb`, or `#rrggbbaa` when not opaque. */
export function toHex(c: Rgba): string {
  const h = (n: number): string => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");
  const a = clamp01(c[3]);
  return `#${h(c[0])}${h(c[1])}${h(c[2])}${a >= 1 ? "" : h(a * 255)}`;
}

/** A number, a percentage (of `pct100`) or `none` (0). NaN when it is none of these. */
function component(s: string | undefined, pct100: number): number {
  if (s === undefined) return Number.NaN;
  const t = s.trim().toLowerCase();
  if (t === "none") return 0;
  if (t.endsWith("%")) return (Number.parseFloat(t) / 100) * pct100;
  return Number(t);
}

function hue(s: string | undefined): number {
  if (s === undefined) return Number.NaN;
  const t = s.trim().toLowerCase();
  if (t === "none") return 0;
  const n = Number.parseFloat(t);
  if (t.endsWith("turn")) return n * 360;
  if (t.endsWith("grad")) return n * 0.9;
  if (t.endsWith("rad")) return (n * 180) / Math.PI;
  return n;
}

function alpha(s: string | undefined): number {
  if (s === undefined) return 1;
  const a = component(s, 1);
  return Number.isFinite(a) ? clamp01(a) : Number.NaN;
}

/** Splits `fn(a b c / d)` or `fn(a, b, c, d)` into its function name and arguments. */
function splitFunction(text: string): { fn: string; args: string[]; alpha?: string } | null {
  const m = /^([a-z-]+)\((.*)\)$/i.exec(text.trim());
  if (!m) return null;
  const fn = m[1]!.toLowerCase();
  let body = m[2]!.trim();
  let a: string | undefined;
  const slash = body.indexOf("/");
  if (slash >= 0) {
    a = body.slice(slash + 1).trim();
    body = body.slice(0, slash).trim();
  }
  const args = body.includes(",") ? body.split(",").map((s) => s.trim()) : body.split(/\s+/);
  if (a === undefined && args.length === 4 && fn !== "color") a = args.pop();
  return { fn, args, alpha: a };
}

const linearToSrgb = (x: number): number => (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
const srgbToLinear = (x: number): number => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number): number => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

function p3ToSrgb(r: number, g: number, b: number): [number, number, number] {
  const R = srgbToLinear(r);
  const G = srgbToLinear(g);
  const B = srgbToLinear(b);
  return [
    linearToSrgb(1.2249401 * R - 0.2249404 * G + 0 * B),
    linearToSrgb(-0.0420569 * R + 1.0420571 * G + 0 * B),
    linearToSrgb(-0.0196376 * R - 0.0786361 * G + 1.0982735 * B),
  ];
}

/**
 * Parses hex and the functions rgb, rgba, hsl, hsla, oklch, oklab, color (srgb, display-p3) and
 * `transparent` (comma or space syntax, with or without an alpha) into sRGB. Out-of-gamut values
 * are clipped. Null for anything else.
 */
export function parseColour(input: string): Rgba | null {
  const text = input.trim().toLowerCase();
  if (text === "") return null;
  if (text === "transparent") return [0, 0, 0, 0];
  if (text.startsWith("#")) {
    const hex = text.slice(1);
    if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(hex)) return null;
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    const n = (i: number): number => Number.parseInt(full.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), full.length === 8 ? n(6) / 255 : 1];
  }
  if (text.startsWith("color-mix")) return parseMix(text);
  const f = splitFunction(text);
  if (!f) return null;
  const a = alpha(f.alpha);
  let rgb: [number, number, number] | null = null;
  if ((f.fn === "rgb" || f.fn === "rgba") && f.args.length === 3) {
    rgb = f.args.map((s) => component(s, 255) / 255) as [number, number, number];
  } else if ((f.fn === "hsl" || f.fn === "hsla") && f.args.length === 3) {
    const h = ((hue(f.args[0]) % 360) + 360) % 360;
    const s = component(f.args[1]!.endsWith("%") ? f.args[1] : `${f.args[1]}%`, 1);
    const l = component(f.args[2]!.endsWith("%") ? f.args[2] : `${f.args[2]}%`, 1);
    rgb = hslToRgb(h, clamp01(s), clamp01(l));
  } else if (f.fn === "oklch" && f.args.length === 3) {
    const L = component(f.args[0], 1);
    const C = component(f.args[1], 0.4);
    const H = (hue(f.args[2]) * Math.PI) / 180;
    rgb = oklabToRgb(L, C * Math.cos(H), C * Math.sin(H));
  } else if (f.fn === "oklab" && f.args.length === 3) {
    rgb = oklabToRgb(component(f.args[0], 1), component(f.args[1], 0.4), component(f.args[2], 0.4));
  } else if (f.fn === "color" && f.args.length === 4) {
    const space = f.args[0];
    const [r, g, b] = f.args.slice(1).map((s) => component(s, 1)) as [number, number, number];
    if (space === "srgb") rgb = [r, g, b];
    else if (space === "display-p3") rgb = p3ToSrgb(r, g, b);
  }
  if (!rgb || rgb.some((x) => !Number.isFinite(x)) || !Number.isFinite(a)) return null;
  return [byte(rgb[0]), byte(rgb[1]), byte(rgb[2]), a];
}

/** Splits on commas outside parentheses. */
function topLevelArgs(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** A color-mix of two colours in srgb, srgb-linear or oklab, with optional percentages; null for other spaces. */
function parseMix(text: string): Rgba | null {
  const m = /^color-mix\((.*)\)$/.exec(text);
  if (!m) return null;
  const args = topLevelArgs(m[1]!);
  if (args.length !== 3) return null;
  const space = args[0]!.replace(/^in\s+/, "").trim();
  const part = (s: string): { c: Rgba | null; p: number | null } => {
    const pm = /^(.*?)(?:\s+([\d.]+)%)?$/.exec(s.trim())!;
    return { c: parseColour(pm[1]!), p: pm[2] === undefined ? null : Number(pm[2]) / 100 };
  };
  const a = part(args[1]!);
  const b = part(args[2]!);
  if (!a.c || !b.c) return null;
  let pa = a.p ?? (b.p === null ? 0.5 : 1 - b.p);
  let pb = b.p ?? 1 - pa;
  const sum = pa + pb;
  if (!(sum > 0)) return null;
  const alphaScale = Math.min(1, sum);
  pa /= sum;
  pb /= sum;
  const alpha = a.c[3] * pa + b.c[3] * pb;
  // Premultiplied interpolation, as CSS does.
  const mix = (f: (x: number) => number, g: (x: number) => number): [number, number, number] =>
    [0, 1, 2].map((i) => {
      const v = (f(a.c![i]! / 255) * a.c![3] * pa + f(b.c![i]! / 255) * b.c![3] * pb) / (alpha || 1);
      return g(v);
    }) as [number, number, number];
  let rgb: [number, number, number];
  if (space === "srgb") rgb = mix((x) => x, (x) => x);
  else if (space === "srgb-linear") rgb = mix(srgbToLinear, linearToSrgb);
  else if (space === "oklab") {
    const lab = (c: Rgba): [number, number, number] => rgbToOklab(c[0] / 255, c[1] / 255, c[2] / 255);
    const la = lab(a.c);
    const lb = lab(b.c);
    const l = [0, 1, 2].map((i) => (la[i]! * a.c![3] * pa + lb[i]! * b.c![3] * pb) / (alpha || 1));
    rgb = oklabToRgb(l[0]!, l[1]!, l[2]!);
  } else return null;
  return [byte(rgb[0]), byte(rgb[1]), byte(rgb[2]), alpha * alphaScale];
}

function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const R = srgbToLinear(r);
  const G = srgbToLinear(g);
  const B = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

type Painter = { ctx: CanvasRenderingContext2D | null };
const painters = new WeakMap<Document, Painter>();

function painter(doc: Document): CanvasRenderingContext2D | null {
  let p = painters.get(doc);
  if (!p) {
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      const canvas = doc.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | null;
    } catch {
      ctx = null;
    }
    p = { ctx };
    painters.set(doc, p);
  }
  return p.ctx;
}

/** Paints `text` to a 1×1 canvas and reads the pixel back. Null without a canvas or for invalid text. */
export function paintColour(text: string, doc: Document): Rgba | null {
  const ctx = painter(doc);
  if (!ctx) return null;
  try {
    ctx.fillStyle = "transparent";
    const before = ctx.fillStyle;
    ctx.fillStyle = text;
    if (ctx.fillStyle === before && text.trim().toLowerCase() !== "transparent") return null; // not a colour
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
  } catch {
    return null;
  }
}

const cache = new Map<string, string | null>();

/**
 * The computed text of a colour token as `#rrggbb[aa]`: by arithmetic where possible, else through
 * a canvas; the raw text when neither works (no canvas); null when the token is empty.
 */
export function normaliseColour(raw: string, doc: Document | null): string | null {
  const text = raw.trim();
  if (text === "") return null;
  const hit = cache.get(text);
  if (hit !== undefined) return hit ?? text;
  let rgba = parseColour(text);
  if (!rgba && doc) rgba = paintColour(text, doc);
  const out = rgba ? toHex(rgba) : null;
  if (cache.size > 200) cache.clear();
  if (rgba) cache.set(text, out);
  return out ?? text;
}
