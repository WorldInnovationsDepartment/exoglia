import { describe, expect, test } from "bun:test";
import { parseEventFile, parseJsonl, parseRegistryFile, serializeRecord, serializeRecords } from "../src/jsonl.ts";
import type { LogRecord } from "../src/types.ts";
import { cap, del, ev, ids, sup } from "./helpers/records.ts";

const FILE = "Metrics/events/2026-11/relay.jsonl";

// The docs example, verbatim (docs/format.md).
const README_LINES = [
  `{"kind":"capture","id":"01KAM8X0000000000000000000","recorded_at":"2026-11-19T16:50:02.000Z","src":"relay","text":"dumbbell press 16x56, 8x68; boxing yesterday 90 min","dedupe_key":"tg:42:1001"}`,
  `{"kind":"event","id":"01KAM8X0000000000000000001","ts":"2026-11-19T16:42:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-19","metric":"gym.set","attrs":{"exercise":"dumbbell bench press","set_index":1,"reps":16,"kg":56},"src":"relay","session":"01KAM8X0000000000000000009","capture":"01KAM8X0000000000000000000","dedupe_key":"tg:42:1001:1"}`,
  `{"kind":"event","id":"01KAM8X0000000000000000003","ts":"2026-11-18T10:00:00.000Z","recorded_at":"2026-11-19T16:50:02.000Z","tz":"Europe/Kyiv","date":"2026-11-18","metric":"sport.boxing","value":90,"attrs":{},"src":"relay","capture":"01KAM8X0000000000000000000","dedupe_key":"tg:42:1001:3"}`,
];
const README_TEXT = README_LINES.map((l) => `${l}\n`).join("");

function codesAt(problems: { code: string; line?: number; file?: string }[]): string[] {
  return problems.map((p) => `${p.code}@${p.file}:${p.line}`);
}

