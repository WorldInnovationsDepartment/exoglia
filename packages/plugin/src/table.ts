// `table` panels (and the fallback for drawn types without a renderer): a native <table> inside the
// fixed-height body, styled by the theme like any table in a note (rule 26). Numbers are right
// aligned with tabular figures; NULL is a dash.

import { h } from "./dom.ts";
import { formatCell, humanLabel } from "./format.ts";

export function renderTable(doc: Document, columns: readonly string[], rows: readonly unknown[][]): HTMLElement {
  const wrap = h(doc, "div", "exo-table-wrap");
  const table = h(doc, "table", "exo-table");
  const thead = h(doc, "thead");
  const hr = h(doc, "tr");
  const numeric = columns.map((_, i) => rows.length > 0 && rows.every((r) => r[i] === null || r[i] === undefined || typeof r[i] === "number"));
  columns.forEach((c, i) => {
    const th = h(doc, "th", numeric[i] ? "exo-num" : undefined, humanLabel(c));
    th.setAttribute("scope", "col");
    hr.append(th);
  });
  thead.append(hr);
  const tbody = h(doc, "tbody");
  for (const r of rows) {
    const tr = h(doc, "tr");
    columns.forEach((_, i) => {
      const v = r[i];
      const cls = [numeric[i] ? "exo-num" : "", v === null || v === undefined ? "exo-missing" : ""].filter(Boolean).join(" ");
      tr.append(h(doc, "td", cls || undefined, formatCell(v)));
    });
    tbody.append(tr);
  }
  table.append(thead, tbody);
  wrap.append(table);
  return wrap;
}
