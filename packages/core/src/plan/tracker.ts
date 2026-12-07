// The tracker log (docs/plan.md "Tracker log"): ticket snapshots, writes, syncs and pulls appended as JSON
// Lines to `Plan/tracker/YYYY-MM/<writer>.jsonl`, under the file rules of the event log. This module
// validates the records, reads the files, reduces them to the latest snapshot and last sync per
// ticket, maps tracker states to the five types, and computes the attention signals for a date.
// Pure; never throws on file content.

import { isPlainObject, isWriterId } from "../records.ts";
import { addDays, isDate, normalizeInstant } from "../time.ts";
import type { Problem, Result } from "../types.ts";
import { isUlid } from "../ulid.ts";
import { daysBetween } from "./weeks.ts";

export const TRACKER_DIR = "Plan/tracker";
export const STATE_TYPES = ["backlog", "todo", "started", "done", "cancelled"] as const;
export type StateType = (typeof STATE_TYPES)[number];
export const WATCH_RULES = ["assigned", "watched", "task"] as const;
export type WatchRule = (typeof WATCH_RULES)[number];
export const LEFT_REASONS = ["closed", "unwatched", "unreachable"] as const;
export type LeftReason = (typeof LEFT_REASONS)[number];
export const TRACKER_KINDS_OF_RECORD = ["ticket", "write", "sync", "pull"] as const;
export type TrackerRecordKind = (typeof TRACKER_KINDS_OF_RECORD)[number];
export const LINE_STATUSES = ["todo", "started", "done", "dropped", "carried"] as const;

/** Days until a due date that count as "due soon". */
export const DUE_SOON_DAYS = 7;

export type Person = { id: string; name: string };
/** The tracker part a ticket lies in: a Linear project (by its id) or a Jira epic (by its key). */
export type TrackerPart = { kind: "project" | "epic"; id: string; name: string | null };

export type TicketRecord = {
  id: string;
  kind: "ticket";
  recorded_at: string;
  src: string;
  source: string;
  key: string;
  url: string | null;
  title: string;
  state: string;
  state_type: StateType;
  /** When the ticket entered its state, when the tracker reports it. */
  state_since: string | null;
  assignee: Person | null;
  author: Person | null;
  watched: boolean;
  due: string | null;
  part: TrackerPart | null;
  created_at: string | null;
  started_at: string | null;
  closed_at: string | null;
  updated_at: string | null;
  /** Watch rules that matched; empty when the ticket left the watch. */
  watch: WatchRule[];
  left?: LeftReason;
};

export type WriteRecord = {
  id: string;
  kind: "write";
  recorded_at: string;
  src: string;
  source: string;
  key: string;
  action: "status" | "create" | "update" | "assignee";
  from: string | null;
  to: string | null;
  /** Names of the fields an update changed (never their values when they hold a description). */
  fields?: string[];
  /** Vault path of the task line the write came from. */
  line?: string;
  ok: boolean;
  /** Why a write was refused or failed. */
  reason?: string;
};

export type SyncRecord = {
  id: string;
  kind: "sync";
  recorded_at: string;
  src: string;
  source: string;
  key: string;
  line_status: (typeof LINE_STATUSES)[number];
  ticket_type: StateType;
  /** Both sides changed since the last sync; the tracker won. */
  conflict?: boolean;
};

export type PullRecord = {
  id: string;
  kind: "pull";
  recorded_at: string;
  src: string;
  source: string;
  seen: number;
  recorded: number;
  /** The user the pull authenticated as. */
  me?: Person;
};

export type TrackerRecord = TicketRecord | WriteRecord | SyncRecord | PullRecord;
export type LocatedTracker<T = TrackerRecord> = { record: T; file: string; line: number };

/** Field order of each kind, for writing lines that read like the docs' examples. */
export const TRACKER_FIELD_ORDER: Readonly<Record<TrackerRecordKind, readonly string[]>> = {
  ticket: [
    "id", "kind", "recorded_at", "src", "source", "key", "url", "title", "state", "state_type", "state_since", "assignee",
    "author", "watched", "due", "part", "created_at", "started_at", "closed_at", "updated_at", "watch", "left",
  ],
  write: ["id", "kind", "recorded_at", "src", "source", "key", "action", "from", "to", "fields", "line", "ok", "reason"],
  sync: ["id", "kind", "recorded_at", "src", "source", "key", "line_status", "ticket_type", "conflict"],
  pull: ["id", "kind", "recorded_at", "src", "source", "seen", "recorded", "me"],
};

