// Text the panels show: the data-as-of stamp, notices, labels, numbers and period names.
// English, independent of the device locale (the rest of the interface text is English too).

import { formatAmount, formatRange, isDate, PANEL_ROW_LIMIT, readerNotice, weekRange, type Problem } from "@exoglia/core";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number): string => String(n).padStart(2, "0");

/**
 * "Data as of 14:32 today", "Data as of Fri 21 Nov, 18:05", "Data as of 3 Oct 2025, 09:00", in the
 * device's local time. `now` decides "today" and whether the year is shown.
 */
export function dataAsOfText(dataAsOf: string | null, now: Date): string {
  if (dataAsOf === null) return "No data yet";
  const t = new Date(dataAsOf);
  if (Number.isNaN(t.getTime())) return `Data as of ${dataAsOf}`;
  const hm = `${pad(t.getHours())}:${pad(t.getMinutes())}`;
  const sameDay = t.getFullYear() === now.getFullYear() && t.getMonth() === now.getMonth() && t.getDate() === now.getDate();
  if (sameDay) return `Data as of ${hm} today`;
  const ageDays = (now.getTime() - t.getTime()) / 86_400_000;
  if (t.getFullYear() === now.getFullYear() || (ageDays >= 0 && ageDays < 180))
    return `Data as of ${DAYS[t.getDay()]} ${t.getDate()} ${MONTHS[t.getMonth()]}, ${hm}`;
  return `Data as of ${t.getDate()} ${MONTHS[t.getMonth()]} ${t.getFullYear()}, ${hm}`;
}

/** The notices of one panel run: reader problems (each naming file and line), then truncation. */
export function panelNotices(notices: readonly Pick<Problem, "code" | "message">[], truncated: boolean, limit = PANEL_ROW_LIMIT): string[] {
  const out = notices.map(readerNotice);
  if (truncated) out.push(`Showing the first ${limit.toLocaleString("en-US")} rows; the result was truncated`);
  return out;
}

/** Notices folded into one short footer part: the first, and "+N more" (the full list goes in a tooltip). */
export function foldNotices(notices: readonly string[]): string {
  if (notices.length === 0) return "";
  return notices.length === 1 ? notices[0]! : `${notices[0]} (+${notices.length - 1} more)`;
}

/** `top_kg` → "Top kg", `minutes` → "Minutes": sentence case, untracked. */
export function humanLabel(column: string): string {
  const s = column.replace(/[_]+/g, " ").trim();
  return s === "" ? column : s[0]!.toUpperCase() + s.slice(1);
}

/** A number as panels print it: integers as is, otherwise one decimal (as `exo status` does). */
export function formatNumber(n: number | null): string {
  return n === null ? "—" : formatAmount(n);
}

/** A table cell: numbers as SQLite returned them, NULL as a dash, objects as JSON. */
export function formatCell(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return v;
  if (v instanceof Uint8Array) return `(${v.length} bytes)`;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

/** "Nov 16" for a date. */
export function shortDate(date: string): string {
  return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;
}

/** The date range a panel covered, for the empty state: "Nov 1-30", "Sep 7-Nov 23". */
export function rangeText(from: string, to: string): string {
  if (!isDate(from) || !isDate(to)) return `${from} to ${to}`;
  const years = from.slice(0, 4) === to.slice(0, 4) ? "" : ` (${from.slice(0, 4)}-${to.slice(0, 4)})`;
  return `${formatRange(from, to)}${years}`;
}

export type Period = "day" | "week" | "month";

/**
 * A period label for an axis tick ("Nov 16" for `2026-W47`, "Nov" for `2026-11`, "Nov 16" for a
 * date) or, with `full`, for the value readout ("Nov 16-22", "Nov 2026", "Mon Nov 16").
 */
export function periodLabel(label: string | number | null, period: Period | null, full = false): string {
  if (label === null) return "—";
  const s = String(label);
  if (period === "week" && /^\d{4}-W\d{2}$/.test(s)) {
    const r = weekRange(s);
    return full ? formatRange(r.start, r.end) : shortDate(r.start);
  }
  if (period === "month" && /^\d{4}-\d{2}$/.test(s)) {
    const m = MONTHS[Number(s.slice(5, 7)) - 1];
    return full ? `${m} ${s.slice(0, 4)}` : (m ?? s);
  }
  if (period === "day" && isDate(s)) {
    if (!full) return shortDate(s);
    const wd = DAYS[new Date(`${s}T00:00:00Z`).getUTCDay()];
    return `${wd} ${shortDate(s)}`;
  }
  return s;
}
