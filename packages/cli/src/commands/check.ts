// `exo check [--staged] [--strict]`: validates event and registry files. Takes no lock, never
// writes, needs no writer id. The rules live in ../checker.ts; this file gathers the inputs
// (working tree, or the staged content read from the git index) and prints.

import {
  buildReport,
  checkFileContent,
  checkNotes,
  checkVault,
  classifyPath,
  formatReport,
  reportJson,
  wholeLogWarnings,
  type Finding,
} from "../checker.ts";
import type { Context } from "../context.ts";
import { EnvironmentError, EXIT_OK, EXIT_USAGE, UsageError } from "../errors.ts";
import { gitEnv, runGit } from "../git.ts";
import { loadVault } from "../store.ts";

const USAGE = `Usage: exo check [--staged] [--strict]

Validates Metrics/events/ and Metrics/registry/ (and the metric notes they depend on).
  --staged   only the staged event and registry files, read from the git index
  --strict   warnings (registry conflicts, dangling targets, duplicate ids) also fail
Exit codes: 0 ok, 1 findings, 2 environment problem.`;

/** Staged paths (added, copied, modified, renamed) under Metrics/events/ and Metrics/registry/. */
async function stagedPaths(ctx: Context): Promise<string[]> {
  const r = await runGit(ctx.root, [
    "diff",
    "--cached",
    "--name-only",
    "-z",
    "--no-renames",
    "--diff-filter=ACMR",
    "--",
    "Metrics/events/",
    "Metrics/registry/",
  ]);
  if (r.code !== 0) throw new EnvironmentError(`git diff --cached failed: ${r.stderr.trim()}`, { code: "git-failed" });
  return r.stdout.split("\0").filter((p) => p !== "");
}

/** The bytes of a path as staged in the index (stage 0). */
async function stagedBytes(ctx: Context, path: string): Promise<Uint8Array | string> {
  const p = Bun.spawn(["git", "cat-file", "blob", `:${path}`], {
    cwd: ctx.root,
    env: gitEnv(),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) return err.trim() || `git cat-file exited ${code}`;
  return new Uint8Array(out);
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
    } else throw new UsageError(`exo check: unknown argument "${a}"\n\n${USAGE}`);
  }

  if (!staged) {
    const { findings, files } = checkVault(loadVault(ctx.root));
    return emit(ctx, findings, files, strict);
  }

  const paths = (await stagedPaths(ctx)).filter((p) => classifyPath(p).kind !== "keep");
  if (paths.length === 0) {
    if (ctx.json) ctx.printJson(reportJson(buildReport([], 0, strict)));
    else ctx.print("Nothing to check: no event or registry files are staged.");
    return EXIT_OK;
  }

  // Metric notes and the whole-log warnings come from the working tree; the files themselves
  // from the index.
  const vault = loadVault(ctx.root);
  const notes = checkNotes(vault.files.notes);
  const findings: Finding[] = [];
  for (const path of paths) {
    const content = await stagedBytes(ctx, path);
    if (typeof content === "string") {
      findings.push({ severity: "error", file: path, code: "unreadable", message: `cannot read the staged content: ${content}` });
      continue;
    }
    findings.push(...checkFileContent(path, content, notes.declared));
  }
  // Working-tree findings that need the whole log never fail a commit (unless --strict).
  findings.push(...notes.problems.map((f): Finding => ({ ...f, severity: "warning" })));
  findings.push(...wholeLogWarnings(vault, notes.problems));
  return emit(ctx, findings, paths.length, strict);
}
