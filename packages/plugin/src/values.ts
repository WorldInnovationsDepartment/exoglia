// `values` panels as real DOM text (rules 18-20, 26): one number per tile with its label and unit,
// a dash for a missing value, and with a goal a horizontal bar with a target tick and core's
// "180 of 210, 30 remaining". No ring, no gauge, no delta colouring.

import type { ValuesChart } from "@exoglia/core";
import { h } from "./dom.ts";
import { formatNumber, humanLabel } from "./format.ts";

export function renderValues(doc: Document, chart: ValuesChart): HTMLElement {
  const root = h(doc, "div", "exo-values");
  const tiles = h(doc, "div", "exo-values-tiles");
  for (const item of chart.items) {
    const tile = h(doc, "div", "exo-value");
    const num = h(doc, "div", "exo-value-number");
    num.append(h(doc, "span", item.value === null ? "exo-value-figure exo-missing" : "exo-value-figure", formatNumber(item.value)));
    if (chart.unit && item.value !== null) num.append(h(doc, "span", "exo-value-unit", chart.unit));
    tile.append(num, h(doc, "div", "exo-value-label", humanLabel(item.label)));
    tiles.append(tile);
  }
  root.append(tiles);

  const g = chart.goal;
  if (g) {
    const goal = h(doc, "div", g.reached ? "exo-goal exo-goal-reached" : "exo-goal");
    // Scale: the target sits at the end unless the value went past it.
    const scale = Math.max(g.target, g.current) || 1;
    const bar = h(doc, "div", "exo-goal-bar");
    bar.setAttribute("aria-hidden", "true");
    const fill = h(doc, "div", "exo-goal-fill");
    fill.style.width = `${(Math.max(0, g.current) / scale) * 100}%`;
    const tick = h(doc, "div", "exo-goal-tick");
    tick.style.left = `${(g.target / scale) * 100}%`;
    bar.append(fill, tick);
    goal.append(bar, h(doc, "div", "exo-goal-text", g.text));
    root.append(goal);
  }
  return root;
}
