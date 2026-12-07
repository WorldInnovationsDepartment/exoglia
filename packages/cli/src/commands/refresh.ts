// `exo plan refresh` (docs/plan.md "The hourly refresh"): in a fixed order, pull every tracker source,
// send the status writes that task lines ask for, bring task lines in line with their tickets, add
// lines for new own tickets, apply the tags (the sweep), rewrite the delegated blocks of the active
// week and the Home links. A step that fails is named and does not stop the steps that do not
// depend on it. Only tracker log lines are committed; note edits stay in the working tree.

import {
  appendToInbox,
  carriesTicket,
  delegatedBlocks,
  homeLines,
  type LeftReason,
  MAX_WRITES,
  noteTaskLines,
  type OwnLine,
  ownTicketLines,
  type Plan,
  planLineSync,
  rewriteDelegated,
  rewriteHome,
  spliceLines,
  type SyncAction,
  syncTaskLine,
  type Ticket,
  type TicketSnapshot,
} from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { withLock } from "../lock.ts";
import { editNotes } from "../note-write.ts";
import { loadPlan, parseArgs } from "../plan-cli.ts";
import { HOME_NOTE } from "../plan-files.ts";
import { makeClient, type TrackerClient } from "../tracker/client.ts";
import { Credentials } from "../tracker/credentials.ts";
import { appendTracker, commitTracker, stamp, type Unstamped } from "../tracker/log.ts";
import { runSweep } from "./task.ts";
import { readSource, recordsOf, type SourceRead, sourcesOf } from "./tracker.ts";

export const HELP = `Usage: exo plan refresh [--dry-run] [--max-writes <n>] [--json]

Runs, in this order: pull every tracker source; send the status writes ticked own ticket lines ask
for (at most ${MAX_WRITES} per run: more sends none and names them, unless --max-writes raises the
ceiling for this run); bring task lines in line with their tickets; add a line to the project's
inbox for each new own ticket; apply the tags #i, #w and #d; rewrite the delegated blocks of the
active week; rewrite the links between the markers of ${HOME_NOTE}. A failing step is named and
the others go on. Only tracker log lines are committed. --dry-run reads the trackers and says
what it would do, and writes nothing.`;

/** A pull with no change records its pull line only when the last one is older than this. */
export const HEARTBEAT_HOURS = 12;

export type Step = { step: string; ok: boolean; changes: string[]; error?: string };

function fail(s: Step, e: unknown): void {
  s.ok = false;
  s.error = [s.error, e instanceof Error ? e.message : String(e)].filter(Boolean).join("; ");
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  if (argv[0] === "--help" || argv[0] === "-h") {
    ctx.print(HELP);
    return 0;
  }
  const a = parseArgs(argv, { flags: ["dry-run"], values: ["max-writes"], command: "plan refresh" });
  if (a.positional.length > 0) throw new UsageError("plan refresh takes no arguments");
  const maxRaw = a.values.get("max-writes");
  const max = maxRaw === undefined ? MAX_WRITES : Number(maxRaw);
  if (!Number.isInteger(max) || max < 0) throw new UsageError("--max-writes takes a whole number");
  const steps = await refresh(ctx, { dry: a.flags.has("dry-run"), max });
  const failed = steps.filter((s) => !s.ok);
  if (ctx.json) ctx.printJson({ status: failed.length === 0 ? "ok" : "partial", dryRun: a.flags.has("dry-run"), steps });
  else {
    for (const s of steps) {
      for (const c of s.changes) ctx.print(`${s.step}: ${c}`);
      if (!s.ok) ctx.warn(`error: ${s.step}: ${s.error}`);
    }
    if (steps.every((s) => s.changes.length === 0) && failed.length === 0) ctx.print("Nothing to do.");
    if (a.flags.has("dry-run")) ctx.print("Dry run: nothing written.");
  }
  return failed.length > 0 ? 2 : 0;
}