/** Fields no record may carry: the log never holds descriptions, comments or e-mail addresses. */
const FORBIDDEN = ["description", "comments", "comment", "body", "email", "attachments"];
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

/** A ticket title fit for the vault: each e-mail address in it becomes `[e-mail]`. */
export function safeTitle(title: string): string {
  return title.replace(new RegExp(EMAIL_RE.source, "g"), "[e-mail]");
}

/**
 * A tracker user's name fit for the vault, never an e-mail address: Linear keeps the address as the
 * name of users who never set one. Takes the name, else the display name, else the address's local
 * part; a handle like `andrew.nash` becomes `Andrew Nash`.
 */
export function personName(name: string, alt?: string | null): string {
  const clean = (s: string | null | undefined) => (s ?? "").trim();
  let n = clean(name);
  if (!EMAIL_RE.test(n)) return n;
  const a = clean(alt);
  n = a !== "" && !EMAIL_RE.test(a) ? a : n.replace(/@.*$/, "");
  if (/\s/.test(n) || !/[._-]/.test(n)) return n;
  return n
    .split(/[._-]+/)
    .filter((w) => w !== "")
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

/** Serialises a tracker record as one JSON line (no line ending), fields in the documented order. */
export function serializeTrackerRecord(r: TrackerRecord): string {
  const order = TRACKER_FIELD_ORDER[r.kind];
  const o: Record<string, unknown> = {};
  const src = r as unknown as Record<string, unknown>;
  for (const k of order) if (src[k] !== undefined) o[k] = src[k];
  for (const k of Object.keys(src)) if (!(k in o) && src[k] !== undefined) o[k] = src[k];
  return JSON.stringify(o);
}

// --- validation ----------------------------------------------------------------------------------

function describe(v: unknown): string {
  if (v === undefined) return "nothing";
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  if (typeof v === "object") return "an object";
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

class Check {
  readonly problems: Problem[] = [];
  readonly out: Record<string, unknown>;
  constructor(
    private readonly o: Record<string, unknown>,
    private readonly what: string,
  ) {
    this.out = { ...o };
  }
  bad(field: string, msg: string, code = "bad-value"): void {
    this.problems.push({ severity: "error", code, field, message: `${this.what} ${field}: ${msg}` });
  }
  has(k: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.o, k) && this.o[k] !== undefined;
  }
  req(k: string): boolean {
    if (this.has(k)) return true;
    this.bad(k, "required field is missing", "missing-field");
    return false;
  }
  str(k: string, required = true): string | null {
    if (!this.has(k) || this.o[k] === null) {
      if (required) this.req(k);
      return null;
    }
    const v = this.o[k];
    if (typeof v !== "string" || v === "") this.bad(k, `expected a non-empty string, got ${describe(v)}`, "bad-type");
    return typeof v === "string" ? v : null;
  }
  instant(k: string, required = true): void {
    if (!this.has(k) || this.o[k] === null) {
      if (required) this.req(k);
      return;
    }
    const n = typeof this.o[k] === "string" ? normalizeInstant(this.o[k] as string) : null;
    if (n === null) this.bad(k, `expected an ISO-8601 instant, got ${describe(this.o[k])}`, "bad-instant");
    else this.out[k] = n;
  }
  date(k: string): void {
    if (!this.has(k) || this.o[k] === null) return;
    if (!isDate(this.o[k])) this.bad(k, `expected a date YYYY-MM-DD, got ${describe(this.o[k])}`, "bad-date");
  }
  oneOf(k: string, allowed: readonly string[], required = true): void {
    if (!this.has(k)) {
      if (required) this.req(k);
      return;
    }
    if (typeof this.o[k] !== "string" || !allowed.includes(this.o[k] as string)) this.bad(k, `expected one of ${allowed.join(", ")}, got ${describe(this.o[k])}`);
  }
  bool(k: string, required = true): void {
    if (!this.has(k)) {
      if (required) this.req(k);
      return;
    }
    if (typeof this.o[k] !== "boolean") this.bad(k, `expected true or false, got ${describe(this.o[k])}`, "bad-type");
  }
  count(k: string): void {
    if (!this.req(k)) return;
    const v = this.o[k];
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) this.bad(k, `expected a whole number, got ${describe(v)}`, "bad-type");
  }
  person(k: string, required = true): void {
    if (!this.has(k) || this.o[k] === null) {
      if (required && !this.has(k)) this.req(k);
      return;
    }
    const v = this.o[k];
    if (!isPlainObject(v) || typeof v.id !== "string" || v.id === "" || typeof v.name !== "string")
      this.bad(k, `expected {"id": …, "name": …} or null, got ${describe(v)}`, "bad-type");
    else if (EMAIL_RE.test(v.name)) this.bad(k, "a name must not be an e-mail address");
  }
  base(kind: string): void {
    if (!this.req("id") || !isUlid(this.o.id)) this.bad("id", `expected a ULID, got ${describe(this.o.id)}`, "bad-id");
    if (this.o.kind !== kind) this.bad("kind", `expected "${kind}"`);
    this.instant("recorded_at");
    if (!isWriterId(this.o.src)) this.bad("src", `expected a writer id, got ${describe(this.o.src)}`, "bad-src");
    if (typeof this.o.source !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(this.o.source)) this.bad("source", `expected a source id, got ${describe(this.o.source)}`);
    for (const f of FORBIDDEN) if (this.has(f)) this.bad(f, "the tracker log never stores descriptions, comments, attachments or e-mail addresses", "forbidden-field");
  }
  result<T>(): Result<T> {
    return this.problems.length > 0 ? { ok: false, problems: this.problems } : { ok: true, value: this.out as T };
  }
}

