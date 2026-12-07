// The Notion client: one database of to-dos, read and written through the REST API, version
// 2022-06-28 (its database query endpoint). The source names the properties of status, assignees,
// due date and key; the title is the database's one title property. Notion has no watching: every
// open to-do is followed, the user's as `assigned`, the rest as `watched`. A to-do with several
// assignees is held by one of them (`notionHolder`). Requests are spaced by 350 ms and a 429 is sent
// again after the wait Notion asks for. Page contents, comments and e-mail addresses are never kept.

import { notionHolder, notionStateType, personName, safeTitle, type Person, type StateType, type TicketSnapshot, type TrackerSource, type WatchRule } from "@exoglia/core";
import type { NewTicket, Target, TicketChange, TrackerClient } from "./client.ts";
import { instant, matchPeople } from "./client.ts";
import { type Fetcher, request, TrackerError } from "./http.ts";

export const NOTION_VERSION = "2022-06-28";
/** Notion allows about three requests a second. */
export const NOTION_SPACING_MS = 350;
const RETRIES = 3;
/** Notion takes at most 100 children and 2,000 characters of text per rich text object. */
const MAX_BLOCKS = 100;
const MAX_TEXT = 2000;

type NUser = { object: "user"; id: string; name?: string | null; type?: string };
type NProp =
  | { id: string; type: "title"; title: { plain_text: string }[] }
  | { id: string; type: "status"; status: { id: string; name: string } | null }
  | { id: string; type: "people"; people: NUser[] }
  | { id: string; type: "date"; date: { start: string; end: string | null; time_zone: string | null } | null }
  | { id: string; type: "unique_id"; unique_id: { prefix: string | null; number: number | null } }
  | { id: string; type: string };
type NPage = { object: "page"; id: string; url: string; created_time: string; last_edited_time: string; created_by: { id: string }; archived?: boolean; in_trash?: boolean; properties: Record<string, NProp> };
type NSchemaProp = {
  id: string;
  name: string;
  type: string;
  status?: { options: { id: string; name: string }[]; groups: { id: string; name: string; option_ids: string[] }[] };
  unique_id?: { prefix: string | null };
};

/** What the client needs of the database's schema, checked once per run. */
type Schema = {
  title: { name: string; id: string };
  status: { name: string; id: string };
  assignees: { name: string; id: string };
  due: { name: string; id: string } | null;
  key: { name: string; id: string; prefix: string };
  /** Status option id → its name and type, from the group it belongs to. */
  options: Map<string, { name: string; type: StateType; group: string }>;
};

/** A to-do's key, `FAM-12`, from the ID property's prefix and number, or null. */
function keyOf(p: NPage, s: Schema): string | null {
  const v = p.properties[s.key.name];
  if (v?.type !== "unique_id") return null;
  const u = (v as Extract<NProp, { type: "unique_id" }>).unique_id;
  return u.number === null ? null : `${u.prefix ?? s.key.prefix}-${u.number}`.toUpperCase();
}

/** The calendar date of a Notion date: as written, or in the vault's zone when it carries a time and an offset. */
export function dueDate(d: { start: string; time_zone: string | null } | null, tz: string | null): string | null {
  if (d === null || typeof d.start !== "string") return null;
  if (d.start.length <= 10 || d.time_zone !== null || tz === null || !/(Z|[+-]\d{2}:?\d{2})$/.test(d.start)) return d.start.slice(0, 10);
  const t = Date.parse(d.start);
  if (Number.isNaN(t)) return d.start.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
}

/** A plain text as paragraph blocks: one per line, long lines split, at most 100. */
export function paragraphs(text: string): unknown[] {
  const blocks: unknown[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line === "" ? [""] : (line.match(new RegExp(`[^]{1,${MAX_TEXT}}`, "g")) ?? [""]);
    for (const part of parts) blocks.push({ object: "block", type: "paragraph", paragraph: { rich_text: part === "" ? [] : [{ type: "text", text: { content: part } }] } });
  }
  return blocks;
}

export class NotionClient implements TrackerClient {
  private last = 0;
  private schemaRead: Schema | null = null;
  /** Everyone the run has seen by id: the workspace's users, or the people named on the to-dos. */
  private readonly seen = new Map<string, string>();
  private peopleRead: Person[] | null = null;
  /** Page id by key, from every page the run has read. */
  private readonly pages = new Map<string, string>();
  private readonly database: string;

  constructor(
    readonly source: TrackerSource,
    private readonly token: string,
    private readonly base: string,
    private readonly opts: { env?: NodeJS.ProcessEnv; fetcher?: Fetcher; tz?: string | null } = {},
  ) {
    if (source.notion === null) throw new Error(`source ${source.id} has no notion settings`);
    this.database = source.notion.database;
  }

