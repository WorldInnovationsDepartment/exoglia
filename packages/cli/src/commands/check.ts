// `exo check [--staged] [--strict]`: validates event and registry files. Takes no lock, never
// writes, needs no writer id. The rules live in ../checker.ts; this file gathers the inputs
// (working tree, or the staged content read from the git index) and prints.

import {
  buildReport,
  checkStagedChange,
  crlfFindings,
  checkNotes,
  checkVault,
  checkFileContent,
  classifyPath,
  formatReport,
  reportJson,
  wholeLogWarnings,
  type Finding,
} from "../checker.ts";
import type { Context } from "../context.ts";
import { EnvironmentError, EXIT_OK, EXIT_USAGE, UsageError } from "../errors.ts";
import { blobBytes as gitBlobBytes, runGit } from "../git.ts";
import { loadVault } from "../store.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const USAGE = `Usage: exo check [--staged] [--strict]

Validates Metrics/events/ and Metrics/registry/ (and the metric notes they depend on).
  --staged   only what the commit adds to staged event and registry files (HEAD against the git
             index); lines may only be appended, never edited, removed or deleted
  --strict   warnings (registry conflicts, dangling targets, duplicate ids) also fail
Exit codes: 0 ok, 1 findings, 2 environment problem.`;

/**
 * Where the vault root sits below the repository's top level (`""` when it is the top level,
 * else e.g. `"notes/vault/"`). Paths in git's output and in `<rev>:<path>` specs are relative to
 * the top level; the checker works with vault-relative paths.
 */
async function vaultPrefix(ctx: Context): Promise<string> {
  const r = await runGit(ctx.root, ["rev-parse", "--show-prefix"]);
  if (r.code !== 0) throw new EnvironmentError(`git rev-parse --show-prefix failed: ${r.stderr.trim()}`, { code: "git-failed" });
  return r.stdout.replace(/\r?\n$/, "");
}

/**
 * Staged paths (any status; a rename shows as delete plus add) under this vault's
 * Metrics/events/ and Metrics/registry/, vault-relative.
 */
async function stagedPaths(ctx: Context, prefix: string): Promise<{ path: string; deleted: boolean; added: boolean }[]> {
  // Pathspecs are relative to the working directory (the vault root), output paths to the top level.
  const r = await runGit(ctx.root, ["diff", "--cached", "--name-status", "-z", "--no-renames", "--", "Metrics/events/", "Metrics/registry/", "Plan/tracker/"]);
  if (r.code !== 0) throw new EnvironmentError(`git diff --cached failed: ${r.stderr.trim()}`, { code: "git-failed" });
  const parts = r.stdout.split("\0");
  const out: { path: string; deleted: boolean; added: boolean }[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const top = parts[i + 1]!;
    if (!top.startsWith(prefix)) continue;
    out.push({ path: top.slice(prefix.length), deleted: parts[i]!.startsWith("D"), added: parts[i]!.startsWith("A") });
  }
  return out;
}

/** Every file under Plan/tracker/, vault-relative (hidden files left out). */
function trackerPaths(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of entries) {
      if (d.name.startsWith(".") && d.name !== ".gitkeep") continue;
      const p = `${rel}/${d.name}`;
      if (d.isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk("Plan/tracker");
  return out.sort();
}

/** The bytes of a blob (`:path` is the index, `HEAD:path` the last commit; top-level paths), or an error text. */
function blobBytes(ctx: Context, spec: string): Promise<Uint8Array | string> {
  return gitBlobBytes(ctx.root, spec);
}

function emit(ctx: Context, findings: Finding[], files: number, strict: boolean): number {
  const report = buildReport(findings, files, strict);
  if (ctx.json) ctx.printJson(reportJson(report));
  else for (const line of formatReport(report)) ctx.print(line);
  return report.status === "ok" ? EXIT_OK : EXIT_USAGE;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  let staged = false;
  let strict = false;
  for (const a of argv) {
    if (a === "--staged") staged = true;
    else if (a === "--strict") strict = true;
    else if (a === "--help" || a === "-h") {
      ctx.print(USAGE);
      return EXIT_OK;
    } else throw new UsageError(`check: unknown argument "${a}"\n\n${USAGE}`);
  }

  if (!staged) {
    const vault = loadVault(ctx.root);
    const { findings, files } = checkVault(vault);
    for (const f of [...vault.files.events, ...vault.files.registry]) {
      try {
        findings.push(...crlfFindings(f.path, readFileSync(join(ctx.root, f.path))));
      } catch {
        /* unreadable files are reported by the loader */
      }
    }
    const tracker = trackerPaths(ctx.root);
    for (const p of tracker) {
      const c = classifyPath(p);
      if (c.kind === "keep") continue;
      if (c.kind === "unexpected") {
        findings.push(c.finding);
        continue;
      }
      try {
        const bytes = readFileSync(join(ctx.root, p));
        findings.push(...checkFileContent(p, bytes, new Set()), ...crlfFindings(p, bytes));
      } catch (e) {
        findings.push({ severity: "error", file: p, code: "unreadable", message: `${p}: cannot be read (${(e as NodeJS.ErrnoException).code ?? "error"})` });
      }
    }
    return emit(ctx, findings, files + tracker.length, strict);
  }

  const prefix = await vaultPrefix(ctx);
  const paths = (await stagedPaths(ctx, prefix)).filter((p) => classifyPath(p.path).kind !== "keep");
  if (paths.length === 0) {
    if (ctx.json) ctx.printJson(reportJson(buildReport([], 0, strict)));
    else ctx.print("Nothing to check: no event or registry files are staged.");
    return EXIT_OK;
  }

  // Metric notes and the whole-log warnings come from the working tree; the files themselves
  // from HEAD and the index: only what the commit adds is validated, and it may only add.
  const vault = loadVault(ctx.root);
  const notes = checkNotes(vault.files.notes);
  const findings: Finding[] = [];
  for (const { path, deleted, added } of paths) {
    let staged: Uint8Array | undefined;
    if (!deleted) {
      const b = await blobBytes(ctx, `:${prefix}${path}`);
      if (typeof b === "string") {
        findings.push({ severity: "error", file: path, code: "unreadable", message: `cannot read the staged content: ${b}` });
        continue;
      }
      staged = b;
    }
    let head: Uint8Array | undefined;
    if (!added) {
      const b = await blobBytes(ctx, `HEAD:${prefix}${path}`);
      if (typeof b === "string") {
        findings.push({ severity: "error", file: path, code: "unreadable", message: `cannot read the committed content: ${b}` });
        continue;
      }
      head = b;
    }
    findings.push(...checkStagedChange(path, head, staged, notes.declared));
  }
  // Working-tree findings that need the whole log never fail a commit (unless --strict).
  findings.push(...notes.problems.map((f): Finding => ({ ...f, severity: "warning" })));
  findings.push(...wholeLogWarnings(vault, notes.problems));
  return emit(ctx, findings, paths.length, strict);
}
