// One shared panel source (the in-memory database with the core views) for every panel, rebuilt only
// when some metrics file's modification time or size changed.
//
// What is cached, per file and keyed by (mtime, size):
//   events / registry files  the parsed records and reader problems (`parseSourceFile`)
//   metric notes             the text
// and, for the whole set, the built database together with a signature of every file's
// (path, mtime, size). A rebuild re-reads only the files whose mtime or size changed, then
// resolves, rebuilds the registry and the database from all files (cheap at ~10k events a year).

import {
  assembleMetrics,
  buildPanelSource,
  parseSourceFile,
  type LogRecord,
  type PanelSource,
  type ParsedSourceFile,
  type RegistryRecord,
  type SqlJsStatic,
} from "@exoglia/core";
import { decodeUtf8, listMetricsFiles, type FileKind, type ListedFile, type VaultAdapterLike } from "./files.ts";

type Stamp = { mtime: number; size: number };
type Entry = Stamp & {
  kind: FileKind;
  events?: ParsedSourceFile<LogRecord>;
  registry?: ParsedSourceFile<RegistryRecord>;
  text?: string;
};

export type StoreStats = { builds: number; reads: number; checks: number };

export class MetricsStore {
  /** Increments with every rebuild; part of the panel result cache key. */
  version = 0;
  readonly stats: StoreStats = { builds: 0, reads: 0, checks: 0 };
  private files = new Map<string, Entry>();
  private source: PanelSource | null = null;
  private signature: string | null = null;
  private stale = true;
  private checkedAt = 0;
  private inflight: Promise<void> | null = null;
  private closed = false;

  constructor(
    private readonly adapter: VaultAdapterLike,
    private readonly engine: () => Promise<SqlJsStatic>,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  /** The next `ready()` re-checks the files whatever their age (a vault event, a note opened, ...). */
  markStale(): void {
    this.stale = true;
  }

  /**
   * Makes sure the source reflects the files: checks every file's mtime and size unless the last
   * check is younger than `maxAgeMs` and nothing marked the store stale, and rebuilds when
   * something changed. Concurrent calls share one check. Throws when the engine or the vault fails.
   */
  async ready(maxAgeMs = 0): Promise<void> {
    if (this.inflight) return this.inflight;
    if (this.source && !this.stale && this.clock() - this.checkedAt < maxAgeMs) return;
    const p = this.sync().finally(() => {
      if (this.inflight === p) this.inflight = null;
    });
    this.inflight = p;
    return p;
  }

  /** The current source and its version, taken synchronously right before a panel runs. */
  snapshot(): { source: PanelSource; version: number } | null {
    return this.source ? { source: this.source, version: this.version } : null;
  }

  /** A cheap mtime/size check for the poll: true when some file differs from the last build. */
  async changed(): Promise<boolean> {
    if (this.signature === null) return false; // nothing built yet; the first render will build
    const { signature } = await this.stamps();
    return signature !== this.signature;
  }

  close(): void {
    this.closed = true;
    try {
      this.source?.db.close();
    } catch {
      /* already closed */
    }
    this.source = null;
    this.files.clear();
  }

  private async stamps(): Promise<{ listed: (ListedFile & Stamp)[]; signature: string }> {
    this.stats.checks++;
    const files = await listMetricsFiles(this.adapter);
    const stamped = await Promise.all(
      files.map(async (f) => {
        const st = await this.adapter.stat(f.path);
        return st ? { ...f, mtime: st.mtime, size: st.size } : null;
      }),
    );
    const listed = stamped.filter((f): f is ListedFile & Stamp => f !== null);
    return { listed, signature: listed.map((f) => `${f.path}\u0000${f.mtime}\u0000${f.size}`).join("\n") };
  }

  private async sync(): Promise<void> {
    this.stale = false;
    const SQL = await this.engine();
    const { listed, signature } = await this.stamps();
    this.checkedAt = this.clock();
    if (this.source && signature === this.signature) return;

    const next = new Map<string, Entry>();
    for (const f of listed) {
      const old = this.files.get(f.path);
      if (old && old.mtime === f.mtime && old.size === f.size && old.kind === f.kind) {
        next.set(f.path, old);
        continue;
      }
      let bytes: ArrayBuffer;
      try {
        bytes = await this.adapter.readBinary(f.path);
      } catch {
        continue; // deleted between listing and reading; the next check sees it gone
      }
      this.stats.reads++;
      const { text, utf8Valid } = decodeUtf8(bytes);
      const e: Entry = { kind: f.kind, mtime: f.mtime, size: f.size };
      if (f.kind === "events") e.events = parseSourceFile("events", { path: f.path, text, utf8Valid });
      else if (f.kind === "registry") e.registry = parseSourceFile("registry", { path: f.path, text, utf8Valid });
      else e.text = text;
      next.set(f.path, e);
    }

    const all = [...next.entries()];
    const loaded = assembleMetrics({
      events: all.flatMap(([, e]) => (e.events ? [e.events] : [])),
      registry: all.flatMap(([, e]) => (e.registry ? [e.registry] : [])),
      notes: all.flatMap(([path, e]) => (e.text !== undefined ? [{ path, text: e.text }] : [])),
    });
    const built = buildPanelSource(SQL, loaded);
    if (this.closed) {
      built.db.close();
      return;
    }
    const old = this.source;
    this.source = built;
    this.files = next;
    this.signature = signature;
    this.version++;
    this.stats.builds++;
    try {
      old?.db.close(); // panels run synchronously against snapshot(), so nobody holds the old one
    } catch {
      /* ignore */
    }
  }
}
