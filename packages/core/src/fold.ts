// Name folding and similarity (docs/format.md "Name resolution"). Deterministic, no language model.

const MARK_RE = /\p{M}/u;
const LATIN_RE = /\p{Script=Latin}/u;
/** Typographic apostrophes and look-alikes → `'` (U+02BC is the modifier-letter apostrophe). */
const APOSTROPHE_RE = /[‘’‚‛′‵ʹʻʼʽ´`＇]/gu;
/** Hyphens, dashes and minus signs → `-`. */
const DASH_RE = /[‐‑‒–—―−⸺⸻﹘﹣－]/gu;
/** Zero-width characters are dropped. */
const ZERO_WIDTH_RE = /[​‌‍⁠﻿]/gu;

/** Removes combining marks that sit on a Latin base letter (é → e); Cyrillic й, ї, ё are kept. */
function stripLatinMarks(s: string): string {
  let out = "";
  let latinBase = false;
  for (const ch of s.normalize("NFD")) {
    if (MARK_RE.test(ch)) {
      if (!latinBase) out += ch;
      continue;
    }
    latinBase = LATIN_RE.test(ch);
    out += ch;
  }
  return out.normalize("NFC");
}

/**
 * Folds a name for matching: NFC, lower case, diacritics stripped from Latin letters only,
 * typographic apostrophes and dashes normalised to `'` and `-`, zero-width characters dropped,
 * whitespace collapsed to single spaces and trimmed.
 */
export function fold(s: string): string {
  const lower = s.normalize("NFC").toLowerCase();
  return stripLatinMarks(lower)
    .replace(APOSTROPHE_RE, "'")
    .replace(DASH_RE, "-")
    .replace(ZERO_WIDTH_RE, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * Cyrillic and Greek letters (lower case, as `fold` leaves them) that look like a Latin letter,
 * mapped to that letter. Upper-case look-alikes (В, Н, М, Т, К) are covered through their lower
 * case forms.
 */
const CONFUSABLE: Record<string, string> = {
  // Cyrillic
  а: "a", в: "b", с: "c", ԁ: "d", е: "e", һ: "h", н: "h", і: "i", ј: "j", к: "k", ӏ: "l", м: "m",
  о: "o", р: "p", ԛ: "q", ѕ: "s", т: "t", υ: "u", ѵ: "v", ԝ: "w", х: "x", у: "y", ү: "y",
  // Greek
  α: "a", β: "b", ε: "e", η: "n", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", χ: "x", γ: "y", ζ: "z",
};

/**
 * The skeleton of a name, a stricter comparison than `fold` used only to stop a NEW name that
 * merely looks like an existing one: folded, Cyrillic and Greek letters that look like Latin ones
 * mapped to the Latin letter, and everything that is not a letter or digit removed
 * (`bicеps curl` with a Cyrillic `е`, `biceps-curl` and `biceps curl.` all give `bicepscurl`).
 * Never used for ordinary resolution.
 */
export function skeleton(s: string): string {
  let out = "";
  for (const ch of fold(s)) {
    const c = CONFUSABLE[ch] ?? ch;
    if (/[\p{L}\p{N}]/u.test(c)) out += c;
  }
  return out;
}

const LATIN_LETTER = /\p{Script=Latin}/u;
const FOREIGN_LETTER = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

/**
 * The first word (a run of letters; digits and punctuation separate nothing and count as no
 * script) that mixes Latin letters with Cyrillic or Greek ones, with the first letter of the
 * minority script, else undefined. `tricеps` (Cyrillic `е`) mixes; `жим dumbbell` does not.
 */
export function mixedScriptWord(s: string): { word: string; letter: string; script: "Latin" | "Cyrillic" | "Greek" } | undefined {
  for (const word of s.normalize("NFC").split(/[^\p{L}\p{M}\p{N}]+/u)) {
    const letters = Array.from(word).filter((c) => /\p{L}/u.test(c));
    const latin = letters.filter((c) => LATIN_LETTER.test(c));
    const foreign = letters.filter((c) => FOREIGN_LETTER.test(c));
    if (latin.length === 0 || foreign.length === 0) continue;
    // Name the letter of the script the word uses less (the likely slip).
    if (foreign.length <= latin.length) {
      const letter = foreign[0]!;
      return { word, letter, script: /\p{Script=Greek}/u.test(letter) ? "Greek" : "Cyrillic" };
    }
    return { word, letter: latin[0]!, script: "Latin" };
  }
  return undefined;
}

/** True when the string has at least one letter or digit (any script). A name without one is rejected. */
export function hasLetterOrDigit(s: string): boolean {
  return /[\p{L}\p{N}]/u.test(s);
}

/** How a new entity name is stored: NFC, lower case, single spaces, trimmed (accents kept). */
export function canonicalEntityName(s: string): string {
  return s.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();
}

// ---------------------------------------------------------------------------------------------
// Similarity

/** Levenshtein distance over Unicode code points. */
export function levenshtein(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  if (x.length === 0) return y.length;
  if (y.length === 0) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      cur.push(Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost));
    }
    prev = cur;
  }
  return prev[y.length] ?? 0;
}

