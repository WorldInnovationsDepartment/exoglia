// The Linear client: GraphQL over fetch. Issues are filtered on the server: assigned to the viewer,
// or with the viewer among their subscribers and assigned to someone else, open only.

import { linearStateType, personName, safeTitle, type Person, type TicketSnapshot, type TrackerSource, type WatchRule } from "@exoglia/core";
import type { NewTicket, Target, TicketChange, TrackerClient } from "./client.ts";
import { instant, matchPeople } from "./client.ts";
import { type Fetcher, request, TrackerError } from "./http.ts";

const ISSUE_FIELDS = `
  id identifier url title dueDate createdAt startedAt completedAt canceledAt updatedAt
  state { id name type }
  assignee { id name displayName }
  creator { id name displayName }
  project { id slugId name }
  team { id key }
  subscribers(filter: { isMe: { eq: true } }) { nodes { id } }
  history(first: 30) { nodes { createdAt toState { id } } }
`;

type LIssue = {
  id: string;
  identifier: string;
  url: string;
  title: string;
  dueDate: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  updatedAt: string;
  state: { id: string; name: string; type: string };
  assignee: { id: string; name: string; displayName?: string } | null;
  creator: { id: string; name: string; displayName?: string } | null;
  project: { id: string; slugId: string; name: string } | null;
  team: { id: string; key: string };
  subscribers: { nodes: { id: string }[] };
  history: { nodes: { createdAt: string; toState: { id: string } | null }[] };
};

const OPEN = { type: { nin: ["completed", "canceled"] } };

export class LinearClient implements TrackerClient {
  constructor(
    readonly source: TrackerSource,
    private readonly apiKey: string,
    private readonly url: string,
    private readonly opts: { env?: NodeJS.ProcessEnv; fetcher?: Fetcher } = {},
  ) {}

