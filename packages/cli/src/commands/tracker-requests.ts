// `exo tracker create` and `exo tracker update` (docs/plan.md "Tickets on request"): run only on the user's
// explicit request, after the agent showed him the draft. The assignee is resolved among the
// tracker's users and never guessed. Every write is recorded in the tracker log, without the
// description. A created ticket gets a trace line under its project's label in the active week.

import { existsSync, readFileSync } from "node:fs";
import { addToWeek, appendToInbox, INBOX_LABEL, isDate, ownTicketLines, parseTrackerLink, PLAN_INBOX, type Person, type Plan, type Project, type TrackerPerson, type TrackerSource } from "@exoglia/core";
import type { Context } from "../context.ts";
import { EnvironmentError, UsageError } from "../errors.ts";
import { withLock } from "../lock.ts";
import { editNotes } from "../note-write.ts";
import { findProject, loadPlan, parseArgs } from "../plan-cli.ts";
import { makeClient, type NewTicket, type TicketChange, type TrackerClient } from "../tracker/client.ts";
import { Credentials, unknownKind } from "../tracker/credentials.ts";
import { appendTracker, commitTracker, stamp, type Unstamped } from "../tracker/log.ts";
import { addOwnLines } from "./refresh.ts";
import { sourcesOf } from "./tracker.ts";

async function clientFor(ctx: Context, s: TrackerSource): Promise<{ client: TrackerClient; creds: Credentials }> {
  const creds = await Credentials.load(ctx.root);
  const c = creds.for(s);
  if (!c.ok) throw new EnvironmentError(`${s.id}: no credentials (set ${c.missing.join(" and ")}); nothing was sent`, { code: "no-credentials" });
  return { client: makeClient(s, c.creds, { tz: await ctx.defaultTz() }), creds };
}

/** One user by name; refuses none or several, returning the candidates. */
/** Ids compared without case or dashes: Notion writes its ids with and without dashes. */
const sameId = (a: string, b: string): boolean => a.toLowerCase().replace(/-/g, "") === b.toLowerCase().replace(/-/g, "");

/**
 * The user a request names: the one user called by the name, or, when the trackers note pins the
 * person's account, that account among the users called by the name.
 */
async function resolvePerson(client: TrackerClient, name: string, account: string | null = null): Promise<Person> {
  const hits = await client.users(name);
  const ids = () => hits.map((h) => `${h.name} (${h.id})`).join(", ");
  if (account !== null) {
    const pinned = hits.find((h) => sameId(h.id, account));
    if (pinned !== undefined) return pinned;
    throw new UsageError(
      `the account of ${name} in the trackers note (${account}) is none of the users of ${client.source.id} called "${name}"${hits.length > 0 ? ` (${ids()})` : ""}; correct the account: under people: of the trackers note. Nothing was sent`,
      { code: "unknown-account", details: { candidates: hits } },
    );
  }
  if (hits.length === 1) return hits[0]!;
  if (hits.length === 0) {
    const all = client.names ? await client.names() : [];
    throw new UsageError(`no user of ${client.source.id} is called "${name}"${all.length > 0 ? ` (the people there: ${all.join(", ")})` : ""}; nothing was sent`, { code: "unknown-assignee" });
  }
  const oneName = hits.every((h) => h.name.toLowerCase() === hits[0]!.name.toLowerCase());
  throw new UsageError(
    oneName
      ? `"${name}" matches ${hits.length} users of ${client.source.id} with the same name: ${ids()}; pin the right one with account: under the person in people: of the trackers note. Nothing was sent`
      : `"${name}" matches ${hits.length} users of ${client.source.id}: ${hits.map((h) => h.name).join(", ")}; give the full name. Nothing was sent`,
    { code: "ambiguous-assignee", details: { candidates: hits } },
  );
}

/** The person of the trackers note a name points to in one source, when exactly one. */
function noted(plan: Plan, sourceId: string, name: string): TrackerPerson | null {
  const hits = peopleNamed(plan.trackers?.people ?? [], name).filter((p) => p.source === sourceId);
  return hits.length === 1 ? hits[0]! : null;
}

