import { afterAll, describe, expect, test } from "bun:test";
import { buildReport, checkFileContent, classifyPath, formatReport } from "../src/checker.ts";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanupTemps, configure, git, MAIN_TS, tempDir } from "./helpers/repo.ts";
import { makeVault, type ExoRun, type TestVault } from "./helpers/vault.ts";

afterAll(cleanupTemps);

// ---------------------------------------------------------------------------------------------
// Record builders (plain objects, written as JSON lines)

const id = (n: number) => `01KAM8X${String(n).padStart(19, "0")}`;
type Rec = Record<string, unknown>;

function ev(n: number, over: Rec = {}): Rec {
  return {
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
  };
}
const capture = (n: number, over: Rec = {}): Rec => ({ kind: "capture", id: id(n), recorded_at: "2026-11-19T16:50:02.000Z", src: "mac", text: "boxing 90 min", ...over });
const entity = (n: number, src: string, tags: string[]): Rec => ({
  kind: "entity",
  id: id(n),
  recorded_at: "2026-11-19T16:50:02.000Z",
  src,
  metric: "gym.set",
  entity_kind: "exercise",
  name: "dumbbell bench press",
  tags,
  aliases: [],
});

const jsonl = (...recs: Rec[]) => recs.map((r) => JSON.stringify(r)).join("\n") + "\n";
const EV = "Metrics/events/2026-11/mac.jsonl";
const REG_MAC = "Metrics/registry/mac.jsonl";
const REG_HER = "Metrics/registry/relay.jsonl";

const failing = (r: ExoRun) => (r.json as { errors: { file: string; line?: number; code: string; message: string }[] }).errors;
const warnings = (r: ExoRun) => (r.json as { warnings: { file: string; line?: number; code: string }[] }).warnings;

/** Writes `text` to a vault file, runs full-mode check with --json, and returns the errors. */
async function errorsOf(v: TestVault, rel: string, text: string) {
  v.write(rel, text);
  const r = await v.exo(["check", "--json"]);
  expect(r.code).toBe(1);
  return failing(r);
}

// ---------------------------------------------------------------------------------------------

