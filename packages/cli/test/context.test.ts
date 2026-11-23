import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createContext } from "../src/context.ts";
import { EnvironmentError } from "../src/errors.ts";
import { cleanupTemps, git, HELPERS, tempDir } from "./helpers/repo.ts";

afterAll(cleanupTemps);
// Real git runs and subprocesses: well above bun's 5 s default.
setDefaultTimeout(30_000);

function repo(): string {
  const d = realpathSync(tempDir("exo-ctx-"));
  git(d, ["init", "-q"]);
  mkdirSync(join(d, "Metrics"));
  return d;
}

describe("writer identity", () => {
  test("a clone without exo.writer: reading works, writing refuses and names the exact git config command", async () => {
    const d = repo();
    const ctx = await createContext({ vault: d });
    expect(ctx.root).toBe(d);
    const err = await ctx.writerId().catch((e) => e);
    expect(err).toBeInstanceOf(EnvironmentError);
    expect(err.exitCode).toBe(2);
    expect(err.code).toBe("no-writer");
    expect(err.message).toContain("git config --local exo.writer <id>");
  });

  test("only the clone's LOCAL config counts (a global exo.writer is ignored)", async () => {
    const d = repo();
    const global = join(tempDir(), "gitconfig");
    writeFileSync(global, "[exo]\n\twriter = mac\n");
    const old = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = global;
    try {
      const ctx = await createContext({ vault: d });
      await expect(ctx.writerId()).rejects.toThrow("git config --local exo.writer <id>");
    } finally {
      process.env.GIT_CONFIG_GLOBAL = old;
    }
  });

  for (const bad of ["Mac", "-mac", "mac_1", "a".repeat(33), "mac book", "mäc"]) {
    test(`an invalid id is refused: ${JSON.stringify(bad)}`, async () => {
      const d = repo();
      git(d, ["config", "--local", "exo.writer", bad]);
      const ctx = await createContext({ vault: d });
      const err = await ctx.writerId().catch((e) => e);
      expect(err).toBeInstanceOf(EnvironmentError);
      expect(err.code).toBe("invalid-writer");
      expect(err.message).toContain(bad);
      expect(err.message).toContain("git config --local exo.writer <id>");
    });
  }

  for (const good of ["mac", "relay", "import-wetware", "0", "a".repeat(32)]) {
    test(`a valid id is returned: ${good}`, async () => {
      const d = repo();
      git(d, ["config", "--local", "exo.writer", good]);
      const ctx = await createContext({ vault: d });
      expect(await ctx.writerId()).toBe(good);
    });
  }

  test("through main.ts: a write without a writer id exits 2 with the instruction; with one it proceeds", () => {
    const d = repo();
    const run = (...args: string[]) => Bun.spawnSync(["bun", join(HELPERS, "main-with-lock.ts"), "--vault", d, ...args]);
    const r = run("writer-probe");
    expect(r.exitCode).toBe(2);
    expect(r.stderr.toString()).toContain("git config --local exo.writer <id>");
    const j = run("--json", "writer-probe");
    expect(j.exitCode).toBe(2);
    expect(JSON.parse(j.stdout.toString())).toMatchObject({ status: "error", error: "environment", code: "no-writer" });
    git(d, ["config", "--local", "exo.writer", "mac"]);
    const ok = run("writer-probe");
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout.toString()).toBe("writer mac\n");
  });
});

describe("vault and git dir", () => {
  test("default vault: the git top level of the current directory; git dir and Metrics dir", async () => {
    const d = repo();
    mkdirSync(join(d, "Metrics/events"), { recursive: true });
    const ctx = await createContext({ cwd: join(d, "Metrics/events") });
    expect(ctx.root).toBe(d);
    expect(ctx.gitDir).toBe(join(d, ".git"));
    expect(ctx.metricsDir).toBe(join(d, "Metrics"));
  });

  test("--vault is resolved against the current directory", async () => {
    const d = repo();
    const ctx = await createContext({ vault: ".", cwd: d });
    expect(ctx.root).toBe(d);
  });

  test("git dir outside the work tree (git init --separate-git-dir)", async () => {
    const base = realpathSync(tempDir());
    const work = join(base, "vault");
    const gd = join(base, "elsewhere", "vault.git");
    mkdirSync(work);
    mkdirSync(join(work, "Metrics"));
    mkdirSync(join(base, "elsewhere"));
    git(base, ["init", "-q", `--separate-git-dir=${gd}`, work]);
    const ctx = await createContext({ cwd: work });
    expect(ctx.root).toBe(work);
    expect(ctx.gitDir).toBe(gd);
  });

  test("not a git work tree: environment error (exit 2)", async () => {
    const d = realpathSync(tempDir());
    const e1 = await createContext({ cwd: d }).catch((e) => e);
    expect(e1).toBeInstanceOf(EnvironmentError);
    expect(e1.code).toBe("not-a-vault");
    const e2 = await createContext({ vault: d }).catch((e) => e);
    expect(e2).toBeInstanceOf(EnvironmentError);
    const e3 = await createContext({ vault: join(d, "missing") }).catch((e) => e);
    expect(e3).toBeInstanceOf(EnvironmentError);
  });
});

