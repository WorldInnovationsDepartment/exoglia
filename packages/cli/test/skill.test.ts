// skills/metrics/SKILL.md, proven: every command example in the skill is run against a throwaway
// vault (the real CLI, from source) prepared so the example makes sense, and the outcome the skill
// claims for it is asserted. The skill is parsed, not copied: edit an example in the skill and this
// test runs the edited one.
//
// How the skill is read
// - Sections are the `### N. title` examples, `## Dashboard panels` and `## Ready queries`. Every
//   ```sh fence in them is a script. `cd ~/knowledge_base && bun Metrics/tools/exo.js` and a bare `exo` both mean the CLI
//   from source on the throwaway vault. Run with `set -e`, so any failing command fails the example.
// - A ```text fence right after a ```sh fence is the output the skill says the agent will see. It is
//   compared exactly after two normalisations: ULIDs become `<id>`, and the last line the tests
//   produce, `Stored locally; push pending (no-sync).` (EXO_NO_SYNC=1), becomes `Synced.`.
// - `<proposal-id>`, `<capture-id>` and `<event-id>` in a script are replaced with the id the
//   previous step printed.
// - `<!-- not-runnable: why -->` directly before a fence skips it (kept to a minimum, see below).
// - Each example needs an entry in SCENARIOS: what the vault holds beforehand, and what must be true
//   of the vault afterwards.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanupTemps, CLI_DIR, MAIN_TS } from "./helpers/repo.ts";
import { makeVault, TEST_NOW, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);
setDefaultTimeout(60_000);

const SKILL_PATH = resolve(CLI_DIR, "..", "..", "skills", "metrics", "SKILL.md");
const SKILL = readFileSync(SKILL_PATH, "utf8");
const ULID = /\b[0-9A-HJKMNP-TV-Z]{26}\b/g;
const PREFIX = "cd ~/knowledge_base && bun Metrics/tools/exo.js";

// ---------------------------------------------------------------------------------------------
// Parsing the skill

interface Block {
  section: string;
  lang: string;
  body: string;
  line: number;
  skip: string | null;
}

function parseBlocks(md: string): Block[] {
  const lines = md.split("\n");
  const blocks: Block[] = [];
  let section = "(front matter)";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const h = /^#{1,3} (.*)$/.exec(line);
    if (h) {
      const num = /^(\d+)\./.exec(h[1] ?? "");
      section = num ? num[1]! : h[1] === "Ready queries" ? "queries" : (h[1] ?? "");
      continue;
    }
    const f = /^```(\w*)\s*$/.exec(line);
    if (!f) continue;
    const start = i;
    const body: string[] = [];
    for (i++; i < lines.length && !/^```\s*$/.test(lines[i] ?? ""); i++) body.push(lines[i] ?? "");
    let skip: string | null = null;
    const prev = (lines[start - 1] ?? "").trim() === "" ? (lines[start - 2] ?? "") : (lines[start - 1] ?? "");
    const m = /^<!--\s*not-runnable:\s*(.+?)\s*-->$/.exec(prev.trim());
    if (m) skip = m[1] ?? "";
    blocks.push({ section, lang: f[1] ?? "", body: body.join("\n"), line: start + 1, skip });
  }
  return blocks;
}

const blocks = parseBlocks(SKILL);
const shBlocks = blocks.filter((b) => b.lang === "sh");

/** The output block of a script: a `text` fence that comes before the next fence of any kind after it. */
function expectedOutput(b: Block): Block | undefined {
  const i = blocks.indexOf(b);
  const next = blocks[i + 1];
  return next && next.lang === "text" && next.section === b.section ? next : undefined;
}

const sections = [...new Set(shBlocks.filter((b) => !b.skip).map((b) => b.section))];
const skipped = shBlocks.filter((b) => b.skip);

// ---------------------------------------------------------------------------------------------
// Running a script

const lastMatch = (re: RegExp, text: string): string | undefined => {
  const all = [...text.matchAll(re)];
  return all.length ? all[all.length - 1]![1] : undefined;
};

interface Ctx {
  v: TestVault;
  proposal?: string;
  capture?: string;
  event?: string;
  ran: number;
}

