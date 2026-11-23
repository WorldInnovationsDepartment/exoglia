// Text that agents relay to the user as is: the logging summary (README "exo log", grouped by
// metric and date, then by entity), the confirmation questions, and the error list.
// Pure string building; `exo undo` can reuse `renderEventGroups` to list what it removed.

import type { MetricDef } from "@exoglia/core";
import type { BatchError, Decision } from "./batch.ts";

/** The fields of an event a summary needs. */
export interface SummaryEvent {
  metric: string;
  date: string;
  value?: number;
  attrs: Record<string, unknown>;
}

/** Looks up a metric's definition (unit, value type, entity key). */
export type MetricLookup = (metric: string) => Pick<MetricDef, "value_type" | "unit" | "entity"> | undefined;

/** A number without trailing zeros (56 → "56", 56.50 → "56.5", 102.058 → "102.058"). */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  return String(Math.round(n * 1000) / 1000);
}

/** One event's measurement: `16×56 kg`, `10×BW`, `90 min`, `82.4 kg`, `1`. */
export function describeMeasurement(e: SummaryEvent, def: ReturnType<MetricLookup>): string {
  if (def?.value_type === "set") {
    const reps = typeof e.attrs.reps === "number" ? formatNumber(e.attrs.reps) : "?";
    const kg = e.attrs.kg;
    return typeof kg === "number" ? `${reps}×${formatNumber(kg)} kg` : `${reps}×BW`;
  }
  if (e.value === undefined) return "";
  const unit = def?.unit ?? null;
  return unit ? `${formatNumber(e.value)} ${unit}` : formatNumber(e.value);
}

/**
 * Groups events by metric and date (in order of first appearance), then by entity:
 *
 *   gym.set · 2026-11-19
 *     dumbbell bench press: 16×56 kg, 8×68 kg
 *   sport.boxing · 2026-11-18
 *     90 min
 */
