import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { realNotes } from "../../core/test/helpers/metric-notes.ts";
import { HOOK_MARKER, hookScript } from "../src/commands/hooks.ts";
import { cleanupTemps, configure, git, MAIN_TS, tempDir, write } from "./helpers/repo.ts";
import { makeVault, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

const id = (n: number) => `01KAM8X${String(n).padStart(19, "0")}`;
const ev = (n: number, over: Record<string, unknown> = {}) => ({
  kind: "event",
  id: id(n),
  ts: "2026-11-19T16:42:00.000Z",
  recorded_at: "2026-11-19T16:50:02.000Z",
  tz: "Europe/Kyiv",
  date: "2026-11-19",
  metric: "sport.boxing",
  value: 90,
  attrs: {},
  src: "mac",
  ...over,
});
const good = JSON.stringify(ev(1)) + "\n";
const EV = "Metrics/events/2026-11/mac.jsonl";

interface Out {
  code: number;
  out: string;
}

/** Runs a command; stdout and stderr are joined (git prints a hook's output on either). */
async function run(cmd: string[], cwd: string, env: Record<string, string | undefined> = {}): Promise<Out> {
  const p = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [o, e, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out: o + e };
}

const exoEnv = { EXO_BIN: MAIN_TS };

function exoAt(root: string, args: string[]): Promise<Out> {
  return run(["bun", MAIN_TS, "--vault", root, ...args], root, { EXO_NOW: "2026-11-23T10:00:00.000Z", EXO_NO_SYNC: "1" });
}

/** A vault with the hook installed. */
async function hooked(): Promise<TestVault> {
  const v = makeVault();
  const r = await v.exo(["hooks", "install"]);
  expect(r.code).toBe(0);
  return v;
}

function commit(v: { root: string }, msg = "test", env: Record<string, string | undefined> = exoEnv): Promise<Out> {
  return run(["git", "commit", "-m", msg], v.root, env);
}

function stage(v: TestVault, rel: string, text: string): void {
  v.write(rel, text);
  v.git(["add", "--", rel]);
}

describe("pre-commit hook in real commits", () => {
  test("a staged event file with conflict markers: the commit is rejected, file and line are named", async () => {
    const v = await hooked();
    const head = v.git(["rev-parse", "HEAD"]);
    stage(v, EV, `<<<<<<< HEAD\n${good}=======\n${good}>>>>>>> origin/main\n`);
    const r = await commit(v);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`${EV}:1`);
    expect(r.out).toContain("conflict-marker");
    expect(v.git(["rev-parse", "HEAD"])).toBe(head);
  });

  test("a staged file with a missing final newline is rejected", async () => {
    const v = await hooked();
    stage(v, EV, good + good.trimEnd().replace(id(1), id(2)));
    const r = await commit(v);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`${EV}:2`);
    expect(r.out).toContain("missing-final-newline");
  });

  test("a staged 'mac 2.jsonl' is rejected and the message names the file", async () => {
    const v = await hooked();
    const rel = "Metrics/events/2026-11/mac 2.jsonl";
    stage(v, rel, good);
    const r = await commit(v);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(rel);
    expect(r.out).toContain("iCloud conflict copy");
  });

  test("a valid event file commits", async () => {
    const v = await hooked();
    stage(v, EV, good);
    const r = await commit(v);
    expect(r.code).toBe(0);
    expect(v.git(["log", "-1", "--format=%s"])).toBe("test");
  });

  test("commits touching only a note under Metrics/ or a file outside it pass, even with a broken log on disk", async () => {
    const v = await hooked();
    v.write(EV, "{broken\n"); // not staged
    stage(v, "Metrics/sport.boxing.md", v.read("Metrics/sport.boxing.md") + "\nedit\n");
    expect((await commit(v, "note")).code).toBe(0);
    stage(v, "elsewhere/file.txt", "x\n");
    expect((await commit(v, "other")).code).toBe(0);
  });

  test("a commit that stages a broken file with --only paths is also checked (exo's own commit form)", async () => {
    const v = await hooked();
    v.write(EV, "{broken\n");
    v.git(["add", "-N", EV]); // intent to add, so --only can name it
    const r = await run(["git", "commit", "-m", "only", "--only", "--", EV], v.root, exoEnv);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`${EV}:1`);
  });

  test("the hook uses the staged content, not the working tree", async () => {
    const v = await hooked();
    stage(v, EV, good);
    v.write(EV, "{broken\n");
    expect((await commit(v)).code).toBe(0);
  });

  test("deleting a valid log file is rejected (file-deleted); the commit does not happen", async () => {
    const v = await hooked();
    stage(v, EV, good);
    expect((await commit(v)).code).toBe(0);
    const head = v.git(["rev-parse", "HEAD"]);
    v.git(["rm", "-q", EV]);
    const r = await commit(v, "rm");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("file-deleted");
    expect(r.out).toContain(EV);
    expect(v.git(["rev-parse", "HEAD"])).toBe(head);
  });

  test("deleting a committed conflict copy 'mac 2.jsonl' is allowed", async () => {
    const v = await hooked();
    const rel = "Metrics/events/2026-11/mac 2.jsonl";
    v.write(rel, good);
    v.git(["add", "-f", "--", rel]);
    v.git(["commit", "-q", "--no-verify", "-m", "mistake"]);
    v.git(["rm", "-q", rel]);
    expect((await commit(v, "cleanup")).code).toBe(0);
  });

  test("a staged rename of an event file is rejected (the old path is deleted)", async () => {
    const v = await hooked();
    stage(v, EV, good);
    expect((await commit(v)).code).toBe(0);
    v.git(["mv", EV, "Metrics/events/2026-11/relay.jsonl"]);
    const r = await commit(v, "mv");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("file-deleted");
  });

  test("Defect B: an edited committed line is rejected and the line is named", async () => {
    const v = await hooked();
    const two = good + JSON.stringify(ev(2)) + "\n";
    stage(v, EV, two);
    expect((await commit(v)).code).toBe(0);
    stage(v, EV, good + JSON.stringify(ev(2, { value: 99 })) + "\n");
    const r = await commit(v, "edit");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`${EV}:2 not-append-only`);
    expect(r.out).toContain("exo fix");
  });

  test("Defect A1: a note broken after the first event does not block a later append; a warning is shown", async () => {
    const v = await hooked();
    stage(v, EV, good);
    expect((await commit(v)).code).toBe(0);
    stage(v, "Metrics/sport.boxing.md", v.read("Metrics/sport.boxing.md").replace("value_type: duration", "value_type: durations"));
    v.git(["commit", "-q", "--no-verify", "-m", "break note"]);
    const basketball = JSON.stringify(ev(2, { metric: "sport.basketball", value: 60 })) + "\n";
    stage(v, EV, good + basketball);
    const r = await commit(v, "basketball");
    expect(r.code).toBe(0);
    expect(r.out).toContain("older-problems");
    expect(r.out).toContain("1 older problem");
    expect(r.out).toContain("run `exo check`");
    const full = await v.exo(["check"]);
    expect(full.code).toBe(1);
    expect(full.stdout).toContain("undeclared-metric");
  });

  test("Defect A1: the declaring note deleted: a later append to the same file commits", async () => {
    const v = await hooked();
    stage(v, EV, good);
    expect((await commit(v)).code).toBe(0);
    v.git(["rm", "-q", "Metrics/sport.boxing.md"]);
    v.git(["commit", "-q", "--no-verify", "-m", "drop note"]);
    stage(v, EV, good + JSON.stringify(ev(2, { metric: "sport.basketball", value: 60 })) + "\n");
    const r = await commit(v, "basketball");
    expect(r.code).toBe(0);
    expect(r.out).toContain("older-problems");
    expect((await v.exo(["check"])).code).toBe(1);
  });

  test("Defect A2: a torn line already committed does not block a valid appended line", async () => {
    const v = await hooked();
    stage(v, EV, good + "{torn\n");
    v.git(["commit", "-q", "--no-verify", "-m", "torn"]);
    stage(v, EV, good + "{torn\n" + JSON.stringify(ev(3)) + "\n");
    const r = await commit(v, "valid");
    expect(r.code).toBe(0);
    expect(r.out).toContain("1 older problem");
    const full = await v.exo(["check", "--json"]);
    expect(JSON.stringify(full.json)).toContain("invalid-json");
  });

  test("an appended bad line is still rejected, with its real line number", async () => {
    const v = await hooked();
    stage(v, EV, good + good.replace(id(1), id(2)));
    expect((await commit(v)).code).toBe(0);
    stage(v, EV, v.read(EV) + "{bad\n");
    const r = await commit(v, "bad");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`${EV}:3 invalid-json`);
  });

});

