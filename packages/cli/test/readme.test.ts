// Runs every example in README.md and docs/*.md.
//
// An example is a fenced block whose info string is `sh example` (reads only, run from the
// repository root against fixtures/vault in place) or `sh example writes` (run against a fresh
// copy of the fixtures made by `scripts/make-fixtures.ts --demo`; the docs call it
// /tmp/exo-demo and this test substitutes the real directory). In the block, `exo` stands for the
// CLI run from source. Commands are run one after the other with `sh`, so quoting and heredocs
// behave as in a terminal. A trailing `# exit N` on a command's first line says the expected exit
// code (default 0).
//
// A block directly followed by a fence with info string `text` must print exactly that on stdout
// (all its commands, in order). With info string `text normalized`, every 26-character ULID in the
// actual output is first replaced by `<id>`. Ids cannot be shown literally because they differ
// between fixture generations.
//
// Within one block, `<proposal-id>`, `<capture-id>` and `<event-id>` in a later command stand for
// the id of that kind printed by an earlier command of the same block.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDemo, isolatedGitEnv, MAIN_TS, ROOT } from "../../../scripts/make-fixtures.ts";

/** The files whose examples run, relative to the repository root. */
const DOCS = ["README.md", ...readdirSync(join(ROOT, "docs")).filter((f) => f.endsWith(".md")).sort().map((f) => `docs/${f}`)];
const NOW = "2026-11-23T10:00:00.000Z";
const DEMO_PATH = "/tmp/exo-demo";
const PLAN_DEMO_PATH = "/tmp/exo-plan-demo";
const ULID = /\b[0-9A-HJKMNP-TV-Z]{26}\b/g;

/** The commands every one of which must have at least one tested example. */
const COMMANDS = ["log", "confirm", "undo", "fix", "alias", "entity", "query", "status", "check", "hooks install", "import wetware", "metrics", "entities", "panel", "panels fill", "plan", "task", "week", "tracker"];

// --- engine begin -------------------------------------------------------------------------------

export interface Cmd {
  /** The command as typed, heredoc body included. */
  text: string;
  /** Expected exit code. */
  exit: number;
  /** `log`, `hooks install`, ... or undefined for a command that is not `exo`. */
  command: string | undefined;
}

export interface Example {
  /** The file, relative to the repository root. */
  file: string;
  /** 1-based line of the opening fence. */
  line: number;
  writes: boolean;
  cmds: Cmd[];
  expected: string | undefined;
  normalized: boolean;
}

