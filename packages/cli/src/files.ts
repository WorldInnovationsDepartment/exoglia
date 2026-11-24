// Enumerates and reads the vault's metrics files. Paths returned are vault-relative POSIX
// paths ("Metrics/events/2026-11/mac.jsonl"); contents are UTF-8 text.
//
//   events     Metrics/events/<YYYY-MM>/<writer>.jsonl
//   registry   Metrics/registry/<writer>.jsonl
//   notes      Metrics/*.md (top level only; subfolders are ignored)
//   unexpected every other path under Metrics/events and Metrics/registry: wrong names,
//              names with spaces (iCloud conflict copies), .icloud placeholders, wrong
//              extensions, stray directories, symlinks. `.gitkeep` is not unexpected, and Finder's
//              `.DS_Store` is skipped.

import { readdirSync, readFileSync, type Dirent } from "node:fs";
import { join } from "node:path";
import { WRITER_ID_RE, type Context } from "./context.ts";

export const METRICS_DIR = "Metrics";
export const EVENTS_DIR = "Metrics/events";
export const REGISTRY_DIR = "Metrics/registry";
export const MONTH_DIR_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const JSONL_RE = /^(.+)\.jsonl$/;

export interface MetricsFile {
  /** Vault-relative POSIX path. */
  path: string;
  /** Absolute path on disk. */
  absPath: string;
  /** UTF-8 text (invalid sequences decoded as U+FFFD; see `utf8Valid`). */
  text: string;
  utf8Valid: boolean;
}

export interface EventFile extends MetricsFile {
  /** YYYY-MM directory name. */
  month: string;
  /** Writer id from the file name. */
  writer: string;
}

export interface RegistryFile extends MetricsFile {
  writer: string;
}

export interface UnexpectedPath {
  /** Vault-relative POSIX path (directories end with "/"). */
  path: string;
  kind: "file" | "directory" | "symlink" | "other";
  /** Why it is unexpected. */
  reason: string;
}

export interface MetricsFiles {
  events: EventFile[];
  registry: RegistryFile[];
  notes: MetricsFile[];
  unexpected: UnexpectedPath[];
}

function list(abs: string): Dirent[] {
  try {
    // `.DS_Store` is written by Finder into any folder a person opens; it is never a metrics file.
    return readdirSync(abs, { withFileTypes: true }).filter((d) => !(d.name === ".DS_Store" && d.isFile())).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT" || (e as NodeJS.ErrnoException).code === "ENOTDIR") return [];
    throw e;
  }
}

function kindOf(d: Dirent): UnexpectedPath["kind"] {
  if (d.isSymbolicLink()) return "symlink";
  if (d.isDirectory()) return "directory";
  if (d.isFile()) return "file";
  return "other";
}

const decoder = new TextDecoder("utf-8", { fatal: true });
const lenient = new TextDecoder("utf-8");

/** Reads a file as UTF-8 (a BOM is kept in the text so `check` can report it). */
export function readUtf8(absPath: string): { text: string; utf8Valid: boolean } {
  const bytes = readFileSync(absPath);
  try {
    return { text: decoder.decode(bytes), utf8Valid: true };
  } catch {
    return { text: lenient.decode(bytes), utf8Valid: false };
  }
}

function why(name: string): string {
  if (name.includes(" ")) return "file name contains a space (iCloud conflict copy?)";
  if (name.endsWith(".icloud")) return "iCloud placeholder (file not downloaded)";
  return "";
}

/** Walks a directory and reports everything below it as unexpected. */
function allUnexpected(root: string, rel: string, reason: string, out: UnexpectedPath[]): void {
  for (const d of list(join(root, rel))) {
    const p = `${rel}/${d.name}`;
    const k = kindOf(d);
    out.push({ path: k === "directory" ? `${p}/` : p, kind: k, reason: why(d.name) || reason });
    if (k === "directory") allUnexpected(root, p, reason, out);
  }
}

