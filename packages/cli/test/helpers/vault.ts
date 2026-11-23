// A throwaway vault for command tests: a git repo with the six real metric notes, a writer id
// and a fixed clock. Runs the CLI from source as a child process, the way an agent would.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { realNotes } from "../../../core/test/helpers/metric-notes.ts";
import { configure, git, gitOut, MAIN_TS, read, tempDir, write } from "./repo.ts";

/** Monday 2026-11-23, 12:00 in Kyiv (ISO week 2026-W48). */
export const TEST_NOW = "2026-11-23T10:00:00.000Z";

export interface ExoRun {
  code: number;
  stdout: string;
  stderr: string;
  /** stdout parsed as JSON (only when it is one JSON value), else undefined. */
  json: unknown;
}

export interface TestVault {
  root: string;
  /** Runs `exo --vault <root> ...args`. `stdin` is the batch for `exo log`. */
  exo(args: string[], opts?: { stdin?: string; env?: Record<string, string | undefined> }): Promise<ExoRun>;
  read(rel: string): string;
  write(rel: string, text: string): void;
  exists(rel: string): boolean;
  /** Parsed lines of a JSONL file ([] when it does not exist). */
  lines(rel: string): Record<string, unknown>[];
  git(args: string[]): string;
}

export interface VaultOptions {
  /** Writer id (`git config --local exo.writer`). Default "mac"; null leaves it unset. */
  writer?: string | null;
  /** `git config --local exo.tz`. Default "Europe/Kyiv"; null leaves it unset. */
  tz?: string | null;
  /** EXO_NOW for every run. Default TEST_NOW. */
  now?: string;
  /** Write the six real metric notes. Default true. */
  notes?: boolean;
}

export function makeVault(opts: VaultOptions = {}): TestVault {
  const root = tempDir("exo-vault-");
  git(root, ["init", "-q", "-b", "main"]);
  configure(root, "tester");
  if (opts.notes !== false) for (const n of realNotes()) write(join(root, n.path), n.text);
  write(join(root, "Metrics/events/.gitkeep"), "");
  write(join(root, "Metrics/registry/.gitkeep"), "");
  write(join(root, "README.md"), "test vault\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "seed"]);
  const writer = opts.writer === undefined ? "mac" : opts.writer;
  if (writer !== null) git(root, ["config", "--local", "exo.writer", writer]);
  const tz = opts.tz === undefined ? "Europe/Kyiv" : opts.tz;
  if (tz !== null) git(root, ["config", "--local", "exo.tz", tz]);
  const now = opts.now ?? TEST_NOW;

  return {
    root,
    async exo(args, o = {}) {
      const env: Record<string, string | undefined> = { ...process.env, EXO_NOW: now, EXO_NO_SYNC: "1", ...o.env };
      const p = Bun.spawn(["bun", MAIN_TS, "--vault", root, ...args], {
        env,
        stdin: o.stdin === undefined ? "ignore" : new TextEncoder().encode(o.stdin),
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
    },
    read: (rel) => read(join(root, rel)),
    write: (rel, text) => write(join(root, rel), text),
    exists: (rel) => existsSync(join(root, rel)),
    lines(rel) {
      const p = join(root, rel);
      if (!existsSync(p)) return [];
      return read(p)
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => JSON.parse(l) as Record<string, unknown>);
    },
    git: (args) => gitOut(root, args),
  };
}