describe("exo check (full mode)", () => {
  test("the empty layout passes", async () => {
    const v = makeVault();
    const r = await v.exo(["check"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("ok: 0 errors, 0 warnings, 0 files checked");
  });

  test("a clean log with a capture, events, a supersede and a delete passes", async () => {
    const v = makeVault();
    v.write(
      EV,
      jsonl(
        capture(1),
        ev(2, { capture: id(1) }),
        ev(3, { metric: "sport.basketball", value: 60 }),
        ev(4, { metric: "gym.set", value: undefined, attrs: { exercise: "dumbbell bench press", reps: 8, kg: 56, set_index: 1 } }),
        { kind: "supersede", id: id(5), recorded_at: "2026-11-20T08:00:00.000Z", src: "mac", target: id(2), event: ev(2, { value: 75 }) },
        { kind: "delete", id: id(6), recorded_at: "2026-11-20T08:01:00.000Z", src: "mac", target: id(3) },
      ),
    );
    v.write(REG_MAC, jsonl(entity(7, "mac", ["chest"])));
    const r = await v.exo(["check"]);
    expect(r.stdout).toContain("ok: 0 errors, 0 warnings, 2 files checked");
    expect(r.code).toBe(0);
  });

  test("an invalid JSON line names file and line", async () => {
    const v = makeVault();
    const errs = await errorsOf(v, EV, jsonl(ev(1)) + "{not json\n");
    expect(errs).toContainEqual(expect.objectContaining({ file: EV, line: 2, code: "invalid-json" }));
    const text = await v.exo(["check"]);
    expect(text.stdout).toContain(`error   ${EV}:2 invalid-json`);
  });

  test("a blank line", async () => {
    const errs = await errorsOf(makeVault(), EV, jsonl(ev(1)) + "\n" + jsonl(ev(2)));
    expect(errs).toContainEqual(expect.objectContaining({ file: EV, line: 2, code: "blank-line" }));
  });

  test("a missing final newline", async () => {
    const errs = await errorsOf(makeVault(), EV, jsonl(ev(1)) + JSON.stringify(ev(2)));
    expect(errs).toContainEqual(expect.objectContaining({ file: EV, line: 2, code: "missing-final-newline" }));
  });

  test("conflict markers", async () => {
    const text = `<<<<<<< HEAD\n${JSON.stringify(ev(1))}\n=======\n${JSON.stringify(ev(2))}\n>>>>>>> origin/main\n`;
    const errs = await errorsOf(makeVault(), EV, text);
    expect(errs.filter((e) => e.code === "conflict-marker").map((e) => e.line)).toEqual([1, 3, 5]);
  });

  test("an unknown kind", async () => {
    const errs = await errorsOf(makeVault(), EV, jsonl(ev(1)) + jsonl(ev(2, { kind: "bogus" })));
    expect(errs).toContainEqual(expect.objectContaining({ file: EV, line: 2, code: "unknown-kind" }));
  });

  test("a missing required field", async () => {
    const errs = await errorsOf(makeVault(), EV, jsonl(ev(1, { tz: undefined })));
    expect(errs).toContainEqual(expect.objectContaining({ file: EV, line: 1, code: "missing-field" }));
  });

  test("date not matching ts and tz", async () => {
    const errs = await errorsOf(makeVault(), EV, jsonl(ev(1), ev(2, { date: "2026-11-20" })));
    expect(errs).toContainEqual(expect.objectContaining({ file: EV, line: 2, code: "date-mismatch" }));
  });

  test("an event with an undeclared metric", async () => {
    const errs = await errorsOf(makeVault(), EV, jsonl(ev(1), ev(2, { metric: "sport.sparring" })));
    expect(errs).toEqual([expect.objectContaining({ file: EV, line: 2, code: "undeclared-metric" })]);
  });

  test("an undeclared metric inside a supersede, and in a registry record", async () => {
    const v = makeVault();
    v.write(
      EV,
      jsonl(ev(1), { kind: "supersede", id: id(2), recorded_at: "2026-11-20T08:00:00.000Z", src: "mac", target: id(1), event: ev(1, { metric: "sport.sparring" }) }),
    );
    v.write(REG_MAC, jsonl({ ...entity(3, "mac", []), metric: "gym.nothing" }));
    const r = await v.exo(["check", "--json"]);
    expect(r.code).toBe(1);
    expect(failing(r).map((e) => `${e.file}:${e.line}:${e.code}`)).toEqual([`${EV}:2:undeclared-metric`, `${REG_MAC}:1:undeclared-metric`]);
  });

  test("a record whose src is mac inside relay.jsonl", async () => {
    const rel = "Metrics/events/2026-11/relay.jsonl";
    const errs = await errorsOf(makeVault(), rel, jsonl(ev(1, { src: "relay" }), ev(2, { src: "mac" })));
    expect(errs).toEqual([expect.objectContaining({ file: rel, line: 2, code: "src-mismatch" })]);
  });

  test("a supersede is checked on its outer src; the inner event keeps the original src", async () => {
    const v = makeVault();
    const sup = (src: string) => ({ kind: "supersede", id: id(2), recorded_at: "2026-11-20T08:00:00.000Z", src, target: id(1), event: ev(1, { src: "relay", value: 70 }) });
    v.write(EV, jsonl(ev(1, { src: "mac" }), sup("mac")));
    expect((await v.exo(["check"])).code).toBe(0);
    v.write(EV, jsonl(ev(1, { src: "mac" }), sup("relay")));
    const errs = failing(await v.exo(["check", "--json"]));
    expect(errs).toEqual([expect.objectContaining({ file: EV, line: 2, code: "src-mismatch" })]);
  });

  test("a file named 'mac 2.jsonl' is an iCloud conflict copy", async () => {
    const rel = "Metrics/events/2026-11/mac 2.jsonl";
    const errs = await errorsOf(makeVault(), rel, jsonl(ev(1)));
    expect(errs).toEqual([expect.objectContaining({ file: rel, code: "icloud-conflict-copy" })]);
    expect(errs[0]!.message).toContain("iCloud conflict copy");
  });

  test("a .mac.jsonl.icloud placeholder", async () => {
    const rel = "Metrics/events/2026-11/.mac.jsonl.icloud";
    const errs = await errorsOf(makeVault(), rel, "");
    expect(errs).toEqual([expect.objectContaining({ file: rel, code: "icloud-placeholder" })]);
  });

  test("a registry conflict copy and a stray file are unexpected", async () => {
    const v = makeVault();
    v.write("Metrics/registry/mac 2.jsonl", jsonl(entity(1, "mac", [])));
    v.write("Metrics/events/2026-11/notes.txt", "hi\n");
    const errs = failing(await v.exo(["check", "--json"]));
    expect(errs.map((e) => `${e.file}:${e.code}`)).toEqual(["Metrics/events/2026-11/notes.txt:unexpected-file", "Metrics/registry/mac 2.jsonl:icloud-conflict-copy"]);
  });

  test("Finder's .DS_Store in the working tree is skipped; a staged one is still refused", async () => {
    const v = makeVault();
    v.write("Metrics/.DS_Store", "x");
    v.write("Metrics/events/.DS_Store", "x");
    v.write("Metrics/events/2026-11/.DS_Store", "x");
    v.write("Metrics/registry/.DS_Store", "x");
    expect(failing(await v.exo(["check", "--json"]))).toEqual([]);
    expect(classifyPath("Metrics/events/.DS_Store").kind).toBe("unexpected");
  });

  test("a file under a directory that is not YYYY-MM", async () => {
    const rel = "Metrics/events/2026-13/mac.jsonl";
    const errs = await errorsOf(makeVault(), rel, jsonl(ev(1)));
    expect(errs).toContainEqual(expect.objectContaining({ file: rel, code: "unexpected-file" }));
    expect(errs.some((e) => e.message.includes("YYYY-MM") || e.message.includes("inside a directory"))).toBe(true);
  });

  test("an invalid metric note is an error", async () => {
    const v = makeVault();
    v.write("Metrics/broken.md", "---\ntype: metric\nmetric: broken.thing\nvalue_type: nonsense\nagg: sum\n---\n");
    const r = await v.exo(["check", "--json"]);
    expect(r.code).toBe(1);
    expect(failing(r).every((e) => e.file === "Metrics/broken.md")).toBe(true);
    expect(failing(r).length).toBeGreaterThan(0);
  });

  test("dangling targets and duplicate ids are warnings", async () => {
    const v = makeVault();
    v.write(
      EV,
      jsonl(ev(1), ev(1), { kind: "delete", id: id(9), recorded_at: "2026-11-20T08:00:00.000Z", src: "mac", target: id(77) }),
    );
    const r = await v.exo(["check", "--json"]);
    expect(r.code).toBe(0);
    expect(warnings(r).map((w) => w.code).sort()).toEqual(["dangling-target", "duplicate-id"]);
    expect((await v.exo(["check", "--strict"])).code).toBe(1);
  });

  test("a registry conflict is a warning, never blocks, and does not hide unrelated errors", async () => {
    const v = makeVault();
    v.write(REG_MAC, jsonl(entity(1, "mac", ["chest"])));
    v.write(REG_HER, jsonl(entity(2, "relay", ["push"])));
    const ok = await v.exo(["check", "--json"]);
    expect(ok.code).toBe(0);
    expect(warnings(ok).map((w) => w.code)).toContain("entity-conflict");
    expect((ok.json as { status: string }).status).toBe("ok");
    expect((await v.exo(["check", "--strict"])).code).toBe(1);

    v.write(EV, jsonl(ev(3)) + "{broken\n");
    const both = await v.exo(["check", "--json"]);
    expect(both.code).toBe(1);
    expect(failing(both)).toEqual([expect.objectContaining({ file: EV, line: 2, code: "invalid-json" })]);
    expect(warnings(both).map((w) => w.code)).toContain("entity-conflict");
  });

  test("text output: sorted by file then line, with a summary", async () => {
    const v = makeVault();
    v.write("Metrics/events/2026-11/relay.jsonl", jsonl(ev(1, { src: "mac" })));
    v.write(EV, jsonl(ev(2)) + "{x\n" + jsonl(ev(3, { metric: "nope.nope" })));
    const r = await v.exo(["check"]);
    expect(r.code).toBe(1);
    const lines = r.stdout.trim().split("\n");
    expect(lines.slice(0, -1).map((l) => l.split(" ").filter(Boolean).slice(0, 2).join(" "))).toEqual([
      `error ${EV}:2`,
      `error ${EV}:3`,
      "error Metrics/events/2026-11/relay.jsonl:1",
    ]);
    expect(lines.at(-1)).toBe("failed: 3 errors, 0 warnings, 2 files checked");
  });

  test("--json shape for a passing and a failing run", async () => {
    const v = makeVault();
    const ok = await v.exo(["check", "--json"]);
    expect(ok.json).toEqual({ status: "ok", files: 0, errors: [], warnings: [] });
    v.write(EV, jsonl(ev(1)) + "{x\n");
    const bad = await v.exo(["check", "--json"]);
    expect(bad.code).toBe(1);
    expect(bad.json).toEqual({
      status: "failed",
      files: 1,
      errors: [{ file: EV, line: 2, code: "invalid-json", message: expect.stringContaining("invalid JSON") }],
      warnings: [],
    });
  });

  test("never writes and needs no writer id or lock", async () => {
    const v = makeVault({ writer: null });
    v.write(EV, jsonl(ev(1)));
    const before = v.git(["status", "--porcelain"]);
    const r = await v.exo(["check"]);
    expect(r.code).toBe(0);
    expect(v.git(["status", "--porcelain"])).toBe(before);
    expect(v.exists(".git/exo.lock.d")).toBe(false);
  });

  test("unknown arguments are a usage error", async () => {
    const r = await makeVault().exo(["check", "--bogus"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("unknown argument");
  });
});

// ---------------------------------------------------------------------------------------------

describe("exo check --staged", () => {
  test("reads the index: a staged bad version fails even when the working copy is fixed", async () => {
    const v = makeVault();
    v.write(EV, jsonl(ev(1)) + "{bad\n");
    v.git(["add", EV]);
    v.write(EV, jsonl(ev(1)));
    expect((await v.exo(["check"])).code).toBe(0); // working tree is fine
    const r = await v.exo(["check", "--staged", "--json"]);
    expect(r.code).toBe(1);
    expect(failing(r)).toEqual([expect.objectContaining({ file: EV, line: 2, code: "invalid-json" })]);
  });

  test("reads the index: a staged good version passes even when the working copy is broken", async () => {
    const v = makeVault();
    v.write(EV, jsonl(ev(1)));
    v.git(["add", EV]);
    v.write(EV, jsonl(ev(1)) + "<<<<<<< HEAD\n");
    expect((await v.exo(["check"])).code).toBe(1);
    const r = await v.exo(["check", "--staged"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("ok: 0 errors, 0 warnings, 1 file checked");
  });

  test("only non-metrics files staged: nothing to check", async () => {
    const v = makeVault();
    v.write("README.md", "changed\n");
    v.write("Metrics/sport.boxing.md", v.read("Metrics/sport.boxing.md") + "\nmore\n");
    v.write(EV, "{broken\n"); // not staged
    v.git(["add", "README.md", "Metrics/sport.boxing.md"]);
    const r = await v.exo(["check", "--staged"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Nothing to check");
    const j = await v.exo(["check", "--staged", "--json"]);
    expect(j.json).toEqual({ status: "ok", files: 0, errors: [], warnings: [] });
  });

  test("only unstaged metrics files: nothing to check", async () => {
    const v = makeVault();
    v.write(EV, "{broken\n");
    expect((await v.exo(["check", "--staged"])).stdout).toContain("Nothing to check");
  });

  test("applies the per-file rules to staged files only", async () => {
    const v = makeVault();
    v.write(EV, jsonl(ev(1, { src: "relay" }), ev(2, { metric: "x.y" })) + JSON.stringify(ev(3)));
    v.write("Metrics/events/2026-11/other.jsonl", "{unstaged\n");
    v.git(["add", EV]);
    const r = await v.exo(["check", "--staged", "--json"]);
    expect(r.code).toBe(1);
    expect(failing(r).map((e) => `${e.line}:${e.code}`).sort()).toEqual(["1:src-mismatch", "2:undeclared-metric", "3:missing-final-newline"].sort());
    expect(failing(r).every((e) => e.file === EV)).toBe(true);
  });

  test("staged files with a space or an .icloud name are rejected by name", async () => {
    const v = makeVault();
    v.write("Metrics/events/2026-11/mac 2.jsonl", jsonl(ev(1)));
    v.write("Metrics/events/2026-11/.mac.jsonl.icloud", "");
    v.write("Metrics/events/2026-11/ñandú file.jsonl", jsonl(ev(2)));
    v.git(["add", "-A"]);
    const r = await v.exo(["check", "--staged", "--json"]);
    expect(r.code).toBe(1);
    expect(failing(r).map((e) => `${e.file}:${e.code}`)).toEqual([
      "Metrics/events/2026-11/.mac.jsonl.icloud:icloud-placeholder",
      "Metrics/events/2026-11/mac 2.jsonl:icloud-conflict-copy",
      "Metrics/events/2026-11/ñandú file.jsonl:icloud-conflict-copy",
    ]);
  });

  test("non-ASCII file names are read from the index", async () => {
    const v = makeVault({ writer: "mac" });
    v.write("Metrics/events/2026-11/mac.jsonl", jsonl(ev(1)));
    v.write("Metrics/registry/mäc.jsonl", jsonl(entity(2, "mac", [])));
    v.git(["add", "-A"]);
    const r = await v.exo(["check", "--staged", "--json"]);
    expect(r.code).toBe(1);
    expect(failing(r)).toEqual([expect.objectContaining({ file: "Metrics/registry/mäc.jsonl", code: "unexpected-file" })]);
    expect((r.json as { files: number }).files).toBe(2);
  });

  test("declared metrics come from the working-tree notes; a staged new metric note counts when it is on disk", async () => {
    const v = makeVault();
    v.write(EV, jsonl(ev(1, { metric: "sport.sparring" })));
    v.git(["add", EV]);
    expect((await v.exo(["check", "--staged"])).code).toBe(1);
    v.write("Metrics/sport.sparring.md", "---\ntype: metric\nmetric: sport.sparring\nvalue_type: duration\nunit: min\nagg: sum\n---\n");
    expect((await v.exo(["check", "--staged"])).code).toBe(0);
  });

  test("cross-file findings are warnings from the working tree and never fail --staged", async () => {
    const v = makeVault();
    v.write(REG_HER, jsonl(entity(2, "relay", ["push"])));
    v.git(["add", REG_HER]);
    v.git(["commit", "-q", "-m", "relay registry"]);
    v.write(REG_MAC, jsonl(entity(1, "mac", ["chest"])));
    v.git(["add", REG_MAC]);
    const r = await v.exo(["check", "--staged", "--json"]);
    expect(r.code).toBe(0);
    expect(warnings(r).map((w) => w.code)).toContain("entity-conflict");
    expect((await v.exo(["check", "--staged", "--strict"])).code).toBe(1);
  });

  test("a staged .gitkeep alone is nothing to check", async () => {
    const v = makeVault();
    v.write("Metrics/events/2026-11/.gitkeep", "");
    v.git(["add", "-A"]);
    expect((await v.exo(["check", "--staged"])).stdout).toContain("Nothing to check");
  });
});

// ---------------------------------------------------------------------------------------------

describe("exo check --staged in a vault that is a subdirectory of a larger repository", () => {
  const FIXTURE = resolve(import.meta.dir, "..", "..", "..", "fixtures", "vault");
  const FILE = "Metrics/events/2026-11/mac.jsonl";

  /** fixtures/vault copied to <tmp>/outer/<sub> (sub "" = the vault is the top level), `git init`ed. */
  function outerRepo(sub: string, commit: boolean): { top: string; vault: string } {
    const top = join(tempDir("exo-outer-"), "outer");
    const vault = sub === "" ? top : join(top, sub);
    cpSync(FIXTURE, vault, { recursive: true });
    git(top, ["init", "-q", "-b", "main"]);
    configure(top, "tester");
    if (sub !== "") writeFileSync(join(top, "README.md"), "outer\n");
    if (commit) {
      git(top, ["add", "-A"]);
      git(top, ["commit", "-q", "-m", "seed"]);
    }
    return { top, vault };
  }
  async function exo(vault: string, args: string[]): Promise<ExoRun> {
    const p = Bun.spawn(["bun", MAIN_TS, "--vault", vault, ...args], { env: { ...process.env, EXO_NOW: "2026-11-23T10:00:00.000Z" }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    let json: unknown;
    try {
      json = JSON.parse(stdout);
    } catch {
      json = undefined;
    }
    return { code, stdout, stderr, json };
  }
  const lineCount = (vault: string) => readFileSync(join(vault, FILE), "utf8").split("\n").length - 1;

  for (const [label, sub] of [
    ["a subdirectory", "vault"],
    ["two levels down", "notes/my vault"],
    ["the top level (as before)", ""],
  ] as const) {
    test(`${label}: a staged garbage line fails with the vault-relative file and line`, async () => {
      const { top, vault } = outerRepo(sub, false);
      const n = lineCount(vault);
      writeFileSync(join(vault, FILE), readFileSync(join(vault, FILE), "utf8") + "garbage\n");
      git(top, ["add", "-A"]);
      expect((await exo(vault, ["check"])).code).toBe(1);
      const r = await exo(vault, ["check", "--staged"]);
      expect(r.stdout).toContain(`error   ${FILE}:${n + 1} invalid-json`);
      expect(r.code).toBe(1);
      const j = await exo(vault, ["--json", "check", "--staged"]);
      expect((j.json as { files: number }).files).toBe(5); // every event and registry file of the vault (all new)
    });

    test(`${label}: a valid appended line passes; HEAD is read from the right path`, async () => {
      const { top, vault } = outerRepo(sub, true);
      const text = readFileSync(join(vault, FILE), "utf8");
      const last = JSON.parse(text.trimEnd().split("\n").at(-1)!) as Record<string, unknown>;
      writeFileSync(join(vault, FILE), text + JSON.stringify({ kind: "capture", id: "01M83RDET0JYHKNJ8B8FFV1NJZ", recorded_at: "2026-11-23T09:00:00.000Z", src: last.src, text: "x" }) + "\n");
      git(top, ["add", "-A"]);
      const r = await exo(vault, ["check", "--staged"]);
      expect(r.stdout).toContain("ok: 0 errors, 0 warnings, 1 file checked");
      expect(r.code).toBe(0);
      // An edited (not appended) line is still caught against HEAD.
      writeFileSync(join(vault, FILE), text.replace("boxing 90 min", "boxing 80 min"));
      git(top, ["add", "-A"]);
      const e = await exo(vault, ["--json", "check", "--staged"]);
      expect(e.code).toBe(1);
      expect((e.json as { errors: { file: string; code: string }[] }).errors).toEqual([expect.objectContaining({ file: FILE, code: "not-append-only" })]);
    });
  }

  test("staged files outside this vault are not checked", async () => {
    const { top } = outerRepo("vault", true);
    const other = join(top, "other");
    cpSync(FIXTURE, other, { recursive: true });
    writeFileSync(join(other, FILE), "garbage\n");
    git(top, ["add", "-A"]);
    const r = await exo(join(top, "vault"), ["check", "--staged"]);
    expect(r.stdout).toContain("Nothing to check");
    expect(r.code).toBe(0);
  });
});

describe("exo check --staged: only appends", () => {
  const line = (n: number, over: Rec = {}) => JSON.stringify(ev(n, over)) + "\n";
  const codes = (r: ExoRun) => failing(r).map((e) => `${e.line ?? "-"}:${e.code}`);

  /** A vault with `text` committed as the mac event file. */
  function committed(text: string): TestVault {
    const v = makeVault();
    v.write(EV, text);
    v.git(["add", EV]);
    v.git(["commit", "-q", "-m", "log"]);
    return v;
  }
  function stageText(v: TestVault, text: string, rel = EV) {
    v.write(rel, text);
    v.git(["add", "--", rel]);
  }
  const staged = (v: TestVault) => v.exo(["check", "--staged", "--json"]);

  test("a valid append passes and only counts the file", async () => {
    const v = committed(line(1));
    stageText(v, line(1) + line(2));
    const r = await staged(v);
    expect(r.code).toBe(0);
    expect(r.json).toEqual({ status: "ok", files: 1, errors: [], warnings: [] });
  });

  test("a brand-new file is validated completely", async () => {
    const v = makeVault();
    stageText(v, line(1) + "{bad\n" + line(2, { src: "relay" }));
    expect(codes(await staged(v)).sort()).toEqual(["2:invalid-json", "3:src-mismatch"]);
  });

  test("appended bad lines are rejected with real line numbers", async () => {
    const v = committed(line(1) + line(2));
    stageText(
      v,
      line(1) + line(2) + "{bad\n" + line(5, { metric: "sport.sparring" }) + line(6, { src: "relay" }) + "<<<<<<< HEAD\n" + line(7).replace("\n", "\r\n"),
    );
    expect(codes(await staged(v))).toEqual(["3:invalid-json", "4:undeclared-metric", "5:src-mismatch", "6:conflict-marker", "7:crlf-line-ending"]);
  });

  test("the final-newline rule applies to the staged file", async () => {
    const v = committed(line(1));
    stageText(v, line(1) + line(2).trimEnd());
    expect(codes(await staged(v))).toEqual(["2:missing-final-newline"]);
  });

  test("Defect A1 (check level): old undeclared metric is a warning in --staged, an error in full mode", async () => {
    const v = committed(line(1) + line(2, { metric: "sport.sparring" }));
    stageText(v, v.read(EV) + line(3));
    const r = await staged(v);
    expect(r.code).toBe(0);
    expect(warnings(r)).toContainEqual(expect.objectContaining({ file: EV, code: "older-problems" }));
    const text = await v.exo(["check", "--staged"]);
    expect(text.stdout).toContain(
      `warning ${EV} older-problems 1 older problem in the already committed part of this file; run \`exo check\` to see them`,
    );
    const full = await v.exo(["check", "--json"]);
    expect(codes(full)).toEqual(["2:undeclared-metric"]);
  });

  test("Defect A2 (check level): a committed torn line does not fail a valid append", async () => {
    const v = committed(line(1) + "{torn\n");
    stageText(v, v.read(EV) + line(3));
    expect((await staged(v)).code).toBe(0);
    expect(codes(await v.exo(["check", "--json"]))).toEqual(["2:invalid-json"]);
  });

  test("newline repair is accepted: HEAD without final newline, then newline, then new lines", async () => {
    const v = committed(line(1) + line(2).trimEnd());
    stageText(v, line(1) + line(2) + line(3));
    const r = await staged(v);
    expect(r.code).toBe(0);
    expect(warnings(r)).toEqual([]); // the missing newline is repaired by this commit, not an older problem
  });

  test("newline repair: a bad appended line is numbered after the repaired line", async () => {
    const v = committed(line(1) + line(2).trimEnd());
    stageText(v, line(1) + line(2) + "{bad\n");
    expect(codes(await staged(v))).toEqual(["3:invalid-json"]);
  });

  test("a torn last line that is continued (not newline-separated) is not an append", async () => {
    const v = committed(line(1) + line(2).trimEnd());
    stageText(v, line(1) + line(2).trimEnd() + " \n");
    expect(codes(await staged(v))).toEqual(["2:not-append-only"]);
  });

  test("Defect B: a changed committed line is rejected and named", async () => {
    const v = committed(line(1) + line(2) + line(3));
    stageText(v, line(1) + line(2, { value: 99 }) + line(3));
    const r = await staged(v);
    expect(r.code).toBe(1);
    expect(failing(r)).toEqual([expect.objectContaining({ file: EV, line: 2, code: "not-append-only" })]);
    expect(failing(r)[0]!.message).toContain("exo fix");
    expect(failing(r)[0]!.message).toContain("exo undo");
    expect((await v.exo(["check", "--staged"])).stdout).toContain(`error   ${EV}:2 not-append-only`);
  });

  test("Defect B: a removed line is rejected", async () => {
    const v = committed(line(1) + line(2) + line(3));
    stageText(v, line(1) + line(3));
    expect(codes(await staged(v))).toEqual(["2:not-append-only"]);
  });

  test("Defect B: a shrunk file (last line removed) is rejected at the first missing line", async () => {
    const v = committed(line(1) + line(2));
    stageText(v, line(1));
    expect(codes(await staged(v))).toEqual(["2:not-append-only"]);
  });

  test("Defect B: reordered lines are rejected", async () => {
    const v = committed(line(1) + line(2));
    stageText(v, line(2) + line(1));
    expect(codes(await staged(v))).toEqual(["1:not-append-only"]);
  });

  test("Defect B: an appended line together with an edit of an old line is rejected", async () => {
    const v = committed(line(1) + line(2));
    stageText(v, line(1) + line(2, { value: 5 }) + line(3));
    expect(codes(await staged(v))).toEqual(["2:not-append-only"]);
  });

  test("Defect B: deleting a valid log file is file-deleted; the summary still counts it", async () => {
    const v = committed(line(1));
    v.git(["rm", "-q", EV]);
    const r = await staged(v);
    expect(r.code).toBe(1);
    expect(failing(r)).toEqual([expect.objectContaining({ file: EV, code: "file-deleted" })]);
    expect((r.json as { files: number }).files).toBe(1);
    expect((await v.exo(["check", "--staged"])).stdout).toContain("failed: 1 error, 0 warnings, 1 file checked");
  });

  test("deleting a registry file is file-deleted too", async () => {
    const v = makeVault();
    v.write(REG_MAC, jsonl(entity(1, "mac", [])));
    v.git(["add", REG_MAC]);
    v.git(["commit", "-q", "-m", "reg"]);
    v.git(["rm", "-q", REG_MAC]);
    expect(failing(await staged(v))).toEqual([expect.objectContaining({ file: REG_MAC, code: "file-deleted" })]);
  });

  test("deleting a committed conflict copy, placeholder or stray file is allowed", async () => {
    const v = makeVault();
    const paths = ["Metrics/events/2026-11/mac 2.jsonl", "Metrics/events/2026-11/.mac.jsonl.icloud", "Metrics/events/2026-11/notes.txt"];
    for (const p of paths) v.write(p, "x\n");
    v.git(["add", "-f", "-A"]);
    v.git(["commit", "-q", "-m", "mistakes"]);
    v.git(["rm", "-q", ...paths]);
    const r = await staged(v);
    expect(r.code).toBe(0);
    expect((r.json as { files: number }).files).toBe(3);
  });

  test("a mode change with identical bytes adds nothing and passes", async () => {
    const v = committed(line(1) + "{torn\n");
    v.git(["update-index", "--chmod=+x", EV]);
    expect(v.git(["diff", "--cached", "--summary"])).toContain("mode change");
    const r = await staged(v);
    expect(r.code).toBe(0);
    expect(warnings(r)).toEqual([]);
  });

  test("a staged rename of an event file is a deletion of the old path and a new file at the new path", async () => {
    const v = committed(line(1));
    v.git(["mv", EV, "Metrics/events/2026-11/relay.jsonl"]);
    const r = await staged(v);
    expect(codes(r).sort()).toEqual(["-:file-deleted", "1:src-mismatch"].sort());
    expect((r.json as { files: number }).files).toBe(2);
  });

  test("full mode reports CRLF line endings", async () => {
    const v = makeVault();
    v.write(EV, line(1).replace("\n", "\r\n") + line(2));
    expect(codes(await v.exo(["check", "--json"]))).toEqual(["1:crlf-line-ending"]);
  });
});

// ---------------------------------------------------------------------------------------------

describe("checker (pure functions)", () => {
  const declared = new Set(["sport.boxing"]);

  test("classifyPath", () => {
    expect(classifyPath("Metrics/events/2026-11/mac.jsonl")).toEqual({ kind: "events", writer: "mac", month: "2026-11" });
    expect(classifyPath("Metrics/registry/import-wetware.jsonl")).toEqual({ kind: "registry", writer: "import-wetware" });
    expect(classifyPath("Metrics/events/.gitkeep").kind).toBe("keep");
    expect(classifyPath("Metrics/sport.boxing.md").kind).toBe("outside");
    expect(classifyPath("README.md").kind).toBe("outside");
    for (const p of ["Metrics/events/mac.jsonl", "Metrics/events/2026-13/mac.jsonl", "Metrics/events/2026-11/Mac.jsonl", "Metrics/events/2026-11/a/b.jsonl", "Metrics/registry/x/y.jsonl", "Metrics/registry/mac.json"]) {
      expect(classifyPath(p).kind).toBe("unexpected");
    }
  });

  test("checkFileContent takes text or bytes", () => {
    const text = jsonl(ev(1)) + "<<<<<<< x\n";
    const a = checkFileContent(EV, text, declared);
    const b = checkFileContent(EV, new TextEncoder().encode(text), declared);
    expect(a).toEqual(b);
    expect(a.map((f) => `${f.line}:${f.code}`)).toEqual(["2:conflict-marker"]);
    expect(a[0]!.message).not.toContain(EV); // the location is not repeated in the message
  });

  test("invalid UTF-8 bytes are reported", () => {
    const bytes = new Uint8Array([...new TextEncoder().encode(jsonl(ev(1))), 0xff, 0xfe, 0x0a]);
    expect(checkFileContent(EV, bytes, declared).some((f) => f.code === "invalid-utf8")).toBe(true);
  });

  test("buildReport and formatReport", () => {
    const warn = { severity: "warning" as const, file: "b", code: "w", message: "m" };
    const err = { severity: "error" as const, file: "a", line: 3, code: "e", message: "m" };
    expect(buildReport([warn], 1, false).status).toBe("ok");
    expect(buildReport([warn], 1, true).status).toBe("failed");
    const lines = formatReport(buildReport([warn, err], 2, false));
    expect(lines).toEqual(["error   a:3 e m", "warning b w m", "failed: 1 error, 1 warning, 2 files checked"]);
  });
});