  private async gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await request(
      this.source.id,
      this.url,
      { method: "POST", headers: { "Content-Type": "application/json", Authorization: this.apiKey }, body: JSON.stringify({ query, variables }) },
      this.opts,
    );
    const body = (await res.json()) as { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };
    if (body.errors && body.errors.length > 0) {
      const auth = body.errors.some((e) => /auth/i.test(e.extensions?.code ?? "") || /authenticat/i.test(e.message));
      throw new TrackerError(this.source.id, auth ? "the tracker rejected the credential" : `GraphQL error: ${body.errors.map((e) => e.message).join("; ").slice(0, 300)}`, null, auth ? "tracker-rejected" : "tracker-failed");
    }
    if (body.data === undefined) throw new TrackerError(this.source.id, "GraphQL answer without data", null);
    return body.data;
  }

  async me(): Promise<Person> {
    const d = await this.gql<{ viewer: { id: string; name: string; displayName?: string } }>("{ viewer { id name displayName } }");
    return { id: d.viewer.id, name: personName(d.viewer.name, d.viewer.displayName) };
  }

  private async search(filter: Record<string, unknown>): Promise<LIssue[]> {
    const out: LIssue[] = [];
    let after: string | null = null;
    for (let page = 0; page < 100; page++) {
      const d: { issues: { nodes: LIssue[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await this.gql(
        `query($f: IssueFilter, $a: String) { issues(filter: $f, first: 50, after: $a) { nodes { ${ISSUE_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
        { f: filter, a: after },
      );
      out.push(...d.issues.nodes);
      if (!d.issues.pageInfo.hasNextPage) break;
      after = d.issues.pageInfo.endCursor;
    }
    return out;
  }

  private snap(i: LIssue, _me: Person, watch: WatchRule[]): TicketSnapshot {
    const since = i.history.nodes.filter((h) => h.toState?.id === i.state.id).map((h) => h.createdAt).sort().pop() ?? null;
    return {
      source: this.source.id,
      key: i.identifier,
      url: i.url,
      title: safeTitle(i.title),
      state: i.state.name,
      state_type: linearStateType(i.state.type, i.state.name),
      state_since: instant(since),
      assignee: i.assignee ? { id: i.assignee.id, name: personName(i.assignee.name, i.assignee.displayName) } : null,
      author: i.creator ? { id: i.creator.id, name: personName(i.creator.name, i.creator.displayName) } : null,
      watched: i.subscribers.nodes.length > 0,
      due: i.dueDate,
      part: i.project ? { kind: "project", id: i.project.slugId.toLowerCase(), name: i.project.name } : null,
      created_at: instant(i.createdAt),
      started_at: instant(i.startedAt),
      closed_at: instant(i.completedAt ?? i.canceledAt),
      updated_at: instant(i.updatedAt),
      watch: [...watch],
    };
  }

  async watched(me: Person): Promise<TicketSnapshot[]> {
    const mine = await this.search({ assignee: { isMe: { eq: true } }, state: OPEN });
    const theirs = await this.search({ subscribers: { some: { isMe: { eq: true } } }, assignee: { null: false, isMe: { eq: false } }, state: OPEN });
    return [...mine.map((i) => this.snap(i, me, ["assigned"])), ...theirs.map((i) => this.snap(i, me, ["watched"]))];
  }

  async byKeys(keys: readonly string[], me: Person): Promise<Map<string, TicketSnapshot>> {
    const out = new Map<string, TicketSnapshot>();
    for (const key of keys) {
      let d: { issue: LIssue | null };
      try {
        d = await this.gql<{ issue: LIssue | null }>(`query($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`, { id: key });
      } catch (e) {
        if (e instanceof TrackerError && /not found|entity not found|could not find/i.test(e.message)) continue;
        throw e;
      }
      if (d.issue === null) continue;
      const i = d.issue;
      const watch: WatchRule[] = [];
      const open = i.state.type !== "completed" && i.state.type !== "canceled";
      if (open && i.assignee?.id === me.id) watch.push("assigned");
      else if (open && i.assignee !== null && i.subscribers.nodes.length > 0) watch.push("watched");
      out.set(key.toUpperCase(), this.snap(i, me, watch));
    }
    return out;
  }

  async target(key: string, want: "done" | "started"): Promise<Target> {
    const d = await this.gql<{ issue: { team: { states: { nodes: { id: string; name: string; type: string }[] } } } | null }>(
      `query($id: String!) { issue(id: $id) { team { states { nodes { id name type } } } } }`,
      { id: key },
    );
    if (d.issue === null) return { ok: false, reason: `${key} was not found` };
    const type = want === "done" ? "completed" : "started";
    const named = want === "done" ? this.source.doneState : this.source.startedState;
    const states = d.issue.team.states.nodes.filter((s) => s.type === type && !/duplicate/i.test(s.name));
    const pick = named ? states.filter((s) => s.name.toLowerCase() === named.toLowerCase()) : states;
    if (pick.length === 1) return { ok: true, id: pick[0]!.id, name: pick[0]!.name };
    if (pick.length === 0) return { ok: false, reason: named ? `the team has no ${type} state named "${named}"` : `the team has no ${type} state` };
    return { ok: false, reason: `the team has ${pick.length} ${type} states (${pick.map((s) => s.name).join(", ")}); name the one to use as ${want === "done" ? "done_state" : "started_state"} in the trackers note` };
  }

  async setState(key: string, target: { id: string; name: string }): Promise<void> {
    const d = await this.gql<{ issueUpdate: { success: boolean } }>(`mutation($id: String!, $s: String!) { issueUpdate(id: $id, input: { stateId: $s }) { success } }`, { id: key, s: target.id });
    if (!d.issueUpdate.success) throw new TrackerError(this.source.id, `the state of ${key} was not changed`, null);
  }

  async users(name: string): Promise<Person[]> {
    const d = await this.gql<{ users: { nodes: { id: string; name: string; displayName: string; active: boolean }[] } }>(
      `query($q: String!) { users(filter: { or: [{ name: { containsIgnoreCase: $q } }, { displayName: { containsIgnoreCase: $q } }] }, first: 50) { nodes { id name displayName active } } }`,
      { q: name.trim() },
    );
    const people = d.users.nodes.filter((u) => u.active).map((u) => ({ id: u.id, name: personName(u.name, u.displayName), alt: u.displayName }));
    return matchPeople(people, name).map((p) => ({ id: p.id, name: p.name }));
  }

  private async teamId(): Promise<string> {
    if (!this.source.team) throw new TrackerError(this.source.id, "the trackers note names no team for new tickets (team: KEY)", null, "tracker-config");
    const d = await this.gql<{ teams: { nodes: { id: string }[] } }>(`query($k: String!) { teams(filter: { key: { eq: $k } }) { nodes { id } } }`, { k: this.source.team });
    if (d.teams.nodes.length !== 1) throw new TrackerError(this.source.id, `no team with the key ${this.source.team}`, null, "tracker-config");
    return d.teams.nodes[0]!.id;
  }

  async create(t: NewTicket): Promise<{ key: string; url: string }> {
    const input: Record<string, unknown> = { teamId: await this.teamId(), title: t.title };
    if (t.description) input.description = t.description;
    if (t.assignee) input.assigneeId = t.assignee.id;
    if (t.due) input.dueDate = t.due;
    if (t.part?.kind === "project") {
      const p = await this.gql<{ projects: { nodes: { id: string }[] } }>(`query($s: String!) { projects(filter: { slugId: { eq: $s } }) { nodes { id } } }`, { s: t.part.id });
      if (p.projects.nodes.length === 1) input.projectId = p.projects.nodes[0]!.id;
    }
    const d = await this.gql<{ issueCreate: { success: boolean; issue: { identifier: string; url: string } | null } }>(
      `mutation($i: IssueCreateInput!) { issueCreate(input: $i) { success issue { identifier url } } }`,
      { i: input },
    );
    if (!d.issueCreate.success || d.issueCreate.issue === null) throw new TrackerError(this.source.id, "the ticket was not created", null);
    return { key: d.issueCreate.issue.identifier, url: d.issueCreate.issue.url };
  }

  async update(key: string, c: TicketChange): Promise<void> {
    const input: Record<string, unknown> = {};
    if (c.title !== undefined) input.title = c.title;
    if (c.description !== undefined) input.description = c.description;
    if (c.assignee !== undefined) input.assigneeId = c.assignee.id;
    if (c.due !== undefined) input.dueDate = c.due;
    const d = await this.gql<{ issueUpdate: { success: boolean } }>(`mutation($id: String!, $i: IssueUpdateInput!) { issueUpdate(id: $id, input: $i) { success } }`, { id: key, i: input });
    if (!d.issueUpdate.success) throw new TrackerError(this.source.id, `${key} was not updated`, null);
  }
}
