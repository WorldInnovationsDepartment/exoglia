// The ECharts 6 renderer for `timeseries`, `bar` and `pie` (design decision 4): SVG renderer,
// tree-shaken to line, bar, pie, grid (with its axis pointer), mark line and legend. No tooltip,
// no dataZoom, no animation.
//
// Colours and the font are resolved from the theme tokens to concrete values (theme.ts) because
// ECharts cannot use var(). A theme change reapplies them with `setTheme` and the same data: no
// query runs and nothing animates. The pointer and keyboard selection (interaction.ts) writes the
// value under the pointer or finger into the panel's footer, and the chart emphasises it.

import { BarChart, LineChart, PieChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import type { HeatmapChart, SeriesChart } from "@exoglia/core";
import {
  indexAt,
  layoutPie,
  layoutSeries,
  pieAriaLabel,
  pieOption,
  pieReadout,
  pieSlices,
  prepareSeries,
  seriesAriaLabel,
  seriesOption,
  seriesReadout,
  sliceAt,
  type Layout,
  type SeriesModel,
  type Slice,
  type TextKit,
} from "./chart-option.ts";
import { Selection } from "./interaction.ts";
import type { ChartContext, ChartHandle, ChartRenderer, DrawnChart } from "./renderers.ts";
import { echartsTheme, readPalette, textWidth, type Palette } from "./theme.ts";

echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, MarkLineComponent, SVGRenderer]);

/** The body height of a type from its token (`--exo-h-bar: 200px`), for when layout gives none. */
export function bodyHeight(ctx: ChartContext): number {
  if (ctx.height > 0) return ctx.height;
  let raw = "";
  try {
    raw = ctx.token(`--exo-h-${ctx.options.type}`);
  } catch {
    /* default */
  }
  const m = /^\s*([\d.]+)px\s*$/.exec(raw);
  return m ? Number(m[1]) : 200;
}

type Model = { kind: "series"; m: SeriesModel } | { kind: "pie"; slices: Slice[]; valueName: string; title: string | null; unit: string | null };

class EChartsHandle implements ChartHandle {
  readonly root: HTMLElement;
  ec: echarts.ECharts | null = null;
  layout: Layout | null = null;
  model: Model;
  palette: Palette;
  private ctx: ChartContext;
  private readonly selection: Selection;
  private width: number;
  private height: number;

  constructor(
    private readonly el: HTMLElement,
    chart: SeriesChart,
    ctx: ChartContext,
  ) {
    this.ctx = ctx;
    const doc = el.ownerDocument;
    this.root = doc.createElement("div");
    this.root.className = "exo-chart";
    this.root.setAttribute("role", "img");
    this.root.tabIndex = 0;
    this.root.style.touchAction = "pan-y";
    el.append(this.root);
    this.width = ctx.width;
    this.height = bodyHeight(ctx);
    this.palette = readPalette(el, ctx);
    this.model = this.modelOf(chart, ctx);
    this.ec = echarts.init(this.root, echartsTheme(this.palette), { renderer: "svg", width: this.width, height: this.height });
    this.selection = new Selection(this.root, {
      pick: (p) => {
        const l = this.layout;
        if (!l) return null;
        return l.kind === "pie" ? sliceAt(l, p.x, p.y) : indexAt(l, p.x, p.y);
      },
      count: () => (this.model.kind === "pie" ? this.model.slices.length : this.model.m.labels.length),
      apply: (i) => this.showSelection(i),
      startIndex: () => (this.model.kind === "pie" ? 0 : this.latestIndex()),
    });
    this.draw();
  }

  update(chart: DrawnChart, ctx: ChartContext): void {
    this.ctx = ctx;
    this.model = this.modelOf(chart as SeriesChart, ctx);
    this.draw();
    this.selection.refresh();
  }

  resize(width: number, ctx: ChartContext): void {
    this.ctx = ctx;
    this.width = width;
    this.height = bodyHeight(ctx);
    this.ec?.resize({ width: this.width, height: this.height });
    this.draw();
    this.selection.refresh();
  }

  themeChanged(ctx: ChartContext): void {
    this.ctx = ctx;
    this.palette = readPalette(this.el, ctx);
    this.ec?.setTheme(echartsTheme(this.palette) as never, { silent: true });
    this.draw();
    this.selection.refresh();
  }

  destroy(): void {
    this.selection.destroy();
    try {
      this.ec?.dispose();
    } finally {
      this.ec = null;
      this.root.remove();
    }
  }

  // -------------------------------------------------------------------------------------------

  private kit(): TextKit {
    const doc = this.el.ownerDocument;
    return {
      period: (label, full) => this.ctx.periodLabel(label, full),
      width: (text) => textWidth(text, this.palette, doc),
    };
  }

  private modelOf(chart: SeriesChart, ctx: ChartContext): Model {
    if (chart.type === "pie") {
      return { kind: "pie", slices: pieSlices(chart), valueName: chart.series[0]?.name ?? chart.xName, title: ctx.options.title, unit: ctx.options.unit ?? chart.unit };
    }
    return { kind: "series", m: prepareSeries(chart, ctx.options) };
  }

  private latestIndex(): number {
    if (this.model.kind !== "series") return 0;
    const m = this.model.m;
    for (let i = m.labels.length - 1; i >= 0; i--) if (m.series.some((s) => s.values[i] !== null)) return i;
    return m.labels.length - 1;
  }

  /** Lays out and sets the whole option (no merge: a redraw never carries stale series). */
  private draw(selected: number | null = this.selection?.index ?? null): void {
    const ec = this.ec;
    if (!ec) return;
    const size = { width: this.width, height: this.height };
    const kit = this.kit();
    let option: Record<string, unknown>;
    if (this.model.kind === "pie") {
      const l = layoutPie(this.model.slices, size, this.palette.fontSize);
      this.layout = l;
      option = pieOption(this.model.slices, l, this.palette, selected);
      this.root.setAttribute("aria-label", pieAriaLabel(this.model.title, this.model.valueName, this.model.slices, this.model.unit));
    } else {
      const l = layoutSeries(this.model.m, size, this.palette.fontSize, kit);
      this.layout = l;
      option = seriesOption(this.model.m, l, this.palette, selected, kit);
      this.root.setAttribute("aria-label", seriesAriaLabel(this.model.m, kit));
    }
    ec.setOption(option, { notMerge: true, lazyUpdate: false, silent: true });
  }

  private showSelection(i: number | null): void {
    this.draw(i);
    if (i === null) return this.ctx.select(null);
    if (this.model.kind === "pie") return this.ctx.select(pieReadout(this.model.slices, i, this.model.unit));
    this.ctx.select(seriesReadout(this.model.m, i, this.kit()));
  }
}

/** Draws `bar`, `timeseries` and `pie` (core's SeriesChart). */
export const echartsRenderer: ChartRenderer = {
  render(el: HTMLElement, chart: DrawnChart, ctx: ChartContext): ChartHandle {
    if (chart.kind !== "series") throw new Error(`the ${ctx.options.type} renderer got a ${(chart as HeatmapChart).kind} chart`);
    return new EChartsHandle(el, chart, ctx);
  },
};