  private spacing(): number {
    const n = Number((this.opts.env ?? process.env).EXO_NOTION_SPACING_MS);
    return Number.isFinite(n) && n >= 0 ? n : NOTION_SPACING_MS;
  }

  private async call(method: string, path: string, body?: unknown): Promise<Response> {
    const wait = this.last + this.spacing() - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await request(
        this.source.id,
        `${this.base}${path}`,
        {
          method,
          headers: { Authorization: `Bearer ${this.token}`, "Notion-Version": NOTION_VERSION, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        },
        { env: this.opts.env, fetcher: this.opts.fetcher, retries: RETRIES },
      );
    } finally {
      this.last = Date.now();
    }
  }

  private fail(message: string, code = "tracker-config"): never {
    throw new TrackerError(this.source.id, message, null, code);
  }

  /** The database's schema, with every declared property checked: a missing or mistyped one fails the source. */
  private async schema(): Promise<Schema> {
    if (this.schemaRead !== null) return this.schemaRead;
    const b = (await (await this.call("GET", `/databases/${this.database}`)).json()) as { properties: Record<string, NSchemaProp> };
    const props = Object.entries(b.properties ?? {}).map(([name, p]) => ({ ...p, name }));
    const names = this.source.notion!.properties;
    const named = (role: string, name: string, type: string): NSchemaProp => {
      const p = props.find((x) => x.name === name);
      if (p === undefined) this.fail(`the database has no property "${name}" (${role}); rename it back in Notion or name the right one in the trackers note. Nothing was recorded`);
      if (p.type !== type) this.fail(`the property "${name}" (${role}) is of type ${p.type}, not ${type}. Nothing was recorded`);
      return p;
    };
    const titles = props.filter((p) => p.type === "title");
    if (titles.length !== 1) this.fail(`the database has ${titles.length} title properties; expected one`);
    const status = named("status", names.status, "status");
    const assignees = named("assignees", names.assignees, "people");
    const due = names.due === null ? null : named("due", names.due, "date");
    const key = props.find((x) => x.name === names.key);
    if (key === undefined || key.type !== "unique_id")
      this.fail(`the database has no ID property "${names.key}"; add an ID property with a prefix (such as FAM) in Notion. Nothing was recorded`, "tracker-no-key");
    const prefix = key.unique_id?.prefix ?? null;
    if (prefix === null || prefix === "") this.fail(`the ID property "${names.key}" has no prefix; set one (such as FAM) in Notion. Nothing was recorded`, "tracker-no-key");
    const options = new Map<string, { name: string; type: StateType; group: string }>();
    const byId = new Map((status.status?.options ?? []).map((o) => [o.id, o.name]));
    for (const g of status.status?.groups ?? []) {
      const type = notionStateType(g.name);
      if (type === null) this.fail(`the status group "${g.name}" of "${names.status}" is not To-do, In progress or Complete; the Notion API may have changed`);
      for (const id of g.option_ids) options.set(id, { name: byId.get(id) ?? id, type, group: g.name });
    }
    this.schemaRead = {
      title: { name: titles[0]!.name, id: titles[0]!.id },
      status: { name: status.name, id: status.id },
      assignees: { name: assignees.name, id: assignees.id },
      due: due === null ? null : { name: due.name, id: due.id },
      key: { name: key.name, id: key.id, prefix },
      options,
    };
    return this.schemaRead;
  }

  /** Pages of the database matching a filter, every page of results; only the declared properties are asked for. */
  private async query(filter: unknown | null): Promise<NPage[]> {
    const s = await this.schema();
    const only = new URLSearchParams();
    for (const p of [s.title, s.status, s.assignees, s.due, s.key]) if (p !== null) only.append("filter_properties", p.id);
    const out: NPage[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 200; page++) {
      const body: Record<string, unknown> = { page_size: 100 };
      if (filter !== null) body.filter = filter;
      if (cursor) body.start_cursor = cursor;
      const b = (await (await this.call("POST", `/databases/${this.database}/query?${only}`, body)).json()) as { results: NPage[]; has_more: boolean; next_cursor: string | null };
      for (const p of b.results) {
        if (p.archived === true || p.in_trash === true) continue;
        out.push(p);
        this.notePeople(p, s);
        const k = keyOf(p, s);
        if (k !== null) this.pages.set(k, p.id);
      }
      cursor = b.next_cursor;
      if (!b.has_more || !cursor) break;
    }
    return out;
  }

  private assigneesOf(p: NPage, s: Schema): Person[] {
    const v = p.properties[s.assignees.name];
    if (v?.type !== "people") return [];
    return (v as Extract<NProp, { type: "people" }>).people.filter((u) => u.type !== "bot").map((u) => ({ id: u.id, name: personName(u.name ?? this.seen.get(u.id) ?? u.id) }));
  }

