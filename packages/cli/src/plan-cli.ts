// Shared by the plan, task and week commands: argument parsing, loading the plan, finding a record
// or a task from what the user typed, and small output helpers.

import {
  buildPlan,
  inboxPaths,
  isHandle,
  type NoteText,
  NameIndex,
  namesPlanView,
  normName,
  planRows,
  type PlanRows,
  type Goal,
  type Plan,
  type Project,
  type Task,
} from "@exoglia/core";
import type { Context } from "./context.ts";
import { UsageError } from "./errors.ts";
import { listPlanSources, type PlanSources, today } from "./plan-files.ts";

export type ParsedArgs = {
  positional: string[];
  flags: Set<string>;
  values: Map<string, string>;
  /** Options that may be given more than once, each value in order. */
  lists: Map<string, string[]>;
  /** `key=value` arguments, in order (only when the command accepts them). */
  props: [string, string][];
};

/**
 * Parses `argv`. `flags` are options without a value, `values` options with one (`--due 2027-01-01`
 * or `--due=2027-01-01`). With `props`, arguments of the form `key=value` are collected apart.
 */
export function parseArgs(argv: readonly string[], spec: { flags?: string[]; values?: string[]; lists?: string[]; props?: boolean; command: string }): ParsedArgs {
  const out: ParsedArgs = { positional: [], flags: new Set(), values: new Map(), lists: new Map(), props: [] };
  const flags = new Set(spec.flags ?? []);
  const values = new Set(spec.values ?? []);
  const lists = new Set(spec.lists ?? []);
  let rest = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (rest) {
      out.positional.push(a);
      continue;
    }
    if (a === "--") {
      rest = true;
      continue;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq < 0 ? a.slice(2) : a.slice(2, eq);
      if (flags.has(name) && eq < 0) {
        out.flags.add(name);
        continue;
      }
      if (values.has(name) || lists.has(name)) {
        const v = eq < 0 ? argv[++i] : a.slice(eq + 1);
        if (v === undefined || v === "") throw new UsageError(`--${name} needs a value`);
        if (lists.has(name)) out.lists.set(name, [...(out.lists.get(name) ?? []), v]);
        else out.values.set(name, v);
        continue;
      }
      throw new UsageError(`unknown option ${a} for exo ${spec.command}`);
    }
    if (spec.props) {
      const m = /^([A-Za-z_][\w-]*)=(.*)$/s.exec(a);
      if (m) {
        out.props.push([m[1]!, m[2]!]);
        continue;
      }
    }
    out.positional.push(a);
  }
  return out;
}

export type LoadedPlan = { plan: Plan; sources: PlanSources; today: string };

export async function loadPlan(ctx: Context): Promise<LoadedPlan> {
  const day = await today(ctx);
  const sources = listPlanSources(ctx.root);
  for (const u of sources.unreadable) ctx.warn(`warning: ${u.path}: cannot be read (${u.reason}); skipped`);
  return { plan: buildFrom(sources, day, ctx.now().toISOString()), sources, today: day };
}

function buildFrom(sources: Pick<PlanSources, "notes" | "weeks" | "inboxes" | "trackerLog">, day: string, now: string): Plan {
  return buildPlan({ notes: sources.notes, weeks: sources.weeks, inboxes: sources.inboxes, trackerLog: sources.trackerLog, today: day, now });
}

/** Builds the plan again from sources with some notes replaced (to validate an edit before writing it). */
export function planWith(loaded: LoadedPlan, replace: ReadonlyMap<string, string>, now = `${loaded.today}T12:00:00.000Z`): Plan {
  const swap = (list: readonly NoteText[]): NoteText[] => list.map((n) => (replace.has(n.path) ? { path: n.path, text: replace.get(n.path)! } : n));
  const known = new Set([...loaded.sources.notes, ...loaded.sources.weeks, ...loaded.sources.inboxes].map((n) => n.path));
  const notes = swap(loaded.sources.notes);
  for (const [path, text] of replace) if (!known.has(path)) notes.push({ path, text });
  const inboxes = swap(loaded.sources.inboxes);
  const notePaths = new Set(notes.map((n) => n.path));
  for (const want of inboxPaths(notes)) if (replace.has(want) && !inboxes.some((i) => i.path === want)) inboxes.push({ path: want, text: replace.get(want)! });
  return buildPlan({
    notes: notes.filter((n) => notePaths.has(n.path)),
    weeks: swap(loaded.sources.weeks),
    inboxes,
    trackerLog: loaded.sources.trackerLog,
    today: loaded.today,
    now,
  });
}

function names(items: readonly { title: string }[]): string {
  return items.map((i) => i.title).join(", ");
}

/** Finds one project by title, alias, wikilink or path; UsageError with the nearest names otherwise. */
export function findProject(plan: Plan, ref: string): Project {
  const ix = new NameIndex(plan.projects);
  const r = ix.resolve(ref);
  if (r.ok) return r.item;
  if (r.reason === "ambiguous") throw new UsageError(`"${ref}" matches more than one project: ${names(r.candidates)}`, { code: "ambiguous" });
  const near = ix.nearest(ref);
  throw new UsageError(`no project "${ref}"${near.length ? `; nearest: ${names(near)}` : ""}`, { code: "unknown-project" });
}

