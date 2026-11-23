import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendBatch, AppendError } from "../src/append.ts";
import { cleanupTemps, spawnHelper, tempDir } from "./helpers/repo.ts";

afterAll(cleanupTemps);

async function runWorkers(mode: string, argsFor: (p: number) => object, n: number): Promise<void> {
  const procs = Array.from({ length: n }, (_, p) => spawnHelper("worker.ts", [mode, JSON.stringify(argsFor(p))]));
  const codes = await Promise.all(procs.map((p) => p.exited));
  for (let i = 0; i < procs.length; i++) {
    if (codes[i] !== 0) {
      throw new Error(`worker ${i} exited ${codes[i]}: ${await new Response(procs[i]!.stderr).text()}`);
    }
  }
}

function switches(ps: number[]): number {
  let n = 0;
  for (let i = 1; i < ps.length; i++) if (ps[i] !== ps[i - 1]) n++;
  return n;
}

function lines(file: string): string[] {
  const text = readFileSync(file, "utf8");
  expect(text.endsWith("\n")).toBe(true);
  return text.slice(0, -1).split("\n");
}

describe("appendBatch under concurrency (real OS processes)", () => {
  test(
    "8 processes x 2,000 single-record appends WITHOUT the lock: no torn, lost or duplicated lines",
    async () => {
      const dir = tempDir();
      const file = join(dir, "Metrics/events/2026-11/mac.jsonl");
      const P = 8;
      const N = 2000;
      await runWorkers("append", (p) => ({ file, proc: p, count: N, minPad: 50, maxPad: 400 }), P);
      const ls = lines(file);
      expect(ls.length).toBe(P * N);
      const seen = new Set<string>();
      for (const l of ls) {
        const r = JSON.parse(l); // throws on a torn line
        const key = `${r.p}:${r.s}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
      for (let p = 0; p < P; p++) for (let s = 0; s < N; s++) expect(seen.has(`${p}:${s}`)).toBe(true);
      // The writers really ran at the same time: lines from different processes interleave.
      expect(switches(ls.map((l) => JSON.parse(l).p))).toBeGreaterThan(100);
    },
    120_000,
  );

  test(
    "8 processes x 40 batches of 50 records through the lock: exact, and every batch contiguous",
    async () => {
      const dir = tempDir();
      const gitDir = join(dir, "gitdir");
      mkdirSync(gitDir);
      const file = join(dir, "Metrics/events/2026-11/mac.jsonl");
      const P = 8;
      const B = 40;
      const PER = 50;
      await runWorkers("append-lock", (p) => ({ gitDir, file, proc: p, batches: B, per: PER, holdMs: 3, gapMs: 40 }), P);
      const recs = lines(file).map((l) => JSON.parse(l) as { p: number; b: number; i: number; s: number });
      expect(recs.length).toBe(P * B * PER);
      const seen = new Set(recs.map((r) => `${r.p}:${r.s}`));
      expect(seen.size).toBe(P * B * PER);
      // Contiguity: records come in runs of exactly PER with i = 0..PER-1 of one (p, b).
      for (let k = 0; k < recs.length; k += PER) {
        const first = recs[k]!;
        for (let i = 0; i < PER; i++) {
          const r = recs[k + i]!;
          expect(r.p).toBe(first.p);
          expect(r.b).toBe(first.b);
          expect(r.i).toBe(i);
        }
      }
      // The processes really contended for the lock (batches of different processes alternate).
      expect(switches(recs.filter((_, k) => k % PER === 0).map((r) => r.p))).toBeGreaterThan(30);
      expect(existsSync(join(gitDir, "exo.lock.d"))).toBe(false);
    },
    120_000,
  );

  test(
    "records of varied size up to ~900 KB from 4 processes stay whole",
    async () => {
      const dir = tempDir();
      const file = join(dir, "big.jsonl");
      const P = 4;
      const sizesFor = (p: number) =>
        Array.from({ length: 24 }, (_, s) => [120, 4_000, 65_000, 300_000, 650_000, 900_000][(s + p) % 6]!);
      await runWorkers("append-big", (p) => ({ file, proc: p, sizes: sizesFor(p) }), P);
      const recs = lines(file).map((l) => JSON.parse(l) as { p: number; s: number; len: number; pad: string });
      expect(recs.length).toBe(P * 24);
      const seen = new Set<string>();
      for (const r of recs) {
        expect(r.pad.length).toBe(r.len);
        expect(r.len).toBe(sizesFor(r.p)[r.s]!);
        seen.add(`${r.p}:${r.s}`);
      }
      expect(seen.size).toBe(P * 24);
    },
    120_000,
  );
});

describe("appendBatch newline repair and validation", () => {
  test("a missing final newline is restored in the same write; old and new records on separate lines", () => {
    const dir = tempDir();
    const file = join(dir, "e.jsonl");
    writeFileSync(file, '{"a":1}\n{"a":2}');
    const r = appendBatch(file, '{"a":3}\n{"a":4}\n');
    expect(r.repairedNewline).toBe(true);
    expect(readFileSync(file, "utf8")).toBe('{"a":1}\n{"a":2}\n{"a":3}\n{"a":4}\n');
  });

  test("a well-formed file gets no extra newline", () => {
    const dir = tempDir();
    const file = join(dir, "e.jsonl");
    writeFileSync(file, '{"a":1}\n');
    expect(appendBatch(file, '{"a":2}\n').repairedNewline).toBe(false);
    expect(readFileSync(file, "utf8")).toBe('{"a":1}\n{"a":2}\n');
  });

  test("an empty file and a missing file (with missing parent directories) get no stray blank line", () => {
    const dir = tempDir();
    const empty = join(dir, "empty.jsonl");
    writeFileSync(empty, "");
    expect(appendBatch(empty, '{"a":1}\n').repairedNewline).toBe(false);
    expect(readFileSync(empty, "utf8")).toBe('{"a":1}\n');
    const missing = join(dir, "Metrics/events/2026-12/new.jsonl");
    appendBatch(missing, '{"b":1}\n');
    expect(readFileSync(missing, "utf8")).toBe('{"b":1}\n');
  });

  test("multi-byte UTF-8 text is written intact", () => {
    const dir = tempDir();
    const file = join(dir, "u.jsonl");
    writeFileSync(file, '{"t":"press"}');
    appendBatch(file, '{"t":"boxing yesterday 90 min ✓"}\n');
    expect(readFileSync(file, "utf8")).toBe('{"t":"press"}\n{"t":"boxing yesterday 90 min ✓"}\n');
  });

  const bad: Array<[string, string]> = [
    ["no trailing newline", '{"a":1}'],
    ["a blank line in the middle", '{"a":1}\n\n{"a":2}\n'],
    ["a leading blank line", '\n{"a":1}\n'],
    ["a whitespace-only line", '{"a":1}\n   \n'],
    ["only a newline", "\n"],
    ["empty text", ""],
    ["a carriage return", '{"a":1}\r\n'],
  ];
  for (const [label, text] of bad) {
    test(`rejects batch text with ${label}; the file is unchanged`, () => {
      const dir = tempDir();
      const file = join(dir, "e.jsonl");
      writeFileSync(file, '{"a":0}');
      expect(() => appendBatch(file, text)).toThrow(AppendError);
      expect(readFileSync(file, "utf8")).toBe('{"a":0}');
      const missing = join(dir, "sub/never.jsonl");
      expect(() => appendBatch(missing, text)).toThrow(AppendError);
      expect(existsSync(missing)).toBe(false);
    });
  }
});
