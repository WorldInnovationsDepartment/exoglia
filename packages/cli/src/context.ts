// The context every command receives: where the vault is, where its git dir is, the clock,
// the default time zone, output helpers and the (lazy) writer id.
//
// Reading commands never call `writerId()`, so they work in a clone without one.

import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { EnvironmentError, UsageError } from "./errors.ts";
import { runGit } from "./git.ts";

export const WRITER_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export interface Output {
  write(text: string): void;
}

export interface Context {
  /** Absolute path of the vault root (the git work tree top level, or `--vault`). */
  readonly root: string;
  /** Absolute git dir (`git rev-parse --absolute-git-dir`); may be outside the work tree. */
  readonly gitDir: string;
  /** Absolute path of `<root>/Metrics`. */
  readonly metricsDir: string;
  /** `--json` was given. */
  readonly json: boolean;
  /** Environment the command runs with (process.env unless a test injects one). */
  readonly env: NodeJS.ProcessEnv;
  /** Current instant: `EXO_NOW` when set, else the real clock. */
  now(): Date;
  /** `git config --get exo.tz`, else the system zone. Validated IANA name. */
  defaultTz(): Promise<string>;
  /** Writer id from `git config --local exo.writer`; throws EnvironmentError when missing/invalid. */
  writerId(): Promise<string>;
  /** Prints a line (newline added) on stdout. */
  print(line: string): void;
  /** Prints a line (newline added) on stderr. */
  warn(line: string): void;
  /** Prints one JSON object on stdout (one line). */
  printJson(value: unknown): void;
  readonly stdout: Output;
  readonly stderr: Output;
}

export interface ContextOptions {
  /** `--vault <path>`; resolved against `cwd`. */
  vault?: string;
  json?: boolean;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stdout?: Output;
  stderr?: Output;
}

/** Parses EXO_NOW: an ISO-8601 instant with `Z` or an offset. */
export function parseExoNow(raw: string): Date {
  const re = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
  const d = new Date(raw);
  if (!re.test(raw) || Number.isNaN(d.getTime())) {
    throw new EnvironmentError(
      `EXO_NOW must be an ISO-8601 instant with Z or an offset (e.g. 2026-11-23T10:00:00.000Z), got "${raw}"`,
      { code: "bad-exo-now" },
    );
  }
  return d;
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Reads and validates the writer id of the clone at `root`. */
export async function readWriterId(root: string): Promise<string> {
  const r = await runGit(root, ["config", "--local", "--get", "exo.writer"]);
  const value = r.code === 0 ? r.stdout.trim() : "";
  const how =
    "Set it once per clone with: git config --local exo.writer <id>  " +
    "(lower case letters, digits and '-', 1-32 characters, e.g. mac or relay)";
  if (r.code !== 0 && r.code !== 1) {
    throw new EnvironmentError(`cannot read git config exo.writer: ${r.stderr.trim()}`, { code: "no-writer" });
  }
  if (!value) {
    throw new EnvironmentError(`No writer id configured for this clone; refusing to write. ${how}`, {
      code: "no-writer",
    });
  }
  if (!WRITER_ID_RE.test(value)) {
    throw new EnvironmentError(
      `Invalid writer id "${value}" in git config exo.writer (must match ^[a-z0-9][a-z0-9-]{0,31}$); refusing to write. ${how}`,
      { code: "invalid-writer" },
    );
  }
  return value;
}

const processOut: Output = { write: (t) => void process.stdout.write(t) };
const processErr: Output = { write: (t) => void process.stderr.write(t) };

/**
 * Builds the context. Locates the vault and its git dir (EnvironmentError when the path is
 * not inside a git work tree or has no `Metrics/` folder) and validates EXO_NOW. Everything that needs git config is lazy.
 */
export async function createContext(opts: ContextOptions = {}): Promise<Context> {
  const env = opts.env ?? process.env;
  const cwd = opts.cwd ?? process.cwd();
  const stdout = opts.stdout ?? processOut;
  const stderr = opts.stderr ?? processErr;

  let root: string;
  if (opts.vault !== undefined) {
    if (opts.vault === "") throw new UsageError("--vault needs a path");
    const p = isAbsolute(opts.vault) ? opts.vault : resolve(cwd, opts.vault);
    let isDir = false;
    try {
      isDir = statSync(p).isDirectory();
    } catch {
      /* missing */
    }
    if (!isDir) throw new EnvironmentError(`--vault ${opts.vault}: not a directory`, { code: "not-a-vault" });
    const inside = await runGit(p, ["rev-parse", "--is-inside-work-tree"]);
    if (inside.code !== 0 || inside.stdout.trim() !== "true") {
      throw new EnvironmentError(`--vault ${opts.vault}: not inside a git work tree`, { code: "not-a-vault" });
    }
    root = realpathSync(p);
  } else {
    const top = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
    if (top.code !== 0 || !top.stdout.trim()) {
      throw new EnvironmentError(
        `${cwd} is not inside a git work tree; run exo inside the vault or pass --vault <path>`,
        { code: "not-a-vault" },
      );
    }
    root = realpathSync(top.stdout.trim());
  }

  // A vault has a Metrics/ folder (empty is fine). Without one the path is almost certainly wrong,
  // and reading commands would report an empty vault instead of saying so.
  let hasMetrics = false;
  try {
    hasMetrics = statSync(join(root, "Metrics")).isDirectory();
  } catch {
    /* missing */
  }
  if (!hasMetrics) {
    throw new EnvironmentError(
      `${root} has no Metrics/ folder, so it is not an exo vault${opts.vault !== undefined ? ` (check the --vault path ${opts.vault})` : ""}. ` +
        "Run exo inside the vault or pass --vault <vault root>; in a new vault, create the folder first (mkdir Metrics)",
      { code: "not-a-vault" },
    );
  }

  const gd = await runGit(root, ["rev-parse", "--absolute-git-dir"]);
  if (gd.code !== 0 || !gd.stdout.trim()) {
    throw new EnvironmentError(`cannot locate the git dir of ${root}: ${gd.stderr.trim()}`, { code: "not-a-vault" });
  }
  const gitDir = gd.stdout.trim();

  const fixedNow = env.EXO_NOW !== undefined && env.EXO_NOW !== "" ? parseExoNow(env.EXO_NOW) : undefined;

  let writerP: Promise<string> | undefined;
  let tzP: Promise<string> | undefined;

  const ctx: Context = {
    root,
    gitDir,
    metricsDir: join(root, "Metrics"),
    json: opts.json ?? false,
    env,
    stdout,
    stderr,
    now: () => (fixedNow ? new Date(fixedNow.getTime()) : new Date()),
    writerId: () => {
      writerP ??= readWriterId(root);
      // A failed read is not cached as a rejection forever: callers may fix config and retry.
      writerP.catch(() => {
        writerP = undefined;
      });
      return writerP;
    },
    defaultTz: () => {
      tzP ??= (async () => {
        const r = await runGit(root, ["config", "--get", "exo.tz"]);
        const configured = r.code === 0 ? r.stdout.trim() : "";
        if (configured) {
          if (!isValidTimeZone(configured)) {
            throw new EnvironmentError(`git config exo.tz is "${configured}", which is not a valid IANA time zone`, {
              code: "bad-tz",
            });
          }
          return configured;
        }
        const sys = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return sys && isValidTimeZone(sys) ? sys : "UTC";
      })();
      return tzP;
    },
    print: (line) => stdout.write(`${line}\n`),
    warn: (line) => stderr.write(`${line}\n`),
    printJson: (value) => stdout.write(`${JSON.stringify(value)}\n`),
  };
  return ctx;
}