describe("reader", () => {
  test("reads the docs example with no problems", () => {
    const r = parseEventFile(README_TEXT, FILE);
    expect(r.problems).toEqual([]);
    expect(r.records.map((x) => [x.record.kind, x.line, x.file])).toEqual([
      ["capture", 1, FILE],
      ["event", 2, FILE],
      ["event", 3, FILE],
    ]);
  });

  test("torn line: one invalid JSON line; every other record is returned and the problem names file and line", () => {
    const text = [README_LINES[0], README_LINES[1]!.slice(0, 80), README_LINES[2]].map((l) => `${l}\n`).join("");
    const r = parseEventFile(text, FILE);
    expect(r.records.map((x) => x.line)).toEqual([1, 3]);
    expect(codesAt(r.problems)).toEqual([`invalid-json@${FILE}:2`]);
    expect(r.problems[0]!.message).toContain(`${FILE}:2`);
    expect(r.problems[0]!.severity).toBe("error");
  });

  test("missing final newline is reported but the last record is still returned", () => {
    const r = parseEventFile(README_TEXT.slice(0, -1), FILE);
    expect(r.records.map((x) => x.line)).toEqual([1, 2, 3]);
    expect(codesAt(r.problems)).toEqual([`missing-final-newline@${FILE}:3`]);
  });

  test("torn last line without newline reports both problems", () => {
    const r = parseEventFile(`${README_LINES[0]}\n{"kind":"ev`, FILE);
    expect(r.records.map((x) => x.line)).toEqual([1]);
    expect(codesAt(r.problems).sort()).toEqual([`invalid-json@${FILE}:2`, `missing-final-newline@${FILE}:2`]);
  });

  test("blank line is reported with file and line", () => {
    const r = parseEventFile(`${README_LINES[0]}\n\n${README_LINES[1]}\n   \n`, FILE);
    expect(r.records.map((x) => x.line)).toEqual([1, 3]);
    expect(codesAt(r.problems)).toEqual([`blank-line@${FILE}:2`, `blank-line@${FILE}:4`]);
  });

  test("conflict markers are reported with file and line", () => {
    const text = ["<<<<<<< HEAD", README_LINES[1], "=======", README_LINES[2], ">>>>>>> origin/main"].map((l) => `${l}\n`).join("");
    const r = parseEventFile(text, FILE);
    expect(r.records.map((x) => x.line)).toEqual([2, 4]);
    expect(codesAt(r.problems)).toEqual([`conflict-marker@${FILE}:1`, `conflict-marker@${FILE}:3`, `conflict-marker@${FILE}:5`]);
  });

  test("unknown kind is reported with file and line", () => {
    const r = parseEventFile(`${README_LINES[0]}\n{"kind":"mood","id":"01KAM8X0000000000000000005"}\n`, FILE);
    expect(r.records).toHaveLength(1);
    expect(codesAt(r.problems)).toEqual([`unknown-kind@${FILE}:2`]);
  });

  test("registry kinds are unknown in event files and vice versa", () => {
    const entity = `{"kind":"entity","id":"01KAM8X0000000000000000010","recorded_at":"2026-11-19T16:50:02.000Z","src":"relay","metric":"gym.set","entity_kind":"exercise","name":"dumbbell bench press","tags":[],"aliases":[]}\n`;
    expect(codesAt(parseEventFile(entity, FILE).problems)).toEqual([`unknown-kind@${FILE}:1`]);
    const reg = parseRegistryFile(entity, "Metrics/registry/relay.jsonl");
    expect(reg.problems).toEqual([]);
    expect(reg.records[0]!.record.kind).toBe("entity");
    expect(codesAt(parseJsonl(README_TEXT, "r.jsonl", "registry").problems)).toEqual([
      "unknown-kind@r.jsonl:1",
      "unknown-kind@r.jsonl:2",
      "unknown-kind@r.jsonl:3",
    ]);
  });

  test("non-object lines and invalid records are skipped and reported", () => {
    const bad = README_LINES[1]!.replace(`"date":"2026-11-19"`, `"date":"2026-11-20"`);
    const r = parseEventFile(`[1,2]\n"x"\n${bad}\n${README_LINES[2]}\n`, FILE);
    expect(r.records.map((x) => x.line)).toEqual([4]);
    expect(codesAt(r.problems)).toEqual([`not-object@${FILE}:1`, `not-object@${FILE}:2`, `date-mismatch@${FILE}:3`]);
    expect(r.problems[2]!.field).toBe("date");
  });

  test("handles a UTF-8 BOM, CRLF line ends and bytes", () => {
    const crlf = `﻿${README_LINES.join("\r\n")}\r\n`;
    const r = parseEventFile(crlf, FILE);
    expect(r.problems).toEqual([]);
    expect(r.records).toHaveLength(3);
    const bytes = new TextEncoder().encode(README_TEXT);
    const b = parseEventFile(bytes, FILE);
    expect(b.problems).toEqual([]);
    expect(b.records.map((x) => x.record)).toEqual(r.records.map((x) => x.record));
  });

  test("invalid UTF-8 bytes are reported, not thrown", () => {
    const bytes = new Uint8Array([...new TextEncoder().encode(README_TEXT), 0xff, 0x0a]);
    const r = parseEventFile(bytes, FILE);
    expect(r.records).toHaveLength(3);
    expect(r.problems.map((p) => p.code)).toEqual(["invalid-utf8", "invalid-json"]);
  });

  test("empty file is fine", () => {
    expect(parseEventFile("", FILE)).toEqual({ records: [], problems: [] });
  });

  test("never throws on garbage", () => {
    for (const junk of ["\n\n\n", "{", "}", "null\n", "{\"kind\":null}\n", "\u0000\n", "=======\n"]) {
      expect(() => parseEventFile(junk, FILE)).not.toThrow();
    }
  });
});

