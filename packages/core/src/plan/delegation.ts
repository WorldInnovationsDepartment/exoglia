// Delegation (docs/plan.md "Trackers and delegated work"): who owns what, own tickets as task lines, the
// sync of task lines with their tickets in both directions, and the delegated blocks of the week.
// Pure: decisions only; the CLI sends the writes and edits the notes.

import type { DelegatedBlock } from "./edit-plan.ts";
import { addDays } from "../time.ts";
import { normName } from "./lines.ts";
import { isOpen, type Plan, type Task, type TaskStatus } from "./model.ts";
import type { Owner } from "./records.ts";
import { compareKeys, isClosedType, isWatched, type StateType, type Ticket } from "./tracker.ts";
import { PLAN_INBOX } from "./build.ts";

// --- people --------------------------------------------------------------------------------------

/** A person note: a note whose front matter says `type: person` (title and aliases). */
export type PersonNote = { path: string; title: string; aliases: readonly string[] };

export type PersonRef = { key: string; name: string };

/** People: tracker assignees by source and id, and names written in notes that match none of them. */
export class People {
  private readonly byName = new Map<string, PersonRef[]>();
  constructor(
    tickets: readonly Ticket[],
    private readonly notes: readonly PersonNote[] = [],
  ) {
    const seen = new Set<string>();
    for (const t of tickets) {
      if (t.assignee === null) continue;
      const ref = { key: `${t.source}:${t.assignee.id}`, name: t.assignee.name };
      if (seen.has(ref.key)) continue;
      seen.add(ref.key);
      const k = normName(ref.name);
      const list = this.byName.get(k);
      if (list === undefined) this.byName.set(k, [ref]);
      else list.push(ref);
    }
  }

  ofTicket(t: Ticket): PersonRef | null {
    return t.assignee === null ? null : { key: `${t.source}:${t.assignee.id}`, name: t.assignee.name };
  }

  /**
   * The person an owner written in a note stands for: an assignee whose name equals it, or whose name
   * is the title or an alias of the person note it names. Otherwise the name as written, merged with
   * no one. A name shared by several assignees (two sources, one person) groups under the first.
   */
  ofOwner(o: Owner): PersonRef {
    const direct = this.byName.get(normName(o.name));
    if (direct !== undefined && direct.length > 0) return direct[0]!;
    const note = this.notes.find(
      (n) => (o.link !== null && normName(n.path.replace(/\.md$/i, "").split("/").pop()!) === normName(o.link.split("/").pop()!)) || normName(n.title) === normName(o.name),
    );
    if (note !== undefined)
      for (const name of [note.title, ...note.aliases]) {
        const hit = this.byName.get(normName(name));
        if (hit !== undefined && hit.length > 0) return hit[0]!;
      }
    return { key: `name:${normName(o.name)}`, name: o.name };
  }
}

// --- own tickets as task lines --------------------------------------------------------------------

export type OwnLine = { ticket: Ticket; inbox: string; project: string | null; line: string };

/** The ticket field of a line: the bare key, or `source:KEY` when another source has the same prefix. */
export function ticketField(t: Ticket, all: readonly Ticket[]): string {
  const prefix = t.key.split("-")[0]!.toUpperCase();
  const clash = all.some((x) => x.source !== t.source && x.key.split("-")[0]!.toUpperCase() === prefix);
  return clash ? `${t.source}:${t.key}` : t.key;
}

const circleField = (circle: string | null | undefined): string => (circle ? ` [circle:: ${circle}]` : "");

/**
 * Open tickets assigned to the user that no task line carries and that never had one (no sync record):
 * each becomes one line in its project's inbox, or in Plan/INBOX.md with its source's circle. Never into the week.
 */
export function ownTicketLines(plan: Pick<Plan, "tracker" | "projects" | "trackers">, today: string): OwnLine[] {
  const byPath = new Map(plan.projects.map((p) => [p.path, p]));
  // A line of no project serves the circle its source names (family to-dos), so the Map can place it.
  const circles = new Map((plan.trackers?.sources ?? []).map((s) => [s.id, s.circle]));
  const out: OwnLine[] = [];
  for (const t of plan.tracker.tickets) {
    if (!t.own || !t.open || !isWatched(t) || t.task !== null || t.lastSync !== null) continue;
    const p = t.projectPath === null ? undefined : byPath.get(t.projectPath);
    const title = t.title.replace(/[\r\n]+/g, " ").replace(/^\s*[-*+]\s+/, "").trim();
    out.push({
      ticket: t,
      inbox: p?.inbox ?? PLAN_INBOX,
      project: p?.title ?? null,
      line: `- [ ] ${title} [ticket:: ${ticketField(t, plan.tracker.tickets)}]${circleField(p === undefined ? circles.get(t.source) : null)} [created:: ${today}]`,
    });
  }
  return out;
}

