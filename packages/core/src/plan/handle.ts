// Task handles: short ids that listings print and commands accept. A handle is a hash of the note
// path, the line as stored and its occurrence among identical lines of that note. It survives lines
// being added above it, and changes as soon as the line itself changes, which is how a command
// notices that a listing is stale.

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/** Handles start with `@` so that a command can tell them from a fragment of a task's text. */
export const HANDLE_RE = /^@[0-9a-hjkmnp-tv-z]{7}$/;

function fnv1a(s: string, seed: number): number {
  let h = seed >>> 0;
  for (let k = 0; k < s.length; k++) {
    h ^= s.charCodeAt(k);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function taskHandle(path: string, raw: string, occurrence: number): string {
  const key = `${path}\u0000${raw}\u0000${occurrence}`;
  let a = fnv1a(key, 0x811c9dc5);
  let b = fnv1a(key, 0x9e3779b1);
  let s = "@";
  for (let k = 0; k < 4; k++) {
    s += ALPHABET[a & 31];
    a >>>= 5;
  }
  for (let k = 0; k < 3; k++) {
    s += ALPHABET[b & 31];
    b >>>= 5;
  }
  return s;
}

export function isHandle(s: string): boolean {
  return HANDLE_RE.test(s);
}

/** Assigns handles to the lines of one note: identical lines are told apart by their order. */
export class HandleCounter {
  private readonly seen = new Map<string, number>();
  constructor(private readonly path: string) {}
  next(raw: string): string {
    const n = this.seen.get(raw) ?? 0;
    this.seen.set(raw, n + 1);
    return taskHandle(this.path, raw, n);
  }
}
