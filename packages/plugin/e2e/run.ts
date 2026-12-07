#!/usr/bin/env node
// `bun run e2e`: the plugin's journeys in the real Obsidian app (OpenSpec change add-plugin-e2e).
//
//   bun run e2e                      build, then every journey
//   bun run e2e -- --only views      some journeys, by name (comma-separated)
//   EXO_E2E_SELFTEST=1 bun run e2e   adds a journey that must fail (checks the error watch)
//   EXO_E2E_DISPLAY=primary          keep the window on the main display (default: a second display
//                                    when one is connected and 1280x800 fits on it)
//
// Runs on Node (`node --experimental-strip-types`): under Bun the CDP connection never opens.
// Each run: builds the plugin with Bun, copies dist/exo-test-vault to dist/e2e-run/vault, gives
// Obsidian its own settings in dist/e2e-run/profile, pins "today", runs the journeys in one window,
// and writes dist/e2e-report/. It never writes outside dist/; the user's Obsidian folder is read
// only, for the app package to copy. Exits 0 only when every journey passes.

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { JOURNEYS, SELFTEST, closeMaps, type Ctx, type Journey } from "./journeys.ts";
import { PLUGIN_ID, seedScrollbars, startObsidian, type Obsidian } from "./obsidian.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const TEST_VAULT = join(ROOT, "dist", "exo-test-vault");
const RUN_DIR = join(ROOT, "dist", "e2e-run");
const REPORT_DIR = join(ROOT, "dist", "e2e-report");
/** Tuesday of 2026-W48, the sample plan's current week; the same instant as the headless tests. */
const NOW = "2026-11-24T10:00:00.000Z";
const TZ = "Europe/Kyiv";
const JOURNEY_MS = 60_000;

type Msg = { level: string; text: string; plugin: boolean };
type Result = { name: string; title: string; ok: boolean; ms: number; step: string; error: string | null; messages: Msg[]; shots: string[] };

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

function build(): void {
  const r = spawnSync("bun", ["run", join(ROOT, "packages", "plugin", "build.ts")], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`the plugin build failed:\n${r.stdout}\n${r.stderr}`);
}

/** A fresh copy of the test vault: a git work tree (the exo CLI needs one) with classic scrollbars. */
function freshVault(vault: string): void {
  if (!existsSync(join(TEST_VAULT, ".obsidian", "plugins", PLUGIN_ID, "main.js"))) throw new Error(`no test vault at ${TEST_VAULT}`);
  cpSync(TEST_VAULT, vault, { recursive: true });
  const g = spawnSync("git", ["init", "-q"], { cwd: vault, encoding: "utf8" });
  if (g.status !== 0) throw new Error(`git init failed in ${vault}: ${g.stderr}`);
  spawnSync("git", ["config", "exo.tz", TZ], { cwd: vault });
  seedScrollbars(vault);
}

function exoRunner(vault: string): (args: string[]) => Promise<any> {
  return (args) =>
    new Promise((res, rej) => {
      const p = spawn("bun", [join(ROOT, "packages", "cli", "src", "main.ts"), "--vault", vault, ...args], {
        cwd: ROOT,
        env: { ...process.env, EXO_NOW: NOW, EXO_NO_SYNC: "1" },
      });
      let out = "";
      let err = "";
      p.stdout.on("data", (b: Buffer) => (out += b.toString()));
      p.stderr.on("data", (b: Buffer) => (err += b.toString()));
      p.on("exit", (code) => {
        try {
          const j = JSON.parse(out);
          if (j.status !== "ok") rej(new Error(`exo ${args.join(" ")}: ${out}`));
          else res(j);
        } catch {
          rej(new Error(`exo ${args.join(" ")} exited ${code}: ${out}${err}`));
        }
      });
    });
}

function timeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<T>((_, rej) => (t = setTimeout(() => rej(new Error(`${what} timed out after ${ms / 1000}s`)), ms))) as Promise<T>]).finally(() => clearTimeout(t));
}

function writeReport(results: Result[], o: { ms: number; version: string | null; display: string | null; fatal: string | null; obsidianLog: string }): void {
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const lines = [
    `# e2e: ${passed} passed, ${failed} failed in ${(o.ms / 1000).toFixed(1)}s`,
    "",
    `Obsidian ${o.version ?? "(installed app package)"}, window on the ${o.display ?? "?"}, today pinned to ${NOW} (${TZ}). Vault: dist/e2e-run/vault.`,
    "",
  ];
  if (o.fatal) lines.push(`**The run stopped:** ${o.fatal}`, "");
  for (const r of results) {
    lines.push(`## ${r.ok ? "passed" : "FAILED"}: ${r.name} (${(r.ms / 1000).toFixed(1)}s)`, "", r.title, "");
    if (!r.ok) lines.push(`Step: ${r.step}`, "", "```", r.error ?? "", "```", "");
    for (const s of r.shots) lines.push(`![${s}](${s})`);
    if (r.messages.length) lines.push("", "Console:", "", ...r.messages.map((m) => `- ${m.plugin ? "**plugin** " : ""}${m.level}: ${m.text.replace(/\n/g, " ")}`));
    lines.push("");
  }
  writeFileSync(join(REPORT_DIR, "summary.md"), lines.join("\n"));
  writeFileSync(join(REPORT_DIR, "summary.json"), JSON.stringify({ passed, failed, ms: o.ms, version: o.version, now: NOW, fatal: o.fatal, results }, null, 2));
  writeFileSync(join(REPORT_DIR, "obsidian.log"), o.obsidianLog);
}

