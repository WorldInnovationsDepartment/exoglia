// packages/core/src is reused by an Obsidian plugin in an iOS web view: no Node, Bun or
// process APIs. This test fails on any such token so nobody breaks it by accident.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dir, "..", "src");

const FORBIDDEN: [string, RegExp][] = [
  ["node: import", /["'`]node:/],
  ["bun module", /(?:from|import|require\()\s*\(?\s*["'`]bun(?::[\w-]+)?["'`]/],
  ["fs module", /(?:from|import|require\()\s*\(?\s*["'`](?:fs|fs\/promises)["'`]/],
  ["path module", /(?:from|import|require\()\s*\(?\s*["'`]path["'`]/],
  ["child_process", /child_process/],
  ["process", /\bprocess\b/],
  ["Bun", /\bBun\b/],
  ["Buffer", /\bBuffer\b/],
  ["require", /\brequire\b/],
  ["__dirname", /__dirname|__filename/],
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test("core source is environment-agnostic (no node:, bun, fs, path, process, Bun, Buffer, require, __dirname)", () => {
  const files = walk(SRC);
  expect(files.length).toBeGreaterThan(0);
  const hits: string[] = [];
  for (const file of files) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        for (const [name, re] of FORBIDDEN)
          if (re.test(line)) hits.push(`${relative(SRC, file)}:${i + 1}: ${name}: ${line.trim()}`);
      });
  }
  expect(hits).toEqual([]);
});

test("the purity scan catches a forbidden token", () => {
  const sample = `import { readFileSync } from "node:fs";\nconst x = process.env.X;\n`;
  const found = FORBIDDEN.filter(([, re]) => sample.split("\n").some((l) => re.test(l))).map(([n]) => n);
  expect(found).toEqual(["node: import", "process"]);
});
