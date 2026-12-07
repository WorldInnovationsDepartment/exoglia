// Plan records read from note front matter (docs/plan.md "Plan notes"). A note takes part in the plan when
// its front matter carries `plan` with one of five values: root (the vision), year, project,
// trackers, none.
// This module checks each note's own properties; links between notes are resolved in build.ts.
// Never throws on user-edited content.

import { parseFrontMatter } from "../frontmatter.ts";
import { isPlainObject } from "../records.ts";
import { isDate } from "../time.ts";
import type { Problem } from "../types.ts";
import { normName } from "./lines.ts";
import { noteName } from "./weeks.ts";

export const PLAN_KINDS = ["root", "year", "project", "trackers", "none"] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

/** A goal is open until its line or heading says otherwise. */
export const GOAL_STATUSES = ["open", "achieved", "dropped"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const PROJECT_STATUSES = ["focus", "active", "maintain", "someday", "done", "dropped"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const TRACKER_KINDS = ["linear", "jira", "notion"] as const;
export type TrackerKind = (typeof TRACKER_KINDS)[number];

export const DEFAULT_TASKS_HEADING = "Active Projects";
export const DEFAULT_STALLED_DAYS = 14;
export const SOURCE_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** A person named on a project or task: the name to show and, for a wikilink, its target. */
export type Owner = { name: string; link: string | null };

type Base = {
  path: string;
  /** `title` property, or the file name without `.md`. */
  title: string;
  /** 1-based line of each top-level property. */
  lines: Record<string, number>;
  /** Problems with this note's own properties. */
  problems: Problem[];
};

export type RootRecord = Base & {
  kind: "root";
  circles: string[];
  values: string[];
  /** Heading of the task section of weekly notes. */
  tasksHeading: string;
};

export type YearRecord = Base & {
  kind: "year";
  /** The calendar year, or null when the property is missing or invalid. */
  year: number | null;
};

export type ProjectRecord = Base & {
  kind: "project";
  aliases: string[];
  status: ProjectStatus | null;
  /** As written; may be absent when the year goal gives the circle. */
  circle: string | null;
  /** Reference to the year goal the project serves, as written. */
  serves: string | null;
  /** Path of the project's inbox as written, or null for the default `INBOX.md` beside the note. */
  inbox: string | null;
  owner: Owner | null;
  due: string | null;
  outcome: string | null;
  /** Links to the project's parts of a tracker. */
  tracker: string[];
  reviewed: string | null;
};

/** A Notion source: the database it reads and the properties that hold each to-do's parts. */
export type NotionSettings = {
  /** The database id: 32 lower-case hexadecimal digits, without dashes. */
  database: string;
  /** the user's name in the workspace: their to-dos are those whose assignees include this person. */
  me: string;
  /** Property names. The title property is found by its type, since a database has exactly one. */
  properties: { status: string; assignees: string; due: string | null; key: string };
};

export type TrackerSource = {
  id: string;
  kind: TrackerKind;
  /** Jira site address without a trailing slash (`https://example.atlassian.net`); null for Linear. */
  site: string | null;
  /** Linear workspace slug as in `https://linear.app/<workspace>/…`; null when not given. */
  workspace: string | null;
  /** Defaults for new tickets: the Linear team key, or the Jira project key and issue type. */
  team: string | null;
  project: string | null;
  issueType: string | null;
  /** State names to use for writes when a team or workflow has several of one type. */
  doneState: string | null;
  startedState: string | null;
  /** The circle the source's own task lines serve (`[circle:: …]`), or null. */
  circle: string | null;
  /** Database and properties of a `notion` source; null for the other kinds. */
  notion: NotionSettings | null;
  /**
   * Days without a change of state after which a started ticket of this source is stalled: a number,
   * `null` for the note's `stalled_days`, or `"none"` when its tickets are never stalled.
   */
  stalledDays: number | "none" | null;
  /** Whether the source's delegated tickets are listed in the delegated blocks of the weekly note. */
  weeklyBlock: boolean;
};

/**
 * Where new tickets for one person go by default: the source, and the Linear team or the Jira
 * project and issue type there. A ticket elsewhere is made only when the user names the place.
 */
export type TrackerPerson = {
  name: string;
  source: string;
  team: string | null;
  project: string | null;
  issueType: string | null;
  /** The person's user id in the source, pinned when several users share the name; never an address. */
  account: string | null;
  /** Jira components their new tickets get, by name (some projects refuse a ticket without one); empty when none. */
  components: string[];
};

export type TrackersRecord = Base & {
  kind: "trackers";
  sources: TrackerSource[];
  people: TrackerPerson[];
  /** Days without a change of state after which a started ticket is stalled. */
  stalledDays: number;
};

export type NoneRecord = { kind: "none"; path: string };

/** A note whose `plan` property is present but cannot be used (bad value, unreadable front matter). */
export type InvalidRecord = { kind: "invalid"; path: string; problems: Problem[] };

export type PlanRecord = RootRecord | YearRecord | ProjectRecord | TrackersRecord | NoneRecord | InvalidRecord;

const PLAN_LINE_RE = /^plan[ \t]*:/m;

/**
 * Cheap test a host can run before reading a note in full: true when the text starts with front
 * matter that has a top-level `plan:` line. A false positive is harmless (`parsePlanNote` decides).
 */
export function mayBePlanNote(text: string): boolean {
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!/^---[ \t]*\r?\n/.test(t)) return false;
  const close = /\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(t.slice(3));
  const fm = close ? t.slice(0, 3 + close.index) : t;
  return PLAN_LINE_RE.test(fm);
}

function describe(v: unknown): string {
  if (v === undefined) return "nothing";
  if (v === null) return "null";
  if (Array.isArray(v)) return "a list";
  if (typeof v === "object") return "a mapping";
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

export function planProblem(
  severity: Problem["severity"],
  code: string,
  file: string | undefined,
  line: number | undefined,
  msg: string,
  field?: string,
): Problem {
  const loc = file === undefined ? "" : line === undefined ? `${file}: ` : `${file}:${line}: `;
  const p: Problem = { severity, code, message: `${loc}${msg}` };
  if (file !== undefined) p.file = file;
  if (line !== undefined) p.line = line;
  if (field !== undefined) p.field = field;
  return p;
}

/**
 * A reference property as text. YAML reads an unquoted `[[Note]]` as a list holding a list; that is
 * turned back into `[[Note]]`.
 */
export function refText(v: unknown): string | null {
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (Array.isArray(v) && v.length === 1 && Array.isArray(v[0]) && v[0].length === 1 && typeof v[0][0] === "string")
    return `[[${v[0][0]}]]`;
  return null;
}

const WIKILINK_RE = /^\[\[([^\]|#]*)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]$/;

export type Wikilink = {
  /** Note named by the link; "" for a link into the same note (`[[#Heading]]`). */
  target: string;
  /** Heading named after `#`, or null. */
  heading: string | null;
  alias: string | null;
};

/**
 * `[[target#heading|alias]]` → its parts; null when `s` is not exactly one wikilink. A link without
 * a target is accepted only when it names a heading (`[[#P1 Ship]]`).
 */
export function parseWikilink(s: string): Wikilink | null {
  const m = WIKILINK_RE.exec(s.trim());
  if (!m) return null;
  const target = m[1]!.trim();
  const heading = m[2]?.trim() || null;
  if (target === "" && heading === null) return null;
  return { target, heading, alias: m[3]?.trim() || null };
}

/** Every wikilink inside a line of text, in order. */
export function findWikilinks(s: string): Wikilink[] {
  const out: Wikilink[] = [];
  for (const m of s.matchAll(/\[\[[^\]]*\]\]/g)) {
    const w = parseWikilink(m[0]);
    if (w !== null) out.push(w);
  }
  return out;
}

/** An owner property or field: `[[Olena Koval]]`, `[[People/Olena Koval|Olena]]` or plain `Tom`. */
export function parseOwner(s: string | null): Owner | null {
  if (s === null || s.trim() === "") return null;
  const w = parseWikilink(s);
  if (w && w.target !== "") return { name: w.alias ?? noteName(w.target), link: w.target };
  return { name: s.trim(), link: null };
}

class Reader {
  readonly problems: Problem[] = [];
  constructor(
    readonly path: string,
    readonly data: Record<string, unknown>,
    readonly lines: Record<string, number>,
  ) {}

  has(k: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.data, k) && this.data[k] !== undefined && this.data[k] !== null;
  }

  get(k: string): unknown {
    return this.has(k) ? this.data[k] : undefined;
  }

  bad(code: string, key: string, msg: string, severity: Problem["severity"] = "error"): void {
    this.problems.push(planProblem(severity, code, this.path, this.lines[key], `property ${key}: ${msg}`, key));
  }

  text(k: string): string | null {
    const v = this.get(k);
    if (v === undefined) return null;
    if (typeof v === "string") return v.trim() === "" ? null : v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    this.bad("bad-type", k, `expected text, got ${describe(v)}`);
    return null;
  }

  ref(k: string): string | null {
    const v = this.get(k);
    if (v === undefined) return null;
    const r = refText(v);
    if (r === null) this.bad("bad-type", k, `expected a link or a name, got ${describe(v)}`);
    return r;
  }

  list(k: string): string[] {
    const v = this.get(k);
    if (v === undefined) return [];
    const items = Array.isArray(v) ? v : [v];
    const out: string[] = [];
    for (const item of items) {
      const r = refText(item);
      if (r !== null) out.push(r);
      else if (item !== null && item !== "") {
        this.bad("bad-type", k, `expected a list of text, found ${describe(item)}`);
        return [];
      }
    }
    return out;
  }

  date(k: string): string | null {
    const v = this.get(k);
    if (v === undefined) return null;
    if (typeof v === "string" && isDate(v.trim())) return v.trim();
    this.bad("bad-date", k, `expected a date YYYY-MM-DD, got ${describe(v)}`);
    return null;
  }

  oneOf<T extends string>(k: string, allowed: readonly T[], what: string): T | null {
    const v = this.get(k);
    if (v === undefined) {
      this.bad(`missing-${what}`, k, `missing; allowed: ${allowed.join(", ")}`);
      return null;
    }
    const s = typeof v === "string" ? v.trim().toLowerCase() : v;
    if (typeof s === "string" && (allowed as readonly string[]).includes(s)) return s as T;
    this.bad(`bad-${what}`, k, `unknown ${what} \`${typeof v === "string" ? v : describe(v)}\`; allowed: ${allowed.join(", ")}`);
    return null;
  }
}

/**
 * Reads one note. Returns null when the note is not a plan note (no front matter or no `plan`
 * property); an `invalid` record when the property is there but unusable.
 */
export function parsePlanNote(path: string, text: string): PlanRecord | null {
  const fm = parseFrontMatter(text, path);
  if (fm.data === null) {
    // Unreadable front matter is only a plan problem when it looks like a plan note.
    if (fm.problems.length > 0 && mayBePlanNote(text)) return { kind: "invalid", path, problems: fm.problems };
    return null;
  }
  const data = fm.data;
  if (!Object.prototype.hasOwnProperty.call(data, "plan") || data.plan === null || data.plan === undefined) return null;
  const r = new Reader(path, data, fm.lines);
  const kindRaw = typeof data.plan === "string" ? data.plan.trim().toLowerCase() : data.plan;
  if (typeof kindRaw !== "string" || !(PLAN_KINDS as readonly string[]).includes(kindRaw)) {
    r.bad("bad-plan-kind", "plan", `unknown plan kind ${describe(data.plan)}; allowed: ${PLAN_KINDS.join(", ")}`);
    return { kind: "invalid", path, problems: r.problems };
  }
  const kind = kindRaw as PlanKind;
  if (kind === "none") return { kind: "none", path };
  const title = r.text("title") ?? noteName(path);
  const base = { path, title, lines: fm.lines };
  switch (kind) {
    case "root":
      return readRoot(r, base);
    case "year": {
      const v = r.get("year");
      let year: number | null = null;
      if (v === undefined) r.bad("missing-year", "year", "a year note must name its calendar year, like `year: 2026`");
      else if ((typeof v === "number" && Number.isInteger(v) && v >= 1900 && v <= 2999) || (typeof v === "string" && /^\d{4}$/.test(v.trim())))
        year = Number(v);
      else r.bad("bad-year", "year", `expected a calendar year like 2026, got ${describe(v)}`);
      return { kind: "year", ...base, year, problems: r.problems };
    }
    case "project":
      return {
        kind: "project",
        ...base,
        aliases: r.list("aliases"),
        status: r.oneOf("status", PROJECT_STATUSES, "status"),
        circle: r.text("circle"),
        serves: r.ref("serves"),
        inbox: inboxPath(r),
        owner: parseOwner(r.ref("owner")),
        due: r.date("due"),
        outcome: r.text("outcome"),
        tracker: r.list("tracker"),
        reviewed: r.date("reviewed"),
        problems: r.problems,
      };
    case "trackers":
      return readTrackers(r, base);
  }
}

/** The `inbox` property: a vault path or a wikilink to the inbox note, as a path ending in `.md`. */
function inboxPath(r: Reader): string | null {
  const v = r.ref("inbox");
  if (v === null) return null;
  const w = parseWikilink(v);
  let p = (w !== null ? w.target : v).replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (p === "" || p.split("/").includes("..")) {
    r.bad("bad-inbox", "inbox", `expected the vault path of the inbox note, got ${describe(v)}`);
    return null;
  }
  if (!/\.md$/i.test(p)) p += ".md";
  return p;
}

function readRoot(r: Reader, base: Omit<Base, "problems">): RootRecord {
  const circles = r.list("circles");
  if (!r.has("circles") || circles.length === 0) r.bad("missing-circles", "circles", "the plan root must list its circles");
  const seen = new Map<string, string>();
  const unique: string[] = [];
  for (const c of circles) {
    const k = normName(c);
    const prev = seen.get(k);
    if (prev !== undefined) r.bad("duplicate-circle", "circles", `circle \`${c}\` is listed twice`);
    else {
      seen.set(k, c);
      unique.push(c);
    }
  }
  return {
    kind: "root",
    ...base,
    circles: unique,
    values: r.list("values"),
    tasksHeading: r.text("tasks_heading") ?? DEFAULT_TASKS_HEADING,
    problems: r.problems,
  };
}

const NOTION_DB_RE = /^[0-9a-f]{32}$/;
const NOTION_PROPERTIES = ["status", "assignees", "due", "key"] as const;

/** The `database`, `me` and `properties` of a notion source, or null after reporting what is wrong. */
function readNotion(item: Record<string, unknown>, bad: (message: string) => void): NotionSettings | null {
  const db = typeof item.database === "string" ? item.database.trim().toLowerCase().replace(/-/g, "") : "";
  if (!NOTION_DB_RE.test(db)) {
    bad(`a notion source needs its database id, the 32 characters after the last / of the database's link (quote it), got ${describe(item.database)}`);
    return null;
  }
  const me = typeof item.me === "string" ? item.me.trim() : "";
  if (me === "" || /@/.test(me)) {
    bad(`me must be your name as the workspace shows it, got ${describe(item.me)}`);
    return null;
  }
  const props = item.properties;
  if (!isPlainObject(props)) {
    bad(`properties must name the properties ${NOTION_PROPERTIES.join(", ")}, got ${describe(props)}`);
    return null;
  }
  const unknown = Object.keys(props).filter((k) => !(NOTION_PROPERTIES as readonly string[]).includes(k));
  if (unknown.length > 0) {
    bad(`properties has ${unknown.join(", ")}; it knows ${NOTION_PROPERTIES.join(", ")}`);
    return null;
  }
  const name = (k: (typeof NOTION_PROPERTIES)[number], required: boolean): string | null | false => {
    const v = props[k];
    if (v === undefined || v === null) {
      if (!required) return null;
      bad(`properties.${k} must name the database's ${k} property`);
      return false;
    }
    const t = typeof v === "string" ? v.trim() : "";
    if (t === "" || t.length > 100) {
      bad(`properties.${k} must be a property name, got ${describe(v)}`);
      return false;
    }
    return t;
  };
  const status = name("status", true);
  const assignees = name("assignees", true);
  const due = name("due", false);
  const key = name("key", true);
  if (status === false || assignees === false || due === false || key === false) return null;
  return { database: db, me, properties: { status: status!, assignees: assignees!, due, key: key! } };
}

function readTrackers(r: Reader, base: Omit<Base, "problems">): TrackersRecord {
  const sources: TrackerSource[] = [];
  const raw = r.get("sources");
  const items = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  if (raw !== undefined && !Array.isArray(raw)) r.bad("bad-type", "sources", "expected a list of sources");
  const ids = new Set<string>();
  items.forEach((item, n) => {
    const where = `source ${n + 1}`;
    if (!isPlainObject(item)) {
      r.bad("bad-source", "sources", `${where}: expected a mapping with id and kind, got ${describe(item)}`);
      return;
    }
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!SOURCE_ID_RE.test(id)) {
      r.bad("bad-source", "sources", `${where}: id must match ${SOURCE_ID_RE.source}, got ${describe(item.id)}`);
      return;
    }
    if (ids.has(id)) {
      r.bad("bad-source", "sources", `${where}: id \`${id}\` is declared twice`);
      return;
    }
    const kind = typeof item.kind === "string" ? item.kind.trim().toLowerCase() : "";
    if (!(TRACKER_KINDS as readonly string[]).includes(kind)) {
      r.bad("bad-source", "sources", `${where} (${id}): kind must be one of ${TRACKER_KINDS.join(", ")}, got ${describe(item.kind)}`);
      return;
    }
    const k = kind as TrackerKind;
    const notionOnly = ["database", "me", "properties"].filter((f) => item[f] !== undefined && item[f] !== null);
    if (k !== "notion" && notionOnly.length > 0) {
      r.bad("bad-source", "sources", `${where} (${id}): ${notionOnly.join(", ")} ${notionOnly.length === 1 ? "is" : "are"} for a notion source; ${id} is ${k}`);
      return;
    }
    let site: string | null = null;
    if (kind === "jira") {
      const s = typeof item.site === "string" ? item.site.trim().replace(/\/+$/, "") : "";
      if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(s)) {
        r.bad("bad-source", "sources", `${where} (${id}): a jira source needs its site address, like https://example.atlassian.net, got ${describe(item.site)}`);
        return;
      }
      site = s.toLowerCase();
    }
    let workspace: string | null = null;
    if (kind === "linear" && item.workspace !== undefined && item.workspace !== null) {
      const w = typeof item.workspace === "string" ? item.workspace.trim() : "";
      if (!/^[A-Za-z0-9-]+$/.test(w)) {
        r.bad("bad-source", "sources", `${where} (${id}): workspace must be the slug from linear.app/<workspace>, got ${describe(item.workspace)}`);
        return;
      }
      workspace = w.toLowerCase();
    }
    const opt = (k: string, re: RegExp, what: string): string | null | false => {
      const v = item[k];
      if (v === undefined || v === null) return null;
      const t = typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
      if (!re.test(t)) {
        r.bad("bad-source", "sources", `${where} (${id}): ${k} must be ${what}, got ${describe(v)}`);
        return false;
      }
      return t;
    };
    const team = opt("team", /^[A-Za-z0-9]{1,10}$/, "a Linear team key like ORN");
    const project = opt("project", /^[A-Z][A-Z0-9_]{0,19}$/, "a Jira project key like RV");
    const issueType = opt("issue_type", /^.{1,60}$/, "a Jira issue type name");
    const doneState = opt("done_state", /^.{1,80}$/, "a state name");
    const startedState = opt("started_state", /^.{1,80}$/, "a state name");
    const circle = opt("circle", /^.{1,80}$/, "the name of a circle");
    if (team === false || project === false || issueType === false || doneState === false || startedState === false || circle === false) return;
    let notion: NotionSettings | null = null;
    if (k === "notion") {
      const n = readNotion(item, (m) => r.bad("bad-source", "sources", `${where} (${id}): ${m}`));
      if (n === null) return;
      notion = n;
    }
    // Attention settings: by kind unless the source sets them. Family to-dos stand still by design.
    let stalledDays: number | "none" | null = k === "notion" ? "none" : null;
    const sd = item.stalled_days;
    if (sd !== undefined && sd !== null) {
      if (sd === "none") stalledDays = "none";
      else if (typeof sd === "number" && Number.isInteger(sd) && sd > 0) stalledDays = sd;
      else {
        r.bad("bad-source", "sources", `${where} (${id}): stalled_days must be a whole number of days above 0 or none, got ${describe(sd)}`);
        return;
      }
    }
    let weeklyBlock = k !== "notion";
    const wb = item.weekly_block;
    if (wb !== undefined && wb !== null) {
      if (typeof wb !== "boolean") {
        r.bad("bad-source", "sources", `${where} (${id}): weekly_block must be true or false, got ${describe(wb)}`);
        return;
      }
      weeklyBlock = wb;
    }
    ids.add(id);
    sources.push({ id, kind: k, site, workspace, team, project, issueType, doneState, startedState, circle, notion, stalledDays, weeklyBlock });
  });
  const people: TrackerPerson[] = [];
  const rawPeople = r.get("people");
  if (rawPeople !== undefined && rawPeople !== null && !Array.isArray(rawPeople)) r.bad("bad-type", "people", "expected a list of people");
  const names = new Set<string>();
  (Array.isArray(rawPeople) ? rawPeople : []).forEach((item, n) => {
    const where = `person ${n + 1}`;
    if (!isPlainObject(item)) {
      r.bad("bad-person", "people", `${where}: expected a mapping with name and source, got ${describe(item)}`);
      return;
    }
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (name === "" || /@/.test(name)) {
      r.bad("bad-person", "people", `${where}: name must be the person's full name, got ${describe(item.name)}`);
      return;
    }
    if (names.has(name.toLowerCase())) {
      r.bad("bad-person", "people", `${where}: ${name} is listed twice`);
      return;
    }
    const sourceId = typeof item.source === "string" ? item.source.trim() : "";
    const src = sources.find((s) => s.id === sourceId);
    if (src === undefined) {
      r.bad("bad-person", "people", `${where} (${name}): source must be one of the sources above (${sources.map((s) => s.id).join(", ") || "none"}), got ${describe(item.source)}`);
      return;
    }
    const field = (k: string, re: RegExp, what: string, kind: TrackerKind): string | null | false => {
      const v = item[k];
      if (v === undefined || v === null) return null;
      const t = typeof v === "string" ? v.trim() : "";
      if (src.kind !== kind) {
        r.bad("bad-person", "people", `${where} (${name}): ${k} is for a ${kind} source; ${src.id} is ${src.kind}`);
        return false;
      }
      if (!re.test(t)) {
        r.bad("bad-person", "people", `${where} (${name}): ${k} must be ${what}, got ${describe(v)}`);
        return false;
      }
      return t;
    };
    const team = field("team", /^[A-Za-z0-9]{1,10}$/, "a Linear team key like ORN", "linear");
    const project = field("project", /^[A-Z][A-Z0-9_]{0,19}$/, "a Jira project key like RV", "jira");
    const issueType = field("issue_type", /^.{1,60}$/, "a Jira issue type name", "jira");
    if (team === false || project === false || issueType === false) return;
    let account: string | null = null;
    if (item.account !== undefined && item.account !== null) {
      const t = typeof item.account === "string" ? item.account.trim() : "";
      if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,99}$/.test(t)) {
        r.bad("bad-person", "people", `${where} (${name}): account must be the person's user id in ${src.id} (letters, digits, -, _ and :; never an e-mail address), got ${describe(item.account)}`);
        return;
      }
      account = t;
    }
    let components: string[] = [];
    if (item.component !== undefined && item.component !== null) {
      const list = Array.isArray(item.component) ? item.component : [item.component];
      const names_ = list.map((c) => (typeof c === "string" ? c.trim() : ""));
      if (src.kind !== "jira") {
        r.bad("bad-person", "people", `${where} (${name}): component is for a jira source; ${src.id} is ${src.kind}`);
        return;
      }
      if (names_.length === 0 || names_.some((c) => !/^[^\r\n]{1,100}$/.test(c))) {
        r.bad("bad-person", "people", `${where} (${name}): component must be a Jira component name, or a list of them, got ${describe(item.component)}`);
        return;
      }
      components = [...new Set(names_)];
    }
    names.add(name.toLowerCase());
    people.push({ name, source: src.id, team, project, issueType, account, components });
  });
  let stalledDays = DEFAULT_STALLED_DAYS;
  const sd = r.get("stalled_days");
  if (sd !== undefined) {
    if (typeof sd === "number" && Number.isInteger(sd) && sd > 0) stalledDays = sd;
    else r.bad("bad-type", "stalled_days", `expected a whole number of days above 0, got ${describe(sd)}`);
  }
  return { kind: "trackers", ...base, sources, people, stalledDays, problems: r.problems };
}