/** Enumerates every metrics file under `<root>/Metrics` and reads the expected ones. */
export function listMetricsFiles(root: string): MetricsFiles {
  const result: MetricsFiles = { events: [], registry: [], notes: [], unexpected: [] };
  const read = (rel: string) => {
    const absPath = join(root, rel);
    return { path: rel, absPath, ...readUtf8(absPath) };
  };

  // Top-level notes.
  for (const d of list(join(root, METRICS_DIR))) {
    if (d.isFile() && d.name.endsWith(".md")) result.notes.push(read(`${METRICS_DIR}/${d.name}`));
  }

  // Events: Metrics/events/<YYYY-MM>/<writer>.jsonl
  for (const m of list(join(root, EVENTS_DIR))) {
    const rel = `${EVENTS_DIR}/${m.name}`;
    if (m.name === ".gitkeep" && m.isFile()) continue;
    if (!m.isDirectory() || m.isSymbolicLink()) {
      result.unexpected.push({ path: rel, kind: kindOf(m), reason: why(m.name) || "expected a YYYY-MM directory" });
      continue;
    }
    if (!MONTH_DIR_RE.test(m.name)) {
      result.unexpected.push({ path: `${rel}/`, kind: "directory", reason: why(m.name) || "directory name is not YYYY-MM" });
      allUnexpected(root, rel, "inside a directory that is not YYYY-MM", result.unexpected);
      continue;
    }
    for (const f of list(join(root, rel))) {
      const frel = `${rel}/${f.name}`;
      if (f.name === ".gitkeep" && f.isFile()) continue;
      const writer = f.isFile() ? JSONL_RE.exec(f.name)?.[1] : undefined;
      if (writer !== undefined && WRITER_ID_RE.test(writer)) {
        result.events.push({ ...read(frel), month: m.name, writer });
        continue;
      }
      const k = kindOf(f);
      result.unexpected.push({
        path: k === "directory" ? `${frel}/` : frel,
        kind: k,
        reason: why(f.name) || (k !== "file" ? "expected a file" : writer === undefined ? "not a .jsonl file" : "file name is not a valid writer id"),
      });
      if (k === "directory") allUnexpected(root, frel, "nested too deep", result.unexpected);
    }
  }

  // Registry: Metrics/registry/<writer>.jsonl
  for (const f of list(join(root, REGISTRY_DIR))) {
    const frel = `${REGISTRY_DIR}/${f.name}`;
    if (f.name === ".gitkeep" && f.isFile()) continue;
    const writer = f.isFile() ? JSONL_RE.exec(f.name)?.[1] : undefined;
    if (writer !== undefined && WRITER_ID_RE.test(writer)) {
      result.registry.push({ ...read(frel), writer });
      continue;
    }
    const k = kindOf(f);
    result.unexpected.push({
      path: k === "directory" ? `${frel}/` : frel,
      kind: k,
      reason: why(f.name) || (k !== "file" ? "expected a file" : writer === undefined ? "not a .jsonl file" : "file name is not a valid writer id"),
    });
    if (k === "directory") allUnexpected(root, frel, "nested too deep", result.unexpected);
  }
  return result;
}

/** UTC year-month of an instant, "YYYY-MM". */
export function monthOf(d: Date): string {
  return d.toISOString().slice(0, 7);
}

/** Vault-relative path of a writer's event file for the month of `now` (UTC). */
export function eventFilePath(writer: string, now: Date): string {
  return `${EVENTS_DIR}/${monthOf(now)}/${writer}.jsonl`;
}

/** Vault-relative path of a writer's registry file. */
export function registryFilePath(writer: string): string {
  return `${REGISTRY_DIR}/${writer}.jsonl`;
}

/** The current writer's files (needs the writer id; throws without one). */
export async function writerFiles(ctx: Context): Promise<{ writer: string; events: string; registry: string }> {
  const writer = await ctx.writerId();
  return { writer, events: eventFilePath(writer, ctx.now()), registry: registryFilePath(writer) };
}

/** Absolute path of a vault-relative POSIX path. */
export function absPath(ctx: Pick<Context, "root">, rel: string): string {
  return join(ctx.root, ...rel.split("/"));
}