async function main(): Promise<number> {
  const t0 = Date.now();
  const only = arg("--only")?.split(",");
  let journeys: Journey[] = [...JOURNEYS, ...(process.env.EXO_E2E_SELFTEST === "1" ? [SELFTEST] : [])];
  if (only) journeys = journeys.filter((j) => only.includes(j.name));
  if (!journeys.length) {
    console.error(`e2e: no journey named ${only?.join(", ")}; journeys: ${JOURNEYS.map((j) => j.name).join(", ")}`);
    return 2;
  }

  rmSync(RUN_DIR, { recursive: true, force: true });
  rmSync(REPORT_DIR, { recursive: true, force: true });
  mkdirSync(REPORT_DIR, { recursive: true });
  const vault = join(RUN_DIR, "vault");
  const profile = join(RUN_DIR, "profile");
  let obsidianLog = "";
  const results: Result[] = [];
  let ob: Obsidian | null = null;
  let fatal: string | null = null;
  const onSignal = (): void => {
    void ob?.stop().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    console.log("e2e: building the plugin");
    build();
    freshVault(vault);
    console.log("e2e: starting Obsidian (a window opens for about 10 seconds)");
    ob = await startObsidian({ vault, profile, onLog: (l) => (obsidianLog += l) });
    console.log(`e2e: Obsidian ${ob.version ?? "(installed package)"} on the ${ob.display}`);
    const page = ob.page;
    await page.evaluate(
      ({ id, now, tz }) => {
        const d = (window as any).app.plugins.plugins[id].debug;
        d.now = () => new Date(now);
        d.tz = tz;
      },
      { id: PLUGIN_ID, now: NOW, tz: TZ },
    );

    let bucket: Msg[] = [];
    page.on("console", (m) => {
      if (m.type() !== "error" && m.type() !== "warning") return;
      const url = m.location().url ?? "";
      bucket.push({ level: m.type(), text: m.text(), plugin: m.type() === "error" && (url.includes(PLUGIN_ID) || m.text().includes(PLUGIN_ID)) });
    });
    page.on("pageerror", (e) => {
      const text = `${e.message}\n${e.stack ?? ""}`;
      bucket.push({ level: "uncaught", text, plugin: text.includes(`plugin:${PLUGIN_ID}`) || text.includes(PLUGIN_ID) });
    });

    for (const [i, j] of journeys.entries()) {
      bucket = [];
      let step = "start";
      const ctx: Ctx = { page, vault, step: (s) => (step = s), exo: exoRunner(vault) };
      const t = Date.now();
      let error: string | null = null;
      try {
        await closeMaps(page);
        await timeout(j.run(ctx), JOURNEY_MS, j.name);
        await page.waitForTimeout(150); // let a late error surface inside its journey
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      const pluginErr = bucket.find((m) => m.plugin);
      if (!error && pluginErr) {
        step = "error watch";
        error = `the plugin logged an error: ${pluginErr.text}`;
      }
      const shot = `${String(i + 1).padStart(2, "0")}-${j.name}${error ? ".failed" : ""}.png`;
      const shots: string[] = [];
      try {
        await page.screenshot({ path: join(REPORT_DIR, shot), timeout: 10_000 });
        shots.push(shot);
      } catch (e) {
        appendFileSync(join(REPORT_DIR, "screenshot-errors.txt"), `${shot}: ${e instanceof Error ? e.message : e}\n`);
      }
      const r: Result = { name: j.name, title: j.title, ok: error === null, ms: Date.now() - t, step, error, messages: bucket, shots };
      results.push(r);
      console.log(`  ${r.ok ? "passed" : "FAILED"}  ${j.name}  ${(r.ms / 1000).toFixed(1)}s${r.ok ? "" : `\n          at step: ${step}\n          ${error}`}`);
    }
  } catch (e) {
    fatal = e instanceof Error ? e.message : String(e);
    console.error(`e2e: ${fatal}`);
  } finally {
    await ob?.stop();
  }

  const ms = Date.now() - t0;
  writeReport(results, { ms, version: ob?.version ?? null, display: ob?.display ?? null, fatal, obsidianLog });
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`e2e: ${passed} passed, ${failed} failed in ${(ms / 1000).toFixed(1)}s${fatal ? " (the run stopped early)" : ""}. Report: dist/e2e-report/summary.md`);
  return fatal || failed ? 1 : 0;
}

process.exitCode = await main();
