// Words and dates on the Map: dates drop the year within 300 days of today (as Linear does), plan lines
// lose their link and field syntax, tracker titles lose a leading emoji.

import { MONTH_SHORT } from "@exoglia/core";

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

/** `Dec 31`, or `Dec 31, 2027` when the date is more than 300 days from today in another year. */
export function fmtDate(iso: string | null | undefined, today: string): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number) as [number, number, number];
  const near = y === Number(today.slice(0, 4)) || Math.abs(daysBetween(iso, today)) <= 300;
  return `${MONTH_SHORT[m - 1]} ${d}${near ? "" : `, ${y}`}`;
}

/** A plan line as words: wikilinks and Markdown links become their text, fields and a trailing `→ [[…]]` go. */
export function clean(s: string | null | undefined): string {
  return String(s ?? "")
    .replace(/\s*→\s*\[\[[^\]]*\]\]\s*$/, "")
    .replace(/\[\[[^|\]]*\|([^\]]*)\]\]/g, "$1")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s*\[[a-z]+::[^\]]*\]/g, "")
    .trim();
}

/** A tracker title without the emoji it starts with: the Map's glyphs carry the state. */
export function bare(t: string): string {
  return t.replace(/^(?:\p{Extended_Pictographic}[️‍]*)+\s*/u, "");
}

/** A state typed in capitals (Jira's "IN OBSERVATION") in sentence case. */
export function sentence(s: string): string {
  return s && s === s.toUpperCase() && /[A-Z]{3}/.test(s) ? s.charAt(0) + s.slice(1).toLowerCase() : s;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** `Professional: x` and `Personal: x` rocks split into their kind and their words. */
export function rockParts(text: string): { kind: string; text: string } {
  const m = /^(Professional|Personal):\s*(.*)$/.exec(clean(text));
  return m ? { kind: m[1]!, text: m[2]! } : { kind: "", text: clean(text) };
}

/** `2026-Q4` → `Q4`; `2026-12` → `December`. */
export function periodName(id: string): string {
  const q = /^\d{4}-(Q[1-4])$/.exec(id);
  if (q) return q[1]!;
  const m = /^\d{4}-(\d{2})$/.exec(id);
  if (m) return ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][Number(m[1]) - 1]!;
  return id;
}
