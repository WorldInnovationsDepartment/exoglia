// The Map's plan: the same model the CLI builds (core's buildPlan), from the same notes, read through
// Obsidian (OpenSpec change add-life-map, task 10.1).
//
//   plan notes     Markdown notes outside the excluded folders whose front matter has `plan`, found
//                  through the metadata cache (a note the cache has not indexed yet is read and tested)
//   weekly notes   every note directly in Journal/Weeks
//   inboxes        the paths core names (`inboxPaths`), when they exist
//   tracker log    Plan/tracker/YYYY-MM/*.jsonl
//   people         notes whose front matter says `type: person`
//
// Texts are cached per file by modification time and size. A build re-reads only what changed, and
// `changed()` is the cheap check the poll runs (iCloud changes raise no vault event).

import {
  buildPlan,
  inboxPaths,
  isSearchedNotePath,
  isWeekNotePath,
  mayBePlanNote,
  type NoteText,
  type PersonNote,
  type Plan,
  TRACKER_DIR,
} from "@exoglia/core";
import { decodeUtf8, type VaultAdapterLike } from "../files.ts";

export type MarkdownFileInfo = { path: string; mtime: number; size: number };

/** What the store needs from Obsidian: the adapter, the Markdown file list and the metadata cache. */
export interface PlanHost {
  adapter: VaultAdapterLike;
  markdownFiles(): MarkdownFileInfo[];
  /** The note's front matter from the metadata cache; `undefined` when the cache has not indexed it yet. */
  frontmatter(path: string): Record<string, unknown> | null | undefined;
  /** Today's local date and now as an instant. */
  today(): string;
  now(): string;
}

export type Unreadable = { path: string; reason: string };
export type PlanSnapshot = { plan: Plan; people: PersonNote[]; unreadable: Unreadable[]; version: number };
export type PlanStoreStats = { builds: number; reads: number; checks: number };

type Stamp = { mtime: number; size: number };
type Cached = Stamp & { text: string };
type Listed = { path: string; stamp: Stamp; kind: "note" | "week" | "inbox" | "tracker" | "person" | "maybe" };

const MONTH_RE = /^\d{4}-\d{2}$/;
const base = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
const title = (p: string): string => base(p).replace(/\.md$/i, "");

export class PlanStore {
  version = 0;
  readonly stats: PlanStoreStats = { builds: 0, reads: 0, checks: 0 };
  private texts = new Map<string, Cached>();
  private snap: PlanSnapshot | null = null;
  private signature: string | null = null;
  private stale = true;
  private inflight: Promise<PlanSnapshot> | null = null;
  /** The inbox paths of the last build, existing or not: an inbox created later must rebuild too. */
  private inboxCandidates: string[] = [];

  constructor(private readonly host: PlanHost) {}

  /** The next `ready()` re-checks every file. */
  markStale(): void {
    this.stale = true;
  }

  snapshot(): PlanSnapshot | null {
    return this.snap;
  }

  /** The text of a note the last build read (the active week's Focus line comes from it), or null. */
  text(path: string): string | null {
    return this.texts.get(path)?.text ?? null;
  }

  /** The plan as the files are now; rebuilds only when a file or the day changed. Concurrent calls share one build. */
  ready(): Promise<PlanSnapshot> {
    if (this.inflight) return this.inflight;
    if (this.snap && !this.stale) return Promise.resolve(this.snap);
    const p = this.sync().finally(() => {
      if (this.inflight === p) this.inflight = null;
    });
    this.inflight = p;
    return p;
  }

  /** For the poll: true when some source file or the day differs from the last build. */
  async changed(): Promise<boolean> {
    if (this.signature === null) return false;
    return (await this.fullSignature((await this.list()).signature)) !== this.signature;
  }

  private async fullSignature(listed: string): Promise<string> {
    const stamps = await Promise.all(
      this.inboxCandidates.map(async (p) => {
        const st = await this.host.adapter.stat(p);
        return `${p}\u0000${st?.mtime ?? "-"}\u0000${st?.size ?? "-"}`;
      }),
    );
    return `${listed}\n${stamps.join("\n")}`;
  }

