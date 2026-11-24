// Which vault files feed the panels, read through `app.vault.adapter` (works on the iPhone; no
// Node). The rules match the CLI's `listMetricsFiles` exactly, so the plugin and `exo panel` build
// the database from the same files:
//
//   events    Metrics/events/<YYYY-MM>/<writer>.jsonl
//   registry  Metrics/registry/<writer>.jsonl
//   notes     Metrics/*.md (top level only)
//
// Anything else under Metrics/ is ignored here (`exo check` reports it).

export const METRICS_DIR = "Metrics";
export const EVENTS_DIR = "Metrics/events";
export const REGISTRY_DIR = "Metrics/registry";

const MONTH_DIR_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const JSONL_RE = /^(.+)\.jsonl$/;
const WRITER_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** The part of Obsidian's `DataAdapter` the plugin uses. Paths are vault-relative POSIX paths. */
export interface VaultAdapterLike {
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  stat(path: string): Promise<{ mtime: number; size: number; type?: string } | null>;
  readBinary(path: string): Promise<ArrayBuffer>;
}

export type FileKind = "events" | "registry" | "notes";
export type ListedFile = { path: string; kind: FileKind };

const baseName = (p: string): string => p.slice(p.lastIndexOf("/") + 1);

function writerFile(name: string): boolean {
  const w = JSONL_RE.exec(name)?.[1];
  return w !== undefined && WRITER_ID_RE.test(w);
}

/** Whether a vault event on `path` can change what panels show (event and registry files). */
export function isDataPath(path: string): boolean {
  return path === EVENTS_DIR || path === REGISTRY_DIR || path.startsWith(`${EVENTS_DIR}/`) || path.startsWith(`${REGISTRY_DIR}/`);
}

async function listDir(adapter: VaultAdapterLike, dir: string): Promise<{ files: string[]; folders: string[] }> {
  try {
    return await adapter.list(dir);
  } catch {
    return { files: [], folders: [] }; // a missing folder is an empty one
  }
}

/** Lists the metrics files of the vault, sorted by path. Never throws for a missing folder. */
export async function listMetricsFiles(adapter: VaultAdapterLike): Promise<ListedFile[]> {
  const out: ListedFile[] = [];
  const top = await listDir(adapter, METRICS_DIR);
  for (const f of top.files) if (f.endsWith(".md") && f === `${METRICS_DIR}/${baseName(f)}`) out.push({ path: f, kind: "notes" });

  const months = await listDir(adapter, EVENTS_DIR);
  for (const m of months.folders) {
    if (!MONTH_DIR_RE.test(baseName(m))) continue;
    const inner = await listDir(adapter, m);
    for (const f of inner.files) if (writerFile(baseName(f))) out.push({ path: f, kind: "events" });
  }
  const reg = await listDir(adapter, REGISTRY_DIR);
  for (const f of reg.files) if (writerFile(baseName(f))) out.push({ path: f, kind: "registry" });

  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const strict = new TextDecoder("utf-8", { fatal: true });
const lenient = new TextDecoder("utf-8");

/** Decodes like the CLI's `readUtf8`: strict UTF-8, else lenient with `utf8Valid: false`. */
export function decodeUtf8(bytes: ArrayBuffer | Uint8Array): { text: string; utf8Valid: boolean } {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  try {
    return { text: strict.decode(view), utf8Valid: true };
  } catch {
    return { text: lenient.decode(view), utf8Valid: false };
  }
}
