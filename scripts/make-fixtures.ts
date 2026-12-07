#!/usr/bin/env bun
// Builds the sample vault used by the docs' examples, or a writable copy of it.
//
//   bun run scripts/make-fixtures.ts                regenerate fixtures/vault/Metrics/{events,registry}
//   bun run scripts/make-fixtures.ts --demo <dir>   copy fixtures/vault into a fresh git repository at <dir>
//   bun run scripts/make-fixtures.ts --demo-plan <dir>
//                                                    copy fixtures/vault-plan likewise, as a note editor
//
// Regeneration builds a throwaway git vault in the system temp directory, writes the six metric
// notes into it, drives the real CLI (`exo log`, `fix`, `undo`) with a fixed EXO_NOW per
// step and EXO_NO_SYNC=1, switching `exo.writer` between `mac` and `relay`, and copies the
// resulting Metrics/ tree into fixtures/vault/. Every line in the fixtures was therefore written by
// the tool. Ids differ between runs; nothing in the docs shows them.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { REAL_NOTES } from "../packages/core/test/helpers/metric-notes.ts";

export const ROOT = resolve(import.meta.dir, "..");
export const MAIN_TS = join(ROOT, "packages", "cli", "src", "main.ts");
export const FIXTURE_VAULT = join(ROOT, "fixtures", "vault");

/** Writer id and zone of a vault made by `--demo`. */
export const DEMO_WRITER = "demo";
export const DEMO_TZ = "Europe/Kyiv";

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

/** An environment in which git ignores the user's own configuration (signing, hooks, templates). */
export function isolatedGitEnv(dir: string): Record<string, string> {
  const cfg = join(dir, ".gitconfig-isolated");
  if (!existsSync(cfg)) writeFileSync(cfg, "[init]\n\tdefaultBranch = main\n");
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !/^(GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|EXO_[A-Z_]+)$/.test(k)) env[k] = v;
  }
  env.GIT_CONFIG_GLOBAL = cfg;
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_TERMINAL_PROMPT = "0";
  return env;
}

