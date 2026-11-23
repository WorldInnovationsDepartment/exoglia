// Time rules, using only Date and Intl.
//
// Instants are UTC in the fixed form YYYY-MM-DDTHH:MM:SS.sssZ. Local days are YYYY-MM-DD.
// ISO weeks are YYYY-Www and agree with SQLite's strftime('%G-W%V', date).

import type { Result } from "./types.ts";

const DAY_MS = 86_400_000;

const CANONICAL_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const INSTANT_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?(?:([Zz])|([+-])(\d{2}):?(\d{2}))$/;
const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const WEEK_RE = /^(\d{4})-W(\d{2})$/;

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

function daysInMonth(y: number, m: number): number {
  return new Date(utcMs(y, m + 1, 1) - DAY_MS).getUTCDate();
}

/** Date.UTC that also handles years 0..99 literally. */
function utcMs(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0): number {
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d);
  date.setUTCHours(h, mi, s, ms);
  return date.getTime();
}

function validYmd(y: number, mo: number, d: number): boolean {
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

function validHms(h: number, mi: number, s: number): boolean {
  return h <= 23 && mi <= 59 && s <= 59;
}

function fracToMs(frac: string | undefined): number {
  if (!frac) return 0;
  return Number(frac.slice(0, 3).padEnd(3, "0"));
}

function toCanonical(ms: number): string | null {
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  if (y < 0 || y > 9999) return null;
  return `${pad(y, 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(
    d.getUTCMinutes(),
  )}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}Z`;
}

/** Formats epoch milliseconds as a canonical instant. */
export function formatInstant(ms: number): string {
  const s = toCanonical(ms);
  if (s === null) throw new Error(`instant out of range: ${ms}`);
  return s;
}

/** True when `s` is already in the canonical form `YYYY-MM-DDTHH:MM:SS.sssZ` and a real instant. */
export function isCanonicalInstant(s: unknown): s is string {
  return typeof s === "string" && CANONICAL_INSTANT_RE.test(s) && normalizeInstant(s) === s;
}

/**
 * Normalises an ISO-8601 instant that carries `Z` or a numeric offset to the canonical form.
 * Seconds and fractions are optional; fractions beyond milliseconds are truncated.
 * Returns null for anything else, including strings without zone information.
 */
export function normalizeInstant(s: string): string | null {
  const m = INSTANT_RE.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const sec = Number(m[6] ?? 0);
  if (!validYmd(y, mo, d) || !validHms(h, mi, sec)) return null;
  let offsetMin = 0;
  if (!m[8]) {
    const oh = Number(m[10]);
    const om = Number(m[11]);
    if (oh > 23 || om > 59) return null;
    offsetMin = (m[9] === "-" ? -1 : 1) * (oh * 60 + om);
  }
  return toCanonical(utcMs(y, mo, d, h, mi, sec, fracToMs(m[7])) - offsetMin * 60_000);
}

/** Epoch milliseconds of an instant accepted by `normalizeInstant`, or NaN. */
export function instantMs(s: string): number {
  const n = normalizeInstant(s);
  return n === null ? Number.NaN : Date.parse(n);
}

// ---------------------------------------------------------------------------------------------
// Zones

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      calendar: "gregory",
      numberingSystem: "latn",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      era: "short",
    });
    formatters.set(tz, f);
  }
  return f;
}

/**
 * True for an IANA zone name the runtime knows (`Europe/Kyiv`, `UTC`). Numeric offsets such as
 * `+02:00`, which some engines accept as zones, are rejected.
 */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0 || /^[+-]/.test(tz) || /\s/.test(tz)) return false;
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

type WallParts = { y: number; mo: number; d: number; h: number; mi: number; s: number };

function wallParts(ms: number, tz: string): WallParts {
  const parts = formatter(tz).formatToParts(new Date(ms));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  let y = get("year");
  const era = parts.find((p) => p.type === "era")?.value;
  if (era && /^B/i.test(era)) y = 1 - y;
  return { y, mo: get("month"), d: get("day"), h: get("hour") % 24, mi: get("minute"), s: get("second") };
}

/** Offset of `tz` from UTC at the instant `ms`, in milliseconds (local = utc + offset). */
function offsetAt(ms: number, tz: string): number {
  const p = wallParts(ms, tz);
  const floored = ms - (((ms % 1000) + 1000) % 1000);
  return utcMs(p.y, p.mo, p.d, p.h, p.mi, p.s) - floored;
}