/** The project's part in a source's tracker: a Linear project or a Jira epic it links to. */
function partOf(p: Project | undefined, s: TrackerSource, plan: Plan): NewTicket["part"] {
  if (p === undefined) return null;
  for (const link of p.tracker) {
    const l = parseTrackerLink(link, plan.trackers?.sources ?? []);
    if (l.kind === "project" && l.source === s.id) return { kind: "project", id: l.id };
    if (l.kind === "issue" && l.source === s.id && s.kind === "jira") return { kind: "epic", id: l.key };
  }
  return null;
}

function readDescription(file: string | undefined): string | undefined {
  if (file === undefined) return undefined;
  if (!existsSync(file)) throw new UsageError(`--description-file ${file} does not exist`);
  return readFileSync(file, "utf8").replace(/\s+$/, "");
}

async function record(ctx: Context, records: Unstamped[]): Promise<void> {
  const writer = await ctx.writerId();
  await withLock(ctx, async () => {
    const r = appendTracker(ctx, writer, stamp(ctx, writer, records));
    await commitTracker(ctx, [r.path], "tracker: write on request");
  });
}

/** The people of the trackers note a name points to: the full name, or one word of it (first or last name). */
export function peopleNamed(people: readonly TrackerPerson[], name: string): TrackerPerson[] {
  const q = name.trim().toLowerCase().normalize("NFC");
  const full = people.filter((p) => p.name.toLowerCase().normalize("NFC") === q);
  if (full.length > 0) return full;
  return people.filter((p) => p.name.toLowerCase().normalize("NFC").split(/\s+/).includes(q));
}

/**
 * The source a new ticket goes to and its place there: `--source` when given, else the assignee's
 * default from the trackers note. The person's team, or project and issue type, apply when the
 * ticket goes to their source; `--in` names another team or project for this one ticket.
 */
export function placeFor(plan: Plan, sourceId: string | undefined, who: string, place: string | undefined): { source: TrackerSource; person: TrackerPerson | null } {
  const people = plan.trackers?.people ?? [];
  const hits = peopleNamed(people, who);
  if (hits.length > 1) throw new UsageError(`"${who}" matches ${hits.length} people of the trackers note: ${hits.map((h) => h.name).join(", ")}; give the full name. Nothing was sent`, { code: "ambiguous-assignee" });
  const person = hits[0] ?? null;
  if (sourceId === undefined && person === null)
    throw new UsageError(`${who} has no default place in the trackers note (people:); name the source with --source. Nothing was sent`, { code: "no-default-place" });
  const [base] = sourcesOf(plan, sourceId ?? person!.source);
  let s: TrackerSource = { ...base! };
  const own = person !== null && person.source === s.id ? person : null;
  if (own !== null) s = { ...s, team: own.team ?? s.team, project: own.project ?? s.project, issueType: own.issueType ?? s.issueType };
  const key = place?.trim();
  switch (s.kind) {
    case "linear":
      if (key !== undefined) {
        if (!/^[A-Za-z0-9]{1,10}$/.test(key)) throw new UsageError(`--in ${place}: expected a Linear team key like AI`);
        s = { ...s, team: key.toUpperCase() };
      }
      if (!s.team) throw new UsageError(`${s.id}: no team for new tickets: give --in <TEAM> or set the person's team in the trackers note. Nothing was sent`, { code: "no-default-place" });
      break;
    case "jira":
      if (key !== undefined) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,19}$/.test(key)) throw new UsageError(`--in ${place}: expected a Jira project key like NWD`);
        s = { ...s, project: key.toUpperCase() };
      }
      if (!s.project) throw new UsageError(`${s.id}: no project for new tickets: give --in <PROJECT> or set the person's project in the trackers note. Nothing was sent`, { code: "no-default-place" });
      break;
    case "notion":
      // One database per source: its to-dos have no team or project to choose.
      if (key !== undefined) throw new UsageError(`--in ${place}: ${s.id} is a Notion database and has no teams or projects; leave --in out. Nothing was sent`);
      break;
    default:
      return unknownKind(s.kind);
  }
  return { source: s, person: own };
}

