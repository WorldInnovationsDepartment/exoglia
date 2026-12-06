// A fake Linear (GraphQL), Jira (REST v3) and Notion (REST, 2022-06-28) server for tracker tests.
// Shapes follow the real APIs as read on 2026-11-30 (Linear, Jira) and 2026-12-04 (Notion), with
// invented names and titles. Tests never reach a real tracker.

export type FakeUser = { id: string; name: string; displayName?: string };
export type FakeState = { id: string; name: string; type: string };

export type LinearIssue = {
  key: string;
  title: string;
  state: FakeState;
  assignee: FakeUser | null;
  creator?: FakeUser;
  due?: string | null;
  project?: { slugId: string; name: string } | null;
  subscribed: boolean;
  history?: { createdAt: string; toState: string }[];
  updatedAt?: string;
  description?: string;
};

export type JiraIssue = {
  key: string;
  title: string;
  status: { name: string; category: "new" | "indeterminate" | "done" };
  assignee: FakeUser | null;
  creator?: FakeUser;
  due?: string | null;
  epic?: { key: string; summary: string } | null;
  watching: boolean;
  resolution?: string | null;
  updated?: string;
};

export type JiraTransition = { id: string; name: string; to: { name: string; category: "new" | "indeterminate" | "done" }; required?: string[] };

export const LINEAR_STATES: FakeState[] = [
  { id: "s_backlog", name: "Backlog", type: "backlog" },
  { id: "s_todo", name: "Todo", type: "unstarted" },
  { id: "s_prog", name: "In Progress", type: "started" },
  { id: "s_review", name: "In Review", type: "started" },
  { id: "s_done", name: "Done", type: "completed" },
  { id: "s_cancel", name: "Canceled", type: "canceled" },
];

export class FakeLinear {
  me: FakeUser = { id: "u_me", name: "Dana Reyes" };
  users: FakeUser[] = [
    { id: "u_me", name: "Dana Reyes" },
    { id: "u_mira", name: "Mira Stone" },
    { id: "u_olek", name: "Andrew Nash", displayName: "olek" },
    { id: "u_rom1", name: "Tom Petrov" },
    { id: "u_rom2", name: "Tom Ivanenko" },
    // Linear keeps the address as the name of a user who never set one.
    { id: "u_kit", name: "kit.lam@acme.test", displayName: "kit.lam" },
  ];
  states: FakeState[] = [...LINEAR_STATES];
  issues: LinearIssue[] = [];
  /** "401", "500" or "hang" make every request fail that way. */
  fail: "401" | "500" | "hang" | null = null;
  calls: { op: string; variables: Record<string, unknown> }[] = [];
  next = 100;

  private json(i: LinearIssue): unknown {
    const at = i.updatedAt ?? "2026-11-20T10:00:00.000Z";
    return {
      id: `id_${i.key}`,
      identifier: i.key,
      url: `https://linear.app/acme/issue/${i.key}`,
      title: i.title,
      dueDate: i.due ?? null,
      createdAt: "2026-10-01T09:00:00.000Z",
      startedAt: null,
      completedAt: i.state.type === "completed" ? at : null,
      canceledAt: i.state.type === "canceled" ? at : null,
      updatedAt: at,
      state: i.state,
      assignee: i.assignee ? { id: i.assignee.id, name: i.assignee.name, displayName: i.assignee.displayName ?? i.assignee.name } : null,
      creator: i.creator ? { id: i.creator.id, name: i.creator.name, displayName: i.creator.displayName ?? i.creator.name } : { id: this.me.id, name: this.me.name, displayName: this.me.name },
      project: i.project ? { id: `p_${i.project.slugId}`, slugId: i.project.slugId, name: i.project.name } : null,
      team: { id: "t_atl", key: "ATL" },
      subscribers: { nodes: i.subscribed ? [{ id: this.me.id }] : [] },
      history: { nodes: (i.history ?? []).map((h) => ({ createdAt: h.createdAt, toState: { id: h.toState } })) },
    };
  }

