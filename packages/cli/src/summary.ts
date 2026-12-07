// Text that agents relay to the user as is: the logging summary (docs/commands.md "exo log", grouped by
// metric and date, then by entity), the confirmation questions, and the error list.
// Pure string building; `exo undo` can reuse `renderEventGroups` to list what it removed.

import type { EntityCandidate, MetricCandidate, MetricDef } from "@exoglia/core";
import type { BatchError, Decision, Forgotten, Learned, Unresolved } from "./batch.ts";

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
  /** Extra lines (things created or learned), printed after the groups. */
  extra?: readonly string[];
  /** The sync line (`Synced.` …); omitted for a dry run. */
  syncLine?: string;
}

/** The docs' success text. With `capture: null` it is the would-be summary of a dry run. */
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

/** One question (a new metric to create), without its number. */
export function renderDecision(d: Decision): string {
  const def = d.def;
  const parts = [`${def.value_type}${def.unit ? ` in ${def.unit}` : ""}`, def.agg];
  if (def.aliases.length > 0) parts.push(`${def.aliases.length === 1 ? "alias" : "aliases"} ${def.aliases.map(quote).join(", ")}`);
  if (def.entity !== null) parts.push(`entity ${def.entity}`);
  return `Create metric ${def.metric}: ${parts.join(", ")}`;
}

/**
 * The docs' confirmation text. `proposal: null` is the dry-run form: the same questions, with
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
    lines.push(`If they say it is an existing metric, resend the batch with "same_as": "<metric id>" on its events.`);
  }
  return lines.join("\n");
}

/** What `exo confirm` created, one line each. */
export function renderApplied(d: Decision): string {
  return `Created metric ${d.metric} (Metrics/${d.metric}.md)`;
}

function facetText(f: Readonly<Record<string, string>> | undefined): string {
  return Object.entries(f ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
}

/** What the hints of a batch taught and withdrew, one line each (the summary states every one). */
export function renderLearned(learned: readonly Learned[], forgotten: readonly Forgotten[] = []): string[] {
  const out: string[] = [];
  for (const l of learned) {
    if (l.kind === "alias")
      out.push(l.entity_kind !== undefined ? `Learned: ${quote(l.alias)} = ${quote(l.name ?? "")} (${l.metric} ${l.entity_kind})` : `Learned: ${quote(l.alias)} = ${l.metric}`);
    else {
      const f = facetText(l.facets);
      const means = l.aliases.length === 0 ? "" : `; ${l.aliases.map(quote).join(", ")} now ${l.aliases.length === 1 ? "means" : "mean"} it`;
      out.push(`Created ${l.entity_kind} ${quote(l.name)} under ${l.metric}${f === "" ? "" : ` (${f})`}${means}`);
    }
  }
  for (const x of forgotten)
    out.push(x.entity_kind !== undefined ? `Forgot: ${quote(x.alias)} = ${quote(x.name ?? "")} (${x.metric} ${x.entity_kind})` : `Forgot: ${quote(x.alias)} = ${x.metric}`);
  return out;
}

function candidateLine(c: EntityCandidate): string {
  const bits: string[] = [];
  if (c.description) bits.push(c.description);
  const f = facetText(c.facets);
  if (f !== "") bits.push(`(${f})`);
  const also = c.aliases.length === 0 ? "" : `; also ${c.aliases.map(quote).join(", ")}`;
  return `   - ${quote(c.name)}${bits.length === 0 ? "" : `: ${bits.join(" ")}`}${also}`;
}

function metricCandidateLine(c: MetricCandidate): string {
  const also = c.aliases.length === 0 ? "" : `; also ${c.aliases.map(quote).join(", ")}`;
  return `   - ${c.metric} ${quote(c.title)} (${c.value_type}${c.unit ? ` in ${c.unit}` : ""})${also}`;
}

/**
 * The text of the outcome `unresolved`: every name without an exact match, with its candidates,
 * and how to send the batch again. Addressed to the agent: it decides, the user is not asked.
 */
export function renderUnresolvedMessage(unresolved: readonly Unresolved[], dryRun = false): string {
  const n = unresolved.length;
  const lines = [
    `Nothing logged${dryRun ? " (dry run)" : ""}: ${n === 1 ? "1 name does" : `${n} names do`} not resolve. Decide what each means from the candidates and send the same batch again with a hint on its events; do not ask the user.`,
  ];
  unresolved.forEach((u, i) => {
    const evs = `${u.events.length === 1 ? "event" : "events"} ${u.events.join(", ")}`;
    const why = u.reason === "ambiguous" ? "it names more than one" : u.reason === "close" ? "no exact match, similar names exist" : "no exact or close match";
    if (u.kind === "entity") {
      lines.push(`${i + 1}. ${u.entity_kind} ${quote(u.name)} (${u.metric}, ${evs}): ${why}. Candidates:`);
      if (u.candidates.length === 0) lines.push(`   (none: ${u.metric} has no ${u.entity_kind} yet)`);
      for (const c of u.candidates) lines.push(candidateLine(c));
    } else {
      lines.push(`${i + 1}. metric name ${quote(u.name)} (${evs}): ${why}. Candidates:`);
      for (const c of u.candidates) lines.push(metricCandidateLine(c));
    }
  });
  lines.push(
    `Hint for an existing one: "same_as": "<candidate name or metric id>". For a new entity: "create": true, "suggest": {"name": "<English canonical name>", "description": "...", "facets": {...}}. For a new metric: "create": true (it is proposed for confirmation).`,
  );
  return lines.join("\n");
}

/** The error text: a header, then every problem on its own line. */
export function renderErrors(errors: readonly BatchError[]): string {
  return [`Nothing logged: the batch has ${plural(errors.length, "problem")}.`, ...errors.map((e) => `- ${e.message}`)].join("\n");
}

/** Text for a batch whose events are all in the log already. */
export function renderDuplicate(count: number, dedupe: string | undefined, capture?: string): string {
  return `Already logged: ${count === 1 ? "the entry" : `all ${count} entries`} of this message${dedupe === undefined ? "" : ` (dedupe ${dedupe})`} ${count === 1 ? "is" : "are"} in the log${capture === undefined ? "" : ` (capture ${capture})`}. Nothing written.`;
}
