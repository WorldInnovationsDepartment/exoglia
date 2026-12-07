// `exo tracker`: read the trackers into the log, record tickets an agent fetched, show the state of
// each source, and create or update tickets on the user's request (docs/plan.md "Trackers and delegated work").
//
//   exo tracker pull [--source <id>] [--dry-run]
//   exo tracker ingest --source <id> [--dry-run] < tickets.json
//   exo tracker status
//   exo tracker create --title "…" --assignee <name> [--source <id>] [--in <KEY>] [--project <p>] [--description-file <f>] [--due <date>] [--inbox] [--dry-run]
//   exo tracker update <KEY> [--source <id>] [--title …] [--assignee …] [--due …] [--description-file …] [--dry-run]

import { readFileSync } from "node:fs";
import {
  keysToLookUp,
  type Plan,
  pullSnapshots,
  type Ticket,
  type TicketSnapshot,
  type TrackerSource,
  validateTrackerRecord,
} from "@exoglia/core";
import type { Context } from "../context.ts";
import { EnvironmentError, UsageError } from "../errors.ts";
import { withLock } from "../lock.ts";
import { loadPlan, parseArgs } from "../plan-cli.ts";
import { makeClient, type TrackerClient } from "../tracker/client.ts";
import { Credentials } from "../tracker/credentials.ts";
import { TrackerError } from "../tracker/http.ts";
import { appendTracker, commitTracker, stamp, type Unstamped } from "../tracker/log.ts";
import * as requests from "./tracker-requests.ts";

export const HELP = `Usage: exo tracker <subcommand> [--json]

  exo tracker pull [--source <id>] [--dry-run]
      reads every source that has credentials (or one): open tickets assigned to you, open
      tickets you watch that are assigned to someone else, and tickets tied to task lines;
      for a notion source, every open to-do of its database; appends what changed to
      Plan/tracker/YYYY-MM/<writer>.jsonl and commits it
  exo tracker ingest --source <id> [--dry-run] < tickets.json
      records a list of tickets fetched another way (an agent's connector) as a pull
  exo tracker status
      when each source was last read in full, its credentials, its open tickets
  exo tracker create --title "<title>" --assignee <name> [--source <id>] [--in <team or project>] [--project <p>]
                     [--description-file <file>] [--due <date>] [--inbox] [--dry-run]
  exo tracker update <KEY> [--source <id>] [--title "<title>"] [--assignee <name>]
                     [--due <date>] [--description-file <file>] [--dry-run]
      create and change tickets on request; every write is recorded in the log. In a notion
      source (family to-dos) --in and --project do not apply, a to-do for you gets its line in
      Plan/INBOX.md at once, and a description is never updated

Sources: linear, jira and notion (Plan/Trackers.md).
Credentials: environment or ~/.config/exo/credentials (<SOURCE>_LINEAR_API_KEY,
<SOURCE>_JIRA_API_KEY and <SOURCE>_JIRA_EMAIL, <SOURCE>_NOTION_TOKEN); never printed.`;

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const sub = argv[0];
  if (sub === "--help" || sub === "-h") {
    ctx.print(HELP);
    return 0;
  }
  const rest = argv.slice(1);
  switch (sub) {
    case "pull":
      return pull(ctx, rest);
    case "ingest":
      return ingest(ctx, rest);
    case "status":
      return status(ctx, rest);
    case "create":
      return requests.create(ctx, rest);
    case "update":
      return requests.update(ctx, rest);
    case undefined:
      throw new UsageError("a subcommand is needed: exo tracker pull, ingest, status, create or update (exo tracker --help)");
    default:
      throw new UsageError(`unknown subcommand "${sub}" for exo tracker; run exo tracker --help`);
  }
}

export function sourcesOf(plan: Plan, only?: string): TrackerSource[] {
  const all = plan.trackers?.sources ?? [];
  if (all.length === 0) throw new UsageError("no tracker sources are declared: add a note with plan: trackers (Plan/Trackers.md)", { code: "no-trackers" });
  if (only === undefined) return all;
  const s = all.find((x) => x.id === only);
  if (!s) throw new UsageError(`no source "${only}"; declared: ${all.map((x) => x.id).join(", ")}`, { code: "unknown-source" });
  return [s];
}

/** The ticket keys of open task lines that belong to a source: named for it, or known in its log, or not known anywhere. */
export function taskKeysFor(plan: Plan, source: string): Set<string> {
  const known = new Map<string, string>();
  for (const t of plan.tracker.tickets) known.set(t.key.toUpperCase(), t.source);
  const out = new Set<string>();
  for (const t of plan.tasks) {
    if (t.place === "history" || t.ticket === null) continue;
    const k = t.ticket.key.toUpperCase();
    if (t.ticket.source === source || (t.ticket.source === null && (known.get(k) ?? source) === source)) out.add(k);
  }
  return out;
}