describe("bun and exo.js are missing", () => {
  const home = tempDir("exo-home-");
  const gitDir = dirname(Bun.which("git") ?? "/usr/bin/git");
  const reduced = { PATH: [...new Set([gitDir, "/usr/bin", "/bin"])].join(":"), HOME: home, EXO_BIN: undefined };
  // The hook also looks in these fixed places; the test can only run where bun is in none of them.
  const bunElsewhere = ["/opt/homebrew/bin/bun", "/usr/local/bin/bun", "/usr/bin/bun", "/bin/bun"].some(existsSync) || existsSync(join(gitDir, "bun"));

  test.skipIf(bunElsewhere)("bun not found: a staged metrics file is rejected with the install hint", async () => {
    const v = await hooked();
    stage(v, EV, good);
    const r = await commit(v, "x", reduced);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("bun is required");
    expect(r.out).toContain("curl -fsSL https://bun.sh/install | bash");
    expect(v.git(["log", "--format=%s"]).split("\n")).toEqual(["seed"]);
  });

  test.skipIf(bunElsewhere)("bun not found: a commit without metrics files succeeds", async () => {
    const v = await hooked();
    stage(v, "README.md", "changed\n");
    stage(v, "Metrics/sport.boxing.md", v.read("Metrics/sport.boxing.md") + "\nedit\n");
    const r = await commit(v, "plain", reduced);
    expect(r.code).toBe(0);
  });

  test("bun is found in $HOME/.bun/bin when it is not on PATH", async () => {
    const h = tempDir("exo-home2-");
    mkdirSync(join(h, ".bun/bin"), { recursive: true });
    writeFileSync(join(h, ".bun/bin/bun"), `#!/bin/sh\nexec ${process.execPath} "$@"\n`);
    chmodSync(join(h, ".bun/bin/bun"), 0o755);
    const v = await hooked();
    stage(v, EV, "{broken\n");
    const r = await commit(v, "x", { ...reduced, HOME: h, EXO_BIN: MAIN_TS });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("invalid-json");
  });

  test("Metrics/tools/exo.js missing (no EXO_BIN): rejected with a clear message", async () => {
    const v = await hooked();
    stage(v, EV, good);
    const r = await commit(v, "x", { EXO_BIN: undefined });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("Metrics/tools/exo.js does not exist");
    expect(r.out).toContain("commit rejected");
  });

  test("Metrics/tools/exo.js present (no EXO_BIN): it is the script that runs", async () => {
    const v = await hooked();
    write(join(v.root, "Metrics/tools/exo.js"), 'console.log("fake exo " + process.argv.slice(2).join(" "));\nprocess.exit(1);\n');
    stage(v, EV, good);
    const r = await commit(v, "x", { EXO_BIN: undefined });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("fake exo --vault");
    expect(r.out).toContain("check --staged");
  });
});