export function validateTrackerRecord(obj: unknown): Result<TrackerRecord> {
  if (!isPlainObject(obj)) return { ok: false, problems: [{ severity: "error", code: "not-object", message: `expected a JSON object, got ${describe(obj)}` }] };
  const kind = obj.kind;
  if (typeof kind !== "string" || !(TRACKER_KINDS_OF_RECORD as readonly string[]).includes(kind))
    return {
      ok: false,
      problems: [{ severity: "error", code: "unknown-kind", field: "kind", message: `unknown record kind ${describe(kind)}; expected one of ${TRACKER_KINDS_OF_RECORD.join(", ")}` }],
    };
  const c = new Check(obj, kind);
  c.base(kind);
  switch (kind as TrackerRecordKind) {
    case "ticket": {
      const key = c.str("key");
      if (key !== null && !/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(key)) c.bad("key", `expected a ticket key like ORN-142, got ${describe(key)}`);
      c.str("url", false);
      const title = c.str("title");
      if (title !== null && EMAIL_RE.test(title)) c.bad("title", "a title must not hold an e-mail address");
      c.str("state");
      c.oneOf("state_type", STATE_TYPES);
      c.instant("state_since", false);
      c.person("assignee");
      c.person("author", false);
      c.bool("watched");
      c.date("due");
      if (c.has("part") && obj.part !== null) {
        const p = obj.part;
        if (!isPlainObject(p) || (p.kind !== "project" && p.kind !== "epic") || typeof p.id !== "string" || p.id === "" || (p.name !== null && p.name !== undefined && typeof p.name !== "string"))
          c.bad("part", `expected {"kind": "project"|"epic", "id": …, "name": …} or null, got ${describe(p)}`, "bad-type");
      }
      for (const k of ["created_at", "started_at", "closed_at", "updated_at"]) c.instant(k, false);
      const w = obj.watch;
      if (!Array.isArray(w) || !w.every((x) => typeof x === "string" && (WATCH_RULES as readonly string[]).includes(x)))
        c.bad("watch", `expected a list of ${WATCH_RULES.join(", ")}, got ${describe(w)}`, "bad-type");
      if (c.has("left")) c.oneOf("left", LEFT_REASONS, false);
      break;
    }
    case "write":
      c.str("key");
      c.oneOf("action", ["status", "create", "update", "assignee"]);
      if (c.has("from") && obj.from !== null && typeof obj.from !== "string") c.bad("from", "expected a string or null", "bad-type");
      if (c.has("to") && obj.to !== null && typeof obj.to !== "string") c.bad("to", "expected a string or null", "bad-type");
      if (c.has("fields") && (!Array.isArray(obj.fields) || !obj.fields.every((x) => typeof x === "string"))) c.bad("fields", "expected a list of field names", "bad-type");
      c.str("line", false);
      c.bool("ok");
      c.str("reason", false);
      break;
    case "sync":
      c.str("key");
      c.oneOf("line_status", LINE_STATUSES);
      c.oneOf("ticket_type", STATE_TYPES);
      if (c.has("conflict")) c.bool("conflict", false);
      break;
    case "pull":
      c.count("seen");
      c.count("recorded");
      if (c.has("me")) c.person("me", false);
      break;
  }
  return c.result<TrackerRecord>();
}

const CONFLICT_MARKER_RE = /^(<{7}|={7}|>{7}|\|{7})(?:\s|$)/;