describe("serializer", () => {
  test("round-trips the docs example byte for byte", () => {
    const r = parseEventFile(README_TEXT, FILE);
    expect(serializeRecords(r.records.map((x) => x.record))).toBe(README_TEXT);
  });

  test("writes the docs key order regardless of input order, extras last", () => {
    const shuffled = `{"src":"relay","future":1,"text":"t","recorded_at":"2026-11-19T16:50:02.000Z","id":"01KAM8X0000000000000000000","kind":"capture"}\n`;
    const [rec] = parseEventFile(shuffled, FILE).records;
    expect(serializeRecord(rec!.record)).toBe(
      `{"kind":"capture","id":"01KAM8X0000000000000000000","recorded_at":"2026-11-19T16:50:02.000Z","src":"relay","text":"t","future":1}\n`,
    );
  });

  test("round-trip with Cyrillic text and a capture whose text has quotes and newlines", () => {
    const next = ids();
    const text = `dumbbell press "16x56"\nboxing yesterday 90 min\r\n\ttab \\ back`;
    const c = cap(next(), text, { dedupe_key: "tg:42:1001" });
    const e = ev({ id: next(), attrs: { exercise: "cable pull vertical", reps: 8, kg: 68 }, capture: c.id, session: next() });
    const s = sup(next(), { ...e, attrs: { ...e.attrs, kg: 70 } });
    const d = del(next(), e.id);
    const records: LogRecord[] = [c, e, s, d];
    const out = serializeRecords(records);
    expect(out.split("\n")).toHaveLength(records.length + 1); // no raw line breaks inside records
    expect(out.endsWith("\n")).toBe(true);
    expect(out).toContain("cable pull vertical");
    const back = parseEventFile(out, FILE);
    expect(back.problems).toEqual([]);
    expect(back.records.map((x) => x.record)).toEqual(records);
    expect(serializeRecords(back.records.map((x) => x.record))).toBe(out);
    expect((back.records[0]!.record as { text: string }).text).toBe(text);
  });

  test("supersede's inner event is written in event key order", () => {
    const e = ev({ id: "01KAM8X0000000000000000001", value: 3 });
    const s = sup("01KAN0A0000000000000000000", e);
    const line = serializeRecord(s);
    expect(line.startsWith(`{"kind":"supersede","id":"01KAN0A0000000000000000000","recorded_at":`)).toBe(true);
    expect(line).toContain(`"event":{"kind":"event","id":"01KAM8X0000000000000000001","ts":`);
    expect(line).toContain(`"metric":"gym.set","value":3,"attrs":{}`);
  });

  test("U+2028, U+2029 and U+0085 are escaped, never written raw, and parse back unchanged", () => {
    const text = "a\u2028b\u2029c\u0085d";
    const c = cap("01KAM8X0000000000000000000", text, { dedupe_key: "k\u2028" });
    const e = ev({ id: "01KAM8X0000000000000000001", attrs: { "k\u2029ey": ["x\u0085", { deep: "\u2028" }] } });
    const s = sup("01KAN0A0000000000000000000", e);
    const out = serializeRecords([c, e, s]);
    expect(out).not.toMatch(/[\u2028\u2029\u0085]/);
    expect(out.split("\n")).toHaveLength(4);
    expect(out.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/)).toHaveLength(4); // a splitlines-style reader agrees
    expect(out).toContain('"text":"a\\u2028b\\u2029c\\u0085d"');
    expect(out).toContain('"k\\u2029ey":["x\\u0085",{"deep":"\\u2028"}]');
    const back = parseEventFile(out, FILE);
    expect(back.problems).toEqual([]);
    expect((back.records[0]!.record as { text: string }).text).toBe(text);
    expect(back.records.map((x) => x.record)).toEqual([c, e, s]);
  });

  test("a file that already holds the raw characters still reads, and is rewritten escaped", () => {
    const raw = `{"kind":"capture","id":"01KAM8X0000000000000000000","recorded_at":"2026-11-19T16:50:02.000Z","src":"relay","text":"a\u2028b"}\n`;
    const r = parseEventFile(raw, FILE);
    expect(r.problems).toEqual([]);
    expect((r.records[0]!.record as { text: string }).text).toBe("a\u2028b");
    expect(serializeRecords(r.records.map((x) => x.record))).toBe(raw.replace("\u2028", "\\u2028"));
  });

  test("a backslash followed by u2028 typed literally is preserved as six characters", () => {
    const text = "x\\u2028y";
    expect(text).toHaveLength(8);
    const c = cap("01KAM8X0000000000000000000", text);
    const out = serializeRecord(c);
    expect(out).toContain('"text":"x\\\\u2028y"');
    const back = parseEventFile(out, FILE);
    expect((back.records[0]!.record as { text: string }).text).toBe(text);
    // both at once: the literal six characters and the real separator
    const both = cap("01KAM8X0000000000000000001", "\\u2028\u2028");
    const back2 = parseEventFile(serializeRecord(both), FILE);
    expect((back2.records[0]!.record as { text: string }).text).toBe("\\u2028\u2028");
  });
});
