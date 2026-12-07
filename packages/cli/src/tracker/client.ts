// One interface over Linear, Jira and Notion (docs/plan.md "Trackers"): read the watched tickets, look tickets up
// by key, find the target state of a write, change a state, find users, create and update tickets.

import type { Person, TicketSnapshot, TrackerSource } from "@exoglia/core";
import { type SourceCredentials, unknownKind } from "./credentials.ts";
import type { Fetcher } from "./http.ts";
import { JiraClient } from "./jira.ts";
import { LinearClient } from "./linear.ts";
import { NotionClient } from "./notion.ts";

export type Target = { ok: true; id: string; name: string } | { ok: false; reason: string };

export type NewTicket = {
  title: string;
  description?: string;
  assignee?: Person;
  due?: string;
  /** Where the ticket goes: a Linear project id or a Jira epic key, from the project's tracker link. */
  part?: { kind: "project" | "epic"; id: string } | null;
  /** Jira components, by their exact names. */
  components?: string[];
};

export type TicketChange = { title?: string; description?: string; assignee?: Person; due?: string | null };

export interface TrackerClient {
  readonly source: TrackerSource;
  me(): Promise<Person>;
  /** Open tickets assigned to me, and open tickets I watch that are assigned to someone else. */
  watched(me: Person): Promise<TicketSnapshot[]>;
  /** Tickets by key, open or closed; a key the tracker does not return (deleted, no access) is absent. */
  byKeys(keys: readonly string[], me: Person): Promise<Map<string, TicketSnapshot>>;
  /** The one state (Linear) or transition (Jira) that moves a ticket into the done or started type. */
  target(key: string, want: "done" | "started"): Promise<Target>;
  setState(key: string, target: { id: string; name: string }): Promise<void>;
  users(name: string): Promise<Person[]>;
  /** Everyone a ticket can be given to, by name, when the tracker can list them cheaply (Notion). */
  names?(): Promise<string[]>;
  /** The components of the project new tickets go to (Jira). */
  components?(): Promise<string[]>;
  create(t: NewTicket): Promise<{ key: string; url: string }>;
  update(key: string, c: TicketChange): Promise<void>;
}

/** The base URL of a source, overridable per source for tests: EXO_TRACKER_URL_<SOURCE>. */
export function baseUrl(s: TrackerSource, env: NodeJS.ProcessEnv): string {
  const o = env[`EXO_TRACKER_URL_${s.id.toUpperCase().replace(/-/g, "_")}`];
  if (o) return o.replace(/\/+$/, "");
  switch (s.kind) {
    case "linear":
      return "https://api.linear.app/graphql";
    case "jira":
      return s.site!;
    case "notion":
      return "https://api.notion.com/v1";
    default:
      return unknownKind(s.kind);
  }
}

/** `tz`: the vault's zone, for the date of a Notion due date that carries a time. */
export function makeClient(s: TrackerSource, creds: SourceCredentials, opts: { env?: NodeJS.ProcessEnv; fetcher?: Fetcher; tz?: string } = {}): TrackerClient {
  const env = opts.env ?? process.env;
  const wrong = () => new Error(`credentials of the wrong kind for source ${s.id}`);
  switch (s.kind) {
    case "linear":
      if (creds.kind !== "linear") throw wrong();
      return new LinearClient(s, creds.apiKey, baseUrl(s, env), { env, fetcher: opts.fetcher });
    case "jira":
      if (creds.kind !== "jira") throw wrong();
      return new JiraClient(s, creds.email, creds.token, baseUrl(s, env), { env, fetcher: opts.fetcher });
    case "notion":
      if (creds.kind !== "notion") throw wrong();
      return new NotionClient(s, creds.token, baseUrl(s, env), { env, fetcher: opts.fetcher, tz: opts.tz ?? null });
    default:
      return unknownKind(s.kind);
  }
}

/** People whose name matches: the full name, the display name, or the first name, without regard to case. */
export function matchPeople<T extends { name: string; alt?: string | null }>(people: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase().normalize("NFC");
  const exact = people.filter((p) => p.name.toLowerCase().normalize("NFC") === q || (p.alt ?? "").toLowerCase() === q);
  if (exact.length > 0) return exact;
  return people.filter((p) => p.name.toLowerCase().split(/\s+/)[0] === q);
}

/** A Jira, Linear or Notion instant as the log's canonical form (`…Z`), or null. */
export function instant(s: unknown): string | null {
  if (typeof s !== "string" || s === "") return null;
  const t = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}