export async function refresh(ctx: Context, opts: { dry: boolean; max: number }): Promise<Step[]> {
  const { dry, max } = opts;
  const steps: Step[] = [];
  const records: Unstamped[] = [];
  let { plan, today } = await loadPlan(ctx);
  const tz = await ctx.defaultTz();

  // --- 1. pull -----------------------------------------------------------------------------------
  const clients = new Map<string, TrackerClient>();
  const reads: SourceRead[] = [];
  {
    const s: Step = { step: "pull", ok: true, changes: [] };
    steps.push(s);
    try {
      const sources = plan.trackers === null ? [] : sourcesOf(plan);
      const creds = sources.length > 0 ? await Credentials.load(ctx.root) : null;
      for (const src of creds === null ? [] : sources) {
        const c = creds!.for(src);
        if (!c.ok) {
          s.changes.push(`${src.id}: skipped, no credentials (set ${c.missing.join(" and ")})`);
          continue;
        }
        const client = makeClient(src, c.creds, { tz });
        try {
          const r = await readSource(client, plan);
          reads.push(r);
          clients.set(src.id, client);
          if (r.snapshots.length > 0) s.changes.push(`${src.id}: ${r.seen} ticket(s) seen, ${r.snapshots.length} changed`);
        } catch (e) {
          fail(s, creds!.redact(e instanceof Error ? e.message : String(e)));
        }
      }
      for (const r of reads) {
        const hours = plan.tracker.sources.find((x) => x.source === r.source)?.hours ?? null;
        if (r.snapshots.length === 0 && hours !== null && hours < HEARTBEAT_HOURS) continue;
        records.push(...recordsOf(r));
      }
      if (!dry && records.length > 0) {
        await appendAndCommit(ctx, records.splice(0), "tracker: refresh pull");
        ({ plan, today } = await loadPlan(ctx));
      } else if (dry && reads.length > 0) plan = withSnapshots(plan, reads);
    } catch (e) {
      fail(s, e);
    }
  }
  const reachable = new Set(clients.keys());

  // --- 2. writes ---------------------------------------------------------------------------------
  const actions = planLineSync(plan).filter((x) => reachable.has(x.ticket.source));
  const sends = actions.filter((x): x is Extract<SyncAction, { kind: "send" }> => x.kind === "send");
  {
    const s: Step = { step: "writes", ok: true, changes: [] };
    steps.push(s);
    if (sends.length > max) {
      fail(
        s,
        `${sends.length} ticked line(s) would change tickets, more than the ceiling of ${max}; nothing was sent (${sends.map((x) => x.ticket.key).join(", ")}). Check the lines, then run exo plan refresh --max-writes ${sends.length}`,
      );
    } else
      for (const act of sends) {
        const client = clients.get(act.ticket.source)!;
        try {
          const target = await client.target(act.ticket.key, act.want);
          if (!target.ok) {
            records.push(writeRecord(act.ticket, act.ticket.state, null, act.task.path, false, target.reason));
            s.changes.push(`${act.ticket.key}: not sent, ${target.reason}`);
            continue;
          }
          if (!dry) await client.setState(act.ticket.key, target);
          const type = act.want === "done" ? "done" : "started";
          records.push(writeRecord(act.ticket, act.ticket.state, target.name, act.task.path, true));
          records.push(snapshotAfter(act.ticket, target.name, type, ctx.now().toISOString()));
          records.push(syncRecord(act.ticket, act.task.status, type));
          s.changes.push(`${act.ticket.key}: ${act.ticket.state} → ${target.name}`);
        } catch (e) {
          records.push(writeRecord(act.ticket, act.ticket.state, null, act.task.path, false, e instanceof Error ? e.message : String(e)));
          fail(s, e);
        }
      }
  }

  // --- 3. lines follow their tickets ---------------------------------------------------------------
  {
    const s: Step = { step: "lines", ok: true, changes: [] };
    steps.push(s);
    const lineActs = actions.filter((x): x is Extract<SyncAction, { kind: "line" }> => x.kind === "line");
    for (const x of actions) if (x.kind === "record") records.push(syncRecord(x.ticket, x.task.status, x.ticket.stateType));
    for (const x of actions)
      if (x.kind === "delegated-ticked") s.changes.push(`${x.ticket.key}: the line is ticked but the ticket of ${x.ticket.assignee?.name ?? "someone"} is ${x.ticket.state}; nothing sent`);
    try {
      if (lineActs.length > 0)
        await editNotes(
          ctx,
          (tx) => {
            for (const x of lineActs) {
              const text = tx.read(x.task.path);
              if (text === null) continue;
              const hit = noteTaskLines(x.task.path, text, x.task.place === "inbox" ? "inbox" : "week", plan.root?.tasksHeading).find((l) => l.handle === x.task.handle);
              if (hit === undefined) continue; // the line changed meanwhile: next hour
              const next = syncTaskLine(hit.raw, { ...(x.status !== null ? { status: x.status } : {}), ...(x.owner !== undefined ? { owner: x.owner } : {}) }, today);
              if (next !== hit.raw) tx.write(x.task.path, spliceLines(text, hit.line, 1, [next]).text);
            }
          },
          { dryRun: dry },
        );
      for (const x of lineActs) {
        records.push(syncRecord(x.ticket, x.status ?? x.task.status, x.ticket.stateType, x.conflict));
        const what = [x.status !== null ? `line → ${x.status}` : null, x.owner !== undefined ? (x.owner === null ? "owner removed" : `owner ${x.owner}`) : null].filter(Boolean).join(", ");
        s.changes.push(`${x.ticket.key}: ${what}${x.conflict ? " (both changed; the tracker won)" : ""}`);
      }
    } catch (e) {
      fail(s, e);
    }
  }

  // --- 4. own tickets ------------------------------------------------------------------------------
  {
    const s: Step = { step: "own tickets", ok: true, changes: [] };
    steps.push(s);
    const lines = ownTicketLines(plan, today).filter((l) => reachable.has(l.ticket.source));
    try {
      const r = await addOwnLines(ctx, lines, today, dry);
      records.push(...r.records);
      for (const l of r.added) s.changes.push(`${l.ticket.key}: added to ${l.inbox}`);
    } catch (e) {
      fail(s, e);
    }
  }

  // The tracker log lines of steps 2 to 4, in one append, committed.
  if (!dry && records.length > 0) {
    try {
      await appendAndCommit(ctx, records.splice(0), "tracker: refresh writes and syncs");
    } catch (e) {
      const s: Step = { step: "log", ok: true, changes: [] };
      fail(s, e);
      steps.push(s);
    }
  }
  if (!dry) ({ plan, today } = await loadPlan(ctx));

  // --- 5. sweep ------------------------------------------------------------------------------------
  {
    const s: Step = { step: "sweep", ok: true, changes: [] };
    steps.push(s);
    try {
      const r = await runSweep(ctx, plan, today, dry);
      for (const x of r.applied) s.changes.push(`#${x.tag[0]} ${x.text} → ${x.to}`);
      for (const x of r.refused) s.changes.push(`kept #${x.tag[0]} on ${x.text}: ${x.reason}`);
    } catch (e) {
      fail(s, e);
    }
  }
  if (!dry) ({ plan, today } = await loadPlan(ctx));

  // --- 6. delegated blocks -------------------------------------------------------------------------
  {
    const s: Step = { step: "delegated", ok: true, changes: [] };
    steps.push(s);
    const week = plan.weeks.active;
    try {
      if (week !== null && plan.trackers !== null) {
        const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
        const at = (src: string[]): string => {
          const last = plan.tracker.sources.filter((x) => src.includes(x.source) && x.lastPull !== null).map((x) => x.lastPull!).sort()[0];
          return `${src.join(", ")} · ${last ? fmt.format(new Date(last)) : "never read"}`;
        };
        const blocks = delegatedBlocks(plan, at);
        // The callback says whether the week changes: a dry run writes nothing but must still say so.
        const { result: changed } = await editNotes(
          ctx,
          (tx) => {
            const text = tx.read(week);
            if (text === null) return false;
            const r = rewriteDelegated(text, plan.root?.tasksHeading ?? "Active Projects", blocks, week);
            if (!r.ok || r.edit.text === text) return false;
            tx.write(week, r.edit.text);
            return true;
          },
          { dryRun: dry },
        );
        if (changed) for (const b of blocks) s.changes.push(`${b.project?.title ?? "no project"}: ${b.tickets.length} delegated ticket(s)`);
        if (changed && blocks.length === 0) s.changes.push("no delegated ticket left; blocks removed");
      }
    } catch (e) {
      fail(s, e);
    }
  }

  // --- 7. Home links -------------------------------------------------------------------------------
  {
    const s: Step = { step: "home", ok: true, changes: [] };
    steps.push(s);
    try {
      const want = homeLines(plan);
      const { result: changed } = await editNotes(
        ctx,
        (tx) => {
          const text = tx.read(HOME_NOTE);
          if (text === null) return false;
          const r = rewriteHome(text, want, HOME_NOTE);
          if (!r.ok) {
            if (r.problem.code === "no-home-markers") return false; // Home without markers: nothing to keep current
            throw new UsageError(r.problem.message);
          }
          if (r.edit.text === text) return false;
          tx.write(HOME_NOTE, r.edit.text);
          return true;
        },
        { dryRun: dry },
      );
      if (changed) s.changes.push(`${HOME_NOTE}: ${want.map((l) => l.replace(/^- /, "")).join("; ")}`);
    } catch (e) {
      fail(s, e);
    }
  }
  return steps;
}