describe("exo hooks install", () => {
  test("a vault below the repository's top level: refused (exit 2), nothing installed", async () => {
    const v = makeVault();
    const sub = join(v.root, "nested");
    mkdirSync(join(sub, "Metrics"), { recursive: true });
    const r = Bun.spawnSync(["bun", MAIN_TS, "--vault", sub, "hooks", "install"], { cwd: v.root });
    expect(r.exitCode).toBe(2);
    expect(r.stderr.toString()).toContain("not the top level of its git repository");
    expect(existsSync(join(v.root, ".git", "hooks", "pre-commit"))).toBe(false);
  });

  test("creates an executable file with the marker; running it again is idempotent", async () => {
    const v = makeVault();
    const path = join(v.root, ".git/hooks/pre-commit");
    const r = await v.exo(["hooks", "install"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`Installed pre-commit hook: ${realpathSync(v.root)}/.git/hooks/pre-commit`);
    expect(statSync(path).mode & 0o111).toBe(0o111);
    const text = readFileSync(path, "utf8");
    expect(text.startsWith("#!/bin/sh\n")).toBe(true);
    expect(text).toContain(HOOK_MARKER);
    expect(text).toBe(hookScript());
    const again = await v.exo(["hooks", "install"]);
    expect(again.code).toBe(0);
    expect(again.stdout).toContain("Updated pre-commit hook");
    expect(readFileSync(path, "utf8")).toBe(text);
    expect(existsSync(`${path}.before-exo`)).toBe(false);
  });

  test("--json reports the path", async () => {
    const v = makeVault();
    const r = await v.exo(["hooks", "install", "--json"]);
    expect(r.json).toMatchObject({ status: "installed", replaced: "none" });
  });

  test("a foreign hook is left alone (exit 1) and replaced only with --force, keeping a backup", async () => {
    const v = makeVault();
    const path = join(v.root, ".git/hooks/pre-commit");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "#!/bin/sh\necho mine\n", { mode: 0o755 });
    const r = await v.exo(["hooks", "install"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("not written by exo");
    expect(r.stderr).toContain("--force");
    expect(readFileSync(path, "utf8")).toBe("#!/bin/sh\necho mine\n");

    const f = await v.exo(["hooks", "install", "--force"]);
    expect(f.code).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(hookScript());
    expect(readFileSync(`${path}.before-exo`, "utf8")).toBe("#!/bin/sh\necho mine\n");
    expect(f.stdout).toContain("pre-commit.before-exo");

    // A later --force never overwrites the existing backup.
    writeFileSync(path, "#!/bin/sh\necho second\n", { mode: 0o755 });
    expect((await v.exo(["hooks", "install", "--force"])).code).toBe(0);
    expect(readFileSync(`${path}.before-exo`, "utf8")).toBe("#!/bin/sh\necho mine\n");
    expect(readFileSync(`${path}.before-exo.2`, "utf8")).toBe("#!/bin/sh\necho second\n");
  });

  test("a vault whose git dir is outside the work tree gets the hook in the right place and it runs", async () => {
    const dir = tempDir("exo-sep-");
    const root = join(dir, "vault");
    const gitdir = join(dir, "vault-gitdir");
    mkdirSync(root);
    git(dir, ["init", "-q", "-b", "main", `--separate-git-dir=${gitdir}`, root]);
    configure(root, "tester");
    for (const n of realNotes()) write(join(root, n.path), n.text);
    write(join(root, "Metrics/events/.gitkeep"), "");
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "seed"]);
    expect(readFileSync(join(root, ".git"), "utf8")).toContain("gitdir:");

    const r = await exoAt(root, ["hooks", "install"]);
    expect(r.code).toBe(0);
    const hook = join(gitdir, "hooks/pre-commit");
    expect(statSync(hook).isFile()).toBe(true);
    expect(r.out).toContain(join(realpathSync(gitdir), "hooks/pre-commit"));
    expect(existsSync(join(root, ".git/hooks"))).toBe(false);

    write(join(root, EV), "{broken\n");
    git(root, ["add", EV]);
    const bad = await run(["git", "commit", "-m", "x"], root, exoEnv);
    expect(bad.code).not.toBe(0);
    expect(bad.out).toContain(`${EV}:1`);
    write(join(root, EV), good);
    git(root, ["add", EV]);
    expect((await run(["git", "commit", "-m", "x"], root, exoEnv)).code).toBe(0);
  });

  test("core.hooksPath (relative and absolute) is respected", async () => {
    const v = makeVault();
    v.git(["config", "core.hooksPath", ".githooks"]);
    expect((await v.exo(["hooks", "install"])).code).toBe(0);
    const rel = join(v.root, ".githooks/pre-commit");
    expect(existsSync(rel)).toBe(true);
    expect(existsSync(join(v.root, ".git/hooks/pre-commit"))).toBe(false);
    stage(v, EV, "{broken\n");
    expect((await commit(v)).code).not.toBe(0);

    const w = makeVault();
    const abs = tempDir("exo-hooks-abs-");
    w.git(["config", "core.hooksPath", abs]);
    expect((await w.exo(["hooks", "install"])).code).toBe(0);
    expect(existsSync(join(abs, "pre-commit"))).toBe(true);
    stage(w, EV, "{broken\n");
    expect((await commit(w)).code).not.toBe(0);
  });

  test("no subcommand or an unknown one is a usage error", async () => {
    const v = makeVault();
    const none = await v.exo(["hooks"]);
    expect(none.code).toBe(1);
    expect(none.stderr).toContain("missing subcommand");
    const unknown = await v.exo(["hooks", "remove"]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('unknown subcommand "remove"');
    expect((await v.exo(["hooks", "install", "--bogus"])).code).toBe(1);
    expect(existsSync(join(v.root, ".git/hooks/pre-commit"))).toBe(false);
  });

  test("the script is POSIX sh (parses with sh -n and has no bashisms)", async () => {
    const f = join(tempDir("exo-sh-"), "hook");
    writeFileSync(f, hookScript());
    expect((await run(["sh", "-n", f], "/")).code).toBe(0);
    expect(hookScript()).not.toContain("[[");
  });
});