/** Reads one tracker log file. Bad lines are skipped and reported; never throws. */
export function parseTrackerLog(text: string, file: string): { records: LocatedTracker[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const records: LocatedTracker[] = [];
  let t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (t.length === 0) return { records, problems };
  const lines = t.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  else problems.push({ severity: "error", code: "missing-final-newline", message: `${file}:${lines.length}: file does not end with a newline`, file, line: lines.length });
  const report = (line: number, code: string, msg: string): void => {
    problems.push({ severity: "error", code, message: `${file}:${line}: ${msg}`, file, line });
  };
  lines.forEach((raw, i) => {
    const line = i + 1;
    const content = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (content.trim() === "") return report(line, "blank-line", "blank line");
    if (CONFLICT_MARKER_RE.test(content)) return report(line, "conflict-marker", "git conflict marker");
    let v: unknown;
    try {
      v = JSON.parse(content);
    } catch (e) {
      return report(line, "invalid-json", `invalid JSON (${e instanceof Error ? e.message : String(e)})`);
    }
    const r = validateTrackerRecord(v);
    if (r.ok) records.push({ record: r.value, file, line });
    else for (const p of r.problems) problems.push({ ...p, message: `${file}:${line}: ${p.message}`, file, line });
  });
  t = "";
  return { records, problems };
}

/** True for a path of the tracker log: `Plan/tracker/YYYY-MM/<writer>.jsonl`. */
export function isTrackerLogPath(p: string): boolean {
  return /^Plan\/tracker\/\d{4}-\d{2}\/[a-z0-9][a-z0-9-]{0,31}\.jsonl$/.test(p);
}

export function trackerLogPath(month: string, writer: string): string {
  return `${TRACKER_DIR}/${month}/${writer}.jsonl`;
}

// --- state types ---------------------------------------------------------------------------------

/** Linear's state type → the log's type. A state whose name marks a duplicate is `cancelled`. */
export function linearStateType(type: string, name = ""): StateType {
  if (/duplicate/i.test(name)) return "cancelled";
  switch (type) {
    case "triage":
    case "backlog":
      return "backlog";
    case "unstarted":
      return "todo";
    case "started":
      return "started";
    case "completed":
      return "done";
    case "canceled":
    case "cancelled":
    case "duplicate":
      return "cancelled";
    default:
      return "backlog";
  }
}

/** Jira's status category key (`new`, `indeterminate`, `done`) → the log's type. */
/**
 * A Notion status option's type, from the group it belongs to: To-do, In progress, Complete. Null for
 * any other group: Notion's three are fixed, so another name means its answer changed.
 */
export function notionStateType(group: string): StateType | null {
  switch (group.trim().toLowerCase()) {
    case "to-do":
    case "to do":
      return "todo";
    case "in progress":
      return "started";
    case "complete":
      return "done";
    default:
      return null;
  }
}

/**
 * Who holds a to-do with several assignees: the user (`meId`) when they are among them, otherwise the
 * first of them in alphabetical order, otherwise nobody. The log keeps one assignee per ticket.
 */
export function notionHolder<P extends { id: string; name: string }>(assignees: readonly P[], meId: string | null): P | null {
  const me = meId === null ? undefined : assignees.find((a) => a.id === meId);
  if (me !== undefined) return me;
  return [...assignees].sort((a, b) => a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ?? null;
}

export function jiraStateType(categoryKey: string, name = "", resolution: string | null = null): StateType {
  if (/duplicate/i.test(name) || (resolution !== null && /duplicate|won't do|cancel/i.test(resolution))) return "cancelled";
  if (/cancel/i.test(name)) return "cancelled";
  switch (categoryKey) {
    case "new":
      return "todo";
    case "indeterminate":
      return "started";
    case "done":
      return "done";
    default:
      return "backlog";
  }
}

export function isClosedType(t: StateType): boolean {
  return t === "done" || t === "cancelled";
}

// --- reduction -----------------------------------------------------------------------------------

export type Signal = "overdue" | "due-soon" | "stalled";

export type Ticket = {
  source: string;
  key: string;
  url: string | null;
  title: string;
  state: string;
  stateType: StateType;
  /** Instant from which the ticket stood in its state, by the rules of "Time in a state". */
  stateSince: string | null;
  daysInState: number | null;
  assignee: Person | null;
  author: Person | null;
  watched: boolean;
  due: string | null;
  part: TrackerPart | null;
  createdAt: string | null;
  closedAt: string | null;
  updatedAt: string | null;
  watch: WatchRule[];
  left: LeftReason | null;
  /** Assigned to the authenticated user. */
  own: boolean;
  /** State type is neither done nor cancelled. */
  open: boolean;
  /** Recorded at the latest snapshot. */
  recordedAt: string;
  /** Vault project the ticket belongs to (filled by buildPlan). */
  project: string | null;
  projectPath: string | null;
  /** The task line tied to the ticket (filled by buildPlan). */
  task: { path: string; line: number; handle: string } | null;
  signals: Signal[];
  /** Days past due (overdue) or until due (due soon). */
  overdueDays: number | null;
  dueInDays: number | null;
  /** Last sync of the ticket's line. */
  lastSync: SyncRecord | null;
};

export type SourceAge = { source: string; lastPull: string | null; hours: number | null; stale: boolean; me: Person | null };

export type TrackerData = {
  tickets: Ticket[];
  writes: WriteRecord[];
  syncs: SyncRecord[];
  pulls: PullRecord[];
  sources: SourceAge[];
  problems: Problem[];
};

export const EMPTY_TRACKER: TrackerData = Object.freeze({ tickets: [], writes: [], syncs: [], pulls: [], sources: [], problems: [] }) as unknown as TrackerData;

function later(a: { recorded_at: string; id: string }, b: { recorded_at: string; id: string }): boolean {
  return a.recorded_at > b.recorded_at || (a.recorded_at === b.recorded_at && a.id > b.id);
}

const ticketId = (source: string, key: string): string => `${source}\u0000${key.toUpperCase()}`;

export type TrackerOptions = {
  today: string;
  /** Instant of now, for the age of each source. */
  now: string;
  stalledDays: number;
  /** Per source, when it differs from `stalledDays`: its own number of days, or null when its tickets are never stalled. */
  stalledBySource?: Readonly<Record<string, number | null>>;
  /** Declared sources, so that a source without any pull is still listed. */
  sources: readonly string[];
};

/** Hours after which a source's data counts as stale. */
export const STALE_HOURS = 24;

/**
 * Reduces tracker log files to the latest snapshot per ticket (by `recorded_at`, then id), the last
 * sync per ticket and the last full pull per source, and computes the signals for `today`.
 */
export function reduceTracker(files: readonly { path: string; text: string }[], opts: TrackerOptions): TrackerData {
  const problems: Problem[] = [];
  const all: TrackerRecord[] = [];
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const r = parseTrackerLog(f.text, f.path);
    problems.push(...r.problems);
    for (const x of r.records) all.push(x.record);
  }
  // Records of one instant keep the order they were written in (files by path, lines in order; the
  // sort is stable): ids of one instant end in random characters and would order them by chance.
  all.sort((a, b) => (a.recorded_at < b.recorded_at ? -1 : a.recorded_at > b.recorded_at ? 1 : 0));
  const history = new Map<string, TicketRecord[]>();
  const syncs = new Map<string, SyncRecord>();
  const lastPull = new Map<string, PullRecord>();
  const writes: WriteRecord[] = [];
  const pulls: PullRecord[] = [];
  const allSyncs: SyncRecord[] = [];
  for (const r of all) {
    switch (r.kind) {
      case "ticket": {
        const k = ticketId(r.source, r.key);
        const h = history.get(k);
        if (h === undefined) history.set(k, [r]);
        else h.push(r);
        break;
      }
      case "sync": {
        const k = ticketId(r.source, r.key);
        const prev = syncs.get(k);
        if (prev === undefined || later(r, prev)) syncs.set(k, r);
        allSyncs.push(r);
        break;
      }
      case "write":
        writes.push(r);
        break;
      case "pull": {
        pulls.push(r);
        const prev = lastPull.get(r.source);
        if (prev === undefined || later(r, prev)) lastPull.set(r.source, r);
        break;
      }
    }
  }
  const tickets: Ticket[] = [];
  for (const [k, h] of history) {
    const last = h[h.length - 1]!;
    // Time in the state: the tracker's own moment, or the first snapshot of the unbroken run that
    // shows this state; a ticket first seen in it runs from the tracker's last-updated time.
    let since: string | null = last.state_since;
    if (since === null) {
      let first = h.length - 1;
      while (first > 0 && h[first - 1]!.state === last.state) first--;
      since = first === 0 ? (h[0]!.updated_at ?? h[0]!.recorded_at) : h[first]!.recorded_at;
    }
    const t: Ticket = {
      source: last.source,
      key: last.key,
      url: last.url,
      title: last.title,
      state: last.state,
      stateType: last.state_type,
      stateSince: since,
      daysInState: since === null ? null : Math.max(0, daysBetween(since.slice(0, 10), opts.today)),
      assignee: last.assignee,
      author: last.author ?? null,
      watched: last.watched,
      due: last.due,
      part: last.part ?? null,
      createdAt: last.created_at ?? null,
      closedAt: last.closed_at ?? null,
      updatedAt: last.updated_at ?? null,
      watch: [...last.watch],
      left: last.left ?? null,
      own: last.watch.includes("assigned"),
      open: !isClosedType(last.state_type),
      recordedAt: last.recorded_at,
      project: null,
      projectPath: null,
      task: null,
      signals: [],
      overdueDays: null,
      dueInDays: null,
      lastSync: syncs.get(k) ?? null,
    };
    const own = opts.stalledBySource?.[t.source];
    applySignals(t, opts.today, own === undefined ? opts.stalledDays : own);
    tickets.push(t);
  }
  // Own: assigned to the user the source's last pull authenticated as (also when the ticket closed).
  for (const t of tickets) {
    const me = lastPull.get(t.source)?.me;
    if (me !== undefined && t.assignee !== null) t.own = t.assignee.id === me.id;
  }
  tickets.sort((a, b) => (a.source !== b.source ? (a.source < b.source ? -1 : 1) : compareKeys(a.key, b.key)));
  const nowMs = Date.parse(opts.now);
  const ids = new Set([...opts.sources, ...lastPull.keys()]);
  const sources: SourceAge[] = [...ids].sort().map((source) => {
    const p = lastPull.get(source) ?? null;
    const hours = p === null || Number.isNaN(nowMs) ? null : Math.max(0, Math.floor((nowMs - Date.parse(p.recorded_at)) / 3_600_000));
    return { source, lastPull: p?.recorded_at ?? null, hours, stale: hours === null || hours > STALE_HOURS, me: p?.me ?? null };
  });
  return { tickets, writes, syncs: allSyncs, pulls, sources, problems };
}

/** ORN-9 before ORN-10. */
export function compareKeys(a: string, b: string): number {
  const ma = /^(.*)-(\d+)$/.exec(a);
  const mb = /^(.*)-(\d+)$/.exec(b);
  if (ma && mb && ma[1] === mb[1]) return Number(ma[2]) - Number(mb[2]);
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Overdue, due within 7 days, and stalled (started, no change of state for `stalledDays`; never when it is null). */
export function applySignals(t: Ticket, today: string, stalledDays: number | null): void {
  t.signals = [];
  t.overdueDays = null;
  t.dueInDays = null;
  if (!t.open) return;
  if (t.due !== null) {
    const d = daysBetween(today, t.due);
    if (d < 0) {
      t.signals.push("overdue");
      t.overdueDays = -d;
    } else if (t.due <= addDays(today, DUE_SOON_DAYS)) {
      t.signals.push("due-soon");
      t.dueInDays = d;
    }
  }
  if (stalledDays !== null && t.stateType === "started" && t.daysInState !== null && t.daysInState >= stalledDays) t.signals.push("stalled");
}

/** Listed as delegated or own work: open, and still matched by a watch rule. */
export function isWatched(t: Ticket): boolean {
  return t.watch.length > 0 && t.left === null;
}

// --- ticket links in notes -----------------------------------------------------------------------

const LINEAR_ISSUE_RE = /^https?:\/\/linear\.app\/([A-Za-z0-9-]+)\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)/i;
const LINEAR_PROJECT_RE = /^https?:\/\/linear\.app\/([A-Za-z0-9-]+)\/project\/([A-Za-z0-9-]+)/i;
const JIRA_BROWSE_RE = /^(https:\/\/[A-Za-z0-9.-]+)\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)/i;
const JIRA_SELECTED_RE = /^(https:\/\/[A-Za-z0-9.-]+)\/.*[?&]selectedIssue=([A-Za-z][A-Za-z0-9_]*-\d+)/i;
const LINEAR_TEAM_RE = /^https?:\/\/linear\.app\/([A-Za-z0-9-]+)\/team\/([A-Za-z][A-Za-z0-9]*)(?:[/?#]|$)/i;
const LINEAR_WORKSPACE_RE = /^https?:\/\/linear\.app\/([A-Za-z0-9-]+)\/?(?:[?#].*)?$/i;
const JIRA_PROJECT_BROWSE_RE = /^(https:\/\/[A-Za-z0-9.-]+)\/browse\/([A-Za-z][A-Za-z0-9_]*)\/?(?:[?#].*)?$/i;
const JIRA_PROJECT_PAGE_RE = /^(https:\/\/[A-Za-z0-9.-]+)\/jira\/(?:software\/(?:c\/)?|core\/|servicedesk\/)?projects\/([A-Za-z][A-Za-z0-9_]*)(?:[/?#]|$)/i;
const NOTION_RE = /^https?:\/\/(?:www\.)?(?:notion\.so|[A-Za-z0-9-]+\.notion\.site)\/([^?#]*)/i;

/** The database id a Notion link names: the last 32 hexadecimal digits of its last path part, dashes removed. */
function notionId(url: string): string | null {
  const m = NOTION_RE.exec(url);
  if (!m) return null;
  const last = m[1]!.replace(/\/+$/, "").split("/").pop() ?? "";
  return /([0-9a-f]{32})$/i.exec(last.replace(/-/g, ""))?.[1]?.toLowerCase() ?? null;
}

export type TrackerLink =
  | { kind: "issue"; source: string | null; key: string }
  | { kind: "project"; source: string | null; id: string }
  /** A Jira project or a Linear team: every ticket whose key starts with `<key>-`. */
  | { kind: "team"; source: string | null; key: string }
  /** A whole Linear workspace or Notion database: every ticket of the source. */
  | { kind: "workspace"; source: string | null }
  | { kind: "unknown" };

/**
 * What a link points at, given the declared sources: a ticket (Linear issue, Jira issue), a
 * Linear project (its id is the last part of the slug), a Jira project or Linear team, or a whole
 * Linear workspace or Notion database. A Jira epic is linked as an issue; a board link with `selectedIssue` is that ticket.
 */
export function parseTrackerLink(
  url: string,
  sources: readonly { id: string; kind: string; site: string | null; workspace: string | null; notion?: { database: string } | null }[],
): TrackerLink {
  const linear = (ws: string) => sources.find((s) => s.kind === "linear" && (s.workspace === null || s.workspace === ws.toLowerCase())) ?? null;
  const jira = (site: string) => sources.find((s) => s.kind === "jira" && s.site === site.toLowerCase()) ?? null;
  const li = LINEAR_ISSUE_RE.exec(url);
  if (li) {
    const src = linear(li[1]!);
    return src === null ? { kind: "unknown" } : { kind: "issue", source: src.id, key: li[2]!.toUpperCase() };
  }
  const lp = LINEAR_PROJECT_RE.exec(url);
  if (lp) {
    const src = linear(lp[1]!);
    const slug = lp[2]!;
    const id = /-([0-9a-f]{6,})$/i.exec(slug)?.[1] ?? slug;
    return src === null ? { kind: "unknown" } : { kind: "project", source: src.id, id: id.toLowerCase() };
  }
  const lt = LINEAR_TEAM_RE.exec(url);
  if (lt) {
    const src = linear(lt[1]!);
    return src === null ? { kind: "unknown" } : { kind: "team", source: src.id, key: lt[2]!.toUpperCase() };
  }
  const lw = LINEAR_WORKSPACE_RE.exec(url);
  if (lw) {
    const src = linear(lw[1]!);
    return src === null ? { kind: "unknown" } : { kind: "workspace", source: src.id };
  }
  const db = notionId(url);
  if (db !== null) {
    const src = sources.find((s) => s.kind === "notion" && s.notion?.database === db);
    return src === undefined ? { kind: "unknown" } : { kind: "workspace", source: src.id };
  }
  const jb = JIRA_BROWSE_RE.exec(url) ?? JIRA_SELECTED_RE.exec(url);
  if (jb) {
    const src = jira(jb[1]!);
    return src === null ? { kind: "unknown" } : { kind: "issue", source: src.id, key: jb[2]!.toUpperCase() };
  }
  const jp = JIRA_PROJECT_BROWSE_RE.exec(url) ?? JIRA_PROJECT_PAGE_RE.exec(url);
  if (jp) {
    const src = jira(jp[1]!);
    return src === null ? { kind: "unknown" } : { kind: "team", source: src.id, key: jp[2]!.toUpperCase() };
  }
  return { kind: "unknown" };
}

/**
 * How closely a link holds a ticket, or null when it does not: 0 the ticket itself, 1 its Jira epic
 * or Linear project, 2 its Jira project or Linear team, 3 its whole workspace or Notion database. The closest link wins.
 */
export function linkRank(l: TrackerLink, t: Pick<Ticket, "key" | "source" | "part">): number | null {
  if (l.kind === "unknown" || (l.source !== null && t.source !== l.source)) return null;
  const key = t.key.toUpperCase();
  switch (l.kind) {
    case "issue":
      return key === l.key ? 0 : t.part?.kind === "epic" && t.part.id.toUpperCase() === l.key ? 1 : null;
    case "project":
      return t.part?.kind === "project" && t.part.id.toLowerCase() === l.id ? 1 : null;
    case "team":
      return key.startsWith(`${l.key}-`) ? 2 : null;
    case "workspace":
      return 3;
  }
}

/** What a fetcher reads for one ticket: a snapshot without the log's own fields. */
export type TicketSnapshot = Omit<TicketRecord, "id" | "kind" | "recorded_at" | "src">;

/**
 * True when a snapshot must be written: the ticket is new, or its title, state, assignee, due date,
 * tracker part or watch changed since the latest snapshot.
 */
export function needsSnapshot(prev: Ticket | undefined, next: TicketSnapshot): boolean {
  if (prev === undefined) return true;
  const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join() === [...b].sort().join();
  return (
    prev.title !== next.title ||
    prev.state !== next.state ||
    prev.stateType !== next.state_type ||
    (prev.assignee?.id ?? null) !== (next.assignee?.id ?? null) ||
    prev.due !== next.due ||
    (prev.part?.id ?? null) !== (next.part?.id ?? null) ||
    !same(prev.watch, next.watch) ||
    (prev.left ?? null) !== (next.left ?? null)
  );
}

export type PullInput = {
  source: string;
  /** Latest snapshots of this source's tickets in the log. */
  prev: readonly Ticket[];
  /** What the watch rules returned (assigned, watched). */
  fetched: readonly TicketSnapshot[];
  /** Keys of the tickets tied to task lines, upper case. */
  taskKeys: ReadonlySet<string>;
  /** Tickets looked up by key: those tied to a line and those open in the log that were not returned. */
  lookedUp: ReadonlyMap<string, TicketSnapshot>;
  /** Keys that were looked up (a key asked and not returned is unreachable). */
  asked: ReadonlySet<string>;
};

/** The keys a pull must look up after the watch rules ran: tied to a line, or open in the log and not returned. */
export function keysToLookUp(input: Pick<PullInput, "prev" | "fetched" | "taskKeys">): string[] {
  const got = new Set(input.fetched.map((s) => s.key.toUpperCase()));
  const out = new Set<string>();
  for (const k of input.taskKeys) if (!got.has(k)) out.add(k);
  for (const t of input.prev) if (t.open && isWatched(t) && !got.has(t.key.toUpperCase())) out.add(t.key.toUpperCase());
  return [...out].sort(compareKeys);
}

/**
 * The snapshots a pull records (docs/plan.md "What is watched"): every ticket the watch rules returned,
 * every ticket tied to a task line, and for each ticket open in the log that was not returned, why
 * it left the watch (closed, no longer watched, no longer reachable). Only snapshots that differ from
 * the latest one in the log are returned.
 */
export function pullSnapshots(input: PullInput): { snapshots: TicketSnapshot[]; seen: number } {
  const prevBy = new Map(input.prev.map((t) => [t.key.toUpperCase(), t]));
  const merged = new Map<string, TicketSnapshot>();
  for (const s of input.fetched) {
    const k = s.key.toUpperCase();
    const had = merged.get(k);
    merged.set(k, had ? { ...had, watch: [...new Set([...had.watch, ...s.watch])] } : { ...s, watch: [...s.watch] });
  }
  for (const k of input.taskKeys) {
    const s = merged.get(k) ?? input.lookedUp.get(k);
    if (s === undefined) continue;
    merged.set(k, { ...s, watch: [...new Set([...s.watch, "task" as const])], left: undefined });
  }
  for (const t of input.prev) {
    const k = t.key.toUpperCase();
    if (merged.has(k) || !t.open || !isWatched(t)) continue;
    const s = input.lookedUp.get(k);
    if (s !== undefined) {
      const closed = isClosedType(s.state_type);
      merged.set(k, { ...s, watch: [], left: closed ? "closed" : "unwatched" });
    } else if (input.asked.has(k)) {
      merged.set(k, {
        source: t.source, key: t.key, url: t.url, title: t.title, state: t.state, state_type: t.stateType, state_since: null,
        assignee: t.assignee, author: t.author, watched: t.watched, due: t.due, part: t.part, created_at: t.createdAt,
        started_at: null, closed_at: t.closedAt, updated_at: t.updatedAt, watch: [], left: "unreachable",
      });
    }
  }
  const snapshots: TicketSnapshot[] = [];
  for (const [k, s] of [...merged].sort((a, b) => compareKeys(a[0], b[0]))) {
    const clean = { ...s };
    if (clean.left === undefined) delete clean.left;
    if (needsSnapshot(prevBy.get(k), clean)) snapshots.push(clean);
  }
  return { snapshots, seen: merged.size };
}