/**
 * Appends own tickets' lines to their inboxes (step 4, and `exo tracker create` for a to-do of
 * the user's), skipping a line another run added meanwhile. Returns the lines added and the tracker
 * records that tie each ticket to its line; the caller appends those.
 */
export async function addOwnLines(ctx: Context, lines: readonly OwnLine[], today: string, dry: boolean): Promise<{ added: OwnLine[]; records: Unstamped[] }> {
  if (lines.length === 0) return { added: [], records: [] };
  const added = (
    await editNotes(
      ctx,
      (tx) => {
        const byInbox = new Map<string, OwnLine[]>();
        for (const l of lines) byInbox.set(l.inbox, [...(byInbox.get(l.inbox) ?? []), l]);
        const out: OwnLine[] = [];
        for (const [path, all] of byInbox) {
          const text = tx.read(path);
          // A run that overlapped this one may have added the line since the plan was read.
          const ls = all.filter((l) => !carriesTicket(text, l.ticket));
          if (ls.length === 0) continue;
          const next = appendToInbox(text, ls[0]!.project, ls.map((l) => l.line), today).text;
          if (text === null) tx.create(path, next);
          else tx.write(path, next);
          out.push(...ls);
        }
        return out;
      },
      { dryRun: dry },
    )
  ).result;
  const records: Unstamped[] = [];
  for (const l of added) {
    records.push(syncRecord(l.ticket, "todo", l.ticket.stateType));
    // The ticket is now tied to a line: its next snapshot would differ only by that.
    if (!l.ticket.watch.includes("task")) records.push(snapshotOf(l.ticket, { watch: [...l.ticket.watch, "task"] }));
  }
  return { added, records };
}