export type SourceRead = { source: string; me: { id: string; name: string }; snapshots: TicketSnapshot[]; seen: number };
export type SourceFailure = { source: string; message: string; code: string; missing?: string[] };

/** Reads one source with its client: the watch rules, then the lookups. Network only; writes nothing. */
export async function readSource(client: TrackerClient, plan: Plan): Promise<SourceRead> {
  const s = client.source;
  const me = await client.me();
  const fetched = await client.watched(me);
  const prev = plan.tracker.tickets.filter((t: Ticket) => t.source === s.id);
  const taskKeys = taskKeysFor(plan, s.id);
  const keys = keysToLookUp({ prev, fetched, taskKeys });
  const lookedUp = keys.length > 0 ? await client.byKeys(keys, me) : new Map<string, TicketSnapshot>();
  const r = pullSnapshots({ source: s.id, prev, fetched, taskKeys, lookedUp, asked: new Set(keys) });
  return { source: s.id, me, snapshots: r.snapshots, seen: r.seen };
}

export function recordsOf(read: SourceRead): Unstamped[] {
  return [
    ...read.snapshots.map((s) => ({ kind: "ticket", ...s }) as Unstamped),
    { kind: "pull", source: read.source, seen: read.seen, recorded: read.snapshots.length, me: read.me } as Unstamped,
  ];
}

/** Reads every source; a source that fails or has no credentials is named and does not stop the others. */
export async function readAll(ctx: Context, plan: Plan, sources: readonly TrackerSource[]): Promise<{ reads: SourceRead[]; failed: SourceFailure[]; skipped: SourceFailure[]; creds: Credentials }> {
  const creds = await Credentials.load(ctx.root);
  const tz = await ctx.defaultTz();
  const reads: SourceRead[] = [];
  const failed: SourceFailure[] = [];
  const skipped: SourceFailure[] = [];
  for (const s of sources) {
    const c = creds.for(s);
    if (!c.ok) {
      skipped.push({ source: s.id, code: "no-credentials", message: `${s.id}: skipped, no credentials (set ${c.missing.join(" and ")})`, missing: c.missing });
      continue;
    }
    try {
      reads.push(await readSource(makeClient(s, c.creds, { tz }), plan));
    } catch (e) {
      const msg = creds.redact(e instanceof Error ? e.message : String(e));
      failed.push({ source: s.id, code: e instanceof TrackerError ? (e.code ?? "tracker-failed") : "tracker-failed", message: e instanceof TrackerError ? msg : `${s.id}: ${msg}` });
    }
  }
  return { reads, failed, skipped, creds };
}

/** Appends each source's records in one write and commits the tracker log. Returns the paths written. */
export async function writeReads(ctx: Context, reads: readonly SourceRead[], message: string): Promise<{ written: string[]; pushed: boolean | null; detail: string | null }> {
  if (reads.length === 0) return { written: [], pushed: null, detail: null };
  const writer = await ctx.writerId();
  return await withLock(ctx, async () => {
    const written: string[] = [];
    for (const r of reads) written.push(appendTracker(ctx, writer, stamp(ctx, writer, recordsOf(r))).path);
    const c = await commitTracker(ctx, [...new Set(written)], message);
    return { written: [...new Set(written)], pushed: c.sync?.pushed ?? null, detail: c.sync === null ? null : c.sync.committed ? (c.sync.pushed ? null : c.sync.detail) : c.sync.detail };
  });
}

async function pull(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["dry-run"], values: ["source"], command: "tracker pull" });
  if (a.positional.length > 0) throw new UsageError("tracker pull takes no arguments");
  const { plan } = await loadPlan(ctx);
  const sources = sourcesOf(plan, a.values.get("source"));
  const { reads, failed, skipped } = await readAll(ctx, plan, sources);
  const dry = a.flags.has("dry-run");
  const w = dry ? { written: [], pushed: null, detail: null } : await writeReads(ctx, reads, `tracker: pull ${reads.map((r) => r.source).join(", ")}`);
  if (ctx.json) {
    ctx.printJson({
      status: failed.length > 0 ? "partial" : "ok",
      dryRun: dry,
      sources: reads.map((r) => ({ source: r.source, seen: r.seen, recorded: r.snapshots.length, ...(dry ? { tickets: r.snapshots } : {}) })),
      skipped,
      failed,
      written: w.written,
      pushPending: w.pushed === false ? w.detail : null,
    });
  } else {
    for (const r of reads) {
      ctx.print(`${r.source}: ${r.seen} ticket(s) seen, ${r.snapshots.length} ${dry ? "would be" : ""} recorded`.replace("  ", " "));
      if (dry) for (const s of r.snapshots) ctx.print(`  ${s.key} · ${s.title} · ${s.assignee?.name ?? "unassigned"} · ${s.state}${s.left ? ` · left: ${s.left}` : ""} · ${s.watch.join(",") || "-"}`);
    }
    for (const s of skipped) ctx.print(s.message);
    for (const f of failed) ctx.warn(`error: ${f.message}`);
    if (w.written.length > 0) ctx.print(`Appended to ${w.written.join(", ")}${w.pushed === false ? `; committed, the push is pending (${w.detail})` : ""}.`);
    if (dry) ctx.print("Dry run: nothing appended.");
  }
  return failed.length > 0 ? 2 : 0;
}

