import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { COMMANDS, parseGlobalArgs, runMain } from "../src/main.ts";
import { VERSION } from "../src/version.ts";
import { CLI_DIR, cleanupTemps, git, MAIN_TS, tempDir } from "./helpers/repo.ts";

afterAll(cleanupTemps);
// Real git runs and subprocesses: well above bun's 5 s default.
setDefaultTimeout(30_000);

async function capture(argv: string[], opts: { cwd?: string } = {}) {
  let stdout = "";
  let stderr = "";
  const code = await runMain(argv, {
    ...opts,
    stdout: { write: (t) => void (stdout += t) },
    stderr: { write: (t) => void (stderr += t) },
  });
  return { code, stdout, stderr };
}

function repo(): string {
  const d = realpathSync(tempDir("exo-main-"));
  git(d, ["init", "-q"]);
  mkdirSync(join(d, "Metrics"));
  return d;
}

describe("exo binary", () => {
  test("--version prints exo <version> (and matches package.json)", () => {
    const r = Bun.spawnSync(["bun", MAIN_TS, "--version"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString()).toBe(`exo ${VERSION}\n`);
    expect(JSON.parse(readFileSync(join(CLI_DIR, "package.json"), "utf8")).version).toBe(VERSION);
  });

  test("keeps the shebang as its first line", () => {
    expect(readFileSync(MAIN_TS, "utf8").split("\n")[0]).toBe("#!/usr/bin/env bun");
  });

  test("outside a vault a command exits 2 with a not-a-vault error", () => {
    const outside = Bun.spawnSync(["bun", MAIN_TS, "--json", "check"], { cwd: realpathSync(tempDir()) });
    expect(outside.exitCode).toBe(2);
    expect(JSON.parse(outside.stdout.toString())).toMatchObject({ status: "error", error: "environment", code: "not-a-vault" });
  });
});

describe("dispatch", () => {
  test("--help prints usage listing every command, exit 0", async () => {
    const r = await capture(["--help"]);
    expect(r.code).toBe(0);
    for (const c of ["log", "confirm", "undo", "fix", "query", "status", "check", "hooks install", "import wetware", "metrics", "entities", "panel", "panels fill"]) {
      expect(r.stdout).toContain(c);
    }
  });

  test("the usage lists every option the commands accept, e.g. query --timeout and import --map", async () => {
    const r = await capture(["--help"]);
    expect(r.stdout).toContain('query "<sql>" [--limit N] [--timeout <seconds>]');
    expect(r.stdout).toContain('import wetware <export.json> [--dry-run] [--no-sync] [--map "<name>=<metric id>"]...');
  });

  test("every usage error line starts with exactly one \"exo: \"", async () => {
    const d = repo();
    const cases = [
      ["log", "x"],
      ["confirm"],
      ["confirm", "--bogus"],
      ["confirm", "a", "b"],
      ["undo"],
      ["undo", "--bogus"],
      ["undo", "a", "b"],
      ["undo", "--text", ""],
      ["fix"],
      ["fix", "x"],
      ["fix", "x", "a"],
      ["fix", "x", "--bogus"],
      ["fix", "x", "a=1"],
      ["fix", "01KB9999999999999999999999", "unit=h"],
      ["query"],
      ["query", "a", "b"],
      ["status", "x"],
      ["metrics", "x"],
      ["entities", "x"],
      ["check", "x"],
      ["hooks"],
      ["hooks", "x"],
      ["hooks", "install", "x"],
      ["import"],
      ["panel"],
      ["panel", "a", "b"],
      ["panel", "--bogus"],
      ["panel", "Missing.md#1"],
      ["panels"],
      ["panels", "x"],
      ["panels", "fill", "x"],
      ["plan", "bogus"],
      ["plan", "show"],
      ["task"],
      ["task", "add"],
      ["week"],
      ["week", "new", "x"],
    ];
    for (const argv of cases) {
      const r = await capture(argv, { cwd: d });
      expect([argv, r.code]).toEqual([argv, 1]);
      expect([argv, r.stderr]).toEqual([argv, expect.stringMatching(/^exo: (?!exo[ :])/)]);
      expect([argv, r.stderr]).toEqual([argv, expect.not.stringMatching(/^exo: exo/m)]);
    }
  });

  test("no command and unknown commands are usage errors (exit 1); --json prints one error object", async () => {
    expect((await capture([])).code).toBe(1);
    const u = await capture(["frobnicate"]);
    expect(u.code).toBe(1);
    expect(u.stderr).toContain('unknown command "frobnicate"');
    const j = await capture(["frobnicate", "--json"]);
    expect(j.code).toBe(1);
    expect(j.stderr).toBe("");
    const obj = JSON.parse(j.stdout);
    expect(obj).toMatchObject({ status: "error", error: "usage" });
    expect(j.stdout.trim().split("\n").length).toBe(1);
    expect((await capture(["--vault"])).code).toBe(1);
    expect((await capture(["--bogus", "log"])).code).toBe(1);
    expect((await capture(["toString"])).code).toBe(1); // no prototype lookups
  });

  test("every command has its own module exporting run()", async () => {
    const names = Object.keys(COMMANDS).sort();
    expect(names).toEqual(["alias", "check", "confirm", "entities", "entity", "fix", "hooks", "import", "log", "metrics", "panel", "panels", "plan", "query", "schedule", "status", "task", "tracker", "undo", "week"]);
    for (const name of names) {
      const mod = await COMMANDS[name]!();
      expect(typeof mod.run).toBe("function");
    }
  });

  test("errors thrown by a command map to exit codes: usage 1, environment 2, anything else 2", async () => {
    const { EnvironmentError, UsageError } = await import("../src/errors.ts");
    const d = repo();
    const mk = (e: unknown) => async () => ({ run: async () => { throw e; } });
    const commands = { u: mk(new UsageError("bad input")), e: mk(new EnvironmentError("no env")), x: mk(new TypeError("bug")) };
    const run = async (argv: string[]) => {
      let stdout = "";
      let stderr = "";
      const code = await runMain(argv, { commands, stdout: { write: (t) => void (stdout += t) }, stderr: { write: (t) => void (stderr += t) } });
      return { code, stdout, stderr };
    };
    expect(await run(["--vault", d, "u"])).toMatchObject({ code: 1, stderr: "exo: bad input\n" });
    expect(await run(["--vault", d, "e"])).toMatchObject({ code: 2, stderr: "exo: no env\n" });
    const x = await run(["--vault", d, "x", "--json"]);
    expect(x.code).toBe(2);
    expect(JSON.parse(x.stdout)).toMatchObject({ status: "error", error: "internal" });
  });

  test("the command receives argv without global flags, and a context built from them", async () => {
    const d = repo();
    let seen: { argv: string[]; json: boolean; root: string } | undefined;
    const commands = {
      probe: async () => ({
        run: async (ctx: { json: boolean; root: string }, argv: string[]) => {
          seen = { argv, json: ctx.json, root: ctx.root };
          return 0;
        },
      }),
    };
    const code = await runMain(["probe", "a", "--vault", d, "b", "--json", "--help", "--", "--json"], { commands: commands as never });
    expect(code).toBe(0);
    expect(seen).toEqual({ argv: ["a", "b", "--help", "--", "--json"], json: true, root: d });
  });
});

describe("parseGlobalArgs", () => {
  test("flags anywhere before --, --vault=, --help only before the command", () => {
    expect(parseGlobalArgs(["--vault=/v", "query", "select 1", "--json"])).toEqual({
      vault: "/v",
      json: true,
      help: false,
      version: false,
      command: "query",
      rest: ["select 1"],
    });
    expect(parseGlobalArgs(["-h"]).help).toBe(true);
    expect(parseGlobalArgs(["log", "-h"]).rest).toEqual(["-h"]);
    expect(parseGlobalArgs(["hooks", "install", "--force"])).toMatchObject({ command: "hooks", rest: ["install", "--force"] });
    expect(parseGlobalArgs(["log", "--version"]).version).toBe(true);
  });
});