async function appendAndCommit(ctx: Context, records: Unstamped[], message: string): Promise<void> {
  const writer = await ctx.writerId();
  await withLock(ctx, async () => {
    const r = appendTracker(ctx, writer, stamp(ctx, writer, records));
    await commitTracker(ctx, [r.path], message);
  });
}

function writeRecord(t: Ticket, from: string | null, to: string | null, line: string, ok: boolean, reason?: string): Unstamped {
  return { kind: "write", source: t.source, key: t.key, action: "status", from, to, line, ok, ...(reason ? { reason: reason.slice(0, 300) } : {}) } as Unstamped;
}

function syncRecord(t: Ticket, line: string, type: string, conflict = false): Unstamped {
  return { kind: "sync", source: t.source, key: t.key, line_status: line === "carried" ? "todo" : line, ticket_type: type, ...(conflict ? { conflict: true } : {}) } as Unstamped;
}

/** A snapshot of a ticket as the log holds it, with some fields changed. */
function snapshotOf(t: Ticket, change: Record<string, unknown>): Unstamped {
  return {
    kind: "ticket", source: t.source, key: t.key, url: t.url, title: t.title, state: t.state, state_type: t.stateType, state_since: t.stateSince,
    assignee: t.assignee, author: t.author, watched: t.watched, due: t.due, part: t.part, created_at: t.createdAt, started_at: null,
    closed_at: t.closedAt, updated_at: t.updatedAt, watch: [...t.watch], ...change,
  } as Unstamped;
}

/** The snapshot that follows a successful write: the ticket as it now stands. */
function snapshotAfter(t: Ticket, state: string, type: "done" | "started", now: string): Unstamped {
  const done = type === "done";
  return {
    kind: "ticket", source: t.source, key: t.key, url: t.url, title: t.title, state, state_type: type, state_since: now, assignee: t.assignee,
    author: t.author, watched: t.watched, due: t.due, part: t.part, created_at: t.createdAt, started_at: null, closed_at: done ? now : null,
    updated_at: now, watch: done ? t.watch.filter((w) => w === "task") : [...t.watch],
    ...(done && !t.watch.includes("task") ? { left: "closed" as LeftReason } : {}),
  } as Unstamped;
}

/** For a dry run: the plan's tickets as the reads found them. */
function withSnapshots(plan: Plan, reads: readonly SourceRead[]): Plan {
  const next = new Map<string, TicketSnapshot>();
  for (const r of reads) for (const s of r.snapshots) next.set(`${s.source}\u0000${s.key}`, s);
  const tickets = plan.tracker.tickets.map((t) => {
    const s = next.get(`${t.source}\u0000${t.key}`);
    return s === undefined
      ? t
      : { ...t, state: s.state, stateType: s.state_type, assignee: s.assignee, title: s.title, watch: [...s.watch], own: s.watch.includes("assigned"), open: s.state_type !== "done" && s.state_type !== "cancelled" };
  });
  return { ...plan, tracker: { ...plan.tracker, tickets } };
}
