import { expect, test } from "bun:test";
import { formatCell, formatMarkdownTable, rowsToObjects } from "../src/index.ts";

test("table: header, separator, rows", () => {
  expect(formatMarkdownTable(["a", "b"], [["x", 1], ["y", 2]])).toBe("| a | b |\n| --- | --- |\n| x | 1 |\n| y | 2 |");
});

test("Cyrillic text passes through", () => {
  expect(formatMarkdownTable(["náme"], [["bench press"]])).toBe("| náme |\n| --- |\n| bench press |");
});

test("pipes and newlines inside cells are escaped so the table stays valid", () => {
  const out = formatMarkdownTable(["t"], [["a|b\nc\r\nd"]]);
  expect(out).toBe("| t |\n| --- |\n| a\\|b<br>c<br>d |");
  const body = out.split("\n");
  expect(body).toHaveLength(3);
  expect(formatCell("|")).toBe("\\|");
});

test("NULL is an empty cell", () => {
  expect(formatMarkdownTable(["a", "b"], [[null, "x"], [undefined, null]])).toBe("| a | b |\n| --- | --- |\n|  | x |\n|  |  |");
});

test("numbers print plainly: integers without a decimal point, no separators, no exponent", () => {
  expect(formatCell(90)).toBe("90");
  expect(formatCell(90.0)).toBe("90");
  expect(formatCell(1234567)).toBe("1234567");
  expect(formatCell(0.5)).toBe("0.5");
  expect(formatCell(-2.25)).toBe("-2.25");
  expect(formatCell(1e21)).toBe("1000000000000000000000");
  expect(formatCell(0.0000001)).toBe("0.0000001");
  expect(formatCell(-0)).toBe("0");
});

test("truncation line sits outside the table", () => {
  const out = formatMarkdownTable(["a"], [[1], [2]], true);
  expect(out).toBe("| a |\n| --- |\n| 1 |\n| 2 |\n\n(showing the first 2 rows; more exist)");
});

test("an empty result prints the header and (no rows)", () => {
  expect(formatMarkdownTable(["a", "b"], [])).toBe("| a | b |\n| --- | --- |\n\n(no rows)");
});

test("JSON rows are keyed by column name", () => {
  expect(rowsToObjects(["a", "b"], [[1, null], ["x", 2]])).toEqual([{ a: 1, b: null }, { a: "x", b: 2 }]);
});

test("duplicate column names are disambiguated with a numeric suffix", () => {
  expect(rowsToObjects(["n", "n", "n"], [[1, 2, 3]])).toEqual([{ n: 1, n_2: 2, n_3: 3 }]);
  expect(rowsToObjects(["n", "n_2", "n"], [[1, 2, 3]])).toEqual([{ n: 1, n_2: 2, n_3: 3 }]);
});