async function runScript(ctx: Ctx, b: Block): Promise<string> {
  let script = b.body.split(PREFIX).join("exo");
  for (const [name, val] of [["proposal-id", ctx.proposal], ["capture-id", ctx.capture], ["event-id", ctx.event]] as const) {
    if (script.includes(`<${name}>`)) {
      if (!val) throw new Error(`SKILL.md:${b.line}: uses <${name}> but no earlier step printed one`);
      script = script.split(`<${name}>`).join(val);
    }
  }
  const p = Bun.spawn(["sh", "-c", `set -e\nexo() { bun "$EXO_MAIN" --vault "$EXO_VAULT" "$@"; }\n${script}\n`], {
    env: { ...process.env, EXO_MAIN: MAIN_TS, EXO_VAULT: ctx.v.root, EXO_NOW: TEST_NOW, EXO_NO_SYNC: "1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  const out = stdout + stderr;
  if (code !== 0) throw new Error(`SKILL.md:${b.line}: the example failed (exit ${code}):\n${script}\n--- output\n${out}`);
  ctx.ran++;
  ctx.proposal = lastMatch(/proposal (\w{26})/g, out) ?? ctx.proposal;
  ctx.capture = lastMatch(/capture (\w{26})/g, out) ?? ctx.capture;
  ctx.event = lastMatch(/^\| (\w{26}) \|/gm, out) ?? ctx.event;
  return out;
}

const normalize = (s: string) => s.replace(ULID, "<id>").replace("Stored locally; push pending (no-sync).", "Synced.").trim();

/** Runs every script of a section in order and checks each shown output against the real one. */
async function runSection(ctx: Ctx, section: string): Promise<void> {
  for (const b of shBlocks.filter((x) => x.section === section && !x.skip)) {
    const out = await runScript(ctx, b);
    const shown = expectedOutput(b);
    if (shown) expect(normalize(out), `SKILL.md:${shown.line}: the output shown in the skill`).toBe(shown.body.trim());
  }
}

// ---------------------------------------------------------------------------------------------
// Vault preparation helpers

let seq = 0;
const rid = () => `01KA${String(++seq).padStart(22, "0")}`;

interface Seed {
  name: string;
  description?: string;
  facets?: Record<string, string>;
  aliases?: string[];
}

/** Declares entities in the registry (as a writer other than this clone's) and commits. */
function seedEntities(v: TestVault, metric: string, kind: string, seeds: (string | Seed)[]): void {
  const file = "Metrics/registry/seed.jsonl";
  const recs = seeds.map((x) => {
    const e = typeof x === "string" ? { name: x } : x;
    return JSON.stringify({
      kind: "entity", id: rid(), recorded_at: "2026-11-01T00:00:00.000Z", src: "seed", metric, entity_kind: kind,
      name: e.name, ...(e.description ? { description: e.description } : {}), ...(e.facets ? { facets: e.facets } : {}), tags: [], aliases: e.aliases ?? [],
    });
  });
  v.write(file, `${v.exists(file) ? v.read(file) : ""}${recs.join("\n")}\n`);
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", `seed ${metric}`]);
}

const EXERCISES: Seed[] = [
  { name: "dumbbell bench press", description: "Bench press lying on a flat bench with two dumbbells", facets: { equipment: "dumbbell", muscle: "chest", movement: "push" }, aliases: ["dumbbell press"] },
  { name: "chest press machine", description: "Seated chest press on a machine with a weight stack", facets: { equipment: "machine", muscle: "chest", movement: "push" } },
  { name: "lat pulldown", description: "Seated pull of a bar down to the chest on a cable machine", facets: { equipment: "cable", muscle: "back", movement: "pull" } },
  { name: "seated cable row", description: "Seated pull of a cable handle to the waist", facets: { equipment: "cable", muscle: "back", movement: "pull" } },
  { name: "pull-up", description: "Hanging pull of the body up to a bar", facets: { equipment: "bodyweight", muscle: "back", movement: "pull" } },
];

/** The vault as the change leaves it: gym.set lists facets, food.meal has no entity. */
function baseVault(): TestVault {
  const v = makeVault();
  v.write("Metrics/gym.set.md", v.read("Metrics/gym.set.md").replace("entity: exercise\n", "entity: exercise\nfacets: [equipment, muscle, movement]\n"));
  v.write("Metrics/food.meal.md", v.read("Metrics/food.meal.md").replace("entity: item\n", ""));
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", "notes"]);
  seedEntities(v, "gym.set", "exercise", EXERCISES);
  seedEntities(v, "habit.read", "book", ["thinking in systems"]);
  return v;
}

/** Logs a batch the way an agent would, confirming a proposal when the tool asks. */
async function logged(v: TestVault, batch: unknown): Promise<void> {
  let r = await v.exo(["log"], { stdin: JSON.stringify(batch) });
  expect(r.code).toBe(0);
  const proposal = /proposal (\w{26})/.exec(r.stdout)?.[1];
  if (proposal) r = await v.exo(["confirm", proposal]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("Logged ");
}

async function rows(v: TestVault, sql: string): Promise<Record<string, unknown>[]> {
  const r = await v.exo(["--json", "query", sql]);
  expect(r.code, r.stderr).toBe(0);
  return (r.json as { rows: Record<string, unknown>[] }).rows;
}

const boxing = (minutes: number, at?: string) => ({
  text: `boxing ${minutes} min`,
  events: [{ name: "boxing", value: minutes, unit: "min", ...(at ? { at } : {}) }],
});

// ---------------------------------------------------------------------------------------------
// One scenario per example: the vault beforehand, and what must be true afterwards

interface Scenario {
  setup(v: TestVault): Promise<void>;
  verify(v: TestVault, ctx: Ctx): Promise<void>;
}

const GYM_SQL = "select attrs->>'$.exercise' as exercise, count(*) as n from events where metric = 'gym.set' group by 1 order by 1";

const SCENARIOS: Record<string, Scenario> = {
  "1": {
    async setup() {},
    async verify(v) {
      expect(await rows(v, GYM_SQL)).toEqual([
        { exercise: "dumbbell bench press", n: 2 },
        { exercise: "pull-up", n: 2 },
      ]);
      const kg = await rows(v, "select attrs->>'$.reps' as reps, attrs->>'$.kg' as kg from events where attrs->>'$.exercise' = 'dumbbell bench press' order by ts, id");
      expect(kg.map((r) => `${r.reps}x${r.kg}`).sort()).toEqual(["16x56", "8x68"]);
      expect(await rows(v, "select aliases from entities where name = 'dumbbell bench press'")).toEqual([{ aliases: expect.stringContaining("pressed dumbbells for chest") }]);
      // "Next time these words resolve silently": the learned alias needs no hint and no question.
      const again = await v.exo(["--json", "log"], {
        stdin: JSON.stringify({ text: "pressed dumbbells for chest 10x60", events: [{ metric: "gym.set", attrs: { exercise: "pressed dumbbells for chest", reps: 10, kg: 60 } }] }),
      });
      expect((again.json as { status: string }).status).toBe("logged");
    },
  },
  "2": {
    async setup() {},
    async verify(v) {
      expect(await rows(v, "select attrs->>'$.exercise' as exercise, attrs->>'$.reps' as reps, attrs->>'$.kg' as kg from events")).toEqual([{ exercise: "barbell squat", reps: 10, kg: 60 }]);
      expect(await rows(v, "select name, description, facets, aliases from entities where name = 'barbell squat'")).toEqual([
        {
          name: "barbell squat",
          description: "Squat with a barbell on the shoulders",
          facets: expect.stringContaining('"equipment":"barbell"'),
          aliases: expect.stringContaining("barbell squats"),
        },
      ]);
      const again = await v.exo(["--json", "log"], {
        stdin: JSON.stringify({ text: "barbell squats 8x70", events: [{ metric: "gym.set", attrs: { exercise: "barbell squats", reps: 8, kg: 70 } }] }),
      });
      expect((again.json as { status: string }).status).toBe("logged");
    },
  },
  "3": {
    async setup() {},
    async verify(v) {
      expect(await rows(v, "select attrs->>'$.exercise' as exercise, attrs->>'$.reps' as reps, attrs->>'$.kg' as kg from events")).toEqual([
        { exercise: "dumbbell bench press", reps: 16, kg: 56 },
      ]);
    },
  },
  "4": {
    async setup() {},
    async verify(v) {
      expect(await rows(v, "select metric, date, value from events order by metric, date, value")).toEqual([
        { metric: "body.weight", date: "2026-11-23", value: 82.4 },
        { metric: "sport.boxing", date: "2026-11-21", value: 90 }, // the Saturday backfill
        { metric: "sport.boxing", date: "2026-11-23", value: 90 }, // 1.5 h, converted by the tool
      ]);
      expect(await rows(v, "select dedupe_key from captures where dedupe_key is not null")).toEqual([{ dedupe_key: "tg:42:1004" }]);
    },
  },
  "5": {
    async setup() {},
    async verify(v) {
      expect(await rows(v, "select metric, attrs->>'$.description' as description, attrs->>'$.book' as book, attrs->>'$.protein_g' as protein, value from events order by metric, value")).toEqual([
        { metric: "food.meal", description: "bread", book: null, protein: 4, value: 80 },
        { metric: "food.meal", description: "soup", book: null, protein: null, value: 350 },
        { metric: "habit.read", description: null, book: "thinking in systems", protein: null, value: 30 },
      ]);
      // food has no vocabulary: nothing was created for it
      expect(await rows(v, "select count(*) as n from entities where metric = 'food.meal'")).toEqual([{ n: 0 }]);
    },
  },
  "6": {
    async setup() {},
    async verify(v) {
      expect(await rows(v, "select count(*) as n from events")).toEqual([{ n: 0 }]);
      expect(v.git(["status", "--porcelain"]).trim()).toBe("");
      const batch = SKILL.match(/exo log --dry-run <<'EOF'\n([\s\S]*?)\nEOF\n/)![1]!;
      const real = await v.exo(["--json", "log"], { stdin: batch });
      expect((real.json as { status: string }).status).toBe("logged");
      expect(await rows(v, "select value, attrs->>'$.description' as description from events")).toEqual([{ value: 520, description: "rice with chicken" }]);
    },
  },
  "7": {
    async setup() {},
    async verify(v) {
      expect(await rows(v, "select metric, value from events")).toEqual([{ metric: "sport.sparring", value: 40 }]);
      expect(await rows(v, "select metric, unit, agg from metrics where metric = 'sport.sparring'")).toEqual([{ metric: "sport.sparring", unit: "min", agg: "sum" }]);
      expect(v.exists("Metrics/sport.sparring.md")).toBe(true);
    },
  },
  "8": {
    async setup(v) {
      await logged(v, { text: "pressed dumbbells 12x45", events: [{ metric: "gym.set", same_as: "dumbbell bench press", attrs: { exercise: "pressed dumbbells", reps: 12, kg: 45 } }] });
    },
    async verify(v) {
      expect(await rows(v, "select attrs->>'$.exercise' as exercise from events")).toEqual([{ exercise: "chest press machine" }]);
      // the wrong alias is gone: the words are unresolved again
      const r = await v.exo(["--json", "log"], { stdin: JSON.stringify({ text: "pressed dumbbells 10x40", events: [{ metric: "gym.set", attrs: { exercise: "pressed dumbbells", reps: 10, kg: 40 } }] }) });
      expect((r.json as { status: string }).status).toBe("unresolved");
    },
  },
  "9": {
    async setup(v) {
      await logged(v, {
        text: "pull horizontal 12x40",
        events: [{ metric: "gym.set", create: true, suggest: { name: "cable row", description: "Row on a cable", facets: { equipment: "cable", muscle: "back", movement: "pull" } }, attrs: { exercise: "pull horizontal", reps: 12, kg: 40 } }],
      });
    },
    async verify(v) {
      expect(await rows(v, "select attrs->>'$.exercise' as exercise from events")).toEqual([{ exercise: "seated cable row" }]);
      expect((await rows(v, "select name from entities where metric = 'gym.set'")).map((r) => r.name)).not.toContain("cable row");
    },
  },
  "10": {
    async setup(v) {
      await logged(v, {
        text: "sparred 40 min",
        events: [{ name: "sparring", value: 40, unit: "min", suggest: { metric: "sport.sparring", title: "Sparring", value_type: "duration", unit: "min", agg: "sum" } }],
      });
    },
    async verify(v, ctx) {
      expect(await rows(v, "select count(*) as n from events")).toEqual([{ n: 0 }]);
      expect(await rows(v, "select text from captures where text like 'undo%'")).toEqual([{ text: "undo the last one" }]);
      // A redelivered request (same key) is success, says so, and changes nothing.
      const undo = shBlocks.find((b) => b.section === "10" && b.body.startsWith("exo undo"))!;
      expect(undo.body).toContain("--dedupe tg:42:1007");
      const before = await rows(v, "select count(*) as n from captures");
      const log = v.git(["log", "--oneline"]);
      const again = await runScript(ctx, undo);
      expect(again.trim()).toMatch(/^Already done: this request was applied earlier \(capture \w{26}\)\.$/);
      expect(await rows(v, "select count(*) as n from captures")).toEqual(before);
      expect(await rows(v, "select count(*) as n from events")).toEqual([{ n: 0 }]);
      expect(v.git(["log", "--oneline"])).toBe(log);
    },
  },
  "11": {
    async setup(v) {
      await logged(v, { text: "weighed 82.4 kg this morning", events: [{ metric: "body.weight", value: 82.4, unit: "kg", at: "2026-11-23" }] });
    },
    async verify(v, ctx) {
      expect(await rows(v, "select value from events where metric = 'body.weight'")).toEqual([{ value: 81.9 }]);
      const fix = shBlocks.find((b) => b.section === "11" && b.body.startsWith("exo fix"))!;
      expect(fix.body).toContain("--dedupe tg:42:1008");
      expect(await runScript(ctx, fix)).toContain("Already done:");
      expect(await rows(v, "select value from events where metric = 'body.weight'")).toEqual([{ value: 81.9 }]);
    },
  },
  "12": {
    async setup(v) {
      await logged(v, boxing(90, "2026-11-23"));
    },
    async verify(v) {
      const s = await v.exo(["--json", "status"]);
      const goals = (s.json as { goals: { metric: string; current: number; target: number; remaining: number }[] }).goals;
      expect(goals.find((g) => g.metric === "sport.boxing")).toMatchObject({ current: 90, target: 210, remaining: 120 });
    },
  },
  "Dashboard panels": {
    // The skill's commands run `exo panel` on a Sport dashboard by title and by number, and the
    // default-panel filler in dry-run mode. The dashboard holds the skill's own example panel (read
    // from the skill, so an edit there is tested), with the properties it binds.
    async setup(v) {
      await logged(v, boxing(60, "2026-11-16"));
      await logged(v, boxing(90, "2026-11-23"));
      const example = /^````\n```exo\n([\s\S]*?)\n```\n````$/m.exec(SKILL.slice(SKILL.indexOf("## Dashboard panels")))?.[1];
      expect(example, "the example panel in ## Dashboard panels").toBeDefined();
      const fence = (body: string) => `\`\`\`exo\n${body}\n\`\`\`\n`;
      v.write(
        "Metrics/dashboards/Sport.md",
        [
          "---",
          'title: "Sport"',
          "type: knowledge",
          "ai_page: true",
          "metric: sport.boxing",
          "goal_week: 210",
          "---",
          "",
          "# Sport",
          "",
          fence(example!),
          fence("type: values\ntitle: Boxing this week\ngoal: goal_week\nunit: min\nsql: |\n  select coalesce(sum(value), 0) as minutes\n  from events\n  where metric = :metric and week = strftime('%G-W%V', :today)"),
          fence("type: heatmap\ntitle: Boxing days\nrange: 1y\nsql: |\n  select date, sum(value) as minutes\n  from events\n  where metric = :metric and date between :from and :to\n  group by date order by date"),
        ].join("\n"),
      );
      v.git(["add", "-A"]);
      v.git(["commit", "-q", "-m", "dashboard"]);
    },
    async verify(v) {
      const byTitle = await v.exo(["--json", "panel", "Metrics/dashboards/Sport.md#Boxing per week"]);
      expect(byTitle.code, byTitle.stderr).toBe(0);
      const p = byTitle.json as { status: string; rows: Record<string, unknown>[]; params: Record<string, unknown> };
      expect(p.status).toBe("ok");
      expect(p.rows).toEqual([{ week: "2026-W47", minutes: 60 }, { week: "2026-W48", minutes: 90 }]);
      expect(p.params).toMatchObject({ goal: 210, from: "2026-09-07", to: "2026-11-23" }); // goal_week read from the note
      const third = await v.exo(["--json", "panel", "Metrics/dashboards/Sport.md#3"]);
      expect((third.json as { status: string; chart: { kind: string } }).status).toBe("ok");
      expect((third.json as { chart: { kind: string } }).chart.kind).toBe("heatmap");
      // --dry-run wrote nothing.
      expect(v.git(["status", "--porcelain"]).trim()).toBe("");
    },
  },
  queries: {
    async setup(v) {
      await logged(v, boxing(60, "2026-11-23"));
      await logged(v, boxing(90, "2026-11-16"));
      await logged(v, { text: "press 10x40", events: [{ metric: "gym.set", attrs: { exercise: "dumbbell bench press", reps: 10, kg: 40 } }] });
      await logged(v, { text: "weight", events: [{ metric: "body.weight", value: 82.4, unit: "kg" }] });
      await logged(v, { text: "soup", events: [{ metric: "food.meal", value: 350, unit: "kcal", attrs: { description: "soup" } }] });
    },
    async verify() {},
  },
};

// ---------------------------------------------------------------------------------------------
// The tests

describe("skills/metrics/SKILL.md", () => {
  test("the skill has the examples the task list requires, and few non-runnable ones", () => {
    expect(sections).toContain("queries");
    expect(sections.filter((s) => /^\d+$/.test(s)).length).toBeGreaterThanOrEqual(8);
    expect(skipped.map((b) => `SKILL.md:${b.line} ${b.skip}`)).toEqual([]);
  });

  test("every section with commands has a scenario, and every scenario is still in the skill", () => {
    expect([...sections].sort()).toEqual(Object.keys(SCENARIOS).sort());
  });

  test("every `exo log` batch in the skill is valid JSON", () => {
    const batches = [...SKILL.matchAll(/exo log[^\n]*<<'EOF'\n([\s\S]*?)\nEOF\n/g)];
    expect(batches.length).toBeGreaterThanOrEqual(8);
    for (const m of batches) expect(() => JSON.parse(m[1]!), `batch at offset ${m.index}`).not.toThrow();
  });

  for (const section of Object.keys(SCENARIOS)) {
    const title = SKILL.split("\n").find((l) => (section === "queries" ? l === "## Ready queries" : l.startsWith(`### ${section}. `))) ?? section;
    test(`${title.replace(/^#+ /, "")}`, async () => {
      const scenario = SCENARIOS[section]!;
      const v = baseVault();
      await scenario.setup(v);
      const ctx: Ctx = { v, ran: 0 };
      await runSection(ctx, section);
      expect(ctx.ran).toBeGreaterThan(0);
      await scenario.verify(v, ctx);
    });
  }

  test("the ready queries return rows from the data they ask about", async () => {
    const v = baseVault();
    await SCENARIOS.queries!.setup(v);
    const ctx: Ctx = { v, ran: 0 };
    const queries = shBlocks.filter((b) => b.section === "queries").flatMap((b) => b.body.split("\n").filter((l) => /^exo query /.test(l.split(PREFIX).join("exo"))));
    expect(queries.length).toBe(5);
    for (const q of queries) {
      const out = await runScript(ctx, { section: "queries", lang: "sh", body: q, line: 0, skip: null });
      expect(out, q).toContain("| --- |");
      expect(out, q).not.toContain("(no rows)");
    }
    const week = await runScript(ctx, { section: "queries", lang: "sh", body: queries[0]!, line: 0, skip: null });
    expect(week).toContain("| 2026-W48 | 60 |");
    expect(week).toContain("| 2026-W47 | 90 |");
  });
});
