// The Jira Cloud client: REST v3 with Basic auth (e-mail and API token), the enhanced JQL search
// `/rest/api/3/search/jql` with `nextPageToken` pagination (the old `/rest/api/3/search` is being
// removed), transitions with `expand=transitions.fields`. docs/plan.md "Jira" records what was checked.

import { jiraStateType, personName, safeTitle, type Person, type TicketSnapshot, type TrackerSource, type WatchRule } from "@exoglia/core";
import type { NewTicket, Target, TicketChange, TrackerClient } from "./client.ts";
import { instant, matchPeople } from "./client.ts";
import { type Fetcher, request, TrackerError } from "./http.ts";

export const JIRA_FIELDS = "summary,status,assignee,creator,duedate,parent,created,updated,resolutiondate,resolution,watches,issuetype,project";

type JUser = { accountId: string; displayName: string; active?: boolean } | null;
type JIssue = {
  key: string;
  fields: {
    summary: string;
    status: { name: string; statusCategory: { key: string } };
    assignee: JUser;
    creator: JUser;
    duedate: string | null;
    parent?: { key: string; fields?: { summary?: string; issuetype?: { name?: string; hierarchyLevel?: number } } };
    created: string;
    updated: string;
    resolutiondate: string | null;
    resolution: { name: string } | null;
    watches?: { isWatching: boolean };
    project?: { key: string };
  };
};

/** Bounded JQL for the two watch rules. */
export const JQL_ASSIGNED = "assignee = currentUser() AND statusCategory != Done ORDER BY key ASC";
export const JQL_WATCHED = "watcher = currentUser() AND assignee != currentUser() AND assignee IS NOT EMPTY AND statusCategory != Done ORDER BY key ASC";

/** A plain text as the smallest Atlassian document: one paragraph per line. */
export function adf(text: string): unknown {
  const paras = text.split(/\r?\n/).map((l) => (l === "" ? { type: "paragraph", content: [] } : { type: "paragraph", content: [{ type: "text", text: l }] }));
  return { type: "doc", version: 1, content: paras };
}