  handle(query: string, v: Record<string, unknown>): unknown {
    const open = (i: LinearIssue) => i.state.type !== "completed" && i.state.type !== "canceled";
    if (/issueUpdate/.test(query)) {
      this.calls.push({ op: "issueUpdate", variables: v });
      const i = this.issues.find((x) => x.key === v.id);
      if (!i) return { errors: [{ message: "Entity not found: Issue" }] };
      if (typeof v.s === "string") i.state = this.states.find((s) => s.id === v.s)!;
      const inp = (v.i ?? {}) as Record<string, unknown>;
      if (typeof inp.title === "string") i.title = inp.title;
      if (typeof inp.assigneeId === "string") i.assignee = this.users.find((u) => u.id === inp.assigneeId) ?? null;
      if ("dueDate" in inp) i.due = (inp.dueDate as string) ?? null;
      if (typeof inp.description === "string") i.description = inp.description;
      return { data: { issueUpdate: { success: true } } };
    }
    if (/issueCreate/.test(query)) {
      this.calls.push({ op: "issueCreate", variables: v });
      const inp = v.i as Record<string, unknown>;
      const key = `ATL-${this.next++}`;
      this.issues.push({
        key,
        title: String(inp.title),
        state: this.states[1]!,
        assignee: this.users.find((u) => u.id === inp.assigneeId) ?? null,
        due: (inp.dueDate as string) ?? null,
        project: null,
        subscribed: true,
        description: inp.description as string | undefined,
      });
      return { data: { issueCreate: { success: true, issue: { identifier: key, url: `https://linear.app/acme/issue/${key}` } } } };
    }
    if (/\bviewer\b/.test(query)) return { data: { viewer: { id: this.me.id, name: this.me.name } } };
    if (/teams\(/.test(query)) return { data: { teams: { nodes: v.k === "ATL" ? [{ id: "t_atl" }] : v.k === "OPS" ? [{ id: "t_ops" }] : [] } } };
    if (/projects\(/.test(query)) return { data: { projects: { nodes: [{ id: `p_${v.s}` }] } } };
    if (/users\(/.test(query)) {
      const q = String(v.q).toLowerCase();
      return { data: { users: { nodes: this.users.filter((u) => u.name.toLowerCase().includes(q) || (u.displayName ?? "").includes(q)).map((u) => ({ ...u, displayName: u.displayName ?? u.name, active: true })) } } };
    }
    if (/issue\(id: \$id\) \{ team/.test(query)) {
      const i = this.issues.find((x) => x.key === v.id);
      return { data: { issue: i ? { team: { states: { nodes: this.states } } } : null } };
    }
    if (/issue\(id: \$id\)/.test(query)) {
      this.calls.push({ op: "issue", variables: v });
      const i = this.issues.find((x) => x.key === v.id);
      return i ? { data: { issue: this.json(i) } } : { data: null, errors: [{ message: "Entity not found: Issue" }] };
    }
    if (/issues\(filter/.test(query)) {
      this.calls.push({ op: "issues", variables: v });
      const f = v.f as Record<string, any>;
      let list = this.issues.filter(open);
      if (f.assignee?.isMe?.eq === true) list = list.filter((i) => i.assignee?.id === this.me.id);
      if (f.subscribers) list = list.filter((i) => i.subscribed && i.assignee !== null && i.assignee.id !== this.me.id);
      return { data: { issues: { nodes: list.map((i) => this.json(i)), pageInfo: { hasNextPage: false, endCursor: null } } } };
    }
    return { errors: [{ message: `fake: unknown query ${query.slice(0, 60)}` }] };
  }
}

export class FakeJira {
  me: FakeUser = { id: "j_me", name: "Dana Reyes" };
  users: FakeUser[] = [
    { id: "j_me", name: "Dana Reyes" },
    { id: "j_ivan", name: "Ivan Petrenko" },
    { id: "j_olena", name: "Olena Koval" },
  ];
  issues: JiraIssue[] = [];
  transitions: JiraTransition[] = [
    { id: "11", name: "Start", to: { name: "In Progress", category: "indeterminate" } },
    { id: "31", name: "Done", to: { name: "Done", category: "done" } },
  ];
  fail: "401" | "500" | "hang" | null = null;
  calls: { method: string; path: string; body?: unknown }[] = [];
  next = 200;
  /** Components of each project; projects listed in `componentRequired` refuse a new issue without one. */
  components: Record<string, string[]> = { GBX: ["AI & Automation", "Data", "Web"], OPS: ["Platform"] };
  componentRequired = new Set<string>();
  /** The components each created issue got, by key. */
  createdComponents = new Map<string, string[]>();

  private json(i: JiraIssue): unknown {
    const u = (x: FakeUser | null | undefined) => (x ? { accountId: x.id, displayName: x.name, emailAddress: `${x.id}@example.com` } : null);
    return {
      key: i.key,
      fields: {
        summary: i.title,
        status: { name: i.status.name, statusCategory: { key: i.status.category } },
        assignee: u(i.assignee),
        creator: u(i.creator ?? this.me),
        duedate: i.due ?? null,
        ...(i.epic ? { parent: { key: i.epic.key, fields: { summary: i.epic.summary, issuetype: { name: "Epic", hierarchyLevel: 1 } } } } : {}),
        created: "2026-10-01T12:00:00.000+0200",
        updated: i.updated ?? "2026-11-20T12:00:00.000+0200",
        resolutiondate: i.status.category === "done" ? "2026-11-29T12:00:00.000+0200" : null,
        resolution: i.resolution ? { name: i.resolution } : null,
        watches: { isWatching: i.watching },
        issuetype: { name: "Task" },
        project: { key: i.key.split("-")[0] },
      },
    };
  }

  async handle(method: string, url: URL, body: unknown): Promise<Response> {
    const p = url.pathname.replace(/^\/jira/, "");
    this.calls.push({ method, path: p + url.search, body });
    const open = (i: JiraIssue) => i.status.category !== "done";
    if (p === "/rest/api/3/myself") return Response.json({ accountId: this.me.id, displayName: this.me.name });
    if (p === "/rest/api/3/search/jql") {
      const jql = url.searchParams.get("jql") ?? "";
      let list = this.issues.filter(open);
      if (/^assignee = currentUser\(\)/.test(jql)) list = list.filter((i) => i.assignee?.id === this.me.id);
      else if (/^watcher = currentUser\(\)/.test(jql)) list = list.filter((i) => i.watching && i.assignee !== null && i.assignee.id !== this.me.id);
      else return Response.json({ errorMessages: ["fake: unknown JQL"] }, { status: 400 });
      return Response.json({ issues: list.map((i) => this.json(i)), isLast: true });
    }
    let m = /^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/.exec(p);
    if (m) {
      const i = this.issues.find((x) => x.key === decodeURIComponent(m![1]!));
      if (!i) return Response.json({ errorMessages: ["Issue does not exist"] }, { status: 404 });
      if (method === "GET")
        return Response.json({
          transitions: this.transitions.map((t) => ({
            id: t.id,
            name: t.name,
            isAvailable: true,
            to: { name: t.to.name, statusCategory: { key: t.to.category } },
            fields: Object.fromEntries((t.required ?? []).map((f) => [f, { required: true, name: f, hasDefaultValue: false }])),
          })),
        });
      const t = this.transitions.find((x) => x.id === (body as { transition: { id: string } }).transition.id)!;
      i.status = { name: t.to.name, category: t.to.category };
      return new Response(null, { status: 204 });
    }
    m = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(p);
    if (m) {
      const i = this.issues.find((x) => x.key === decodeURIComponent(m![1]!));
      if (!i) return Response.json({ errorMessages: ["Issue does not exist or you do not have permission to see it."] }, { status: 404 });
      if (method === "GET") return Response.json(this.json(i));
      const f = (body as { fields: Record<string, any> }).fields;
      if (f.summary) i.title = f.summary;
      if (f.assignee) i.assignee = this.users.find((u) => u.id === f.assignee.id) ?? null;
      if ("duedate" in f) i.due = f.duedate;
      return new Response(null, { status: 204 });
    }
    m = /^\/rest\/api\/3\/project\/([^/]+)\/components$/.exec(p);
    if (m && method === "GET") {
      const k = decodeURIComponent(m[1]!);
      if (!(k in this.components)) return Response.json({ errorMessages: [`No project could be found with key '${k}'.`] }, { status: 404 });
      return Response.json(this.components[k]!.map((name, i) => ({ id: String(10000 + i), name })));
    }
    if (p === "/rest/api/3/issue" && method === "POST") {
      const f = (body as { fields: Record<string, any> }).fields;
      const comps: string[] = (f.components ?? []).map((c: { name: string }) => c.name);
      if (this.componentRequired.has(f.project.key) && comps.length === 0) return Response.json({ errorMessages: [], errors: { components: "Field Components is required." } }, { status: 400 });
      const unknown = comps.find((c) => !(this.components[f.project.key] ?? []).includes(c));
      if (unknown !== undefined) return Response.json({ errorMessages: [], errors: { components: `Component name '${unknown}' is not valid` } }, { status: 400 });
      const key = `${f.project.key}-${this.next++}`;
      this.createdComponents.set(key, comps);
      this.issues.push({ key, title: f.summary, status: { name: "To Do", category: "new" }, assignee: this.users.find((u) => u.id === f.assignee?.id) ?? null, due: f.duedate ?? null, epic: f.parent ? { key: f.parent.key, summary: "" } : null, watching: true });
      return Response.json({ id: "1", key, self: `x/${key}` }, { status: 201 });
    }
    if (p === "/rest/api/3/user/assignable/search" || p === "/rest/api/3/user/search") {
      const q = (url.searchParams.get("query") ?? "").toLowerCase();
      return Response.json(this.users.filter((u) => u.name.toLowerCase().includes(q)).map((u) => ({ accountId: u.id, displayName: u.name, active: true, accountType: "atlassian" })));
    }
    return Response.json({ errorMessages: [`fake: no route ${method} ${p}`] }, { status: 404 });
  }
}

export type NotionTodo = {
  n: number;
  title: string;
  status: string;
  assignees: FakeUser[];
  due?: string | null;
  creator?: FakeUser;
  edited?: string;
  /** In Notion's trash: gone from every query, as a deleted page is. */
  deleted?: boolean;
};

export type NotionOption = { id: string; name: string; group: "To-do" | "In progress" | "Complete" };

/** The fake's database id; the other ids stand for databases the integration also sees but the tool never reads. */
export const NOTION_DB = "0123456789abcdef0123456789abcdef";
export const NOTION_OTHER_DBS = ["fedcba9876543210fedcba9876543210", "00112233445566778899aabbccddeeff"];

export class FakeNotion {
  me: FakeUser = { id: "n_me", name: "Dana Reyes" };
  users: FakeUser[] = [
    { id: "n_me", name: "Dana Reyes" },
    { id: "n_sam", name: "Sam Rivera" },
    { id: "n_ivy", name: "Ivy Chen" },
  ];
  /** Property names as the database has them; a test renames one to break the source's mapping. */
  props = { title: "Task name", status: "Status", assignees: "Assign", due: "Due", key: "ID" };
  /** The ID property's prefix; null as before Alex set one, and `hasId: false` removes the property. */
  prefix: string | null = "FAM";
  hasId = true;
  options: NotionOption[] = [
    { id: "o_ns", name: "Not started", group: "To-do" },
    { id: "o_ip", name: "In progress", group: "In progress" },
    { id: "o_done", name: "Done", group: "Complete" },
  ];
  /** The fixture's to-dos of home, as its log last saw them: a pull changes nothing until a test does. */
  todos: NotionTodo[] = [
    { n: 3, title: "Renew the car insurance", status: "In progress", assignees: [this.users[1]!], edited: "2026-10-20T10:00:00.000Z" },
    { n: 5, title: "Order the birthday cake", status: "Not started", assignees: [this.users[1]!], due: "2026-11-24", edited: "2026-10-20T10:00:00.000Z" },
    { n: 8, title: "Fix the garden gate", status: "Not started", assignees: [], edited: "2026-10-20T10:00:00.000Z" },
  ];
  /** 403 restricted_resource on /users, as for an integration without user information. */
  usersForbidden = false;
  /** "401" makes every request fail that way. */
  fail: "401" | null = null;
  /** How many of the next requests are answered 429, and the Retry-After they carry. */
  limited = 0;
  retryAfter = "1";
  /** Results per page of a query, to make the client follow the cursor. */
  pageSize = 100;
  calls: { method: string; path: string; body?: any; at: number }[] = [];
  /** The Authorization and Notion-Version headers of the last request. */
  auth: string | null = null;
  version: string | null = null;
  next = 100;

  private statusId = "st01";

  private schema(): unknown {
    const p = this.props;
    const groups = (["To-do", "In progress", "Complete"] as const).map((g, i) => ({ id: `g${i}`, name: g, color: "gray", option_ids: this.options.filter((o) => o.group === g).map((o) => o.id) }));
    return {
      object: "database",
      id: NOTION_DB,
      title: [{ plain_text: "To-dos" }],
      properties: {
        [p.title]: { id: "title", name: p.title, type: "title", title: {} },
        [p.status]: { id: this.statusId, name: p.status, type: "status", status: { options: this.options.map((o) => ({ id: o.id, name: o.name, color: "gray" })), groups } },
        [p.assignees]: { id: "pp01", name: p.assignees, type: "people", people: {} },
        [p.due]: { id: "dt01", name: p.due, type: "date", date: {} },
        ...(this.hasId ? { [p.key]: { id: "id01", name: p.key, type: "unique_id", unique_id: { prefix: this.prefix } } } : {}),
        Notes: { id: "nt01", name: "Notes", type: "rich_text", rich_text: {} },
      },
    };
  }

  private user(u: FakeUser): unknown {
    return { object: "user", id: u.id, name: u.name, avatar_url: null, type: "person", person: { email: `${u.id}@example.com` } };
  }

  page(t: NotionTodo, only: string[] | null = null): unknown {
    const p = this.props;
    const o = this.options.find((x) => x.name === t.status) ?? null;
    const all: Record<string, unknown> = {
      [p.title]: { id: "title", type: "title", title: [{ type: "text", text: { content: t.title }, plain_text: t.title }] },
      [p.status]: { id: this.statusId, type: "status", status: o ? { id: o.id, name: o.name, color: "gray" } : null },
      [p.assignees]: { id: "pp01", type: "people", people: t.assignees.map((u) => this.user(u)) },
      [p.due]: { id: "dt01", type: "date", date: t.due ? { start: t.due, end: null, time_zone: null } : null },
      ...(this.hasId ? { [p.key]: { id: "id01", type: "unique_id", unique_id: { prefix: this.prefix, number: t.n } } } : {}),
      Notes: { id: "nt01", type: "rich_text", rich_text: [{ plain_text: "the page's own notes, never read" }] },
    };
    const properties = only === null ? all : Object.fromEntries(Object.entries(all).filter(([, v]) => only.includes((v as { id: string }).id)));
    return {
      object: "page",
      id: `page-${t.n}`,
      url: `https://www.notion.so/Task-${t.n}`,
      created_time: "2026-10-01T09:00:00.000Z",
      last_edited_time: t.edited ?? "2026-11-20T10:00:00.000Z",
      created_by: { object: "user", id: (t.creator ?? this.me).id },
      archived: false,
      in_trash: false,
      parent: { type: "database_id", database_id: NOTION_DB },
      properties,
    };
  }

  private matches(t: NotionTodo, f: any): boolean {
    if (f === undefined || f === null) return true;
    if (Array.isArray(f.and)) return f.and.every((x: any) => this.matches(t, x));
    if (Array.isArray(f.or)) return f.or.some((x: any) => this.matches(t, x));
    if (f.status) {
      if (f.property !== this.props.status) throw new Error(`fake: filter on ${f.property}`);
      if ("does_not_equal" in f.status) return t.status !== f.status.does_not_equal;
      if ("equals" in f.status) return t.status === f.status.equals;
    }
    if (f.unique_id) {
      if (f.property !== this.props.key) throw new Error(`fake: filter on ${f.property}`);
      return t.n === f.unique_id.equals;
    }
    throw new Error(`fake: unknown filter ${JSON.stringify(f)}`);
  }

  private error(status: number, code: string, message: string): Response {
    return Response.json({ object: "error", status, code, message }, { status });
  }

  private set(t: NotionTodo, props: Record<string, any>): void {
    const p = this.props;
    for (const [name, v] of Object.entries(props)) {
      if (name === p.title) t.title = v.title.map((x: any) => x.text.content).join("");
      else if (name === p.status) t.status = (this.options.find((o) => o.id === v.status.id || o.name === v.status.name) ?? { name: t.status }).name;
      else if (name === p.assignees) t.assignees = v.people.map((x: any) => this.users.find((u) => u.id === x.id)!).filter(Boolean);
      else if (name === p.due) t.due = v.date === null ? null : v.date.start;
      else throw new Error(`fake: no property ${name}`);
    }
    t.edited = "2026-12-04T12:00:00.000Z";
  }

  async handle(method: string, url: URL, body: any): Promise<Response> {
    const path = url.pathname.replace(/^\/notion/, "");
    this.calls.push({ method, path: path + url.search, body, at: Date.now() });
    if (this.limited > 0) {
      this.limited--;
      return new Response(JSON.stringify({ object: "error", status: 429, code: "rate_limited", message: "You have been rate limited." }), { status: 429, headers: { "Retry-After": this.retryAfter } });
    }
    if (this.fail === "401") return this.error(401, "unauthorized", "API token is invalid.");
    const open = this.todos.filter((t) => !t.deleted);
    if (path === "/users" && method === "GET") {
      if (this.usersForbidden) return this.error(403, "restricted_resource", "Insufficient permissions for this endpoint.");
      return Response.json({ object: "list", results: [...this.users.map((u) => this.user(u)), { object: "user", id: "n_bot", name: "Exo", type: "bot", bot: {} }], has_more: false, next_cursor: null });
    }
    let m = /^\/databases\/([0-9a-f]+)$/.exec(path);
    if (m && method === "GET") return m[1] === NOTION_DB ? Response.json(this.schema()) : this.error(404, "object_not_found", `Could not find database with ID: ${m[1]}.`);
    m = /^\/databases\/([0-9a-f]+)\/query$/.exec(path);
    if (m && method === "POST") {
      if (m[1] !== NOTION_DB) return this.error(404, "object_not_found", `Could not find database with ID: ${m[1]}.`);
      const only = url.searchParams.getAll("filter_properties");
      let list: NotionTodo[];
      try {
        list = open.filter((t) => this.matches(t, body?.filter));
      } catch (e) {
        return this.error(400, "validation_error", (e as Error).message);
      }
      list.sort((a, b) => a.n - b.n);
      const start = Number(body?.start_cursor ?? 0);
      const size = Math.min(body?.page_size ?? 100, this.pageSize);
      const slice = list.slice(start, start + size);
      const more = start + size < list.length;
      return Response.json({ object: "list", results: slice.map((t) => this.page(t, only.length > 0 ? only : null)), has_more: more, next_cursor: more ? String(start + size) : null });
    }
    if (path === "/pages" && method === "POST") {
      if (body?.parent?.database_id !== NOTION_DB) return this.error(404, "object_not_found", "Could not find database.");
      const t: NotionTodo = { n: this.next++, title: "", status: this.options.find((o) => o.group === "To-do")!.name, assignees: [], due: null };
      this.set(t, body.properties);
      this.todos.push(t);
      return Response.json(this.page(t));
    }
    m = /^\/pages\/page-(\d+)$/.exec(path);
    if (m) {
      const t = open.find((x) => x.n === Number(m![1]));
      if (!t) return this.error(404, "object_not_found", "Could not find page.");
      if (method === "GET") return Response.json(this.page(t));
      if (method === "PATCH") {
        this.set(t, body.properties ?? {});
        return Response.json(this.page(t));
      }
    }
    return this.error(400, "invalid_request_url", `fake: no route ${method} ${path}`);
  }
}

export type Fake = { linear: FakeLinear; jira: FakeJira; notion: FakeNotion; url: string; env: Record<string, string>; stop: () => void };

/** Starts the three fakes on one port. `env` points the fixture's sources acme, globex and home at them. */
export function startFakeTrackers(): Fake {
  const linear = new FakeLinear();
  const jira = new FakeJira();
  const notion = new FakeNotion();
  const failWith = async (f: "401" | "500" | "hang"): Promise<Response> => {
    if (f === "hang") await new Promise((r) => setTimeout(r, 5000));
    return f === "401" ? new Response("unauthorised", { status: 401 }) : Response.json({ errorMessages: ["boom"] }, { status: 500 });
  };
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body = req.method === "GET" ? undefined : await req.json().catch(() => undefined);
      if (url.pathname.startsWith("/notion")) {
        notion.auth = req.headers.get("authorization");
        notion.version = req.headers.get("notion-version");
        return notion.handle(req.method, url, body);
      }
      if (url.pathname.startsWith("/linear")) {
        if (linear.fail) return failWith(linear.fail);
        const b = body as { query: string; variables?: Record<string, unknown> };
        return Response.json(linear.handle(b.query, b.variables ?? {}));
      }
      if (jira.fail) return failWith(jira.fail);
      return jira.handle(req.method, url, body);
    },
  });
  const url = `http://127.0.0.1:${server.port}`;
  return {
    linear,
    jira,
    notion,
    url,
    env: {
      EXO_TRACKER_URL_ACME: `${url}/linear`,
      EXO_TRACKER_URL_GLOBEX: `${url}/jira`,
      EXO_TRACKER_URL_HOME: `${url}/notion`,
      HOME_NOTION_TOKEN: "ntn_test_secret_0003",
      EXO_NOTION_SPACING_MS: "0",
      EXO_CREDENTIALS: "/nonexistent/exo-credentials",
      ACME_LINEAR_API_KEY: "lin_api_test_secret_0001",
      GLOBEX_JIRA_API_KEY: "jira_test_secret_0002",
      GLOBEX_JIRA_EMAIL: "dana@example.com",
      EXO_TRACKER_TIMEOUT_MS: "1500",
    },
    stop: () => server.stop(true),
  };
}
