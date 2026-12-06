// Weekly notes: which week a note covers, read from its file name, and which note is active.
//
//   2026-W48.md                   ISO week; Monday..Sunday
//   2025-04-14 to 2025-04-21.md   old style; the two dates as written
//   2025-04-21 - 2025-04-27.md    old style with a dash
//
// A note in the weekly notes folder with any other name has no period. It is still a weekly note:
// it is older than every dated one and never active.
//
// The active note is the one tasks go to: the latest note whose week has started, or, from Friday,
// the next week's note once it exists. `exo week new` makes that note from Friday and carries the
// open tasks into it, so everything written after it (a pick, a new task, a tag, a ticket's trace
// line) goes into the week it is planned for, not into the ending one.

import { addDays, isDate, isoWeek, weekRange, weekRangeOf } from "../time.ts";

export type WeekPeriod = {
  /** First day the note covers. */
  start: string;
  /** Last day the note covers: the Sunday of an ISO week, the second date of an old-style name. */
  end: string;
  /** ISO week of `start`. */
  week: string;
  /** Monday of the ISO week of `start`: the day from which a task first seen in this note is aged. */
  monday: string;
  style: "iso" | "range";
};

export type WeekNote = {
  path: string;
  /** File name without `.md`. */
  name: string;
  period: WeekPeriod | null;
};

const ISO_NAME_RE = /^(\d{4}-W\d{2})$/;
const RANGE_NAME_RE = /^(\d{4}-\d{2}-\d{2})\s*(?:to|-|–|—|\.\.)\s*(\d{4}-\d{2}-\d{2})$/;

export function baseName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

export function noteName(path: string): string {
  return baseName(path).replace(/\.md$/i, "");
}

/** The period of a weekly note, from its file name; null when the name has none. */
export function weekPeriod(path: string): WeekPeriod | null {
  const name = noteName(path).trim();
  const iso = ISO_NAME_RE.exec(name);
  if (iso) {
    try {
      const r = weekRange(iso[1]!);
      return { start: r.start, end: r.end, week: iso[1]!, monday: r.start, style: "iso" };
    } catch {
      return null;
    }
  }
  const range = RANGE_NAME_RE.exec(name);
  if (range && isDate(range[1]) && isDate(range[2]) && range[1]! <= range[2]!) {
    return { start: range[1]!, end: range[2]!, week: isoWeek(range[1]!), monday: weekRangeOf(range[1]!).start, style: "range" };
  }
  return null;
}

export function weekNote(path: string): WeekNote {
  return { path, name: noteName(path), period: weekPeriod(path) };
}

/** Weekly notes in time order: notes without a period first (by path), then by start date and path. */
export function sortWeekNotes<T extends WeekNote>(notes: readonly T[]): T[] {
  return [...notes].sort((a, b) => {
    if (a.period === null || b.period === null) {
      if (a.period === null && b.period !== null) return -1;
      if (a.period !== null && b.period === null) return 1;
      return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
    }
    if (a.period.start !== b.period.start) return a.period.start < b.period.start ? -1 : 1;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
}

/** The next week's note is made, and becomes active, at most this many days before its week starts (from Friday). */
export const MAX_DAYS_AHEAD = 3;

export type WeekState = {
  /** The note tasks go to: the latest weekly note whose period has started on `today`, or the next week's note from Friday once it exists; null when there is neither. */
  active: WeekNote | null;
  /** True when the active note is the next week's, made ahead: the current week is still running in the note before it. */
  ahead: boolean;
  /** ISO week of today. */
  current: string;
  /** True when a note covers today. */
  currentHasNote: boolean;
  /** The earliest note whose period starts after today and that is not active (a week planned further ahead), or null. */
  upcoming: WeekNote | null;
};

/** Which note is active on `today` (`YYYY-MM-DD`). `notes` need not be sorted. */
export function weekState(notes: readonly WeekNote[], today: string): WeekState {
  const sorted = sortWeekNotes(notes);
  const current = isoWeek(today);
  const next = nextIsoWeek(current);
  let active: WeekNote | null = null;
  let ahead = false;
  for (const n of sorted) {
    if (n.period === null) continue;
    if (n.period.start <= today) active = n;
    else if (!ahead && n.period.week === next && daysBetween(today, n.period.start) <= MAX_DAYS_AHEAD) {
      active = n;
      ahead = true;
    }
  }
  const upcoming = sorted.find((n) => n.period !== null && n.period.start > today && n !== active) ?? null;
  const currentHasNote = sorted.some((n) => n.period !== null && n.period.start <= today && today <= n.period.end);
  return { active, ahead, current, currentHasNote, upcoming };
}

/** Whole days from date `a` to date `b` (`YYYY-MM-DD`); negative when `b` is earlier. */
export function daysBetween(a: string, b: string): number {
  const ms = (d: string): number => {
    const [y, m, day] = d.split("-").map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, day);
  };
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

/** The ISO week that follows `week`. */
export function nextIsoWeek(week: string): string {
  return isoWeek(addDays(weekRange(week).end, 1));
}