async function ingest(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["dry-run"], values: ["source"], command: "tracker ingest" });
  const id = a.values.get("source");
  if (id === undefined) throw new UsageError("usage: exo tracker ingest --source <id> < tickets.json");
  const { plan } = await loadPlan(ctx);
  const [s] = sourcesOf(plan, id);
  let list: unknown;
  try {
    list = JSON.parse(readFileSync(0, "utf8"));
  } catch (e) {
    throw new UsageError(`stdin is not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!Array.isArray(list)) throw new UsageError("stdin must be a JSON array of tickets");
  const fetched: TicketSnapshot[] = [];
  for (const [n, t] of list.entries()) {
    const probe = { id: "01JD0000000000000000000000", kind: "ticket", recorded_at: "2026-01-01T00:00:00.000Z", src: "probe", source: s!.id, url: null, state_since: null, author: null, part: null, created_at: null, started_at: null, closed_at: null, updated_at: null, due: null, watched: true, ...(t as object) };
    const v = validateTrackerRecord(probe);
    if (!v.ok) {
      const key = (t as { key?: unknown })?.key;
      throw new UsageError(`ticket ${n + 1}${typeof key === "string" ? ` (${key})` : ""}: ${v.problems.map((p) => p.message).join("; ")}; nothing was recorded`, { code: "invalid-ticket" });
    }
    const { id: _i, kind: _k, recorded_at: _r, src: _s, ...snap } = v.value as unknown as Record<string, unknown>;
    fetched.push(snap as unknown as TicketSnapshot);
  }
  const prev = plan.tracker.tickets.filter((t) => t.source === s!.id);
  const r = pullSnapshots({ source: s!.id, prev, fetched, taskKeys: new Set(), lookedUp: new Map(), asked: new Set() });
  const read: SourceRead = { source: s!.id, me: plan.tracker.sources.find((x) => x.source === s!.id)?.me ?? { id: "unknown", name: "unknown" }, snapshots: r.snapshots, seen: r.seen };
  const dry = a.flags.has("dry-run");
  const w = dry ? { written: [] as string[], pushed: null, detail: null } : await writeReads(ctx, [read], `tracker: ingest ${s!.id}`);
  if (ctx.json) ctx.printJson({ status: "ok", dryRun: dry, source: s!.id, seen: r.seen, recorded: r.snapshots.length, written: w.written });
  else ctx.print(`${s!.id}: ${r.seen} ticket(s) received, ${r.snapshots.length} ${dry ? "would be " : ""}recorded${w.written.length ? ` in ${w.written.join(", ")}` : ""}.`);
  return 0;
}

async function status(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { command: "tracker status" });
  if (a.positional.length > 0) throw new UsageError("tracker status takes no arguments");
  const { plan } = await loadPlan(ctx);
  const sources = sourcesOf(plan);
  let creds: Credentials | null = null;
  let credsError: string | null = null;
  try {
    creds = await Credentials.load(ctx.root);
  } catch (e) {
    if (!(e instanceof EnvironmentError)) throw e;
    credsError = e.message;
  }
  const rows = sources.map((s) => {
    const age = plan.tracker.sources.find((x) => x.source === s.id);
    const c = creds?.for(s);
    const open = plan.tracker.tickets.filter((t) => t.source === s.id && t.open && t.watch.length > 0);
    return {
      source: s.id,
      kind: s.kind,
      lastPull: age?.lastPull ?? null,
      hours: age?.hours ?? null,
      stale: age?.stale ?? true,
      credentials: c === undefined ? "unreadable" : c.ok ? "set" : `missing ${c.missing.join(", ")}`,
      own: open.filter((t) => t.own).length,
      delegated: open.filter((t) => !t.own).length,
      attention: open.filter((t) => !t.own && t.signals.length > 0).length,
    };
  });
  if (ctx.json) {
    ctx.printJson({ status: "ok", sources: rows, credentialsError: credsError });
    return 0;
  }
  if (credsError) ctx.warn(`error: ${credsError}`);
  for (const r of rows)
    ctx.print(
      `${r.source} (${r.kind}): ${r.lastPull === null ? "never read" : `read ${r.hours} h ago${r.stale ? ", stale" : ""}`}; credentials ${r.credentials}; ${r.own} own and ${r.delegated} delegated open ticket(s), ${r.attention} need attention`,
    );
  return 0;
}