/** The local calendar day (`YYYY-MM-DD`) of an instant in an IANA zone. Throws on bad input. */
export function localDate(instant: string, tz: string): string {
  const ms = instantMs(instant);
  if (Number.isNaN(ms)) throw new Error(`not an instant with zone: ${JSON.stringify(instant)}`);
  if (!isValidTimeZone(tz)) throw new Error(`not an IANA time zone: ${JSON.stringify(tz)}`);
  const p = wallParts(ms, tz);
  return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}`;
}

/**
 * Converts a local wall time `YYYY-MM-DDTHH:MM[:SS[.sss]]` in `tz` to a canonical UTC instant.
 * In a spring-forward gap (a local time that does not exist) it uses the offset in force before
 * the gap, which lands on the later side of it (02:30 in a 02:00→03:00 gap becomes 03:30), like
 * Temporal's `disambiguation: "later"`. For an ambiguous time in a fall-back overlap it picks
 * the earlier instant. Returns null for malformed input or an unknown zone.
 */
export function localToUtc(local: string, tz: string): string | null {
  const m = LOCAL_DATETIME_RE.exec(local);
  if (!m || !isValidTimeZone(tz)) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const s = Number(m[6] ?? 0);
  if (!validYmd(y, mo, d) || !validHms(h, mi, s)) return null;
  const naive = utcMs(y, mo, d, h, mi, s, fracToMs(m[7]));
  const before = offsetAt(naive - DAY_MS, tz);
  const after = offsetAt(naive + DAY_MS, tz);
  const candidates = [...new Set([before, after])]
    .map((o) => naive - o)
    .filter((t) => naive - t === offsetAt(t, tz))
    .sort((a, b) => a - b);
  const chosen = candidates.length > 0 ? candidates[0]! : naive - before;
  return toCanonical(chosen);
}

/**
 * Resolves the batch field `at` (see `exo log`):
 * - instant with `Z` or an offset → normalised as is;
 * - local `YYYY-MM-DDTHH:MM[:SS]` → that wall time in `tz`;
 * - date `YYYY-MM-DD` → 12:00 local in `tz`;
 * - undefined → `now()`.
 */
export function resolveAt(at: string | undefined, tz: string, now: () => number): Result<string> {
  const fail = (message: string, code = "bad-instant"): Result<string> => ({
    ok: false,
    problems: [{ severity: "error", code, message, field: "at" }],
  });
  if (!isValidTimeZone(tz)) return fail(`tz: not an IANA time zone: ${JSON.stringify(tz)}`, "bad-timezone");
  if (at === undefined) {
    const s = toCanonical(now());
    return s === null ? fail("clock returned an invalid time") : { ok: true, value: s };
  }
  if (typeof at !== "string") return fail(`at: expected a string, got ${typeof at}`, "bad-type");
  const instant = normalizeInstant(at);
  if (instant !== null) return { ok: true, value: instant };
  if (LOCAL_DATETIME_RE.test(at)) {
    const v = localToUtc(at, tz);
    return v === null ? fail(`at: not a valid local date-time: ${JSON.stringify(at)}`) : { ok: true, value: v };
  }
  if (isDate(at)) {
    const v = localToUtc(`${at}T12:00`, tz);
    return v === null ? fail(`at: not a valid date: ${JSON.stringify(at)}`) : { ok: true, value: v };
  }
  return fail(
    `at: expected an instant with Z or offset, a local YYYY-MM-DDTHH:MM[:SS] or a date YYYY-MM-DD, got ${JSON.stringify(at)}`,
  );
}

// ---------------------------------------------------------------------------------------------
// Calendar days, weeks, months (all on YYYY-MM-DD strings)

/** True for a real calendar date `YYYY-MM-DD`. */
export function isDate(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = DATE_RE.exec(s);
  return !!m && validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
}

function parseDate(date: string): number {
  const m = DATE_RE.exec(date);
  if (!m || !validYmd(Number(m[1]), Number(m[2]), Number(m[3])))
    throw new Error(`not a date YYYY-MM-DD: ${JSON.stringify(date)}`);
  return utcMs(Number(m[1]), Number(m[2]), Number(m[3]));
}

function formatDate(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Adds `n` days (may be negative) to a date. */
export function addDays(date: string, n: number): string {
  return formatDate(parseDate(date) + n * DAY_MS);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const wd = new Date(parseDate(date)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** ISO week `YYYY-Www` of a date; equals SQLite's `strftime('%G-W%V', date)`. */
export function isoWeek(date: string): string {
  const thursday = addDays(date, 4 - isoWeekday(date));
  const year = Number(thursday.slice(0, 4));
  const jan1 = utcMs(year, 1, 1);
  const week = Math.floor((parseDate(thursday) - jan1) / DAY_MS / 7) + 1;
  return `${pad(year, 4)}-W${pad(week)}`;
}

export type DateRange = { start: string; end: string };

/** Monday..Sunday of an ISO week given as `YYYY-Www`. Throws on a week that does not exist. */
export function weekRange(week: string): DateRange {
  const m = WEEK_RE.exec(week);
  if (!m) throw new Error(`not an ISO week YYYY-Www: ${JSON.stringify(week)}`);
  const year = Number(m[1]);
  const n = Number(m[2]);
  const jan4 = formatDate(utcMs(year, 1, 4));
  const week1Monday = addDays(jan4, 1 - isoWeekday(jan4));
  const start = addDays(week1Monday, (n - 1) * 7);
  if (n < 1 || isoWeek(start) !== week) throw new Error(`no such ISO week: ${week}`);
  return { start, end: addDays(start, 6) };
}

/** Monday..Sunday of the ISO week containing `date`. */
export function weekRangeOf(date: string): DateRange {
  const start = addDays(date, 1 - isoWeekday(date));
  return { start, end: addDays(start, 6) };
}

/** First..last day of a month given as `YYYY-MM`. */
export function monthRange(month: string): DateRange {
  const m = MONTH_RE.exec(month);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new Error(`not a month YYYY-MM: ${JSON.stringify(month)}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return { start: `${month}-01`, end: `${month}-${pad(daysInMonth(y, mo))}` };
}

/** First..last day of the month containing `date`. */
export function monthRangeOf(date: string): DateRange {
  parseDate(date);
  return monthRange(date.slice(0, 7));
}