/** The components asked for, by their exact names in the project; a name the project lacks fails with the list. */
async function componentsFor(client: TrackerClient, want: readonly string[], from: string): Promise<string[]> {
  if (want.length === 0 || client.components === undefined) return [...want];
  const there = await client.components();
  const out: string[] = [];
  for (const w of want) {
    const hit = there.find((c) => c.toLowerCase() === w.toLowerCase());
    if (hit === undefined)
      throw new UsageError(
        `${from}: ${client.source.project} has no component "${w}"; ${there.length ? `its components are ${there.join(", ")}` : "it has no components"}. Nothing was sent`,
        { code: "unknown-component", details: { components: there } },
      );
    if (!out.includes(hit)) out.push(hit);
  }
  return out;
}

async function componentHint(client: TrackerClient, s: TrackerSource, person: string | null): Promise<string> {
  let there: string[] = [];
  try {
    there = (await client.components?.()) ?? [];
  } catch {
    /* the hint goes without the list */
  }
  const where = person ? ` or set component: under ${person} in the trackers note` : "";
  return `. ${s.project} requires a component: give --component <name>${where}${there.length ? `; its components are ${there.join(", ")}` : ""}`;
}

function placeName(s: TrackerSource): string {
  switch (s.kind) {
    case "linear":
      return `${s.id}/${s.team}`;
    case "jira":
      return `${s.id}/${s.project} (${s.issueType ?? "Task"})`;
    case "notion":
      return `${s.id} (Notion)`;
    default:
      return unknownKind(s.kind);
  }
}

export async function create(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["dry-run", "inbox"], values: ["source", "in", "title", "assignee", "project", "description-file", "due"], lists: ["component"], command: "tracker create" });
  const id = a.values.get("source");
  const title = a.values.get("title")?.trim();
  const who = a.values.get("assignee");
  if (!title || who === undefined || a.positional.length > 0)
    throw new UsageError('usage: exo tracker create --title "<title>" --assignee <name> [--source <id>] [--in <team or project>] [--component <name>]... [--project <p>] [--description-file <f>] [--due <date>] [--inbox] [--dry-run]');
  if (/[\r\n]/.test(title)) throw new UsageError("--title must be one line");
  const due = a.values.get("due");
  if (due !== undefined && !isDate(due)) throw new UsageError(`--due ${due}: expected a real date YYYY-MM-DD`);
  const description = readDescription(a.values.get("description-file"));
  const { plan, today } = await loadPlan(ctx);
  const placed = placeFor(plan, id, who, a.values.get("in"));
  const s = placed.source;
  const project = a.values.has("project") ? findProject(plan, a.values.get("project")!) : undefined;
  if (s.kind === "notion" && project !== undefined)
    throw new UsageError(`--project: a to-do of ${s.id} serves its circle and belongs to no project; leave --project out. Nothing was sent`);
  const given = (a.lists.get("component") ?? []).map((c) => c.trim()).filter((c) => c !== "");
  if (given.length > 0 && s.kind !== "jira") throw new UsageError(`--component: ${s.id} is ${s.kind === "linear" ? "Linear" : "a Notion database"}, and only Jira tickets have components; leave --component out. Nothing was sent`);
  const { client, creds } = await clientFor(ctx, s);
  const assignee = await resolvePerson(client, placed.person?.name ?? who, placed.person?.account ?? null);
  // The person's component: belongs to their own project; a ticket that --in sends elsewhere does not take it.
  const own = placed.person !== null && (a.values.get("in") === undefined || s.project === placed.person.project) ? placed.person.components : [];
  const components = s.kind === "jira" ? await componentsFor(client, given.length > 0 ? given : own, given.length > 0 ? "--component" : `component: of ${placed.person?.name} in the trackers note`) : [];
  const part = partOf(project, s, plan);
  const draft = { source: s.id, place: s.kind === "linear" ? s.team : s.kind === "jira" ? s.project : null, issueType: s.kind === "jira" ? (s.issueType ?? "Task") : null, components, title, assignee: assignee.name, due: due ?? null, project: project?.title ?? null, part, description: description === undefined ? null : `${description.length} characters` };
  if (a.flags.has("dry-run")) {
    if (ctx.json) ctx.printJson({ status: "ok", dryRun: true, draft });
    else ctx.print(`Would create in ${placeName(s)}: "${title}" for ${assignee.name}${components.length ? `, ${components.length === 1 ? "component" : "components"} ${components.join(", ")}` : ""}${due ? `, due ${due}` : ""}${project ? `, in ${project.title}${part ? ` (${part.kind} ${part.id})` : " (no tracker part linked)"}` : ""}${description ? `, with a description of ${description.length} characters` : ""}. Nothing sent.`);
    return 0;
  }
  const fields = ["title", "assignee", ...(components.length ? ["components"] : []), ...(due ? ["due"] : []), ...(description ? ["description"] : []), ...(part ? ["part"] : [])];
  let created: { key: string; url: string };
  try {
    created = await client.create({ title, assignee, ...(components.length ? { components } : {}), ...(description ? { description } : {}), ...(due ? { due } : {}), part });
  } catch (e) {
    const reason = creds.redact(e instanceof Error ? e.message : String(e));
    await record(ctx, [{ kind: "write", source: s.id, key: "(new)", action: "create", from: null, to: null, fields, ok: false, reason: reason.slice(0, 300) } as Unstamped]);
    // A project that requires a component (Jira: "Field Components is required."): say which there are.
    const hint = s.kind === "jira" && components.length === 0 && /\bcomponents?\b/i.test(reason) ? await componentHint(client, s, placed.person?.name ?? null) : "";
    throw new EnvironmentError(`${reason}; the ticket was not created${hint}`, { code: "tracker-failed" });
  }
  if (s.kind === "notion") return await createdInNotion(ctx, client, created, fields, assignee);
  await record(ctx, [{ kind: "write", source: s.id, key: created.key, action: "create", from: null, to: created.key, fields, ok: true } as Unstamped]);
  // The trace line: under the project's label in the active week, or in its inbox on request.
  const line = `- [ ] ${title} [ticket:: ${created.key}] [owner:: ${assignee.name}]${due ? ` [due:: ${due}]` : ""} [created:: ${today}]`;
  let where = "";
  const toInbox = a.flags.has("inbox") || plan.weeks.active === null;
  const { written } = await editNotes(ctx, (tx) => {
    if (toInbox) {
      const path = project?.inbox ?? PLAN_INBOX;
      const text = tx.read(path);
      const next = appendToInbox(text, project?.title ?? null, [line], today).text;
      if (text === null) tx.create(path, next);
      else tx.write(path, next);
      where = path;
      return;
    }
    const week = plan.weeks.active!;
    const text = tx.read(week)!;
    const r = addToWeek(text, { heading: plan.root?.tasksHeading ?? "Active Projects", labels: project ? [project.title, ...project.aliases] : [INBOX_LABEL], create: project?.title ?? INBOX_LABEL, block: [line] }, week);
    if (!r.ok) throw new UsageError(r.problem.message);
    tx.write(week, r.edit.text);
    where = week;
  });
  if (ctx.json) ctx.printJson({ status: "ok", key: created.key, url: created.url, line, note: where, written });
  else {
    ctx.print(`Created ${created.key} in ${s.id} for ${assignee.name}: ${created.url}`);
    ctx.print(`Trace line added to ${where}; not committed (the next sync picks it up).`);
  }
  return 0;
}

