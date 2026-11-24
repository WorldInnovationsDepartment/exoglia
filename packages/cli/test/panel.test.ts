// `exo panel` (task 5.1) and `exo panels fill` (task 6.1), against copies of the fixture vault and
// throwaway vaults. The parity tests build the panel source the way the Obsidian plugin will: file
// contents → core loadMetrics → buildPanelSource → runPanel.

import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPanelSource, loadMetrics, loadSqlJs, panelToday, parseMetricNote, parseNotePanels, runPanel, type PanelRun } from "@exoglia/core";
import { createDemo } from "../../../scripts/make-fixtures.ts";
import { cleanupTemps, MAIN_TS, tempDir } from "./helpers/repo.ts";
import { ev, seedEvents } from "./helpers/seed.ts";
import { makeVault, TEST_NOW, type ExoRun } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const DASHBOARDS = ["Metrics/dashboards/Sport.md", "Metrics/dashboards/November.md"];

async function exoIn(root: string, args: string[]): Promise<ExoRun> {
  const p = Bun.spawn(["bun", MAIN_TS, "--vault", root, ...args], {
    env: { ...process.env, EXO_NOW: TEST_NOW, EXO_NO_SYNC: "1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    json = undefined;
  }
  return { code, stdout, stderr, json };
}

/** Every file under `dir` (vault-relative paths). */
function walk(root: string, rel: string): string[] {
  let names: string[];
  try {
    names = readdirSync(join(root, rel), { withFileTypes: true }).map((d) => (d.isDirectory() ? `${d.name}/` : d.name));
  } catch {
    return [];
  }
  return names.flatMap((n) => (n.endsWith("/") ? walk(root, `${rel}/${n.slice(0, -1)}`) : [`${rel}/${n}`]));
}

/** What the plugin will do: read the files, load them in core, build the database. */
async function pluginRuns(root: string, notePath: string): Promise<PanelRun[]> {
  const files = (prefix: string) =>
    walk(root, prefix)
      .filter((p) => p.endsWith(".jsonl"))
      .map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
  const notes = readdirSync(join(root, "Metrics"))
    .filter((n) => n.endsWith(".md"))
    .map((n) => ({ path: `Metrics/${n}`, text: readFileSync(join(root, "Metrics", n), "utf8") }));
  const loaded = loadMetrics({ events: files("Metrics/events"), registry: files("Metrics/registry"), notes });
  const wasm = new Uint8Array(readFileSync(fileURLToPath(import.meta.resolve("sql.js/dist/sql-wasm.wasm"))));
  const source = buildPanelSource(await loadSqlJs(wasm), loaded);
  try {
    const note = parseNotePanels(readFileSync(join(root, notePath), "utf8"));
    const today = panelToday(new Date(TEST_NOW), "Europe/Kyiv");
    return note.panels.map((p) => runPanel({ source, block: p.source, properties: note.properties, today }));
  } finally {
    source.db.close();
  }
}

describe("exo panel on the fixture dashboards", () => {
  const demo = createDemo(join(tempDir("exo-panel-"), "vault"));

  for (const note of DASHBOARDS) {
    test(`${note}: every panel gives the plugin's rows or the plugin's error`, async () => {
      const runs = await pluginRuns(demo, note);
      expect(runs.length).toBeGreaterThan(1);
      for (const [i, run] of runs.entries()) {
        const r = await exoIn(demo, ["--json", "panel", `${note}#${i + 1}`]);
        const out = r.json as Record<string, unknown>;
        if (run.ok) {
          expect([i, r.code, r.stderr]).toEqual([i, 0, ""]);
          expect(out.columns).toEqual(run.columns);
          expect((out.rows as Record<string, unknown>[]).map((row) => run.columns.map((c) => row[c]))).toEqual(run.rows);
          expect(out.chart).toEqual(JSON.parse(JSON.stringify(run.chart)));
          expect(out.params).toEqual(run.params);
          expect(out.truncated).toBe(run.truncated);
          expect(out.data_as_of).toBe(run.dataAsOf);
        } else {
          expect([i, r.code]).toEqual([i, 1]);
          expect(out).toMatchObject({ status: "error", code: run.code, message: run.message });
        }
      }
    });
  }

  test("text output: header, parameters, data-as-of and the rows", async () => {
    const r = await exoIn(demo, ["panel", "Metrics/dashboards/Sport.md#Boxing this week"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(
      [
        "Boxing this week (values)",
        "from 2026-09-07 to 2026-11-23, today 2026-11-23, goal 210; data as of 2026-11-23T08:30:00.000Z",
        "| minutes |",
        "| --- |",
        "| 90 |",
        "",
        "90 of 210, 120 remaining",
        "",
      ].join("\n"),
    );
  });

  test("the note's from/to set the range; its other properties are parameters", async () => {
    const r = await exoIn(demo, ["--json", "panel", "Metrics/dashboards/November.md#sessions"]);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ params: { from: "2026-11-01", to: "2026-11-30", today: "2026-11-23" }, columns: ["date", "minutes"] });
    expect((r.json as { rows: unknown[] }).rows).toHaveLength(6);
  });

  test("a broken panel prints the panel's error and exits 1; the other panels still run", async () => {
    const bad = await exoIn(demo, ["panel", "Metrics/dashboards/November.md#2"]);
    expect(bad.code).toBe(1);
    expect(bad.stdout).toBe("");
    expect(bad.stderr).toBe('exo: panel 2 ("Broken"): unknown panel type "bad-type"; use one of timeseries, bar, table, values, pie, heatmap\n');
    const syntax = await exoIn(demo, ["panel", "Metrics/dashboards/November.md#Syntax error"]);
    expect([syntax.code, syntax.stderr]).toEqual([1, 'exo: panel 3 ("Syntax error"): near "as": syntax error\n']);
    expect((await exoIn(demo, ["panel", "Metrics/dashboards/November.md#1"])).code).toBe(0);
  });

  test("the renderer field is ignored: the same rows and output with and without it", async () => {
    const block = (extra: string) =>
      ["```exo", "type: bar", "title: Boxing per week", "range: 6w", "unit: min", ...(extra ? [extra] : []), "sql: |",
        "  select week, sum(value) as minutes from events", "  where metric = 'sport.boxing' and date between :from and :to", "  group by week order by week", "```"].join("\n");
    writeFileSync(join(demo, "Renderer check.md"), `# Renderer check\n\n${block("")}\n\n${block("renderer: svg")}\n\n${block("renderer: canvas")}\n`);
    const runs = await Promise.all([1, 2, 3].map((i) => exoIn(demo, ["--json", "panel", `Renderer check.md#${i}`])));
    const texts = await Promise.all([1, 2, 3].map((i) => exoIn(demo, ["panel", `Renderer check.md#${i}`])));
    const strip = (j: unknown) => {
      const { panel, ...rest } = j as { panel: Record<string, unknown> } & Record<string, unknown>;
      const { index: _i, line: _l, ...p } = panel;
      return { ...rest, panel: p };
    };
    expect(runs.map((r) => [r.code, r.stderr])).toEqual([[0, ""], [0, ""], [0, ""]]);
    expect((runs[0]!.json as { rows: unknown[] }).rows.length).toBeGreaterThan(0);
    expect("renderer" in (runs[1]!.json as { panel: object }).panel).toBe(false);
    expect(strip(runs[1]!.json)).toEqual(strip(runs[0]!.json));
    expect(strip(runs[2]!.json)).toEqual(strip(runs[0]!.json)); // the name is the plugin's business
    expect(texts.map((t) => t.code)).toEqual([0, 0, 0]);
    expect(texts[1]!.stdout).toBe(texts[0]!.stdout);
    expect(texts[2]!.stdout).toBe(texts[0]!.stdout);
  });

  test("selector and path errors", async () => {
    const none = await exoIn(demo, ["panel", "Metrics/dashboards/Sport.md"]);
    expect([none.code, none.stderr]).toEqual([
      1,
      'exo: Metrics/dashboards/Sport.md: name a panel after # by number or title; the note\'s panels: 1 "Boxing and basketball per week", 2 "Top kg per exercise", 3 "Boxing this week", 4 "Training days"\n',
    ]);
    const nine = await exoIn(demo, ["--json", "panel", "Metrics/dashboards/Sport.md#9"]);
    expect([nine.code, nine.json]).toMatchObject([1, { status: "error", code: "no-such-panel" }]);
    const missing = await exoIn(demo, ["panel", "Metrics/dashboards/Nope.md#1"]);
    expect([missing.code, missing.stderr]).toEqual([1, "exo: cannot find the note Metrics/dashboards/Nope.md (looked in the vault root and the current directory)\n"]);
  });
});

describe("exo panel: notices and limits", () => {
  test("a malformed line is skipped and named; the panel renders from the valid lines", async () => {
    const v = makeVault();
    seedEvents(v, [ev({ metric: "sport.boxing", date: "2026-11-23", value: 90 })]);
    const file = "Metrics/events/2026-11/mac.jsonl";
    v.write(file, `${v.read(file)}{"kind":"event", torn\n`);
    v.write("Board.md", "```exo\ntype: values\nsql: select sum(value) as minutes from events\n```\n");
    const r = await v.exo(["--json", "panel", "Board.md"]);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ rows: [{ minutes: 90 }], notices: [expect.stringMatching(/^Metrics\/events\/2026-11\/mac\.jsonl:2: invalid JSON .*\(line skipped\)$/)] });
    expect(r.stderr).toMatch(/^warning: Metrics\/events\/2026-11\/mac\.jsonl:2: invalid JSON .*\(skipped; run `exo check` for details\)\n$/);
  });

  test("a delete statement: only read queries are allowed", async () => {
    const v = makeVault();
    v.write("Board.md", "```exo\ntype: table\nsql: delete from events\n```\n");
    const r = await v.exo(["panel", "Board.md#1"]);
    expect([r.code, r.stderr]).toEqual([1, 'exo: panel 1: only read queries are allowed: only SELECT or WITH … SELECT is allowed, found "delete"\n']);
  });

  test("a runaway query is stopped by the time limit", async () => {
    const v = makeVault();
    v.write("Board.md", "```exo\ntype: table\nsql: with recursive c(n) as (select 1 union all select n+1 from c) select count(*) from c\n```\n");
    const r = await v.exo(["panel", "Board.md#1", "--timeout", "1"]);
    expect([r.code, r.stderr]).toEqual([1, "exo: query exceeded the time limit of 1 s and was stopped\n"]);
  });
});