/**
 * Whether an inbox's text already has a line carrying the ticket, as `KEY` or `source:KEY`. The
 * refresh checks the text it is about to write: another run may have added the line after this
 * run read the plan.
 */
export function carriesTicket(text: string | null, t: Pick<Ticket, "key" | "source">): boolean {
  if (text === null) return false;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\[ticket::\\s*(?:${esc(t.source)}:)?${esc(t.key)}\\s*\\]`, "i").test(text);
}

// --- status sync ----------------------------------------------------------------------------------

/** The line status that matches a ticket's state type. */
export function lineStatusFor(type: StateType): TaskStatus {
  return type === "done" ? "done" : type === "cancelled" ? "dropped" : type === "started" ? "started" : "todo";
}

function equivalent(line: TaskStatus, type: StateType): boolean {
  return lineStatusFor(type) === line;
}

export type SyncAction =
  /** Only the line changed on the user's own ticket: move the ticket. */
  | { kind: "send"; ticket: Ticket; task: Task; want: "done" | "started" }
  /** The line follows the ticket (status and owner); `conflict` when both had changed. */
  | { kind: "line"; ticket: Ticket; task: Task; status: TaskStatus | null; owner: string | null | undefined; conflict: boolean }
  /** Nothing to change; record the state the line and its ticket are in. */
  | { kind: "record"; ticket: Ticket; task: Task }
  /** A delegated ticket's line was ticked while the ticket is open: never sent, named in the report. */
  | { kind: "delegated-ticked"; ticket: Ticket; task: Task };

/**
 * What the refresh does for each task line tied to a ticket (docs/plan.md "Status sync"). The last sync
 * record says what the line and the ticket were left in; a side that differs from it changed.
 */
export function planLineSync(plan: Pick<Plan, "tasks" | "tracker">): SyncAction[] {
  const out: SyncAction[] = [];
  const byHandle = new Map(plan.tasks.map((t) => [`${t.path}\u0000${t.handle}`, t]));
  for (const ticket of [...plan.tracker.tickets].sort((a, b) => compareKeys(a.key, b.key))) {
    if (ticket.task === null) continue;
    const task = byHandle.get(`${ticket.task.path}\u0000${ticket.task.handle}`);
    if (task === undefined || task.place === "history" || task.status === "carried") continue;
    const last = ticket.lastSync;
    const lineChanged = last === null ? !equivalent(task.status, ticket.stateType) : task.status !== last.line_status;
    const ticketChanged = last === null ? false : ticket.stateType !== last.ticket_type;
    const wantOwner = ticket.own ? null : (ticket.assignee?.name ?? null);
    const ownerDiffers = (task.owner?.name ?? null) !== wantOwner && !(wantOwner !== null && task.owner !== null && normName(task.owner.name) === normName(wantOwner));
    if (ticketChanged) {
      // Both sides moved to the same state (ticked here, closed there): nothing to change, no conflict.
      const same = equivalent(task.status, ticket.stateType);
      if (same && !ownerDiffers) out.push({ kind: "record", ticket, task });
      else out.push({ kind: "line", ticket, task, status: same ? null : lineStatusFor(ticket.stateType), owner: ownerDiffers ? wantOwner : undefined, conflict: lineChanged && !same });
      continue;
    }
    if (lineChanged) {
      if (!ticket.own) {
        if ((task.status === "done" || task.status === "dropped") && ticket.open) out.push({ kind: "delegated-ticked", ticket, task });
        else if (ownerDiffers) out.push({ kind: "line", ticket, task, status: null, owner: wantOwner, conflict: false });
        continue;
      }
      if ((task.status === "done" || task.status === "started") && !equivalent(task.status, ticket.stateType) && !isClosedType(ticket.stateType)) {
        out.push({ kind: "send", ticket, task, want: task.status === "done" ? "done" : "started" });
        continue;
      }
      out.push({ kind: "record", ticket, task });
      continue;
    }
    if (ownerDiffers) out.push({ kind: "line", ticket, task, status: null, owner: wantOwner, conflict: false });
    else if (last === null) out.push({ kind: "record", ticket, task });
  }
  return out;
}

/** Writes beyond this many in one run are not sent without an explicit option. */
export const MAX_WRITES = 10;

// --- the delegated blocks --------------------------------------------------------------------------

/**
 * One block per project with open delegated tickets that no task line carries, and one for such
 * tickets of no project. `stamp` gives the title's sources and time of data.
 */
export function delegatedBlocks(plan: Pick<Plan, "tracker" | "projects" | "trackers">, stamp: (sources: string[]) => string): DelegatedBlock[] {
  // A source may keep its tickets out of the weekly note (family to-dos): they stay in the listings.
  const quiet = new Set((plan.trackers?.sources ?? []).filter((s) => !s.weeklyBlock).map((s) => s.id));
  const groups = new Map<string, Ticket[]>();
  for (const t of plan.tracker.tickets) {
    if (t.own || !t.open || !isWatched(t) || t.task !== null || quiet.has(t.source)) continue;
    const k = t.projectPath ?? "";
    const list = groups.get(k);
    if (list === undefined) groups.set(k, [t]);
    else list.push(t);
  }
  const byPath = new Map(plan.projects.map((p) => [p.path, p]));
  const out: DelegatedBlock[] = [];
  for (const [k, tickets] of [...groups].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const p = k === "" ? undefined : byPath.get(k);
    const sources = [...new Set(tickets.map((t) => t.source))].sort();
    out.push({ project: p ? { title: p.title, aliases: p.aliases } : null, tickets, stamp: stamp(sources) });
  }
  return out;
}

// --- the delegated listing -------------------------------------------------------------------------

export type DelegatedItem = {
  kind: "ticket" | "task";
  person: PersonRef;
  project: string | null;
  key: string | null;
  source: string | null;
  title: string;
  state: string;
  stateType: StateType | "todo";
  days: number | null;
  due: string | null;
  signals: string[];
  path: string | null;
  line: number | null;
};

/** Open delegated tickets and tasks, attention items first, each with the person it stands under. */
export function delegatedItems(plan: Pick<Plan, "tracker" | "tasks" | "projects" | "today">, notes: readonly PersonNote[] = []): DelegatedItem[] {
  const people = new People(plan.tracker.tickets, notes);
  const out: DelegatedItem[] = [];
  for (const t of plan.tracker.tickets) {
    if (t.own || !t.open || !isWatched(t)) continue;
    out.push({
      kind: "ticket",
      person: people.ofTicket(t) ?? { key: "unassigned", name: "unassigned" },
      project: t.project,
      key: t.key,
      source: t.source,
      title: t.title,
      state: t.state,
      stateType: t.stateType,
      days: t.daysInState,
      due: t.due,
      signals: [...t.signals],
      path: t.task?.path ?? null,
      line: t.task?.line ?? null,
    });
  }
  const tied = new Set(plan.tracker.tickets.filter((t) => t.task !== null).map((t) => `${t.task!.path}\u0000${t.task!.handle}`));
  for (const t of plan.tasks) {
    if (t.place === "history" || !isOpen(t.status) || t.owner === null || tied.has(`${t.path}\u0000${t.handle}`)) continue;
    const signals = t.due === null ? [] : t.due < plan.today ? ["overdue"] : t.due <= addDays(plan.today, 7) ? ["due-soon"] : [];
    out.push({
      kind: "task",
      person: people.ofOwner(t.owner),
      project: t.project,
      key: null,
      source: null,
      title: t.text,
      state: t.status === "started" ? "in progress" : "to do",
      stateType: t.status === "started" ? "started" : "todo",
      days: t.ageDays,
      due: t.due,
      signals,
      path: t.path,
      line: t.line,
    });
  }
  const rank = (i: DelegatedItem): number => (i.signals.includes("overdue") ? 0 : i.signals.includes("due-soon") ? 1 : i.signals.includes("stalled") ? 2 : 3);
  return out.sort((a, b) => rank(a) - rank(b) || (a.key !== null && b.key !== null ? compareKeys(a.key, b.key) : a.title < b.title ? -1 : 1));
}