/**
 * After a to-do is created in Notion: the write and the to-do's snapshot are recorded at once. A
 * to-do of the user's gets its line in its inbox (Plan/INBOX.md, with the source's circle) in the
 * same run; one for anyone else gets no line and shows in the Delegated view from its snapshot.
 */
async function createdInNotion(ctx: Context, client: TrackerClient, created: { key: string; url: string }, fields: string[], assignee: Person): Promise<number> {
  const s = client.source;
  const write = { kind: "write", source: s.id, key: created.key, action: "create", from: null, to: created.key, fields, ok: true } as Unstamped;
  let snapshot: Unstamped | null = null;
  let mine = false;
  try {
    const me = await client.me();
    mine = me.id === assignee.id;
    const snap = (await client.byKeys([created.key], me)).get(created.key.toUpperCase());
    if (snap !== undefined) snapshot = { kind: "ticket", ...snap } as Unstamped;
  } catch {
    /* the next refresh records it */
  }
  await record(ctx, snapshot === null ? [write] : [write, snapshot]);
  let where: string | null = null;
  let line: string | null = null;
  if (mine && snapshot !== null) {
    const { plan, today } = await loadPlan(ctx);
    const lines = ownTicketLines(plan, today).filter((l) => l.ticket.source === s.id && l.ticket.key.toUpperCase() === created.key.toUpperCase());
    const r = await addOwnLines(ctx, lines, today, false);
    if (r.records.length > 0) await record(ctx, r.records);
    if (r.added.length > 0) {
      where = r.added[0]!.inbox;
      line = r.added[0]!.line;
    }
  }
  if (ctx.json) ctx.printJson({ status: "ok", key: created.key, url: created.url, line, note: where, written: where === null ? [] : [where] });
  else {
    ctx.print(`Created ${created.key} in ${s.id} for ${assignee.name}: ${created.url}`);
    if (where !== null) ctx.print(`Line added to ${where}: ${line}`);
    else if (mine) ctx.print("The line comes with the next refresh.");
    else ctx.print(`No note changed; ${created.key} shows under ${assignee.name} in the Delegated view.`);
  }
  return 0;
}

