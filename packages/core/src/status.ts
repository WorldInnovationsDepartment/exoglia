// Goal progress for the period containing a given day, and its text rendering.

import { isoWeek, monthRangeOf, weekRangeOf } from "./time.ts";
import type { Agg, EventRecord, MetricDef } from "./types.ts";

export type StatusPeriod = "week" | "month";

export type GoalProgress = {
  metric: string;
  unit: string | null;
  agg: Agg;
  /** Current value; null when the period has no events and `agg` is not sum or count (shown as 0). */
  current: number | null;
  target: number;
  /** `max(0, target - current)`. */
  remaining: number;
  /** `current >= target`. */
  done: boolean;
};

export type StatusReport = {
  period: StatusPeriod;
  /** `2026-W48` or `2026-11`. */
  label: string;
  start: string;
  end: string;
  goals: GoalProgress[];
};

export function computeStatus(input: {
  events: EventRecord[];
  metrics: MetricDef[];
  period: StatusPeriod;
  today: string;
}): StatusReport {
  const { events, metrics, period, today } = input;
  const range = period === "week" ? weekRangeOf(today) : monthRangeOf(today);
  const label = period === "week" ? isoWeek(today) : today.slice(0, 7);

  const byMetric = new Map<string, EventRecord[]>();
  for (const e of events) {
    if (e.date < range.start || e.date > range.end) continue;
    const list = byMetric.get(e.metric);
    if (list) list.push(e);
    else byMetric.set(e.metric, [e]);
  }

  const goals: GoalProgress[] = [];
  for (const m of metrics) {
    const target = period === "week" ? m.goal_week : m.goal_month;
    if (target === null || target === undefined) continue;
    const current = aggregate(m.agg, byMetric.get(m.metric) ?? []);
    const cur = current ?? 0;
    goals.push({
      metric: m.metric,
      unit: m.unit,
      agg: m.agg,
      current,
      target,
      remaining: Math.max(0, target - cur),
      done: cur >= target,
    });
  }
  // Largest goal first, then metric id: a stable order that puts the main commitments on top.
  goals.sort((a, b) => b.target - a.target || (a.metric < b.metric ? -1 : a.metric > b.metric ? 1 : 0));
  return { period, label, start: range.start, end: range.end, goals };
}

function aggregate(agg: Agg, events: EventRecord[]): number | null {
  const values = events.flatMap((e) => (typeof e.value === "number" ? [e.value] : []));
  switch (agg) {
    case "count":
      return events.length;
    case "sum":
      return values.reduce((a, b) => a + b, 0);
    case "max":
      return values.length ? Math.max(...values) : null;
    case "avg":
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    case "last": {
      let latest: EventRecord | undefined;
      for (const e of events) {
        if (!latest || e.ts > latest.ts || (e.ts === latest.ts && e.id > latest.id)) latest = e;
      }
      return latest && typeof latest.value === "number" ? latest.value : null;
    }
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthDay(date: string): { mon: string; day: number } {
  return { mon: MONTHS[Number(date.slice(5, 7)) - 1]!, day: Number(date.slice(8, 10)) };
}

/** `Nov 23-29`, `Nov 30-Dec 6`, `Dec 28-Jan 3`. English abbreviations, independent of the locale. */
export function formatRange(start: string, end: string): string {
  const a = monthDay(start);
  const b = monthDay(end);
  return a.mon === b.mon ? `${a.mon} ${a.day}-${b.day}` : `${a.mon} ${a.day}-${b.mon} ${b.day}`;
}

/** Whole numbers print as integers, everything else with one decimal. */
export function formatAmount(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function renderStatus(report: StatusReport): string {
  const head = `${report.period === "week" ? "Week" : "Month"} ${report.label} (${formatRange(report.start, report.end)})`;
  if (report.goals.length === 0) return `${head}\nNo goals for this ${report.period}.`;

  const ids = report.goals.map((g) => g.metric);
  const cur = report.goals.map((g) => formatAmount(g.current ?? 0));
  const tgt = report.goals.map((g) => formatAmount(g.target));
  const units = report.goals.map((g) => g.unit ?? "");
  const rem = report.goals.map((g) => (g.done ? "done" : `${formatAmount(g.remaining)} left`));
  const w = (xs: string[]): number => Math.max(...xs.map((x) => x.length));
  const [wi, wc, wt, wu, wr] = [w(ids), w(cur), w(tgt), w(units), w(rem)] as const;

  const lines = report.goals.map((_, i) => {
    const unit = wu > 0 ? ` ${units[i]!.padEnd(wu)}` : "";
    return `${ids[i]!.padEnd(wi)}   ${cur[i]!.padStart(wc)} / ${tgt[i]!.padStart(wt)}${unit}   ${rem[i]!.padStart(wr)}`.trimEnd();
  });
  return [head, ...lines].join("\n");
}

