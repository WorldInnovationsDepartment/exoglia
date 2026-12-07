// The plan model that `buildPlan` returns. Every CLI listing and every screen of the Map is drawn
// from it, so both show the same records for the same files.
//
// The cascade: the vision (values, circles, someday and five-year goals) → one note per year (the
// GPS goal, priorities and personal goals with their strategies, quarters with commitments, months
// with rocks) → projects with milestones → tasks in the week and in inboxes.

import type { Problem } from "../types.ts";
import type { BlindSpot } from "./blind.ts";
import type { GoalStatus, Owner, ProjectStatus, TrackersRecord } from "./records.ts";
import type { TrackerData } from "./tracker.ts";
import type { WeekNote } from "./weeks.ts";

export type TaskStatus = "todo" | "started" | "done" | "dropped" | "carried";

/** Box character → status. Any other character reads as `todo` and is reported. */
export const BOX_STATUS: Readonly<Record<string, TaskStatus>> = {
  " ": "todo",
  "/": "started",
  x: "done",
  X: "done",
  "-": "dropped",
  ">": "carried",
};

export const STATUS_BOX: Readonly<Record<TaskStatus, string>> = {
  todo: " ",
  started: "/",
  done: "x",
  dropped: "-",
  carried: ">",
};

/** Open means still to be done: to do or in progress. */
export function isOpen(s: TaskStatus): boolean {
  return s === "todo" || s === "started";
}

export type Circle = { name: string; position: number };

/** How far a goal looks: someday and five years live in the vision, year goals in a year note. */
export type GoalHorizon = "someday" | "five-year" | "year";

export type Goal = {
  /** Unique in a plan: `<path>#<heading>` for a year goal, `<path>:<line>` for a vision goal. */
  id: string;
  horizon: GoalHorizon;
  /** For year goals: a priority of the GPS or a personal goal. */
  kind: "priority" | "personal" | null;
  /** Leading key of a year goal's heading (`P1`), or null. */
  key: string | null;
  /** Heading or line text without fields. */
  title: string;
  /** The heading as written (fields included), what a heading link names; null for vision goals. */
  heading: string | null;
  /** Names a reference may use besides the title: the key. */
  aliases: string[];
  path: string;
  /** 1-based line of the heading or the checkbox line. */
  line: number;
  /** The year of a year goal. */
  year: number | null;
  circle: string | null;
  status: GoalStatus;
  due: string | null;
  completion: string | null;
  problems: Problem[];
};

export type Strategy = {
  goalId: string;
  goal: string;
  path: string;
  line: number;
  raw: string;
  text: string;
  status: TaskStatus;
  due: string | null;
  completion: string | null;
};

export type YearPlan = {
  year: number;
  path: string;
  title: string;
  /** The text after `**Goal:**` in the GPS section, or null. */
  statement: string | null;
  /** True when the note's body starts with its method line. */
  hasMethod: boolean;
  problems: Problem[];
};

export type Quarter = {
  /** `2026-Q4`. */
  id: string;
  year: number;
  quarter: 1 | 2 | 3 | 4;
  start: string;
  end: string;
  path: string;
  /** 1-based line of the heading. */
  line: number;
  /** Heading as written, what a heading link names. */
  heading: string;
  /** The text after `**Focus:**`, or null. */
  focus: string | null;
  hasMethod: boolean;
};

export type Month = {
  /** `2026-12`. */
  id: string;
  year: number;
  month: number;
  quarter: string;
  start: string;
  end: string;
  path: string;
  line: number;
  heading: string;
  focus: string | null;
  hasMethod: boolean;
};

/** A checkbox line of a quarter (a commitment) or of a month (a rock). */
export type Commitment = {
  kind: "commitment" | "rock";
  /** Quarter or month id. */
  period: string;
  path: string;
  line: number;
  raw: string;
  text: string;
  status: TaskStatus;
  /** Id and title of the goal served, or null. */
  servesId: string | null;
  serves: string | null;
  /** The circle named by the line, or the circle of the goal served. */
  circle: string | null;
  problems: Problem[];
};

export type NextMilestone = { text: string; due: string; path: string; line: number };