/** A score as an exact fraction, so the 0.8 threshold is compared without rounding error. */
export type Ratio = { num: number; den: number };

/** Numerator 4, denominator 5: a candidate is close when its score is at least 0.8. */
export const CLOSE_THRESHOLD = 0.8;

function tokens(s: string): Set<string> {
  return new Set(s.split(" ").filter((t) => t.length > 0));
}

/**
 * Similarity of two FOLDED strings as a fraction:
 * max(1 − levenshtein/maxLength, token Jaccard), tokens split on single spaces.
 */
export function similarityRatio(a: string, b: string): Ratio {
  const maxLen = Math.max(Array.from(a).length, Array.from(b).length);
  const lev: Ratio = maxLen === 0 ? { num: 1, den: 1 } : { num: maxLen - levenshtein(a, b), den: maxLen };
  const ta = tokens(a);
  const tb = tokens(b);
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = ta.size + tb.size - inter;
  const jac: Ratio = union === 0 ? { num: 0, den: 1 } : { num: inter, den: union };
  return compareRatio(lev, jac) >= 0 ? lev : jac;
}

/** Negative when a < b, 0 when equal, positive when a > b. */
export function compareRatio(a: Ratio, b: Ratio): number {
  return a.num * b.den - b.num * a.den;
}

/** True when the ratio is at least 0.8 (exactly: 5·num ≥ 4·den). */
export function meetsCloseThreshold(r: Ratio): boolean {
  return 5 * r.num >= 4 * r.den;
}

/** Two words count as the same word for `tokenSimilarity` from this ratio on (`bech` ~ `bench`). */
export const TOKEN_MATCH = 0.75;

/**
 * Word-level similarity of two FOLDED strings, for RANKING candidates only (never for resolving):
 * each word of `a` scores its best `1 − levenshtein/maxLength` against the words of `b` when that
 * is at least TOKEN_MATCH (else 0); the sum is divided by the larger word count. "bech press" and
 * "barbell bench press" score (0.8 + 1) / 3 = 0.6; strings with no word in common score 0.
 */
export function tokenSimilarity(a: string, b: string): number {
  const ta = [...tokens(a)];
  const tb = [...tokens(b)];
  if (ta.length === 0 || tb.length === 0) return 0;
  let sum = 0;
  for (const t of ta) {
    let best = 0;
    for (const u of tb) {
      const len = Math.max(Array.from(t).length, Array.from(u).length);
      const r = len === 0 ? 1 : 1 - levenshtein(t, u) / len;
      if (r > best) best = r;
    }
    if (best >= TOKEN_MATCH) sum += best;
  }
  return sum / Math.max(ta.length, tb.length);
}

/** Similarity of two strings (folded first), as a number in 0..1. */
export function similarity(a: string, b: string): number {
  const r = similarityRatio(fold(a), fold(b));
  return r.num / r.den;
}