// `<<'EOF'`, `<<EOF`, `<<-EOF`; not a run of `<` inside a quoted string.
const HEREDOC = /(?<![<'"])<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;

/** `log`, `hooks install`, `import wetware`, `panels fill`, ... for a line that starts with `exo` (after `VAR=value` assignments). */
export function commandName(line: string): string | undefined {
  const m = /^(?:[A-Z_][A-Z0-9_]*=\S+\s+)*exo((?:\s+--json|\s+--vault\s+\S+)*)\s+(\S+)(?:\s+(\S+))?/.exec(line);
  if (!m) return undefined;
  const [, , first, second] = m;
  if (first === "hooks" || first === "import" || first === "panels") return `${first} ${second ?? ""}`.trim();
  return first;
}

function parseCommands(block: string[], where: string): Cmd[] {
  const cmds: Cmd[] = [];
  for (let i = 0; i < block.length; i++) {
    let line = block[i]!;
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const exit = /\s#\s*exit\s+(\d+)\s*$/.exec(line);
    const lines = [line];
    // Backslash continuation.
    while (line.endsWith("\\") && i + 1 < block.length) {
      line = block[++i]!;
      lines.push(line);
    }
    const heredoc = HEREDOC.exec(lines[0]!);
    if (heredoc) {
      const end = heredoc[2]!;
      let closed = false;
      while (i + 1 < block.length) {
        const l = block[++i]!;
        lines.push(l);
        if (l.trim() === end) {
          closed = true;
          break;
        }
      }
      if (!closed) throw new Error(`${where}: heredoc ${end} is not closed`);
    }
    cmds.push({ text: lines.join("\n"), exit: exit ? Number(exit[1]) : 0, command: commandName(lines[0]!) });
  }
  return cmds;
}

export function parseExamples(markdown: string, file = "README.md"): Example[] {
  const lines = markdown.split("\n");
  const out: Example[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^```sh example( writes)?\s*$/.exec(lines[i]!);
    if (!open) continue;
    const start = i;
    const block: string[] = [];
    for (i++; i < lines.length && lines[i] !== "```"; i++) block.push(lines[i]!);
    if (i >= lines.length) throw new Error(`${file}:${start + 1}: example block is not closed`);
    const where = `${file}:${start + 1}`;
    let j = i + 1;
    while (j < lines.length && lines[j]!.trim() === "") j++;
    const next = /^```text( normalized)?\s*$/.exec(lines[j] ?? "");
    let expected: string | undefined;
    let normalized = false;
    if (next) {
      normalized = next[1] !== undefined;
      const body: string[] = [];
      for (j++; j < lines.length && lines[j] !== "```"; j++) body.push(lines[j]!);
      if (j >= lines.length) throw new Error(`${where}: expected-output block is not closed`);
      expected = body.length === 0 ? "" : `${body.join("\n")}\n`;
      i = j;
    }
    out.push({ file, line: start + 1, writes: open[1] !== undefined, cmds: parseCommands(block, where), expected, normalized });
  }
  return out;
}

/** The newest id of a kind printed so far, for the placeholders. */
function idsIn(output: string): { proposal?: string; capture?: string; event?: string } {
  const found: { proposal?: string; capture?: string; event?: string } = {};
  found.proposal = /proposal[ "':]+([0-9A-HJKMNP-TV-Z]{26})\b/.exec(output)?.[1];
  found.capture = /capture[ "':]+([0-9A-HJKMNP-TV-Z]{26})\b/.exec(output)?.[1];
  found.event = /"id":"([0-9A-HJKMNP-TV-Z]{26})"/.exec(output)?.[1] ?? /^\| ([0-9A-HJKMNP-TV-Z]{26}) \|/m.exec(output)?.[1];
  return found;
}

export interface Ran {
  stdout: string;
  codes: number[];
}

/**
 * Runs the commands of an example from the repository root; `demo` is the real directory behind
 * /tmp/exo-demo, or behind /tmp/exo-plan-demo when the example uses that path.
 */
export function runExample(ex: Example, env: Record<string, string>, demo: string | undefined): Ran {
  const real = demo === undefined ? undefined : realpathSync(demo);
  const shown = ex.cmds.some((c) => c.text.includes(PLAN_DEMO_PATH)) ? PLAN_DEMO_PATH : DEMO_PATH;
  const ids: { proposal?: string; capture?: string; event?: string } = {};
  let stdout = "";
  const codes: number[] = [];
  for (const cmd of ex.cmds) {
    let text = cmd.text;
    if (demo !== undefined) text = text.split(shown).join(demo);
    text = text
      .replaceAll("<proposal-id>", ids.proposal ?? "<proposal-id>")
      .replaceAll("<capture-id>", ids.capture ?? "<capture-id>")
      .replaceAll("<event-id>", ids.event ?? "<event-id>");
    const r = Bun.spawnSync(["sh", "-c", `exo() { bun "$EXO_MAIN" "$@"; }\n${text}`], { cwd: ROOT, env, stdin: "ignore" });
    let out = r.stdout.toString();
    if (demo !== undefined) {
      for (const d of new Set([real!, demo])) out = out.split(d).join(shown);
    }
    Object.assign(ids, Object.fromEntries(Object.entries(idsIn(out)).filter(([, v]) => v !== undefined)));
    stdout += out;
    codes.push(r.exitCode ?? -1);
    if ((r.exitCode ?? -1) !== cmd.exit) {
      throw new Error(
        `${ex.file}:${ex.line}: \`${cmd.text.split("\n")[0]}\` exited ${r.exitCode}, expected ${cmd.exit}\nstdout:\n${out}\nstderr:\n${r.stderr.toString()}`,
      );
    }
  }
  return { stdout, codes };
}

// --- engine end ---------------------------------------------------------------------------------

const examples = DOCS.flatMap((f) => parseExamples(readFileSync(join(ROOT, f), "utf8"), f));

const cfgDir = mkdtempSync(join(tmpdir(), "exo-readme-cfg-"));
const temps: string[] = [cfgDir];
const baseEnv = { ...isolatedGitEnv(cfgDir), EXO_NOW: NOW, EXO_NO_SYNC: "1", EXO_MAIN: MAIN_TS };

function status(): string {
  const r = Bun.spawnSync(["git", "status", "--porcelain", "--untracked-files=all", "--", "fixtures"], { cwd: ROOT, env: baseEnv });
  return r.stdout.toString();
}
const before = status();

afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});

describe("examples in README.md and docs/", () => {
  test("the docs have examples", () => {
    expect(examples.length).toBeGreaterThan(0);
  });

  test("every command has at least one tested example", () => {
    const covered = new Map<string, number>();
    for (const ex of examples) for (const c of ex.cmds) if (c.command) covered.set(c.command, (covered.get(c.command) ?? 0) + 1);
    const missing = COMMANDS.filter((c) => !covered.has(c));
    expect(missing).toEqual([]);
  });

  for (const ex of examples) {
    const title = ex.cmds[0]?.text.split("\n")[0] ?? "(empty)";
    test(`${ex.file}:${ex.line} ${ex.writes ? "[writes] " : ""}${title}`, () => {
      let demo: string | undefined;
      if (ex.writes) {
        const parent = mkdtempSync(join(tmpdir(), "exo-readme-demo-"));
        temps.push(parent);
        demo = createDemo(join(parent, "vault"), { plan: ex.cmds.some((c) => c.text.includes(PLAN_DEMO_PATH)) });
      }
      const ran = runExample(ex, baseEnv, demo);
      if (ex.expected !== undefined) {
        const actual = ex.normalized ? ran.stdout.replace(ULID, "<id>") : ran.stdout;
        expect(actual).toBe(ex.expected);
      }
    });
  }

  test("reading examples leave the repository clean", () => {
    expect(status()).toBe(before);
  });
});
