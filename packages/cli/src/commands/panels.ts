// `exo panels fill [--dry-run]`: a one-off that adds the default panels (core `addDefaultPanels`)
// to every metric note `Metrics/*.md` that has no `exo` block yet. Idempotent: a note with any
// `exo` block is left alone. It changes nothing else in a note, needs no writer id, takes the
// clone lock while writing, and commits nothing: review the notes and commit them yourself.

import { writeFileSync } from "node:fs";
import { addDefaultPanels, defaultPanels, parseMetricNote, parsePanelBlock } from "@exoglia/core";
import type { Context } from "../context.ts";
import { EnvironmentError, UsageError } from "../errors.ts";
import { absPath, listMetricsFiles } from "../files.ts";
import { withLock } from "../lock.ts";

export const HELP = `Usage: exo panels fill [--dry-run] [--json]

Adds the default panels for its value type to every metric note (Metrics/*.md) that has no exo
block yet, under a "## Panels" heading before the note's See also footer. Notes that already have
an exo block, and files that are not valid metric notes, are left unchanged. Nothing is committed.
  --dry-run   say what would change, write nothing
  --json      {"status":"ok","dry_run":bool,"notes":[{"path":...,"action":"added"|"would-add"|"unchanged"|"skipped",...}]}`;

type NoteReport = { path: string; action: "added" | "would-add" | "unchanged" | "skipped"; panels?: string[]; reason?: string };

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub === undefined || sub === "--help" || sub === "-h") {
    if (sub === undefined) throw new UsageError(`panels needs a subcommand\n\n${HELP}`);
    ctx.print(HELP);
    return 0;
  }
  if (sub !== "fill") throw new UsageError(`unknown panels subcommand "${sub}"; the only one is fill`);
  let dryRun = false;
  for (const a of rest) {
    if (a === "--help" || a === "-h") {
      ctx.print(HELP);
      return 0;
    } else if (a === "--dry-run") dryRun = true;
    else throw new UsageError(a.startsWith("-") ? `unknown option ${a} for exo panels fill` : `panels fill takes no arguments, got "${a}"`);
  }

  const fill = (): NoteReport[] => {
    const reports: NoteReport[] = [];
    for (const f of listMetricsFiles(ctx.root).notes) {
      if (!f.utf8Valid) {
        reports.push({ path: f.path, action: "skipped", reason: "not valid UTF-8" });
        continue;
      }
      const parsed = parseMetricNote(f.path, f.text);
      if (parsed.kind === "not-metric") {
        reports.push({ path: f.path, action: "skipped", reason: "not a metric note" });
        continue;
      }
      if (parsed.kind === "invalid") {
        reports.push({ path: f.path, action: "skipped", reason: `invalid metric note: ${parsed.problems[0]?.message ?? "?"}` });
        continue;
      }
      const r = addDefaultPanels(f.text, parsed.def);
      if (!r.changed) {
        reports.push({ path: f.path, action: "unchanged", reason: "already has exo panels" });
        continue;
      }
      const panels = defaultPanels(parsed.def).map((b) => {
        const p = parsePanelBlock(b);
        return p.ok ? (p.value.title ?? p.value.type) : "?";
      });
      if (!dryRun) {
        try {
          writeFileSync(absPath(ctx, f.path), r.text);
        } catch (e) {
          throw new EnvironmentError(`cannot write ${f.path}: ${e instanceof Error ? e.message : String(e)}`, { code: "write-failed" });
        }
      }
      reports.push({ path: f.path, action: dryRun ? "would-add" : "added", panels });
    }
    return reports;
  };

  const reports = dryRun ? fill() : await withLock(ctx, fill);
  if (ctx.json) {
    ctx.printJson({ status: "ok", dry_run: dryRun, notes: reports });
    return 0;
  }
  for (const r of reports) {
    if (r.action === "added" || r.action === "would-add")
      ctx.print(`${r.path}: ${r.action === "added" ? "added" : "would add"} ${r.panels!.length} panel${r.panels!.length === 1 ? "" : "s"} (${r.panels!.join("; ")})`);
    else ctx.print(`${r.path}: ${r.action}, ${r.reason}`);
  }
  const changed = reports.filter((r) => r.action === "added" || r.action === "would-add").length;
  ctx.print(
    dryRun
      ? `Dry run: ${changed} note${changed === 1 ? "" : "s"} would change; nothing written.`
      : `${changed} note${changed === 1 ? "" : "s"} changed; nothing committed.`,
  );
  return 0;
}