export async function update(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["dry-run"], values: ["source", "title", "assignee", "description-file", "due"], command: "tracker update" });
  if (a.positional.length !== 1) throw new UsageError('usage: exo tracker update <KEY> [--source <id>] [--title "<title>"] [--assignee <name>] [--due <date>] [--description-file <f>] [--dry-run]');
  const key = a.positional[0]!.toUpperCase();
  const { plan } = await loadPlan(ctx);
  let sourceId = a.values.get("source");
  if (sourceId === undefined) {
    const known = plan.tracker.tickets.filter((t) => t.key.toUpperCase() === key).map((t) => t.source);
    if (known.length !== 1) throw new UsageError(`name the source of ${key} with --source (${known.length === 0 ? "the log does not know it" : `it is in ${known.join(" and ")}`})`);
    sourceId = known[0]!;
  }
  const s = sourcesOf(plan, sourceId)[0]!;
  const due = a.values.get("due");
  if (due !== undefined && due !== "" && !isDate(due)) throw new UsageError(`--due ${due}: expected a real date YYYY-MM-DD, or --due= to remove it`);
  const title = a.values.get("title")?.trim();
  if (title !== undefined && (title === "" || /[\r\n]/.test(title))) throw new UsageError("--title must be one non-empty line");
  const description = readDescription(a.values.get("description-file"));
  if (s.kind === "notion" && description !== undefined)
    throw new UsageError(`--description-file: the contents of a to-do in ${s.id} are not replaced; change it in Notion. Nothing was sent`, { code: "unsupported-change" });
  const { client, creds } = await clientFor(ctx, s);
  const change: TicketChange = {};
  if (title !== undefined) change.title = title;
  if (description !== undefined) change.description = description;
  if (due !== undefined) change.due = due === "" ? null : due;
  if (a.values.has("assignee")) {
    const who = a.values.get("assignee")!;
    const person = noted(plan, s.id, who);
    change.assignee = await resolvePerson(client, person?.name ?? who, person?.account ?? null);
  }
  const fields = Object.keys(change);
  if (fields.length === 0) throw new UsageError("nothing to change: give --title, --assignee, --due or --description-file");
  if (a.flags.has("dry-run")) {
    const what = fields.map((f) => (f === "assignee" ? `assignee ${change.assignee!.name}` : f === "description" ? `description (${description!.length} characters)` : `${f} ${String((change as Record<string, unknown>)[f])}`));
    if (ctx.json) ctx.printJson({ status: "ok", dryRun: true, key, source: s.id, change: fields });
    else ctx.print(`Would change ${key} in ${s.id}: ${what.join(", ")}. Nothing sent.`);
    return 0;
  }
  try {
    await client.update(key, change);
  } catch (e) {
    const reason = creds.redact(e instanceof Error ? e.message : String(e));
    await record(ctx, [{ kind: "write", source: s.id, key, action: "update", from: null, to: null, fields, ok: false, reason: reason.slice(0, 300) } as Unstamped]);
    throw new EnvironmentError(`${reason}; ${key} was not changed`, { code: "tracker-failed" });
  }
  await record(ctx, [{ kind: "write", source: s.id, key, action: "update", from: null, to: change.assignee?.name ?? null, fields, ok: true } as Unstamped]);
  if (ctx.json) ctx.printJson({ status: "ok", key, source: s.id, changed: fields });
  else ctx.print(`Changed ${key} in ${s.id}: ${fields.join(", ")}. The next refresh brings the change into the notes.`);
  return 0;
}