export class JiraClient implements TrackerClient {
  private readonly auth: string;
  constructor(
    readonly source: TrackerSource,
    email: string,
    token: string,
    private readonly site: string,
    private readonly opts: { env?: NodeJS.ProcessEnv; fetcher?: Fetcher } = {},
  ) {
    this.auth = `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;
  }

  private async call(method: string, path: string, body?: unknown, allow404 = false): Promise<Response> {
    return request(
      this.source.id,
      `${this.site}${path}`,
      { method, headers: { Authorization: this.auth, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) },
      { ...this.opts, allow404 },
    );
  }

  async me(): Promise<Person> {
    const b = (await (await this.call("GET", "/rest/api/3/myself")).json()) as { accountId: string; displayName: string };
    return { id: b.accountId, name: personName(b.displayName) };
  }

  private async search(jql: string): Promise<JIssue[]> {
    const out: JIssue[] = [];
    let token: string | null = null;
    for (let page = 0; page < 200; page++) {
      const q = new URLSearchParams({ jql, fields: JIRA_FIELDS, maxResults: "100" });
      if (token) q.set("nextPageToken", token);
      const b = (await (await this.call("GET", `/rest/api/3/search/jql?${q}`)).json()) as { issues: JIssue[]; nextPageToken?: string | null; isLast?: boolean };
      out.push(...b.issues);
      token = b.nextPageToken ?? null;
      if (!token || b.isLast === true) break;
    }
    return out;
  }

  private snap(i: JIssue, watch: WatchRule[]): TicketSnapshot {
    const f = i.fields;
    const p = f.parent;
    const epic = p !== undefined && (p.fields?.issuetype?.hierarchyLevel === 1 || /^epic$/i.test(p.fields?.issuetype?.name ?? ""));
    const person = (u: JUser): Person | null => (u ? { id: u.accountId, name: personName(u.displayName) } : null);
    return {
      source: this.source.id,
      key: i.key,
      url: `${this.site}/browse/${i.key}`,
      title: safeTitle(f.summary),
      state: f.status.name,
      state_type: jiraStateType(f.status.statusCategory.key, f.status.name, f.resolution?.name ?? null),
      state_since: null,
      assignee: person(f.assignee),
      author: person(f.creator),
      watched: f.watches?.isWatching ?? false,
      due: f.duedate,
      part: epic ? { kind: "epic", id: p!.key.toUpperCase(), name: p!.fields?.summary ?? null } : null,
      created_at: instant(f.created),
      started_at: null,
      closed_at: instant(f.resolutiondate),
      updated_at: instant(f.updated),
      watch: [...watch],
    };
  }

  async watched(_me: Person): Promise<TicketSnapshot[]> {
    const mine = await this.search(JQL_ASSIGNED);
    const theirs = await this.search(JQL_WATCHED);
    return [...mine.map((i) => this.snap(i, ["assigned"])), ...theirs.map((i) => this.snap(i, ["watched"]))];
  }

  async byKeys(keys: readonly string[], me: Person): Promise<Map<string, TicketSnapshot>> {
    const out = new Map<string, TicketSnapshot>();
    for (const key of keys) {
      const res = await this.call("GET", `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${JIRA_FIELDS}`, undefined, true);
      if (res.status === 404) continue;
      const i = (await res.json()) as JIssue;
      const open = i.fields.status.statusCategory.key !== "done";
      const watch: WatchRule[] = [];
      if (open && i.fields.assignee?.accountId === me.id) watch.push("assigned");
      else if (open && i.fields.assignee && i.fields.watches?.isWatching) watch.push("watched");
      out.set(key.toUpperCase(), this.snap(i, watch));
    }
    return out;
  }

  async target(key: string, want: "done" | "started"): Promise<Target> {
    const b = (await (await this.call("GET", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions?expand=transitions.fields`)).json()) as {
      transitions: { id: string; name: string; isAvailable?: boolean; to: { name: string; statusCategory: { key: string } }; fields?: Record<string, { required: boolean; name?: string; hasDefaultValue?: boolean }> }[];
    };
    const cat = want === "done" ? "done" : "indeterminate";
    const named = want === "done" ? this.source.doneState : this.source.startedState;
    let ts = b.transitions.filter((t) => t.isAvailable !== false && t.to.statusCategory.key === cat && !/cancel|duplicate|won.?t/i.test(t.to.name));
    if (named) ts = ts.filter((t) => t.to.name.toLowerCase() === named.toLowerCase() || t.name.toLowerCase() === named.toLowerCase());
    if (ts.length === 0) return { ok: false, reason: `no available transition of ${key} leads to a ${want === "done" ? "Done" : "In Progress"} status${named ? ` named "${named}"` : ""}` };
    if (ts.length > 1) return { ok: false, reason: `${ts.length} transitions of ${key} lead to a ${want === "done" ? "Done" : "In Progress"} status (${ts.map((t) => t.to.name).join(", ")}); name the one to use as ${want === "done" ? "done_state" : "started_state"} in the trackers note` };
    const t = ts[0]!;
    const required = Object.entries(t.fields ?? {}).filter(([, f]) => f.required && !f.hasDefaultValue).map(([k, f]) => f.name ?? k);
    if (required.length > 0) return { ok: false, reason: `the transition "${t.name}" of ${key} requires ${required.join(", ")}` };
    return { ok: true, id: t.id, name: t.to.name };
  }

  async setState(key: string, target: { id: string; name: string }): Promise<void> {
    await this.call("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { transition: { id: target.id } });
  }

  async users(name: string): Promise<Person[]> {
    const q = new URLSearchParams({ query: name.trim(), maxResults: "50" });
    if (this.source.project) q.set("project", this.source.project);
    const path = this.source.project ? `/rest/api/3/user/assignable/search?${q}` : `/rest/api/3/user/search?${q}`;
    const b = (await (await this.call("GET", path)).json()) as { accountId: string; displayName: string; active?: boolean; accountType?: string }[];
    const people = b.filter((u) => u.active !== false && (u.accountType ?? "atlassian") === "atlassian").map((u) => ({ id: u.accountId, name: personName(u.displayName) }));
    return matchPeople(people, name);
  }

  async components(): Promise<string[]> {
    if (!this.source.project) return [];
    const b = (await (await this.call("GET", `/rest/api/3/project/${encodeURIComponent(this.source.project)}/components`)).json()) as { name?: string }[];
    return b.map((c) => c.name ?? "").filter((n) => n !== "");
  }

  async create(t: NewTicket): Promise<{ key: string; url: string }> {
    if (!this.source.project) throw new TrackerError(this.source.id, "the trackers note names no Jira project for new tickets (project: KEY)", null, "tracker-config");
    const fields: Record<string, unknown> = { project: { key: this.source.project }, issuetype: { name: this.source.issueType ?? "Task" }, summary: t.title };
    if (t.description) fields.description = adf(t.description);
    if (t.assignee) fields.assignee = { id: t.assignee.id };
    if (t.due) fields.duedate = t.due;
    if (t.part?.kind === "epic") fields.parent = { key: t.part.id };
    if (t.components?.length) fields.components = t.components.map((name) => ({ name }));
    const b = (await (await this.call("POST", "/rest/api/3/issue", { fields })).json()) as { key: string };
    return { key: b.key, url: `${this.site}/browse/${b.key}` };
  }

  async update(key: string, c: TicketChange): Promise<void> {
    const fields: Record<string, unknown> = {};
    if (c.title !== undefined) fields.summary = c.title;
    if (c.description !== undefined) fields.description = adf(c.description);
    if (c.assignee !== undefined) fields.assignee = { id: c.assignee.id };
    if (c.due !== undefined) fields.duedate = c.due;
    await this.call("PUT", `/rest/api/3/issue/${encodeURIComponent(key)}`, { fields });
  }
}