  private notePeople(p: NPage, s: Schema): void {
    const v = p.properties[s.assignees.name];
    if (v?.type !== "people") return;
    for (const u of (v as Extract<NProp, { type: "people" }>).people) if (u.type !== "bot" && u.name) this.seen.set(u.id, personName(u.name));
  }

  /**
   * The workspace's people by name. The users list when the integration may read it; otherwise
   * (403) the people named on the database's to-dos, done ones included. Never their addresses.
   */
  private async everyone(): Promise<Person[]> {
    if (this.peopleRead !== null) return this.peopleRead;
    try {
      let cursor: string | null = null;
      for (let page = 0; page < 50; page++) {
        const q = new URLSearchParams({ page_size: "100" });
        if (cursor) q.set("start_cursor", cursor);
        const b = (await (await this.call("GET", `/users?${q}`)).json()) as { results: NUser[]; has_more: boolean; next_cursor: string | null };
        for (const u of b.results) if (u.type === "person" && u.name) this.seen.set(u.id, personName(u.name));
        cursor = b.next_cursor;
        if (!b.has_more || !cursor) break;
      }
    } catch (e) {
      if (!(e instanceof TrackerError) || e.status !== 403) throw e;
      await this.query(null);
    }
    this.peopleRead = [...this.seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "en"));
    return this.peopleRead;
  }

  async me(): Promise<Person> {
    const name = this.source.notion!.me;
    const people = await this.everyone();
    const hits = people.filter((p) => p.name.toLowerCase().normalize("NFC") === name.toLowerCase().normalize("NFC"));
    if (hits.length === 1) return hits[0]!;
    if (hits.length === 0)
      this.fail(`"${name}" (me in the trackers note) is not among the people of the workspace${people.length > 0 ? ` (${people.map((p) => p.name).join(", ")})` : ""}`, "tracker-config");
    this.fail(`"${name}" (me in the trackers note) names ${hits.length} people of the workspace`, "tracker-config");
  }

  private snap(p: NPage, s: Schema, me: Person, watchOpen: boolean): TicketSnapshot {
    const key = keyOf(p, s)!;
    const st = p.properties[s.status.name];
    const option = st?.type === "status" ? (st as Extract<NProp, { type: "status" }>).status : null;
    const known = option === null ? undefined : s.options.get(option.id);
    const type: StateType = known?.type ?? "todo";
    const title = p.properties[s.title.name];
    const due = s.due === null ? undefined : p.properties[s.due.name];
    const holder = notionHolder(this.assigneesOf(p, s), me.id);
    const open = type !== "done" && type !== "cancelled";
    const watch: WatchRule[] = !open || !watchOpen ? [] : holder?.id === me.id ? ["assigned"] : ["watched"];
    const author = this.seen.get(p.created_by?.id);
    return {
      source: this.source.id,
      key,
      url: p.url,
      title: safeTitle(title?.type === "title" ? (title as Extract<NProp, { type: "title" }>).title.map((t) => t.plain_text).join("") : ""),
      state: option?.name ?? known?.name ?? "No status",
      state_type: type,
      state_since: null,
      assignee: holder,
      author: author === undefined ? null : { id: p.created_by.id, name: author },
      watched: true,
      due: due?.type === "date" ? dueDate((due as Extract<NProp, { type: "date" }>).date, this.opts.tz ?? null) : null,
      part: null,
      created_at: instant(p.created_time),
      started_at: null,
      closed_at: open ? null : instant(p.last_edited_time),
      updated_at: instant(p.last_edited_time),
      watch,
    };
  }

  /** The filter of open to-dos: every status option outside the group Complete. */
  private openFilter(s: Schema): unknown | null {
    const done = [...s.options.values()].filter((o) => o.type === "done").map((o) => ({ property: s.status.name, status: { does_not_equal: o.name } }));
    return done.length === 0 ? null : done.length === 1 ? done[0] : { and: done };
  }

  async watched(me: Person): Promise<TicketSnapshot[]> {
    const s = await this.schema();
    const pages = await this.query(this.openFilter(s));
    return pages.filter((p) => keyOf(p, s) !== null).map((p) => this.snap(p, s, me, true));
  }

  async byKeys(keys: readonly string[], me: Person): Promise<Map<string, TicketSnapshot>> {
    const s = await this.schema();
    const out = new Map<string, TicketSnapshot>();
    const numbers = [...new Set(keys.map((k) => k.toUpperCase()).filter((k) => k.startsWith(`${s.key.prefix.toUpperCase()}-`)).map((k) => Number(k.slice(s.key.prefix.length + 1))))].filter(
      (n) => Number.isInteger(n) && n > 0,
    );
    for (let i = 0; i < numbers.length; i += 50) {
      const chunk = numbers.slice(i, i + 50).map((n) => ({ property: s.key.name, unique_id: { equals: n } }));
      const pages = await this.query(chunk.length === 1 ? chunk[0] : { or: chunk });
      for (const p of pages) {
        const k = keyOf(p, s);
        if (k !== null) out.set(k, this.snap(p, s, me, true));
      }
    }
    return out;
  }

  private async pageOf(key: string): Promise<string | null> {
    const k = key.toUpperCase();
    if (!this.pages.has(k)) {
      const s = await this.schema();
      const n = Number(k.slice(s.key.prefix.length + 1));
      if (k.startsWith(`${s.key.prefix.toUpperCase()}-`) && Number.isInteger(n)) await this.query({ property: s.key.name, unique_id: { equals: n } });
    }
    return this.pages.get(k) ?? null;
  }

  /** The one status option of the group Complete (done) or In progress (started), or the reason there is none. */
  async target(key: string, want: "done" | "started"): Promise<Target> {
    const s = await this.schema();
    if ((await this.pageOf(key)) === null) return { ok: false, reason: `${key} is not in the database (deleted, or no longer shared)` };
    const group = want === "done" ? "Complete" : "In progress";
    const named = want === "done" ? this.source.doneState : this.source.startedState;
    let os = [...s.options].filter(([, o]) => o.type === want);
    if (named) os = os.filter(([, o]) => o.name.toLowerCase() === named.toLowerCase());
    if (os.length === 0) return { ok: false, reason: `no status option of the group ${group}${named ? ` is named "${named}"` : ""} for ${key}` };
    if (os.length > 1)
      return {
        ok: false,
        reason: `${os.length} status options of the group ${group} fit ${key} (${os.map(([, o]) => o.name).join(", ")}); name the one to use as ${want === "done" ? "done_state" : "started_state"} in the trackers note`,
      };
    const [id, o] = os[0]!;
    return { ok: true, id, name: o.name };
  }

  async setState(key: string, target: { id: string; name: string }): Promise<void> {
    const s = await this.schema();
    const page = await this.pageOf(key);
    if (page === null) this.fail(`${key} is not in the database`, "tracker-failed");
    await this.call("PATCH", `/pages/${page}`, { properties: { [s.status.name]: { status: { id: target.id } } } });
  }

  async users(name: string): Promise<Person[]> {
    return matchPeople(await this.everyone(), name);
  }

  /** Everyone a to-do can be given to, by name: for the error of a name that matches nobody. */
  async names(): Promise<string[]> {
    return (await this.everyone()).map((p) => p.name);
  }

  async create(t: NewTicket): Promise<{ key: string; url: string }> {
    const s = await this.schema();
    const properties: Record<string, unknown> = { [s.title.name]: { title: [{ type: "text", text: { content: t.title } }] } };
    if (t.assignee) properties[s.assignees.name] = { people: [{ object: "user", id: t.assignee.id }] };
    if (t.due) {
      if (s.due === null) this.fail("the trackers note names no due property for this source; nothing was created");
      properties[s.due.name] = { date: { start: t.due } };
    }
    const children = t.description ? paragraphs(t.description) : [];
    if (children.length > MAX_BLOCKS) this.fail(`the description has ${children.length} paragraphs, more than the ${MAX_BLOCKS} one Notion page takes at creation; nothing was created`);
    const page = (await (await this.call("POST", "/pages", { parent: { database_id: this.database }, properties, ...(children.length > 0 ? { children } : {}) })).json()) as NPage;
    let key = keyOf(page, s);
    if (key === null) key = keyOf((await (await this.call("GET", `/pages/${page.id}`)).json()) as NPage, s);
    if (key === null) this.fail(`the new page has no value in "${s.key.name}"; it was created at ${page.url}`, "tracker-failed");
    this.pages.set(key, page.id);
    return { key, url: page.url };
  }

  async update(key: string, c: TicketChange): Promise<void> {
    if (c.description !== undefined) this.fail("a description update is not supported for a notion source (page contents are not replaced); nothing was sent", "tracker-unsupported");
    const s = await this.schema();
    const page = await this.pageOf(key);
    if (page === null) this.fail(`${key} is not in the database`, "tracker-failed");
    const properties: Record<string, unknown> = {};
    if (c.title !== undefined) properties[s.title.name] = { title: [{ type: "text", text: { content: c.title } }] };
    if (c.assignee !== undefined) properties[s.assignees.name] = { people: [{ object: "user", id: c.assignee.id }] };
    if (c.due !== undefined) {
      if (s.due === null) this.fail("the trackers note names no due property for this source; nothing was sent");
      properties[s.due.name] = { date: c.due === null ? null : { start: c.due } };
    }
    await this.call("PATCH", `/pages/${page}`, { properties });
  }
}