describe("default panels", () => {
  const notes = (root: string) => readdirSync(join(root, "Metrics")).filter((n) => n.endsWith(".md"));

  test("exo panels fill: dry run writes nothing; fill adds only the panels; a second run changes nothing", async () => {
    const v = makeVault();
    v.write("Metrics/notes.md", "---\ntitle: scratch\n---\n\nnot a metric\n");
    v.write("Metrics/sport.custom.md", "---\ntype: metric\nmetric: sport.custom\nvalue_type: duration\nunit: min\n---\n\n```exo\ntype: table\nsql: select 1\n```\n");
    v.git(["add", "-A"]);
    v.git(["commit", "-q", "-m", "extra notes"]);
    const before = Object.fromEntries(notes(v.root).map((n) => [n, v.read(`Metrics/${n}`)]));
    expect(Object.keys(before)).toHaveLength(8);

    const dry = await v.exo(["panels", "fill", "--dry-run"]);
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain("Metrics/sport.boxing.md: would add 2 panels (Boxing per week; Boxing this week)\n");
    expect(dry.stdout).toContain("Metrics/notes.md: skipped, not a metric note\n");
    expect(dry.stdout).toContain("Metrics/sport.custom.md: unchanged, already has exo panels\n");
    expect(dry.stdout).toEndWith("Dry run: 6 notes would change; nothing written.\n");
    expect(v.git(["status", "--porcelain"])).toBe("");

    const fill = await v.exo(["--json", "panels", "fill"]);
    expect(fill.code).toBe(0);
    const reports = (fill.json as { notes: { path: string; action: string }[] }).notes;
    expect(reports.filter((r) => r.action === "added").map((r) => r.path)).toEqual([
      "Metrics/body.weight.md",
      "Metrics/food.meal.md",
      "Metrics/gym.set.md",
      "Metrics/habit.read.md",
      "Metrics/sport.basketball.md",
      "Metrics/sport.boxing.md",
    ]);
    for (const [n, text] of Object.entries(before)) {
      const now = v.read(`Metrics/${n}`);
      if (n === "notes.md" || n === "sport.custom.md") {
        expect(now).toBe(text);
        continue;
      }
      // Only lines were added: removing the panel section gives the original back.
      const start = now.indexOf("## Panels\n");
      const end = now.indexOf("---\n**See also:**", start);
      expect(now.slice(0, start) + now.slice(end)).toBe(text);
      expect(parseMetricNote(`Metrics/${n}`, now)).toEqual(parseMetricNote(`Metrics/${n}`, text));
    }
    // Nothing committed.
    expect(v.git(["status", "--porcelain"]).split("\n").filter(Boolean)).toHaveLength(6);

    const again = await v.exo(["panels", "fill"]);
    expect(again.stdout).toEndWith("0 notes changed; nothing committed.\n");
    const head = await v.exo(["panel", "Metrics/sport.boxing.md#1"]);
    expect(head.code).toBe(0);
    expect(head.stdout.split("\n")[0]).toBe("Boxing per week (bar)");
  });

  test("a metric created through exo confirm gets its default panels", async () => {
    const v = makeVault();
    const r = await v.exo(["log"], {
      stdin: JSON.stringify({ text: "sparring 40 min", events: [{ name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring" } }] }),
    });
    const id = /proposal (\w{26})/.exec(r.stdout)?.[1] ?? "";
    expect((await v.exo(["confirm", id])).code).toBe(0);
    const note = v.read("Metrics/sport.sparring.md");
    expect(parseNotePanels(note).panels.map((p) => p.title)).toEqual(["Sparring per week", "Sparring this week"]);
    const run = await v.exo(["--json", "panel", "Metrics/sport.sparring.md#2"]);
    expect(run.json).toMatchObject({ status: "ok", rows: [{ minutes: 40 }] });
  });
});