/** The goals a reference may name: by key (`P1`), title, or heading link (`[[2026#P1 Ship]]`). Year goals of the current year first. */
export function findGoal(plan: Plan, ref: string): Goal {
  const r = goalIndex(plan).resolve(headingOf(ref));
  if (r.ok) return r.item.goal;
  if (r.reason === "ambiguous") {
    const current = r.candidates.filter((c) => c.goal.year === plan.now.year);
    if (current.length === 1) return current[0]!.goal;
    throw new UsageError(`"${ref}" matches more than one goal: ${names(r.candidates)}`, { code: "ambiguous" });
  }
  const near = goalIndex(plan).nearest(ref);
  throw new UsageError(`no goal "${ref}"${near.length ? `; nearest: ${names(near)}` : ""}`, { code: "unknown-goal" });
}

type GoalItem = { path: string; title: string; aliases: string[]; goal: Goal };

function goalIndex(plan: Plan): NameIndex<GoalItem> {
  // Goals share their note's path, so the index is keyed by id: `<path>#<heading>` cannot clash.
  return new NameIndex<GoalItem>(plan.goals.map((g) => ({ path: g.id, title: g.title, aliases: [...g.aliases, ...(g.key ? [] : [])], goal: g })));
}

/** `[[2026#P1 Ship|P1]]` → `P1 Ship`; anything else unchanged. */
function headingOf(ref: string): string {
  const m = /^\[\[[^\]#|]*#([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(ref.trim());
  return m ? m[1]!.replace(/\s*\[[^\]]*::[^\]]*\]/g, "").trim() : ref;
}

/** A goal or a project. Both kinds are searched; a name that both carry is ambiguous. */
export function findRecord(plan: Plan, ref: string): { kind: "goal"; record: Goal } | { kind: "project"; record: Project } {
  const gr = goalIndex(plan).resolve(headingOf(ref));
  const g = gr.ok ? ({ ok: true, item: gr.item.goal } as const) : ({ ok: false, candidates: gr.candidates.map((c) => c.goal) } as const);
  const p = new NameIndex(plan.projects).resolve(ref);
  if (g.ok && p.ok) throw new UsageError(`"${ref}" names both the goal ${g.item.title} and the project ${p.item.title}; use the note path`, { code: "ambiguous" });
  if (g.ok) return { kind: "goal", record: g.item };
  if (p.ok) return { kind: "project", record: p.item };
  const amb = [...(g.ok ? [] : g.candidates), ...(p.ok ? [] : p.candidates)];
  if (amb.length > 0) throw new UsageError(`"${ref}" matches more than one record: ${names(amb)}`, { code: "ambiguous" });
  const near = new NameIndex<{ path: string; title: string; aliases: string[] }>([...plan.goals.map((x) => ({ path: x.id, title: x.title, aliases: x.aliases })), ...plan.projects]).nearest(ref);
  throw new UsageError(`no goal or project "${ref}"${near.length ? `; nearest: ${names(near)}` : ""}`, { code: "unknown-record" });
}

export function findCircle(plan: Plan, ref: string): string {
  const c = plan.circles.find((x) => normName(x.name) === normName(ref));
  if (c) return c.name;
  throw new UsageError(`no circle "${ref}"; declared: ${plan.circles.map((x) => x.name).join(", ") || "none"}`, { code: "unknown-circle" });
}

/**
 * The task a command names: a handle printed by a listing, or a fragment of the text. `among`
 * narrows the candidates (open tasks for done, done ones for reopen). A fragment matching several
 * tasks is refused with the candidates; a handle that is no longer in the plan is stale.
 */
export function findTask(plan: Plan, ref: string, among: (t: Task) => boolean): Task {
  const live = plan.tasks.filter((t) => t.place !== "history");
  if (isHandle(ref)) {
    const t = live.find((x) => x.handle === ref);
    if (t === undefined)
      throw new UsageError(`the task ${ref} is not in the plan as listed: its line changed or moved. List the tasks again (exo plan tasks)`, { code: "stale-handle" });
    return t;
  }
  const want = normName(ref);
  if (want === "") throw new UsageError("name the task by its handle or a part of its text");
  const hits = live.filter((t) => among(t) && normName(t.text).includes(want));
  const exact = hits.filter((t) => normName(t.text) === want);
  const pick = exact.length === 1 ? exact : hits;
  if (pick.length === 1) return pick[0]!;
  if (pick.length === 0) throw new UsageError(`no task matches "${ref}"`, { code: "no-task" });
  throw new UsageError(
    `"${ref}" matches ${pick.length} tasks; nothing changed. Name one by its handle:\n${pick.map((t) => `  ${t.handle}  ${t.text}${t.project ? `  (${t.project})` : ""}`).join("\n")}`,
    { code: "ambiguous-task", details: { candidates: pick.map((t) => ({ handle: t.handle, text: t.text, project: t.project, path: t.path, line: t.line })) } },
  );
}

/** Problems as stderr warnings for listings (the full set is `exo plan check`). */
export function warnProblems(ctx: Context, plan: Plan): void {
  const errors = plan.problems.filter((p) => p.severity === "error").length;
  const warnings = plan.problems.length - errors;
  if (errors + warnings > 0 && !ctx.json) ctx.warn(`note: the plan has ${errors} error(s) and ${warnings} warning(s); run exo plan check`);
}

export function ageText(days: number | null): string {
  if (days === null) return "";
  if (days >= 14) return `${Math.floor(days / 7)}w`;
  return `${days}d`;
}

/** Plan rows for the SQL views, loaded only when `sql` names a `plan_` view. */
export async function planRowsIfNamed(ctx: Context, sql: string): Promise<PlanRows | undefined> {
  if (!namesPlanView(sql)) return undefined;
  return planRows((await loadPlan(ctx)).plan);
}
