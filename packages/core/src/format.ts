// Output formatting for query results.

/** One cell as plain text: NULL is empty, numbers print plainly, pipes and newlines are escaped. */
export function formatCell(v: unknown): string {
  let s: string;
  if (v === null || v === undefined) s = "";
  else if (typeof v === "number") s = formatPlainNumber(v);
  else if (typeof v === "string") s = v;
  else if (typeof v === "bigint" || typeof v === "boolean") s = String(v);
  else if (v instanceof Uint8Array) s = `<blob ${v.length} bytes>`;
  else s = JSON.stringify(v);
  return s.replace(/\|/g, "\\|").replace(/\r\n|\r|\n/g, "<br>");
}

function formatPlainNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (Object.is(n, -0)) return "0";
  const s = String(n);
  if (!/e/i.test(s)) return s;
  // Avoid exponent notation: expand using toFixed for large, plain decimals for small.
  if (Math.abs(n) >= 1e21) return BigInt(n).toString();
  return n.toFixed(20).replace(/0+$/, "").replace(/\.$/, "");
}

/** Markdown table: header, separator, one line per row. Truncation note goes outside the table. */
export function formatMarkdownTable(columns: string[], rows: unknown[][], truncated = false): string {
  const line = (cells: string[]): string => `| ${cells.join(" | ")} |`;
  const out = [line(columns.map(formatCell)), line(columns.map(() => "---"))];
  for (const row of rows) out.push(line(columns.map((_, i) => formatCell(row[i]))));
  if (rows.length === 0) out.push("", "(no rows)");
  if (truncated) out.push("", `(showing the first ${rows.length} rows; more exist)`);
  return out.join("\n");
}

/**
 * Rows as objects keyed by column name. A repeated column name gets a numeric suffix
 * (`n`, `n_2`, `n_3`) so no data is dropped.
 */
export function rowsToObjects(columns: string[], rows: unknown[][]): Record<string, unknown>[] {
  const keys: string[] = [];
  const used = new Set<string>();
  const next = new Map<string, number>();
  for (const c of columns) {
    let key = c;
    if (used.has(key)) {
      let n = next.get(c) ?? 2;
      while (used.has(`${c}_${n}`)) n++;
      key = `${c}_${n}`;
      next.set(c, n + 1);
    }
    used.add(key);
    keys.push(key);
  }
  return rows.map((row) => {
    const o: Record<string, unknown> = {};
    keys.forEach((k, i) => {
      o[k] = row[i] ?? null;
    });
    return o;
  });
}
