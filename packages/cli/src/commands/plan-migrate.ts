// The migration commands of `exo plan` (docs/plan.md "Migration"): the inventory of task lists outside
// the plan, marking a note `plan: none`, and retiring or moving a note with its links by path
// rewritten. Every change is recorded in Plan/Migration.md. Notes are never deleted.

import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  appendReport,
  formatMarkdownTable,
  inventory as computeInventory,
  MIGRATION_REPORT,
  nameIsUnique,
  type NoteText,
  noteName,
  openTaskLines,
  type Plan,
  type ReportEntry,
  rewritePathLinks,
  setProperties,
} from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { editNotes, type NoteTx } from "../note-write.ts";
import { loadPlan, parseArgs } from "../plan-cli.ts";
import { listVaultNotes, readNote } from "../plan-files.ts";
import { report } from "./plan.ts";

export const ARCHIVE_DIR = "Archive";

/** Every note outside the excluded folders, read (unreadable notes skipped). */
function allNotes(ctx: Pick<Context, "root">): NoteText[] {
  const out: NoteText[] = [];
  for (const path of listVaultNotes(ctx.root)) {
    try {
      out.push({ path, text: readNote(ctx.root, path) });
    } catch {
      /* not downloaded from iCloud: skipped */
    }
  }
  return out;
}

export function inventoryOf(ctx: Pick<Context, "root">, plan: Plan) {
  return computeInventory(allNotes(ctx), plan);
}

export async function inventory(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { command: "plan inventory" });
  if (a.positional.length > 0) throw new UsageError("plan inventory takes no arguments");
  const { plan } = await loadPlan(ctx);
  const items = inventoryOf(ctx, plan);
  const lines = items.reduce((n, x) => n + x.open, 0);
  if (ctx.json) {
    ctx.printJson({ status: "ok", clean: items.length === 0, notes: items.length, lines, items });
    return 0;
  }
  if (items.length === 0) {
    ctx.print("Clean: no note outside the plan holds unchecked task lines.");
    return 0;
  }
  ctx.print(formatMarkdownTable(["note", "unchecked"], items.map((i) => [i.path, i.open])));
  ctx.print(`${items.length} note(s), ${lines} unchecked line(s) outside the plan.`);
  return 0;
}

function addReport(tx: NoteTx, entries: ReportEntry[]): void {
  const text = tx.read(MIGRATION_REPORT);
  const next = appendReport(text, entries);
  if (text === null) tx.create(MIGRATION_REPORT, next);
  else tx.write(MIGRATION_REPORT, next);
}

export async function ignore(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { command: "plan ignore" });
  if (a.positional.length !== 1) throw new UsageError('usage: exo plan ignore "<note>"');
  const path = a.positional[0]!.replace(/^\.\//, "");
  const { today } = await loadPlan(ctx);
  const { written } = await editNotes(ctx, (tx) => {
    const text = tx.read(path);
    if (text === null) throw new UsageError(`${path} does not exist`, { code: "no-note" });
    const r = setProperties(text, [["plan", "none"]], path);
    if (!r.ok) throw new UsageError(r.problem.message, { code: r.problem.code });
    tx.write(path, r.edit.text);
    addReport(tx, [{ date: today, action: "ignore", source: path, note: "marked plan: none" }]);
  });
  report(ctx, written, { path }, `${path} is marked plan: none; its body is unchanged.`);
  return 0;
}

/** Moves a note and rewrites links that name it by path. Shared by retire and move. */
async function relocate(ctx: Context, path: string, target: string, action: "retire" | "move", dryRun: boolean): Promise<number> {
  if (path.startsWith("/") || path.split("/").includes("..") || !path.endsWith(".md")) throw new UsageError(`${path}: give the vault path of a note, ending in .md`);
  if (existsSync(join(ctx.root, ...target.split("/")))) throw new UsageError(`${target} exists; nothing moved`, { code: "exists" });
  const { today } = await loadPlan(ctx);
  const notes = allNotes(ctx);
  const archived = listVaultNotesAll(ctx);
  // The note keeps its file name, so a link by bare name that found it still does: a name that was
  // unique stays unique, and a name several notes already share is shared as before.
  const after = [...archived.filter((p) => p !== path), target];
  if (noteName(path) !== noteName(target) || (nameIsUnique(archived, noteName(path)) && !nameIsUnique(after, noteName(target))))
    throw new UsageError(`after the move, [[${noteName(path)}]] would not name exactly one note; nothing moved`, { code: "name-not-unique" });
  const { result, written } = await editNotes(
    ctx,
    (tx) => {
      const text = tx.read(path);
      if (text === null) throw new UsageError(`${path} does not exist`, { code: "no-note" });
      if (action === "retire") {
        const open = openTaskLines(text);
        if (open > 0) throw new UsageError(`${path} still holds ${open} unchecked task line(s); import or drop them first. Nothing moved`, { code: "not-empty" });
      }
      tx.create(target, text);
      tx.remove(path);
      let links = 0;
      for (const n of notes) {
        if (n.path === path) continue;
        const r = rewritePathLinks(n.path === MIGRATION_REPORT ? "" : (tx.read(n.path) ?? n.text), path, target);
        if (r.count > 0) {
          tx.write(n.path, r.text);
          links += r.count;
        }
      }
      addReport(tx, [{ date: today, action, source: path, target, note: `${links} link(s) by path rewritten` }]);
      return { links };
    },
    { dryRun },
  );
  report(ctx, written, { path, target, links: result.links, dryRun }, `${dryRun ? "Would move" : "Moved"} ${path} to ${target}; ${result.links} link(s) by path rewritten.`);
  return 0;
}

/** Every note path in the vault, the archive and excluded folders included (hidden folders left out). */
function listVaultNotesAll(ctx: Pick<Context, "root">): string[] {
  const { readdirSync } = require("node:fs") as typeof import("node:fs");
  const out: string[] = [];
  const walk = (rel: string): void => {
    let entries;
    try {
      entries = readdirSync(rel === "" ? ctx.root : join(ctx.root, ...rel.split("/")), { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of entries) {
      if (d.name.startsWith(".")) continue;
      const p = rel === "" ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) walk(p);
      else if (d.isFile() && d.name.toLowerCase().endsWith(".md")) out.push(p);
    }
  };
  walk("");
  return out;
}

export async function retire(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["dry-run"], command: "plan retire" });
  if (a.positional.length !== 1) throw new UsageError('usage: exo plan retire "<note>"');
  const path = a.positional[0]!.replace(/^\.\//, "");
  if (path.startsWith(`${ARCHIVE_DIR}/`)) throw new UsageError(`${path} is already in ${ARCHIVE_DIR}/`);
  return relocate(ctx, path, `${ARCHIVE_DIR}/${path}`, "retire", a.flags.has("dry-run"));
}

export async function move(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["dry-run"], values: ["to"], command: "plan move" });
  const to = a.values.get("to");
  if (a.positional.length !== 1 || to === undefined) throw new UsageError('usage: exo plan move "<note>" --to <folder>');
  const path = a.positional[0]!.replace(/^\.\//, "");
  const folder = to.replace(/^\.\//, "").replace(/\/+$/, "");
  if (folder.startsWith("/") || folder.split("/").includes("..")) throw new UsageError(`--to must be a vault folder, got ${to}`);
  const name = path.split("/").pop()!;
  return relocate(ctx, path, folder === "" ? name : `${folder}/${name}`, "move", a.flags.has("dry-run"));
}
