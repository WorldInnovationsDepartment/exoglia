import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { builtinModules } from "node:module";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanupTemps, tempDir } from "./helpers/repo.ts";
import { makeVault as makeTestVault } from "./helpers/vault.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const SCRIPT = join(ROOT, "scripts", "release.ts");
const SKILL = join(ROOT, "skills", "metrics");
const VERSION = (JSON.parse(readFileSync(join(ROOT, "packages", "cli", "package.json"), "utf8")) as { version: string }).version;

afterAll(cleanupTemps);

function release(args: string[], env: Record<string, string> = {}) {
  const r = Bun.spawnSync(["bun", SCRIPT, ...args], { cwd: ROOT, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

function makeVault(): { vault: string } {
  const root = tempDir("exo-rel-");
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Metrics"), { recursive: true });
  return { vault };
}

function files(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...files(dir, r));
    else out.push(r);
  }
  return out.sort();
}

/** Every file under `dir` with its size and mtime, to prove nothing changed. */
function snapshot(dir: string): string {
  return files(dir).map((f) => `${f}:${statSync(join(dir, f)).size}:${statSync(join(dir, f)).mtimeMs}`).join("\n");
}

function sameAsSource(dest: string): void {
  expect(files(dest)).toEqual(files(SKILL));
  for (const f of files(SKILL)) {
    expect(Buffer.compare(readFileSync(join(dest, f)), readFileSync(join(SKILL, f)))).toBe(0);
  }
}

const placed = makeVault();
let first: ReturnType<typeof release>;
let isolated: string;

beforeAll(() => {
  first = release(["--vault", placed.vault]);
  isolated = tempDir("exo-iso-");
  copyFileSync(join(placed.vault, "Metrics", "tools", "exo.js"), join(isolated, "exo.js"));
}, 60_000);

/** Runs the released file from a directory without node_modules anywhere above it. */
function runIsolated(args: string[], env: Record<string, string> = {}) {
  const r = Bun.spawnSync(["bun", join(isolated, "exo.js"), ...args], {
    cwd: placed.vault,
    env: { PATH: process.env.PATH ?? "", HOME: isolated, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

describe("release into a temp vault", () => {
  test("exits 0 and writes the bundle and two identical skill copies", () => {
    expect(first.code).toBe(0);
    expect(first.out).toContain(`exo ${VERSION}`);
    expect(first.out).toMatch(/sqlite: 3\.\d+/);
    expect(existsSync(join(placed.vault, "Metrics", "tools", "exo.js"))).toBe(true);
    expect((statSync(join(placed.vault, "Metrics", "tools", "exo.js")).mode & 0o777).toString(8)).toBe("644");
    sameAsSource(join(placed.vault, ".claude", "skills", "metrics"));
    sameAsSource(join(placed.vault, ".agents", "skills", "metrics"));
    expect(files(join(placed.vault, "Metrics", "tools"))).toEqual(["exo.js"]);
  });

  test("every skill folder of skills/ is copied, identical, to both places", () => {
    const skills = readdirSync(join(ROOT, "skills"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
    expect(skills).toEqual(expect.arrayContaining(["d", "metrics", "plan", "plan-month", "plan-quarter", "plan-week", "plan-year", "w"]));
    for (const skill of skills) {
      const src = join(ROOT, "skills", skill);
      for (const base of [".claude", ".agents"]) {
        const dest = join(placed.vault, base, "skills", skill);
        expect(files(dest)).toEqual(files(src));
        for (const f of files(src)) expect(Buffer.compare(readFileSync(join(dest, f)), readFileSync(join(src, f)))).toBe(0);
      }
    }
  });

  test("the released file is a single file with a shebang and no unresolved imports", () => {
    const text = readFileSync(join(placed.vault, "Metrics", "tools", "exo.js"), "utf8");
    expect(text.startsWith("#!/usr/bin/env bun\n")).toBe(true);
    expect(text).not.toMatch(/from\s+["']sql\.js["']/);
    expect(text).not.toMatch(/from\s+["']@exoglia/);
    const builtins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
    const specs = [...text.matchAll(/(?:^|\s)(?:import|export)\s[^;]*?\sfrom\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/gm)]
      .map((m) => m[1] ?? m[2]!);
    const bad = specs.filter((s) => !builtins.has(s) && !s.startsWith("bun:"));
    expect(bad).toEqual([]);
  });

  test("runs from an isolated directory: --version", () => {
    const r = runIsolated(["--version"]);
    expect(r.err).toBe("");
    expect(r.out).toBe(`exo ${VERSION}\n`);
    expect(r.code).toBe(0);
  });

  test("the inlined wasm works: self-test passes", () => {
    const r = runIsolated([], { EXO_SELFTEST: "1" });
    expect(r.code).toBe(0);
    const m = /^selftest ok (\d+)\.(\d+)\.(\d+)$/.exec(r.out.trim());
    expect(m).not.toBeNull();
    expect(Number(m![1]) * 1000 + Number(m![2])).toBeGreaterThanOrEqual(3046);
  });

  test("command dispatch works in the bundle", () => {
    // The bundle reaches the dispatcher; dynamic command imports are covered by the build.
    const r = runIsolated(["nosuchcommand"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("unknown command");
  });
});

describe("options", () => {
  test("running twice is idempotent and removes stale skill files", () => {
    const v = makeVault();
    expect(release(["--vault", v.vault]).code).toBe(0);
    const dests = [
      join(v.vault, ".claude", "skills", "metrics"),
      join(v.vault, ".agents", "skills", "metrics"),
    ];
    for (const d of dests) {
      writeFileSync(join(d, "stale.md"), "old");
      mkdirSync(join(d, "old-dir"));
      writeFileSync(join(d, "old-dir", "x.md"), "old");
      writeFileSync(join(d, "SKILL.md"), "tampered");
    }
    expect(release(["--vault", v.vault]).code).toBe(0);
    for (const d of dests) sameAsSource(d);
    const bundle1 = readFileSync(join(v.vault, "Metrics", "tools", "exo.js"));
    expect(release(["--vault", v.vault]).code).toBe(0);
    expect(Buffer.compare(bundle1, readFileSync(join(v.vault, "Metrics", "tools", "exo.js")))).toBe(0);
    for (const d of dests) sameAsSource(d);
  }, 60_000);

  test("--dry-run writes nothing outside dist/", () => {
    const v = makeVault();
    const before = [snapshot(v.vault)];
    const r = release(["--dry-run", "--vault", v.vault]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("would write");
    expect([snapshot(v.vault)]).toEqual(before);
    expect(existsSync(join(v.vault, "Metrics", "tools"))).toBe(false);
  });

  test("--no-vault writes nothing outside dist/", () => {
    const v = makeVault();
    const before = [snapshot(v.vault)];
    const r = release(["--no-vault", "--vault", v.vault]);
    expect(r.code).toBe(0);
    expect([snapshot(v.vault)]).toEqual(before);
  });

  test("--no-skill copies only the bundle", () => {
    const v = makeVault();
    expect(release(["--no-skill", "--vault", v.vault]).code).toBe(0);
    expect(existsSync(join(v.vault, "Metrics", "tools", "exo.js"))).toBe(true);
    expect(existsSync(join(v.vault, ".claude"))).toBe(false);
  });

  test("EXO_VAULT selects the vault", () => {
    const v = makeVault();
    const r = release([], { EXO_VAULT: v.vault });
    expect(r.code).toBe(0);
    expect(existsSync(join(v.vault, "Metrics", "tools", "exo.js"))).toBe(true);
  });

  test("a missing vault or one without Metrics/ fails before building", () => {
    const root = tempDir("exo-rel-");
    const noMetrics = join(root, "plain");
    mkdirSync(noMetrics);
    const marker = join(ROOT, "dist", "exo.js");
    const stamp = existsSync(marker) ? statSync(marker).mtimeMs : 0;
    for (const vault of [join(root, "missing"), noMetrics]) {
      const r = release(["--vault", vault]);
      expect(r.code).not.toBe(0);
      expect(r.err).toContain("vault");
    }
    expect(existsSync(marker) ? statSync(marker).mtimeMs : 0).toBe(stamp);
  });

  test("--brain is no longer an option: Hive takes the skill as a submodule", () => {
    const v = makeVault();
    const r = release(["--vault", v.vault, "--brain", tempDir("exo-brain-")]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("unknown option");
  });

  test("an unknown option fails; --help prints usage", () => {
    const bad = release(["--frobnicate"]);
    expect(bad.code).not.toBe(0);
    expect(bad.err).toContain("unknown option");
    const help = release(["--help"]);
    expect(help.code).toBe(0);
    expect(help.out).toContain("Usage: bun run release");
  });
});

describe("exo query supervision in the released bundle", () => {
  test("the single file re-runs itself as the worker and enforces the limits", async () => {
    const built = release(["--no-vault"]);
    expect(built.code).toBe(0);
    const bundle = join(ROOT, "dist", "exo.js");
    expect(existsSync(bundle)).toBe(true);
    const v = makeTestVault();
    const run = async (args: string[], env: Record<string, string> = {}) => {
      const p = Bun.spawn(["bun", bundle, "--vault", v.root, ...args], {
        env: { ...process.env, ...env },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      return { stdout, stderr, code };
    };
    const ok = await run(["query", "select 1 as one"]);
    expect(ok).toEqual({ stdout: "| one |\n| --- |\n| 1 |\n", stderr: "", code: 0 });

    const token = `BUNDLE_RUNAWAY_${process.pid}`;
    const t0 = Date.now();
    const r = await run([
      "query",
      `WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT '${token}', count(*) FROM c`,
      "--timeout",
      "1",
    ]);
    expect(r.code).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe("exo: query exceeded the time limit of 1 s and was stopped\n");
    expect(Date.now() - t0).toBeLessThan(8000);
    const ps = Bun.spawnSync(["ps", "-axo", "pid=,command="], { stdout: "pipe" }).stdout.toString();
    expect(ps.split("\n").filter((l) => l.includes(token))).toEqual([]);

    const big = await run(["--json", "query", "select printf('%.*c',20000000,'x')"]);
    expect(big.code).toBe(1);
    expect(JSON.parse(big.stdout)).toEqual({
      status: "error",
      code: "query-output-limit",
      message: "query output exceeded 10000000 bytes and was stopped",
    });
  }, 90_000);

  test("SIGKILL of the parent: the bundle's runaway worker and its watchdog helper are gone within seconds", async () => {
    expect(release(["--no-vault"]).code).toBe(0);
    const bundle = join(ROOT, "dist", "exo.js");
    const v = makeTestVault();
    const token = `BUNDLE_ORPHAN_${process.pid}`;
    const sql = `WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT '${token}', count(*) FROM c`;
    const ps = (needle: string) =>
      Bun.spawnSync(["ps", "-axo", "pid=,ppid=,command="], { stdout: "pipe" })
        .stdout.toString()
        .split("\n")
        .filter((l) => l.includes(needle))
        .map((l) => /^\s*(\d+)\s+(\d+)\s+/.exec(l))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]) }));
    const helpers = () => {
      const out = Bun.spawnSync(["ps", "-axo", "pid=,command="], { stdout: "pipe" }).stdout.toString();
      return out.split("\n").filter((l) => l.includes("exo-query-watchdog") && l.includes(v.root));
    };
    const until = async (cond: () => boolean, ms: number) => {
      for (const t0 = Date.now(); Date.now() - t0 < ms; ) {
        if (cond()) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return cond();
    };
    const parent = Bun.spawn(["bun", bundle, "--vault", v.root, "query", sql, "--timeout", "120"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    try {
      expect(await until(() => ps(token).some((p) => p.ppid === parent.pid) && helpers().length === 1, 20_000)).toBe(true);
      parent.kill("SIGKILL");
      await parent.exited;
      expect(await until(() => ps(token).length === 0, 6000)).toBe(true);
      expect(await until(() => helpers().length === 0, 6000)).toBe(true);
    } finally {
      parent.kill("SIGKILL");
      for (const p of ps(token)) process.kill(p.pid, "SIGKILL");
    }
  }, 60_000);
});
