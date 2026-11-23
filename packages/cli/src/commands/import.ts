// `exo import wetware <export.json> [--dry-run] [--no-sync] [--map "<name>=<metric id>"]…`
//
// Thin shell around import-wetware.ts: reads and validates the export, takes the lock, loads the
// vault, plans, prints, and for a real run writes the plan with ONE applyWrite() under writer
// `import-wetware` (the clone's own exo.writer is not needed). Exit 0 for dry_run, imported and
// nothing_to_import; 1 for invalid input or a row that fails validation (nothing is written).

import { readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
import { localDate } from "@exoglia/core";
import type { Context } from "../context.ts";
import { EXIT_OK, UsageError } from "../errors.ts";
import {
  formatProblem,
  IMPORT_WRITER,
  importJson,
  parseMaps,
  parseWetwareExport,
  planImport,
  renderImportText,
  type ImportOutcome,
  type ImportProblem,
} from "../import-wetware.ts";
import { withLock } from "../lock.ts";
import { loadVault } from "../store.ts";
import { renderSyncLine } from "../sync.ts";
import { applyWrite, assertWritableRepo, newIds, warnIfNotCommitted } from "../write.ts";

const USAGE = `Usage: exo import wetware <export.json> [--dry-run] [--no-sync] [--map "<exercise name>=<metric id>"]...`;
const MAX_LISTED = 50;

function fail(what: string, problems: ImportProblem[]): never {
  const lines = problems.slice(0, MAX_LISTED).map((p) => `  ${formatProblem(p)}`);
  if (problems.length > MAX_LISTED) lines.push(`  … and ${problems.length - MAX_LISTED} more`);
  throw new UsageError(`${what}; nothing was written:\n${lines.join("\n")}`, {
    code: "invalid-import",
    details: { problems: problems.map((p) => ({ ...p, text: formatProblem(p) })) },
  });
}

interface Args {
  file: string;
  dryRun: boolean;
  noSync: boolean;
  maps: string[];
}

function parseArgs(argv: string[]): Args | "help" {
  const [source, ...rest] = argv;
  if (source === "--help" || source === "-h") return "help";
  if (source === undefined) throw new UsageError(`no import source given\n${USAGE}`);
  if (source !== "wetware") throw new UsageError(`unknown import source "${source}"; only "wetware" is supported\n${USAGE}`);
  const out: Args = { file: "", dryRun: false, noSync: false, maps: [] };
  const files: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === "--help" || a === "-h") return "help";
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--no-sync") out.noSync = true;
    else if (a === "--map") {
      const v = rest[++i];
      if (v === undefined) throw new UsageError(`--map needs "<exercise name>=<metric id>"\n${USAGE}`);
      out.maps.push(v);
    } else if (a.startsWith("--map=")) out.maps.push(a.slice("--map=".length));
    else if (a.startsWith("-") && a !== "-") throw new UsageError(`unknown option ${a}\n${USAGE}`);
    else files.push(a);
  }
  if (files.length !== 1) throw new UsageError(`expected one export file, got ${files.length}\n${USAGE}`);
  out.file = files[0]!;
  return out;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args === "help") {
    ctx.print(USAGE);
    return EXIT_OK;
  }

  // Input: everything is checked before the lock is taken.
  const path = isAbsolute(args.file) ? args.file : resolve(process.cwd(), args.file);
  let isFile = false;
  try {
    isFile = statSync(path).isFile();
  } catch {
    /* missing */
  }
  if (!isFile) throw new UsageError(`export file not found: ${args.file}`, { code: "invalid-import" });
  const parsed = parseWetwareExport(readFileSync(path, "utf8"));
  if (!parsed.ok) fail(`${args.file} is not a valid Wetware export`, parsed.problems);
  const maps = parseMaps(args.maps);
  if (!maps.ok) fail("invalid --map", maps.problems);

  const today = localDate(ctx.now().toISOString(), await ctx.defaultTz());

  const outcome = await withLock(ctx, async (): Promise<ImportOutcome> => {
    if (!args.dryRun) await assertWritableRepo(ctx); // refuse before reading or writing anything
    const vault = loadVault(ctx.root);
    const planned = planImport({
      data: parsed.value,
      fileName: basename(path),
      vault,
      now: ctx.now(),
      today,
      newId: newIds(ctx),
      maps: maps.value,
    });
    if (!planned.ok) fail("the import failed validation", planned.problems);
    const plan = planned.value;
    if (args.dryRun) return { status: "dry_run", report: plan.report };
    if (plan.empty) {
      // Nothing new; still commit what earlier writes left uncommitted, if anything.
      const res = await applyWrite(ctx, {
        writer: IMPORT_WRITER,
        notes: [],
        registryRecords: [],
        logRecords: [],
        message: "metrics: commit records left uncommitted by an earlier write",
        noSync: args.noSync,
      });
      warnIfNotCommitted(ctx, res.sync);
      return { status: "nothing_to_import", report: plan.report };
    }
    const res = await applyWrite(ctx, {
      writer: IMPORT_WRITER,
      notes: plan.notes,
      registryRecords: plan.registryRecords,
      logRecords: plan.logRecords,
      message: plan.message,
      noSync: args.noSync,
    });
    warnIfNotCommitted(ctx, res.sync);
    return {
      status: "imported",
      report: plan.report,
      capture: plan.capture!.id,
      paths: res.paths,
      commit: res.sync.commit,
      sync: renderSyncLine(res.sync),
      sync_reason: res.sync.reason,
    };
  });

  if (ctx.json) ctx.printJson(importJson(outcome));
  else for (const line of renderImportText(outcome)) ctx.print(line);
  return EXIT_OK;
}
