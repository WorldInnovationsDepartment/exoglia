// `exo panel <note-path>#<index|title> [--timeout S] [--json]`: runs one `exo` block of a note the
// way the Obsidian plugin does (core `runPanel`: same parser, same parameters from the note's
// properties, same validator and row limit) and prints its rows or the error the panel would show.
// Read-only: no lock, no writer id, no writes. Like `exo query`, the query runs in a supervised
// child process with a time and output limit.

import { readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import {
  formatMarkdownTable,
  panelToday,
  parseNotePanels,
  readerNotice,
  rowsToObjects,
  runPanel,
  selectNotePanel,
  type NotePanel,
  type PanelRun,
} from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { loadVault, openDb, readerWarning } from "../store.ts";
import { planRowsIfNamed } from "../plan-cli.ts";
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_SECONDS,
  parseMaxBytes,
  parseTimeout,
  PARENT_PID_ENV,
  startWatchdog,
  supervise,
  WORKER_HEAP_LIMIT_BYTES,
} from "./query.ts";

export const HELP = `Usage: exo panel <note-path>#<index|title> [--timeout S] [--json]

Runs one exo block of a note as the Obsidian panel would and prints its rows, or the error the
panel would show. The panel is chosen by its number in the note (1 = first exo block) or its
title; a note with a single panel needs no #. The note path is relative to the vault root (else to
the current directory). :from, :to, :today and the note's properties are bound as parameters.
  --timeout S seconds before the query is stopped (default ${DEFAULT_TIMEOUT_SECONDS}, or EXO_QUERY_TIMEOUT)
  --json      {"status":"ok","panel":{...},"params":{...},"columns":[...],"rows":[{...}],"truncated":bool,
              "data_as_of":...,"notices":[...],"chart":{...}}`;

/** Splits `note#selector` at the last `#`. */
export function splitTarget(target: string): { note: string; selector: string } {
  const i = target.lastIndexOf("#");
  return i < 0 ? { note: target, selector: "" } : { note: target.slice(0, i), selector: target.slice(i + 1) };
}

function findNote(ctx: Context, note: string): string {
  if (note === "") throw new UsageError("panel needs a note path, e.g. Metrics/dashboards/Sport.md#1");
  const candidates = isAbsolute(note) ? [note] : [resolve(ctx.root, note), resolve(process.cwd(), note)];
  for (const c of candidates) {
    try {
      if (statSync(c).isFile()) return c;
    } catch {
      /* try the next one */
    }
  }
  throw new UsageError(`cannot find the note ${note}${isAbsolute(note) ? "" : " (looked in the vault root and the current directory)"}`);
}

function panelLabel(p: NotePanel): string {
  return p.title === null ? `panel ${p.index}` : `panel ${p.index} ("${p.title}")`;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const positional: string[] = [];
  let timeoutRaw: string | undefined;
  let terminated = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (terminated) positional.push(a);
    else if (a === "--") terminated = true;
    else if (a === "--help" || a === "-h") {
      ctx.print(HELP);
      return 0;
    } else if (a === "--timeout") {
      const v = argv[++i];
      if (v === undefined) throw new UsageError("--timeout needs a number of seconds");
      timeoutRaw = v;
    } else if (a.startsWith("--timeout=")) timeoutRaw = a.slice("--timeout=".length);
    else if (a.startsWith("-") && a !== "-") throw new UsageError(`unknown option ${a} for exo panel`);
    else positional.push(a);
  }
  if (positional.length !== 1) throw new UsageError(`panel takes one argument, <note-path>#<index|title>; got ${positional.length}\n\n${HELP}`);

  const timeoutSeconds =
    timeoutRaw !== undefined
      ? parseTimeout(timeoutRaw, "--timeout")
      : ctx.env.EXO_QUERY_TIMEOUT
        ? parseTimeout(ctx.env.EXO_QUERY_TIMEOUT, "EXO_QUERY_TIMEOUT")
        : DEFAULT_TIMEOUT_SECONDS;
  const maxBytes = ctx.env.EXO_QUERY_MAX_BYTES ? parseMaxBytes(ctx.env.EXO_QUERY_MAX_BYTES) : DEFAULT_MAX_OUTPUT_BYTES;

  // Argument and note errors are reported without starting a worker.
  const { note, selector } = splitTarget(positional[0]!);
  const abs = findNote(ctx, note);
  const parsed = parseNotePanels(readFileSync(abs, "utf8"), note);
  const picked = selectNotePanel(parsed.panels, selector);
  if (!picked.ok) throw new UsageError(`${note}: ${picked.problems[0]!.message}`, { code: picked.problems[0]!.code });
  if (parsed.problems.length > 0) throw new UsageError(`${note}: ${parsed.problems[0]!.message}`, { code: "bad-front-matter" });

  if (ctx.env.EXO_QUERY_WORKER !== "1") return supervise(ctx, "panel", argv, timeoutSeconds, maxBytes);

  const stopWatchdog = startWatchdog(ctx.root, ctx.env[PARENT_PID_ENV], timeoutSeconds);
  try {
    const vault = loadVault(ctx.root);
    for (const p of vault.problems) ctx.warn(readerWarning(p));
    const db = await openDb(vault, await planRowsIfNamed(ctx, picked.value.source));
    try {
      db.exec(`pragma hard_heap_limit = ${WORKER_HEAP_LIMIT_BYTES}`);
      const today = panelToday(ctx.now(), await ctx.defaultTz());
      const r = runPanel({
        source: { db, dataAsOf: vault.dataAsOf, notices: vault.problems },
        block: picked.value.source,
        properties: parsed.properties,
        today,
      });
      return print(ctx, note, picked.value, r);
    } finally {
      db.close();
    }
  } finally {
    stopWatchdog();
  }
}

function print(ctx: Context, note: string, p: NotePanel, r: PanelRun): number {
  const ref = { index: p.index, line: p.line, title: p.title };
  const notices = r.notices.map(readerNotice);
  if (!r.ok) {
    if (ctx.json) ctx.printJson({ status: "error", code: r.code, message: r.message, note, panel: ref, data_as_of: r.dataAsOf, notices });
    else ctx.warn(`exo: ${panelLabel(p)}: ${r.message}`);
    return 1;
  }
  if (ctx.json) {
    ctx.printJson({
      status: "ok",
      note,
      panel: { ...ref, type: r.panel.type, range: r.panel.range, goal: r.panel.goal, unit: r.panel.unit },
      params: r.params,
      columns: r.columns,
      rows: rowsToObjects(r.columns, r.rows),
      truncated: r.truncated,
      data_as_of: r.dataAsOf,
      notices,
      chart: r.chart,
    });
    return 0;
  }
  const { from, to, today, goal } = r.params;
  ctx.print(`${r.panel.title ?? `Panel ${p.index}`} (${r.panel.type})`);
  ctx.print(`from ${from} to ${to}, today ${today}${goal === null ? "" : `, goal ${goal}`}; data as of ${r.dataAsOf ?? "never (no records)"}`);
  ctx.print(formatMarkdownTable(r.columns, r.rows, r.truncated));
  if (r.chart.kind === "values" && r.chart.goal) ctx.print(`\n${r.chart.goal.text}`);
  return 0;
}