export type Project = {
  path: string;
  title: string;
  aliases: string[];
  status: ProjectStatus | null;
  circle: string | null;
  /** Title and id of the year goal served, or null. */
  serves: string | null;
  servesId: string | null;
  /** Null: the project is the user's. */
  owner: Owner | null;
  delegated: boolean;
  due: string | null;
  outcome: string | null;
  tracker: string[];
  /** Path of the project's inbox (it may not exist yet). */
  inbox: string;
  reviewed: string | null;
  hasMethod: boolean;
  nextMilestone: NextMilestone | null;
  /** Open tasks of the active week under this project. */
  openTasks: number;
  /** Open tasks in the project's inbox. */
  inboxTasks: number;
  problems: Problem[];
};

export type Milestone = {
  project: string;
  projectPath: string;
  text: string;
  status: TaskStatus;
  due: string | null;
  completion: string | null;
  path: string;
  /** 1-based. */
  line: number;
  raw: string;
};

/** Where a task line lives: the active week, an inbox, or a past week (done and dropped lines only). */
export type TaskPlace = "week" | "inbox" | "history";

/** A tag that moves a task: `#i`/`#inbox`, `#w`/`#week`, `#d`/`#day`. */
export type MoveTag = "inbox" | "week" | "day";

export type TicketRef = { key: string; source: string | null };

export type Task = {
  /** Short id printed by listings; changes when the line changes. */
  handle: string;
  path: string;
  /** 1-based. */
  line: number;
  /** The line as stored, without its line ending. */
  raw: string;
  text: string;
  status: TaskStatus;
  place: TaskPlace;
  project: string | null;
  projectPath: string | null;
  circle: string | null;
  /** The nearest label as written, or null under no label. */
  label: string | null;
  /** True when no label resolved, or the label is `Inbox`. */
  unsorted: boolean;
  created: string | null;
  due: string | null;
  scheduled: string | null;
  completion: string | null;
  cancelled: string | null;
  owner: Owner | null;
  delegated: boolean;
  ticket: TicketRef | null;
  /** Move tags on the line, in order. */
  tags: MoveTag[];
  links: string[];
  /** Handle of the task this one is nested under. */
  parent: string | null;
  /** Date from which the task's age runs, or null when it is unknown. */
  ageFrom: string | null;
  ageDays: number | null;
  /** Day a done or dropped task was closed: its field, or the last day of its note's week. */
  closedOn: string | null;
  /** ISO week: of `closedOn` for a closed task, of the active note for an open week task, else null. */
  week: string | null;
};

export type Inbox = {
  path: string;
  /** Null for `Plan/INBOX.md`. */
  project: string | null;
  projectPath: string | null;
  exists: boolean;
  hasMethod: boolean;
};

export type PlanWeeks = {
  /** Every note of the weekly notes folder, oldest first. */
  notes: WeekNote[];
  /** Path of the active weekly note: the latest one whose week has started, or the next week's from Friday once it exists. */
  active: string | null;
  activeWeek: string | null;
  /** True when the active note is the next week's, made ahead while the current week still runs. */
  ahead: boolean;
  /** True when the active note starts with its method line. */
  activeHasMethod: boolean;
  /** ISO week of today. */
  current: string;
  currentHasNote: boolean;
  /** A note for a week that has not started yet. */
  upcoming: string | null;
};

export type PlanRoot = { path: string; title: string; values: string[]; tasksHeading: string; hasMethod: boolean };

/** Where today falls in the cascade. */
export type PlanNow = {
  year: number;
  /** Path of the year note of today's year, or null. */
  yearPath: string | null;
  quarter: string;
  /** Heading of the current quarter's section, or null when it has none. */
  quarterHeading: string | null;
  month: string;
  monthHeading: string | null;
};

export type Plan = {
  today: string;
  root: PlanRoot | null;
  circles: Circle[];
  values: string[];
  years: YearPlan[];
  goals: Goal[];
  strategies: Strategy[];
  quarters: Quarter[];
  months: Month[];
  commitments: Commitment[];
  now: PlanNow;
  projects: Project[];
  milestones: Milestone[];
  inboxes: Inbox[];
  tasks: Task[];
  weeks: PlanWeeks;
  trackers: TrackersRecord | null;
  tracker: TrackerData;
  blindSpots: BlindSpot[];
  /** Notes marked `plan: none`. */
  ignored: string[];
  problems: Problem[];
};
