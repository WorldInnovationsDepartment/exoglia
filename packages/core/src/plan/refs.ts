// References between plan records. A reference is a wikilink (`[[Plan/Goals/Defend]]`,
// `[[Defend|the defence]]`) or the exact title or alias of the target, compared without regard to
// letter case. A reference that matches no record, or more than one, does not resolve: nothing is
// guessed.

import { normName } from "./lines.ts";
import { parseWikilink } from "./records.ts";
import { noteName } from "./weeks.ts";

export type Named = { path: string; title: string; aliases: readonly string[] };

export type Resolution<T> =
  | { ok: true; item: T }
  | { ok: false; reason: "none" | "ambiguous"; candidates: T[] };

function normPath(p: string): string {
  return normName(p.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\.md$/i, ""));
}

function add<T>(m: Map<string, T[]>, k: string, item: T): void {
  if (k === "") return;
  const list = m.get(k);
  if (list === undefined) m.set(k, [item]);
  else if (!list.includes(item)) list.push(item);
}

/** Looks records of one kind up by path, file name, title and alias. */
export class NameIndex<T extends Named> {
  private readonly byPath = new Map<string, T>();
  private readonly byBase = new Map<string, T[]>();
  private readonly byName = new Map<string, T[]>();

  constructor(readonly items: readonly T[]) {
    for (const item of items) {
      this.byPath.set(normPath(item.path), item);
      add(this.byBase, normName(noteName(item.path)), item);
      add(this.byName, normName(item.title), item);
      for (const a of item.aliases) add(this.byName, normName(a), item);
    }
  }

  /** Titles and aliases that two or more records share, each with those records. */
  conflicts(): { name: string; items: T[] }[] {
    const out: { name: string; items: T[] }[] = [];
    for (const [name, items] of this.byName) if (items.length > 1) out.push({ name, items });
    return out;
  }

  /** True when `name` is a title or alias of more than one record. */
  isShared(name: string): boolean {
    return (this.byName.get(normName(name))?.length ?? 0) > 1;
  }

  private pick(list: T[] | undefined): Resolution<T> | null {
    if (list === undefined || list.length === 0) return null;
    if (list.length === 1) return { ok: true, item: list[0]! };
    return { ok: false, reason: "ambiguous", candidates: [...list] };
  }

  /** Resolves a wikilink or a title or alias. */
  resolve(ref: string): Resolution<T> {
    const link = parseWikilink(ref);
    if (link !== null) {
      const exact = this.byPath.get(normPath(link.target));
      if (exact !== undefined) return { ok: true, item: exact };
      return (
        this.pick(this.byBase.get(normName(noteName(link.target)))) ??
        this.pick(this.byName.get(normName(link.target))) ?? { ok: false, reason: "none", candidates: [] }
      );
    }
    return (
      this.pick(this.byName.get(normName(ref))) ??
      this.pick(this.byBase.get(normName(ref))) ?? { ok: false, reason: "none", candidates: [] }
    );
  }

  /** Resolves by title or alias only (no file names): how a label in a weekly note is read. */
  resolveName(name: string): Resolution<T> {
    const link = parseWikilink(name);
    if (link !== null) return this.resolve(name);
    return this.pick(this.byName.get(normName(name))) ?? { ok: false, reason: "none", candidates: [] };
  }

  /** The records whose title or alias is closest to `name`, for "did you mean" messages. */
  nearest(name: string, limit = 3): T[] {
    const want = normName(name);
    const scored: { item: T; d: number }[] = [];
    for (const item of this.items) {
      let best = Number.POSITIVE_INFINITY;
      for (const n of [item.title, ...item.aliases]) {
        const k = normName(n);
        const d = k.includes(want) || want.includes(k) ? Math.abs(k.length - want.length) / 100 : distance(k, want);
        if (d < best) best = d;
      }
      scored.push({ item, d: best });
    }
    return scored
      .sort((a, b) => a.d - b.d || (a.item.title < b.item.title ? -1 : 1))
      .slice(0, limit)
      .map((s) => s.item);
  }
}

/** Levenshtein distance, for suggestions only. */
function distance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

/** Label text as written, with a whole-label wikilink reduced to what it shows. */
export function labelText(title: string): string {
  const w = parseWikilink(title);
  if (w) return w.alias ?? noteName(w.target);
  return title;
}
