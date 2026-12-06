// `exo hooks install [--force]`: writes the pre-commit hook that runs `exo check --staged`.

import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Context } from "../context.ts";
import { EnvironmentError, EXIT_OK, UsageError } from "../errors.ts";
import { runGit } from "../git.ts";
import { VERSION } from "../version.ts";

const USAGE = `Usage: exo hooks install [--force]

Writes the pre-commit hook into the clone's hooks directory (git rev-parse --git-path hooks).
The hook runs "exo check --staged" only when files under Metrics/events/, Metrics/registry/ or Plan/tracker/
are staged or deleted; every other commit passes untouched and needs no bun.
  --force   replace a pre-commit hook that exo did not write (the old one is saved as
            pre-commit.before-exo)`;

/** Identifies a hook written by exo; re-running `install` replaces a file that has it. */
export const HOOK_MARKER = "# exo-hook: pre-commit";

/** The POSIX sh script. */
export function hookScript(version: string = VERSION): string {
  return `#!/bin/sh
${HOOK_MARKER} (written by "exo hooks install", exo ${version}; re-run it to update)
#
# Validates staged metrics and tracker log files with "exo check --staged". Commits that stage
# nothing under Metrics/events/, Metrics/registry/ or Plan/tracker/ pass untouched and need neither
# bun nor exo.
# EXO_BIN overrides the script to run (tests run the CLI from source).

# NUL-separated names, so every file name is handled; .gitkeep files do not count.
staged=$(git diff --cached --name-only -z --no-renames --diff-filter=ACDMR -- Metrics/events/ Metrics/registry/ Plan/tracker/ \\
  | tr '\\000' '\\n' | grep -v '/\\.gitkeep$' | head -n 1)
[ -n "$staged" ] || exit 0

root=$(git rev-parse --show-toplevel 2>/dev/null) || root=$(pwd)

# Commits made from GUI apps (Obsidian) do not inherit the shell's PATH.
bun=$(command -v bun 2>/dev/null)
if [ -z "$bun" ]; then
  for candidate in "$HOME/.bun/bin/bun" /opt/homebrew/bin/bun /usr/local/bin/bun; do
    if [ -x "$candidate" ]; then
      bun=$candidate
      break
    fi
  done
fi
if [ -z "$bun" ]; then
  echo "exo: commit rejected. Metrics files are staged and bun is required to check them, but bun was not found." >&2
  echo "exo: install it with: curl -fsSL https://bun.sh/install | bash" >&2
  echo "exo: (commits that stage no file under Metrics/events/, Metrics/registry/ or Plan/tracker/ do not need bun)" >&2
  exit 1
fi

exo=\${EXO_BIN:-$root/Metrics/tools/exo.js}
if [ ! -f "$exo" ]; then
  echo "exo: commit rejected. Metrics files are staged but $exo does not exist, so they cannot be checked." >&2
  echo "exo: pull the vault's Metrics/tools/exo.js (it is committed to the repository) and commit again." >&2
  exit 1
fi

"$bun" "$exo" --vault "$root" check --staged
exit $?
`;
}

async function hooksDir(ctx: Context): Promise<string> {
  const r = await runGit(ctx.root, ["rev-parse", "--git-path", "hooks"]);
  if (r.code !== 0 || !r.stdout.trim()) {
    throw new EnvironmentError(`cannot locate the hooks directory: ${r.stderr.trim()}`, { code: "git-failed" });
  }
  return resolve(ctx.root, r.stdout.trim());
}

function realOrSelf(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** `<path>`, else `<path>.2`, `<path>.3`, ...: a name that does not exist yet. */
function freeName(path: string): string {
  if (!exists(path)) return path;
  for (let i = 2; ; i++) if (!exists(`${path}.${i}`)) return `${path}.${i}`;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const sub = argv[0];
  if (sub === "--help" || sub === "-h") {
    ctx.print(USAGE);
    return EXIT_OK;
  }
  if (sub === undefined) throw new UsageError(`hooks: missing subcommand (install)\n\n${USAGE}`);
  if (sub !== "install") throw new UsageError(`hooks: unknown subcommand "${sub}" (install)\n\n${USAGE}`);
  let force = false;
  for (const a of argv.slice(1)) {
    if (a === "--force") force = true;
    else if (a === "--help" || a === "-h") {
      ctx.print(USAGE);
      return EXIT_OK;
    } else throw new UsageError(`hooks install: unknown argument "${a}"\n\n${USAGE}`);
  }

  // The hook looks for staged files relative to the repository's top level, so it only works
  // when the vault IS that top level.
  const top = await runGit(ctx.root, ["rev-parse", "--show-toplevel"]);
  const topPath = top.code === 0 ? top.stdout.trim() : "";
  if (topPath && realOrSelf(topPath) !== realOrSelf(ctx.root)) {
    throw new EnvironmentError(
      `the vault ${ctx.root} is not the top level of its git repository (${topPath}); ` +
        `the pre-commit hook only works for a vault at the top level. Nothing installed.`,
      { code: "vault-not-toplevel" },
    );
  }

  const dir = await hooksDir(ctx);
  const target = resolve(dir, "pre-commit");
  let replaced: "none" | "exo" | "foreign" = "none";
  let backup: string | undefined;

  if (exists(target)) {
    let text = "";
    try {
      text = readFileSync(target, "utf8");
    } catch {
      /* unreadable or a dangling symlink: treated as foreign */
    }
    if (text.includes(HOOK_MARKER)) replaced = "exo";
    else if (!force) {
      throw new UsageError(
        `${target} already exists and was not written by exo; leaving it alone. ` +
          `Run "exo hooks install --force" to replace it (the old hook is saved as pre-commit.before-exo), ` +
          `or add a call to "exo check --staged" to it yourself.`,
        { code: "foreign-hook", details: { path: target } },
      );
    } else {
      backup = freeName(`${target}.before-exo`);
      renameSync(target, backup);
      replaced = "foreign";
    }
  }

  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, hookScript(), { mode: 0o755 });
    chmodSync(tmp, 0o755);
    renameSync(tmp, target); // also replaces a symlink with a file
  } catch (e) {
    rmSync(tmp, { force: true });
    throw new EnvironmentError(`cannot write ${target}: ${e instanceof Error ? e.message : String(e)}`, { code: "write-failed" });
  }

  if (ctx.json) {
    ctx.printJson({ status: "installed", path: target, replaced, ...(backup === undefined ? {} : { backup }) });
  } else {
    ctx.print(`${replaced === "exo" ? "Updated" : "Installed"} pre-commit hook: ${target}`);
    if (backup !== undefined) ctx.print(`Saved the previous hook as ${backup}`);
  }
  return EXIT_OK;
}