  private async list(): Promise<{ files: Listed[]; signature: string }> {
    this.stats.checks++;
    const files: Listed[] = [];
    for (const f of this.host.markdownFiles()) {
      if (!isSearchedNotePath(f.path)) continue;
      const stamp = { mtime: f.mtime, size: f.size };
      if (isWeekNotePath(f.path)) {
        files.push({ path: f.path, stamp, kind: "week" });
        continue;
      }
      const fm = this.host.frontmatter(f.path);
      if (fm === undefined) files.push({ path: f.path, stamp, kind: "maybe" });
      else if (fm !== null && Object.prototype.hasOwnProperty.call(fm, "plan")) files.push({ path: f.path, stamp, kind: "note" });
      else if (fm !== null && String(fm.type ?? "").toLowerCase() === "person") files.push({ path: f.path, stamp, kind: "person" });
    }
    for (const month of (await this.dir(TRACKER_DIR)).folders) {
      if (!MONTH_RE.test(base(month))) continue;
      for (const f of (await this.dir(month)).files.sort()) {
        if (!f.endsWith(".jsonl")) continue;
        const st = await this.host.adapter.stat(f);
        if (st) files.push({ path: f, stamp: { mtime: st.mtime, size: st.size }, kind: "tracker" });
      }
    }
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const signature = `${this.host.today()}\n${files.map((f) => `${f.path}\u0000${f.stamp.mtime}\u0000${f.stamp.size}`).join("\n")}`;
    return { files, signature };
  }

  private async dir(path: string): Promise<{ files: string[]; folders: string[] }> {
    try {
      return await this.host.adapter.list(path);
    } catch {
      return { files: [], folders: [] };
    }
  }

  /** The text of a file, from the cache when its stamp is unchanged. Throws when it cannot be read. */
  private async read(path: string, stamp: Stamp): Promise<string> {
    const c = this.texts.get(path);
    if (c && c.mtime === stamp.mtime && c.size === stamp.size) return c.text;
    const text = decodeUtf8(await this.host.adapter.readBinary(path)).text;
    this.stats.reads++;
    this.texts.set(path, { ...stamp, text });
    return text;
  }

  private async sync(): Promise<PlanSnapshot> {
    this.stale = false;
    const { files, signature } = await this.list();
    if (this.snap && (await this.fullSignature(signature)) === this.signature) return this.snap;
    const unreadable: Unreadable[] = [];
    const tryRead = async (f: { path: string; stamp: Stamp }): Promise<string | null> => {
      try {
        return await this.read(f.path, f.stamp);
      } catch (e) {
        unreadable.push({ path: f.path, reason: e instanceof Error ? e.message : String(e) });
        return null;
      }
    };
    const notes: NoteText[] = [];
    const weeks: NoteText[] = [];
    const trackerLog: NoteText[] = [];
    const people: PersonNote[] = [];
    const texts = new Map<string, string>();
    for (const f of files) {
      const text = await tryRead(f);
      if (text === null) continue;
      texts.set(f.path, text);
      if (f.kind === "week") weeks.push({ path: f.path, text });
      else if (f.kind === "tracker") trackerLog.push({ path: f.path, text });
      else if (f.kind === "note" || (f.kind === "maybe" && mayBePlanNote(text))) notes.push({ path: f.path, text });
      if (f.kind === "person") {
        const fm = this.host.frontmatter(f.path) ?? {};
        const aliases = Array.isArray(fm.aliases) ? fm.aliases.filter((x): x is string => typeof x === "string") : [];
        people.push({ path: f.path, title: typeof fm.title === "string" ? fm.title : title(f.path), aliases });
      }
    }
    const inboxes: NoteText[] = [];
    for (const path of inboxPaths(notes)) {
      const known = texts.get(path);
      if (known !== undefined) {
        inboxes.push({ path, text: known });
        continue;
      }
      const st = await this.host.adapter.stat(path);
      if (st === null) continue;
      const text = await tryRead({ path, stamp: { mtime: st.mtime, size: st.size } });
      if (text !== null) inboxes.push({ path, text });
    }
    const plan = buildPlan({ notes, weeks, inboxes, trackerLog, today: this.host.today(), now: this.host.now() });
    // Inboxes join the signature, so an edit to one (or a new one) rebuilds the plan.
    this.inboxCandidates = inboxPaths(notes);
    this.signature = await this.fullSignature(signature);
    for (const path of [...this.texts.keys()]) if (!texts.has(path) && !inboxes.some((i) => i.path === path)) this.texts.delete(path);
    this.version++;
    this.stats.builds++;
    this.snap = { plan, people, unreadable, version: this.version };
    return this.snap;
  }
}