export function renderEventGroups(events: readonly SummaryEvent[], metricOf: MetricLookup): string[] {
  const groups = new Map<string, { head: string; lines: Map<string, { label: string | null; parts: string[] }> }>();
  for (const e of events) {
    const key = `${e.metric}\u0000${e.date}`;
    let g = groups.get(key);
    if (!g) {
      g = { head: `${e.metric} · ${e.date}`, lines: new Map() };
      groups.set(key, g);
    }
    const def = metricOf(e.metric);
    const ent = def?.entity != null ? e.attrs[def.entity] : undefined;
    const label = typeof ent === "string" ? ent : null;
    const lk = label ?? "\u0000";
    let line = g.lines.get(lk);
    if (!line) {
      line = { label, parts: [] };
      g.lines.set(lk, line);
    }
    line.parts.push(describeMeasurement(e, def));
  }
  const out: string[] = [];
  for (const g of groups.values()) {
    out.push(g.head);
    for (const l of g.lines.values()) {
      const parts = l.parts.filter((p) => p !== "");
      const body = parts.join(", ");
      out.push(`  ${l.label === null ? body || "(logged)" : body ? `${l.label}: ${body}` : l.label}`);
    }
  }
  return out;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export interface LoggedSummaryInput {
  /** Capture id; null for a dry run. */
  capture: string | null;
  events: readonly SummaryEvent[];
  metricOf: MetricLookup;
  /** Events skipped as already logged. */
  skipped: number;
  /** Extra lines (things created or learned by `exo confirm`), printed after the groups. */
  extra?: readonly string[];
  /** The sync line (`Synced.` …); omitted for a dry run. */
  syncLine?: string;
}

/** The README's success text. With `capture: null` it is the would-be summary of a dry run. */
export function renderLoggedSummary(s: LoggedSummaryInput): string {
  const lines: string[] = [];
  const count = plural(s.events.length, "event");
  if (s.capture === null) {
    lines.push("Dry run: nothing was stored.");
    lines.push(`Would log ${count}`);
  } else lines.push(`Logged ${count} · capture ${s.capture}`);
  lines.push(...renderEventGroups(s.events, s.metricOf));
  if (s.skipped > 0) lines.push(`${s.capture === null ? "Would skip" : "Skipped"} ${plural(s.skipped, "event")} already logged.`);
  if (s.extra) lines.push(...s.extra);
  if (s.capture !== null) lines.push(`Undo: exo undo ${s.capture}`);
  if (s.syncLine !== undefined) lines.push(s.syncLine);
  return lines.join("\n");
}

function quote(s: string): string {
  return `"${s}"`;
}

/** One question or proposal, without its number. */
export function renderDecision(d: Decision): string {
  switch (d.kind) {
    case "alias": {
      const scope = d.entity_kind !== undefined ? ` (${d.metric} ${d.entity_kind})` : " (metric)";
      const target = d.name !== undefined ? quote(d.name) : d.metric;
      if (d.candidates !== undefined && d.candidates.length > 1) {
        // The name matches several targets exactly: say so, name them all, ask about one.
        const names = d.candidates.map((c) => (d.name !== undefined ? quote(c) : c));
        const list = names.length === 2 ? `both ${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
        return `${quote(d.alias)} matches ${list}${scope}: did you mean ${target}?`;
      }
      return d.reason === "close"
        ? `${quote(d.alias)} → did you mean ${target}?${scope}`
        : `${quote(d.alias)} → same as ${target}?${scope}`;
    }
    case "create_metric": {
      const def = d.def;
      const parts = [`${def.value_type}${def.unit ? ` in ${def.unit}` : ""}`, def.agg];
      if (def.aliases.length > 0) parts.push(`${def.aliases.length === 1 ? "alias" : "aliases"} ${def.aliases.map(quote).join(", ")}`);
      if (def.entity !== null) parts.push(`entity ${def.entity}`);
      return `Create metric ${def.metric}: ${parts.join(", ")}`;
    }
    case "create_entity": {
      const extra: string[] = [];
      if (d.tags.length > 0) extra.push(`tags ${d.tags.join(", ")}`);
      if (d.aliases.length > 0) extra.push(`${d.aliases.length === 1 ? "alias" : "aliases"} ${d.aliases.map(quote).join(", ")}`);
      return `Create ${d.entity_kind} ${quote(d.name)} under ${d.metric}${extra.length > 0 ? ` (${extra.join("; ")})` : ""}`;
    }
  }
}

/**
 * The README's confirmation text. `proposal: null` is the dry-run form: the same questions, with
 * a note that nothing was parked.
 */
export function renderPendingMessage(proposal: string | null, decisions: readonly Decision[]): string {
  const lines: string[] = [];
  if (proposal === null) {
    lines.push("Dry run: nothing was stored and nothing was parked.");
    lines.push("Confirmation would be needed:");
  } else lines.push(`Nothing logged yet. Confirmation needed (proposal ${proposal}, valid 24 h):`);
  decisions.forEach((d, i) => lines.push(`${i + 1}. ${renderDecision(d)}`));
  if (proposal === null) lines.push("Run without --dry-run to park the batch and get a proposal id.");
  else {
    lines.push(`Ask the user once. If they agree: exo confirm ${proposal}`);
    lines.push("Otherwise resend the batch with corrections.");
  }
  return lines.join("\n");
}

/** What `exo confirm` created or learned, one line each. */
export function renderApplied(d: Decision): string {
  switch (d.kind) {
    case "alias":
      return d.entity_kind !== undefined
        ? `Learned: ${quote(d.alias)} = ${quote(d.name ?? "")} (${d.metric} ${d.entity_kind})`
        : `Learned: ${quote(d.alias)} = ${d.metric}`;
    case "create_metric":
      return `Created metric ${d.metric} (Metrics/${d.metric}.md)`;
    case "create_entity":
      return `Created ${d.entity_kind} ${quote(d.name)} under ${d.metric}`;
  }
}

/** The error text: a header, then every problem on its own line. */
export function renderErrors(errors: readonly BatchError[]): string {
  return [`Nothing logged: the batch has ${plural(errors.length, "problem")}.`, ...errors.map((e) => `- ${e.message}`)].join("\n");
}

/** Text for a batch whose events are all in the log already. */
export function renderDuplicate(count: number, dedupe: string | undefined, capture?: string): string {
  return `Already logged: ${count === 1 ? "the entry" : `all ${count} entries`} of this message${dedupe === undefined ? "" : ` (dedupe ${dedupe})`} ${count === 1 ? "is" : "are"} in the log${capture === undefined ? "" : ` (capture ${capture})`}. Nothing written.`;
}