function git(cwd: string, env: Record<string, string>, ...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, env });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr.toString()}`);
  return r.stdout.toString();
}

/**
 * Copies fixtures/vault into a fresh git repository at `dir` (which must not exist or be empty),
 * sets the writer id `demo` and the zone Europe/Kyiv, and commits the files. Returns `dir`.
 * Used by `--demo` and by packages/cli/test/readme.test.ts.
 */
/** The sample plan vault (docs/plan.md "Plan"), copied by `--demo-plan`. */
export const PLAN_FIXTURE_VAULT = join(ROOT, "fixtures", "vault-plan");

/**
 * Copies a fixture vault into a fresh git repository at `dir`. `plan: true` copies the sample plan
 * vault instead of the metrics one and marks the clone as a note editor.
 */
export function createDemo(dir: string, opts: { plan?: boolean } = {}): string {
  const target = resolve(dir);
  if (existsSync(target) && readdirSync(target).length > 0) throw new Error(`${target} exists and is not empty`);
  mkdirSync(target, { recursive: true });
  const env = isolatedGitEnv(mkdtempSync(join(tmpdir(), "exo-demo-cfg-")));
  cpSync(opts.plan ? PLAN_FIXTURE_VAULT : FIXTURE_VAULT, target, { recursive: true });
  git(target, env, "init", "-q", "-b", "main");
  git(target, env, "config", "--local", "user.name", "exo demo");
  git(target, env, "config", "--local", "user.email", "demo@example.invalid");
  git(target, env, "config", "--local", "commit.gpgsign", "false");
  git(target, env, "config", "--local", "exo.writer", DEMO_WRITER);
  git(target, env, "config", "--local", "exo.tz", DEMO_TZ);
  if (opts.plan) git(target, env, "config", "--local", "exo.editNotes", "true");
  git(target, env, "add", "-A");
  git(target, env, "commit", "-q", "-m", opts.plan ? "fixtures: sample plan vault" : "fixtures: sample metrics vault");
  return target;
}

// ---------------------------------------------------------------------------------------------
// Regeneration

type Json = Record<string, any>;

class Builder {
  readonly dir: string;
  private readonly env: Record<string, string>;

  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), "exo-fixtures-"));
    this.env = isolatedGitEnv(this.dir);
    const vault = join(this.dir, "vault");
    mkdirSync(join(vault, "Metrics"), { recursive: true });
    for (const [path, text] of Object.entries(REAL_NOTES)) writeFileSync(join(vault, path), text);
    git(vault, this.env, "init", "-q", "-b", "main");
    git(vault, this.env, "config", "--local", "user.name", "fixtures");
    git(vault, this.env, "config", "--local", "user.email", "fixtures@example.invalid");
    git(vault, this.env, "config", "--local", "commit.gpgsign", "false");
    git(vault, this.env, "config", "--local", "exo.tz", "Europe/Kyiv");
    git(vault, this.env, "add", "-A");
    git(vault, this.env, "commit", "-q", "-m", "metric notes");
  }

  get vault(): string {
    return join(this.dir, "vault");
  }

  writer(id: string): void {
    git(this.vault, this.env, "config", "--local", "exo.writer", id);
  }

  /** Runs the CLI from source. `now` is EXO_NOW; `stdin` is the batch for `exo log`. */
  exo(now: string, args: string[], stdin?: unknown): Run {
    const r = Bun.spawnSync(["bun", MAIN_TS, "--vault", this.vault, "--json", ...args], {
      cwd: this.vault,
      env: { ...this.env, EXO_NOW: now, EXO_NO_SYNC: "1" },
      stdin: stdin === undefined ? "ignore" : Buffer.from(JSON.stringify(stdin)),
    });
    return { code: r.exitCode ?? -1, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
  }

  /** Runs a step that must succeed and returns its JSON output. */
  ok(now: string, args: string[], stdin?: unknown): Json {
    const r = this.exo(now, args, stdin);
    if (r.code !== 0) throw new Error(`exo ${args.join(" ")} at ${now} exited ${r.code}:\n${r.stdout}${r.stderr}`);
    return JSON.parse(r.stdout) as Json;
  }

  /** `exo log`, which must give `status`. A pending result is confirmed `confirmAfterMin` later. */
  log(writer: string, now: string, batch: unknown, status: "logged" | "pending", confirmAfterMin = 5): Json {
    this.writer(writer);
    const first = this.ok(now, ["log"], batch);
    if (first.status !== status) throw new Error(`expected ${status}, got ${JSON.stringify(first)} for ${JSON.stringify(batch)}`);
    if (status === "logged") return first;
    const later = new Date(Date.parse(now) + confirmAfterMin * 60_000).toISOString();
    const done = this.ok(later, ["confirm", first.proposal]);
    if (done.status !== "logged") throw new Error(`confirm did not log: ${JSON.stringify(done)}`);
    return done;
  }
}

const KYIV = "Europe/Kyiv";

function build(): string {
  const b = new Builder();
  const tz = KYIV;

  // Week 2026-W44 (Oct 26 - Nov 1)
  b.log("mac", "2026-10-27T17:30:00.000Z", { text: "boxing 60 min", tz, events: [{ name: "boxing", value: 60, unit: "min", at: "2026-10-27T19:00" }] }, "logged");
  b.log("mac", "2026-10-29T19:00:00.000Z", { text: "basketball 1.5 h", tz, events: [{ name: "basketball", value: 1.5, unit: "h" }] }, "logged");
  b.log("mac", "2026-10-30T07:10:00.000Z", { text: "weight 83.1", tz, events: [{ name: "weight", value: 83.1 }] }, "logged");

  // Week 2026-W45 (Nov 2-8)
  b.log("mac", "2026-11-02T18:00:00.000Z", { text: "boxing 90 min", tz, events: [{ metric: "sport.boxing", value: 90, unit: "min" }] }, "logged");
  b.log(
    "relay",
    "2026-11-03T20:15:00.000Z",
    {
      text: "read 25 min Thinking in Systems",
      dedupe: "tg:42:1001",
      tz,
      events: [{ metric: "habit.read", value: 25, unit: "min", attrs: { book: "Thinking in Systems" }, create: true, suggest: { tags: ["nonfiction"] } }],
    },
    "logged",
  );
  // Gym session A: three new exercises, one of them bodyweight, created by the batch's own hints.
  b.log(
    "mac",
    "2026-11-04T17:00:00.000Z",
    {
      text: "dumbbell bench press 16x56, 8x68; cable pull vertical 10x45, 10x45, 8x50; pull-ups 8, 6, 5",
      tz,
      events: [
        { metric: "gym.set", attrs: { exercise: "dumbbell bench press", reps: 16, kg: 56 }, create: true, suggest: { tags: ["chest", "push"] } },
        { metric: "gym.set", attrs: { exercise: "dumbbell bench press", reps: 8, kg: 68 } },
        { metric: "gym.set", attrs: { exercise: "cable pull vertical", reps: 10, kg: 45 }, create: true, suggest: { tags: ["back", "pull"] } },
        { metric: "gym.set", attrs: { exercise: "cable pull vertical", reps: 10, kg: 45 } },
        { metric: "gym.set", attrs: { exercise: "cable pull vertical", reps: 8, kg: 50 } },
        { metric: "gym.set", attrs: { exercise: "pull-up", reps: 8 }, create: true, suggest: { tags: ["back", "pull"] } },
        { metric: "gym.set", attrs: { exercise: "pull-up", reps: 6 } },
        { metric: "gym.set", attrs: { exercise: "pull-up", reps: 5 } },
      ],
    },
    "logged",
  );
  b.log(
    "mac",
    "2026-11-05T11:30:00.000Z",
    {
      text: "lunch: soup 350 kcal; protein bar 220 kcal, 20 g protein",
      tz,
      events: [
        { name: "food", value: 350, unit: "kcal", attrs: { item: "soup", meal: "lunch" }, create: true, suggest: { tags: ["soup"] } },
        { metric: "food.meal", value: 220, unit: "kcal", attrs: { item: "protein bar", meal: "snack", protein_g: 20 }, create: true, suggest: { tags: ["snack"] } },
      ],
    },
    "logged",
  );
  b.log("relay", "2026-11-06T06:50:00.000Z", { text: "weight 82.8", dedupe: "tg:42:1002", tz, events: [{ name: "weight", value: 82.8 }] }, "logged");

  // Week 2026-W46 (Nov 9-15)
  b.log("mac", "2026-11-09T18:00:00.000Z", { text: "boxing 90 min", tz, events: [{ name: "boxing", value: 90, unit: "min" }] }, "logged");
  b.log(
    "mac",
    "2026-11-10T20:00:00.000Z",
    { text: "read 30 min Thinking in Systems", tz, events: [{ name: "reading", value: 30, unit: "min", attrs: { book: "thinking in systems" } }] },
    "logged",
  );
  b.log("mac", "2026-11-11T18:30:00.000Z", { text: "boxing 75 min", tz, events: [{ name: "boxing", value: 75, unit: "min" }] }, "logged");
  b.log("mac", "2026-11-12T19:00:00.000Z", { text: "basketball 60 min", tz, events: [{ name: "basketball", value: 60, unit: "min" }] }, "logged");
  b.log("relay", "2026-11-13T07:00:00.000Z", { text: "weight 82.5", dedupe: "tg:42:1003", tz, events: [{ name: "weight", value: 82.5 }] }, "logged");

  // Week 2026-W47 (Nov 16-22)
  b.log("mac", "2026-11-16T18:00:00.000Z", { text: "boxing 2 h", tz, events: [{ name: "boxing", value: 2, unit: "h" }] }, "logged");
  // Gym session B: the Ukrainian name of an exercise is learned as an alias by the batch's hint.
  const sessionB = b.log(
    "relay",
    "2026-11-18T17:30:00.000Z",
    {
      text: "dumbbell press 12x60, 12x60, 10x60; pull-ups 8, 7, 6",
      dedupe: "tg:42:1004",
      tz,
      events: [
        { metric: "gym.set", attrs: { exercise: "dumbbell press", reps: 12, kg: 60 }, same_as: "dumbbell bench press" },
        { metric: "gym.set", attrs: { exercise: "dumbbell press", reps: 12, kg: 60 }, same_as: "dumbbell bench press" },
        { metric: "gym.set", attrs: { exercise: "dumbbell press", reps: 10, kg: 60 }, same_as: "dumbbell bench press" },
        { metric: "gym.set", attrs: { exercise: "pull-up", reps: 8 } },
        { metric: "gym.set", attrs: { exercise: "pull-up", reps: 7 } },
        { metric: "gym.set", attrs: { exercise: "pull-up", reps: 6 } },
      ],
    },
    "logged",
  );
  b.log("mac", "2026-11-19T18:00:00.000Z", { text: "boxing 60 min", tz, events: [{ name: "boxing", value: 60, unit: "min" }] }, "logged");
  // One corrected set: the last bench set was 10 x 62.5 kg, not 10 x 60 kg.
  b.writer("mac");
  b.ok("2026-11-19T18:10:00.000Z", ["fix", sessionB.events[2].id, "kg=62.5", "--text", "the last press set was 62.5"]);
  b.log(
    "relay",
    "2026-11-19T20:00:00.000Z",
    { text: "read 20 min", dedupe: "tg:42:1005", tz, events: [{ name: "reading", value: 20, unit: "min", attrs: { book: "Thinking in Systems" } }] },
    "logged",
  );
  b.log("relay", "2026-11-20T07:05:00.000Z", { text: "weight 82.2", dedupe: "tg:42:1006", tz, events: [{ name: "weight", value: 82.2 }] }, "logged");
  b.log("mac", "2026-11-20T19:30:00.000Z", { text: "basketball 45 min", tz, events: [{ name: "basketball", value: 45, unit: "min" }] }, "logged");
  // One capture that was wrong and is undone.
  const wrong = b.log(
    "relay",
    "2026-11-21T10:00:00.000Z",
    { text: "basketball 60 min", dedupe: "tg:42:1007", tz, events: [{ name: "basketball", value: 60, unit: "min" }] },
    "logged",
  );
  b.ok("2026-11-21T10:02:00.000Z", ["undo", wrong.capture, "--text", "that was not today, undo it"]);

  // Week 2026-W48 (Nov 23-29, the week of the examples)
  b.log("relay", "2026-11-23T05:45:00.000Z", { text: "weight 82", dedupe: "tg:42:1008", tz, events: [{ name: "weight", value: 82 }] }, "logged");
  b.log("mac", "2026-11-23T08:30:00.000Z", { text: "boxing 90 min", tz, events: [{ name: "boxing", value: 90, unit: "min" }] }, "logged");

  return b.vault;
}

function regenerate(): void {
  const vault = build();
  for (const sub of ["events", "registry"]) rmSync(join(FIXTURE_VAULT, "Metrics", sub), { recursive: true, force: true });
  mkdirSync(join(FIXTURE_VAULT, "Metrics"), { recursive: true });
  for (const [path, text] of Object.entries(REAL_NOTES)) writeFileSync(join(FIXTURE_VAULT, path), text);
  for (const sub of ["events", "registry"]) cpSync(join(vault, "Metrics", sub), join(FIXTURE_VAULT, "Metrics", sub), { recursive: true });
  // The notes the tool left in the throwaway vault must still be the six originals.
  for (const [path, text] of Object.entries(REAL_NOTES)) {
    if (readFileSync(join(vault, path), "utf8") !== text) throw new Error(`${path} changed during the build`);
  }
  const extra = readdirSync(join(vault, "Metrics")).filter((n) => n.endsWith(".md") && !(`Metrics/${n}` in REAL_NOTES));
  if (extra.length > 0) throw new Error(`the build created unexpected notes: ${extra.join(", ")}`);
  rmSync(join(vault, ".."), { recursive: true, force: true });
  console.log(`Wrote ${FIXTURE_VAULT}/Metrics/{events,registry}`);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === "--demo" || args[0] === "--demo-plan") {
    const dir = args[1];
    if (!dir || args.length !== 2) {
      console.error("usage: bun run scripts/make-fixtures.ts [--demo <dir> | --demo-plan <dir>]");
      process.exit(1);
    }
    let target: string;
    try {
      target = createDemo(dir, { plan: args[0] === "--demo-plan" });
    } catch (e) {
      console.error(`make-fixtures: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    }
    console.log(`Demo vault ready at ${target} (writer id "${DEMO_WRITER}", zone ${DEMO_TZ}).`);
    console.log(`Try: bun ${MAIN_TS} --vault ${target} status`);
  } else if (args.length === 0) {
    regenerate();
  } else {
    console.error("usage: bun run scripts/make-fixtures.ts [--demo <dir>]");
    process.exit(1);
  }
}