describe("a vault without a Metrics/ folder", () => {
  test("is refused with an environment error naming the path (exit 2); an empty Metrics/ is a valid vault", async () => {
    const d = realpathSync(tempDir("exo-ctx-"));
    git(d, ["init", "-q"]);
    const e = await createContext({ vault: d }).catch((x) => x);
    expect(e).toBeInstanceOf(EnvironmentError);
    expect(e.code).toBe("not-a-vault");
    expect(e.message).toContain(`${d} has no Metrics/ folder`);
    expect(e.message).toContain(`--vault path ${d}`);
    const viaCwd = await createContext({ cwd: d }).catch((x) => x);
    expect(viaCwd).toBeInstanceOf(EnvironmentError);
    writeFileSync(join(d, "Metrics"), "a file, not a folder\n");
    expect(await createContext({ vault: d }).catch((x) => x)).toBeInstanceOf(EnvironmentError);
  });

  test("through main.ts: reading and writing commands refuse; --help and --version still work", () => {
    const d = realpathSync(tempDir("exo-ctx-"));
    git(d, ["init", "-q"]);
    const run = (...args: string[]) => Bun.spawnSync(["bun", join(HELPERS, "..", "..", "src", "main.ts"), "--vault", d, ...args]);
    for (const args of [["metrics"], ["status"], ["check"], ["query", "select 1"], ["--json", "entities"]]) {
      const r = run(...args);
      expect([args, r.exitCode]).toEqual([args, 2]);
      const out = args[0] === "--json" ? JSON.parse(r.stdout.toString()).message : r.stderr.toString();
      expect(out).toContain(`${d} has no Metrics/ folder`);
    }
    expect(run("--help").exitCode).toBe(0);
    expect(run("--version").exitCode).toBe(0);
    mkdirSync(join(d, "Metrics"));
    const ok = run("metrics");
    expect(ok.exitCode).toBe(0);
  });
});

describe("clock and time zone", () => {
  test("EXO_NOW is honoured; otherwise the real clock", async () => {
    const d = repo();
    const fixed = await createContext({ vault: d, env: { EXO_NOW: "2026-11-23T10:15:00+02:00" } });
    expect(fixed.now().toISOString()).toBe("2026-11-23T08:15:00.000Z");
    const real = await createContext({ vault: d, env: {} });
    expect(Math.abs(real.now().getTime() - Date.now())).toBeLessThan(5000);
  });

  test("an invalid EXO_NOW is an environment error", async () => {
    const d = repo();
    for (const bad of ["yesterday", "2026-11-23", "2026-11-23T10:00:00"]) {
      await expect(createContext({ vault: d, env: { EXO_NOW: bad } })).rejects.toThrow(EnvironmentError);
    }
  });

  test("default time zone: git config exo.tz, else the system zone; an invalid exo.tz is an error", async () => {
    const d = repo();
    const sys = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(await (await createContext({ vault: d })).defaultTz()).toBe(sys);
    git(d, ["config", "--local", "exo.tz", "Europe/Kyiv"]);
    expect(await (await createContext({ vault: d })).defaultTz()).toBe("Europe/Kyiv");
    git(d, ["config", "--local", "exo.tz", "Mars/Olympus"]);
    await expect((await createContext({ vault: d })).defaultTz()).rejects.toThrow(EnvironmentError);
  });
});

describe("output helpers", () => {
  test("print, warn and printJson write single lines to the injected streams", async () => {
    const d = repo();
    let out = "";
    let err = "";
    const ctx = await createContext({
      vault: d,
      json: true,
      stdout: { write: (t) => void (out += t) },
      stderr: { write: (t) => void (err += t) },
    });
    expect(ctx.json).toBe(true);
    ctx.print("hello");
    ctx.printJson({ status: "logged", n: 1 });
    ctx.warn("careful");
    expect(out).toBe('hello\n{"status":"logged","n":1}\n');
    expect(err).toBe("careful\n");
  });
});
