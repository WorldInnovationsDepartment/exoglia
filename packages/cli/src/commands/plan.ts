// `exo plan`: the plan of the vault, from the vision through the year, quarter and month to projects
// and tasks (docs/plan.md "Plan").
//
//   exo plan                                   outline: vision, this year, its goals and projects
//   exo plan goals|projects [filters]          one kind of record
//   exo plan quarter|month [<id>]              the current (or a named) quarter or month
//   exo plan show <record>                     a year goal or project with what serves it
//   exo plan check                             every problem; exit 1 when one is an error
//   exo plan review                            projects due for review
//   exo plan tasks [filters]                   task lines with handles; --today, --day <date>
//   exo plan delegated [--by …] [--attention]  delegated tickets and tasks
//   exo plan new project "<title>" key=value...
//   exo plan adopt <note> --as root|year|project key=value...
//   exo plan set <record> key=value...
//   exo plan milestone add|done|due …
//   exo plan period new <year | year-Qn | year-mm>
//   exo plan inventory | ignore | retire | move  the migration (commands/plan-migrate.ts)
//   exo plan refresh                           the hourly refresh (commands/refresh.ts)
//
// Reading subcommands take no lock and write nothing. Writing subcommands change notes only on a
// note-editing clone, through note-write.ts, and never commit.

import {
  addToSection,
  checkStatus,
  dayListing,
  goalDetail,
  monthListing,
  planOutline,
  projectDetail,
  quarterListing,
  daysBetween,
  ensureMethodLine,
  formatMarkdownTable,
  isDate,
  isOpen,
  methodLine,
  type MethodLevel,
  newYearText,
  normName,
  parsePeriod,
  parsePlanNote,
  reviewDue,
  scaffoldPeriod,
  setField,
  setProperties,
  setTaskStatus,
  splitLines,
  yamlValue,
  type Commitment,
  type Goal,
  type Plan,
  type Problem,
  type Project,
  type Strategy,
  type Task,
} from "@exoglia/core";
import type { Context } from "../context.ts";
import { UsageError } from "../errors.ts";
import { editNotes } from "../note-write.ts";
import { ageText, findCircle, findProject, findRecord, loadPlan, parseArgs, planWith, warnProblems } from "../plan-cli.ts";
import { YEARS_DIR } from "../plan-files.ts";
import * as delegated from "./delegated.ts";
import * as migrate from "./plan-migrate.ts";
import * as refresh from "./refresh.ts";

export const HELP = `Usage: exo plan [subcommand] [--json]

Reading (no lock, no writes):
  exo plan [--status <s>]                       outline: the vision, this year's goals and the projects serving them
  exo plan goals [--horizon someday|five-year|year] [--circle <c>] [--year <yyyy>]
  exo plan projects [--circle <c>] [--status <s>] [--owner <name>]
  exo plan quarter [<yyyy-Qn>]                  this quarter: focus, commitments, months
  exo plan month [<yyyy-mm>]                    this month: its rocks
  exo plan show <record>                        a year goal (P1, a title, [[2026#P1 …]]) or a project
  exo plan check                                every problem; exit 1 when one is an error
  exo plan review                               projects due for review, oldest first
  exo plan tasks [--project <p>] [--circle <c>] [--status <s>] [--older-than <days>]
                 [--place week|inbox|unsorted] [--today | --day <date>] [--all]
  exo plan delegated [--by person|project|state] [--attention]
  exo plan inventory                            notes outside the plan that hold unchecked task lines

Writing (a note-editing clone only; notes are changed, never committed):
  exo plan new project "<title>" [key=value...] [--path <note>]
  exo plan adopt <note> --as root|year|project [key=value...]
  exo plan set <record> key=value...            a project or the vision; key= removes the property
  exo plan milestone add <project> "<text>" --due <YYYY-MM-DD>
  exo plan milestone done <project> "<text>"
  exo plan milestone due <project> "<text>" --due <YYYY-MM-DD>   move an open milestone to another date
  exo plan period new <yyyy | yyyy-Qn | yyyy-mm> scaffold a year note, a quarter or a month
  exo plan ignore <note>                        mark a note plan: none
  exo plan retire <note>                        move a note to Archive/ and rewrite links by path
  exo plan move <note> --to <folder>            move a note and rewrite links by path
  exo plan refresh [--dry-run] [--max-writes N] the hourly refresh (exo plan refresh --help)

List values are comma-separated: aliases=Studies thesis,Diss  circles=Job,Finances`;

export async function run(ctx: Context, argv: string[]): Promise<number> {
  if (argv[0] === "--help" || argv[0] === "-h") {
    ctx.print(HELP);
    return 0;
  }
  const sub = argv[0] !== undefined && !argv[0].startsWith("-") ? argv[0] : "";
  const rest = sub === "" ? argv : argv.slice(1);
  switch (sub) {
    case "":
      return outline(ctx, rest);
    case "goals":
      return goals(ctx, rest);
    case "projects":
      return projects(ctx, rest);
    case "quarter":
      return quarter(ctx, rest);
    case "month":
      return month(ctx, rest);
    case "show":
      return show(ctx, rest);
    case "check":
      return check(ctx, rest);
    case "review":
      return review(ctx, rest);
    case "tasks":
      return tasks(ctx, rest);
    case "delegated":
      return delegated.run(ctx, rest);
    case "new":
      return create(ctx, rest);
    case "adopt":
      return adopt(ctx, rest);
    case "set":
      return set(ctx, rest);
    case "milestone":
      return milestone(ctx, rest);
    case "period":
      return period(ctx, rest);
    case "inventory":
      return migrate.inventory(ctx, rest);
    case "ignore":
      return migrate.ignore(ctx, rest);
    case "retire":
      return migrate.retire(ctx, rest);
    case "move":
      return migrate.move(ctx, rest);
    case "refresh":
      return refresh.run(ctx, rest);
    default:
      throw new UsageError(`unknown subcommand "${sub}" for exo plan; run exo plan --help`);
  }
}

// --- reading ---------------------------------------------------------------------------------------

/** What the header says after the active week: made ahead, or the current week without a note. */
function weekNoteSuffix(plan: Plan): string {
  if (plan.weeks.ahead) return ` (next week's note; ${plan.weeks.current} still runs until Sunday)`;
  return plan.weeks.currentHasNote ? "" : ` (the current week ${plan.weeks.current} has no note yet)`;
}

function noArgs(a: { positional: string[] }, what: string): void {
  if (a.positional.length > 0) throw new UsageError(`plan ${what} takes no arguments, got "${a.positional[0]}"`);
}

function matches(value: string | null, filter: string | undefined): boolean {
  return filter === undefined || (value !== null && normName(value) === normName(filter));
}

function box(status: string): string {
  return status === "done" ? "[x]" : status === "dropped" ? "[-]" : status === "started" ? "[/]" : status === "carried" ? "[>]" : "[ ]";
}

function strategyLine(s: Strategy, today: string): string {
  const late = s.due !== null && isOpen(s.status) && s.due < today ? `, ${daysBetween(s.due, today)} day(s) late` : "";
  return `${box(s.status)} ${s.text}${s.due ? ` · ${s.due}${late}` : " · no date"}`;
}

function goalLine(g: Goal, strategies: readonly Strategy[], today: string): string {
  const own = strategies.filter((s) => s.goalId === g.id);
  const reached = own.filter((s) => s.status === "done").length;
  const next = own.filter((s) => isOpen(s.status) && s.due !== null).sort((a, b) => (a.due! < b.due! ? -1 : 1))[0];
  const bits = [g.title];
  if (g.status !== "open") bits.push(g.status);
  if (own.length > 0) bits.push(`${reached} of ${own.length} strategies reached`);
  if (next) bits.push(`next ${next.text} ${next.due}${next.due! < today ? `, ${daysBetween(next.due!, today)} day(s) late` : ""}`);
  if (g.due) bits.push(`due ${g.due}`);
  return bits.join(" · ");
}

function projectLine(p: Project): string {
  return [
    `project ${p.title}`,
    p.status ?? "no status",
    ...(p.owner ? [`owner ${p.owner.name}`] : []),
    p.nextMilestone ? `next ${p.nextMilestone.text} ${p.nextMilestone.due}` : "no next milestone",
    `${p.openTasks} open this week`,
    ...(p.inboxTasks ? [`${p.inboxTasks} in inbox`] : []),
    ...(p.problems.some((x) => x.severity === "error") ? [`${p.problems.length} problem(s)`] : []),
  ].join(" · ");
}

function noRoot(ctx: Context, plan: Plan): boolean {
  if (plan.root !== null) return false;
  const msg = "the plan is not set up: no note declares the vision (plan: root). Create Plan/Vision.md, or adopt a note with exo plan adopt <note> --as root circles=... values=...";
  if (ctx.json) ctx.printJson({ status: "ok", root: null, circles: [], problems: plan.problems, message: msg });
  else ctx.print(msg);
  return true;
}

async function outline(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { values: ["status"], command: "plan" });
  noArgs(a, "");
  const { plan } = await loadPlan(ctx);
  if (noRoot(ctx, plan)) return 0;
  const { year, circles, unplaced: outside } = planOutline(plan, a.values.get("status"));
  if (ctx.json) {
    ctx.printJson({ status: "ok", today: plan.today, root: plan.root, values: plan.values, year, now: plan.now, weeks: plan.weeks, circles, unplaced: outside, blindSpots: plan.blindSpots, problems: plan.problems });
    return 0;
  }
  ctx.print(`Plan · ${plan.today} · week ${plan.weeks.activeWeek ?? "none"}${weekNoteSuffix(plan)}`);
  ctx.print(`Values: ${plan.values.join(", ") || "none"}`);
  ctx.print(year === null ? `${plan.now.year}: no year note yet (exo plan period new ${plan.now.year})` : `${year.year}: ${year.statement ?? "no GPS goal written"}`);
  const q = plan.quarters.find((x) => x.id === plan.now.quarter);
  ctx.print(q === undefined ? `${plan.now.quarter}: no section yet` : `${q.heading}${q.focus ? ` · focus: ${q.focus}` : ""}`);
  for (const c of circles) {
    ctx.print("");
    ctx.print(c.circle);
    if (c.vision.length === 0 && c.goals.length === 0 && c.projects.length === 0) ctx.print("  nothing planned");
    for (const g of c.vision) ctx.print(`  ${g.horizon === "someday" ? "someday" : "five years"}: ${g.title}${g.due ? ` · ${g.due}` : ""}${g.status !== "open" ? ` · ${g.status}` : ""}`);
    for (const g of c.goals) {
      ctx.print(`  ${goalLine(g, plan.strategies, plan.today)}`);
      for (const p of g.projects) ctx.print(`    ${projectLine(p)}`);
    }
    for (const p of c.projects) ctx.print(`  ${projectLine(p)}`);
  }
  if (outside.length > 0) {
    ctx.print("");
    ctx.print("Without a circle");
    for (const p of outside) ctx.print(`  ${projectLine(p)}`);
  }
  if (plan.blindSpots.length > 0) {
    ctx.print("");
    ctx.print(`Blind spots: ${plan.blindSpots.length} (exo plan check --json lists them)`);
  }
  warnProblems(ctx, plan);
  return 0;
}

const HORIZONS = ["someday", "five-year", "year"];

async function goals(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { values: ["circle", "horizon", "year"], command: "plan goals" });
  noArgs(a, "goals");
  const horizon = a.values.get("horizon");
  if (horizon !== undefined && !HORIZONS.includes(horizon)) throw new UsageError(`--horizon must be one of ${HORIZONS.join(", ")}`);
  const { plan } = await loadPlan(ctx);
  const year = a.values.get("year");
  const list = plan.goals.filter(
    (g) => matches(g.circle, a.values.get("circle")) && (horizon === undefined || g.horizon === horizon) && (year === undefined || String(g.year) === year),
  );
  const rows = list.map((g) => {
    const own = plan.strategies.filter((s) => s.goalId === g.id);
    return { ...g, strategies: own, projects: plan.projects.filter((p) => p.servesId === g.id).map((p) => p.title) };
  });
  if (ctx.json) {
    ctx.printJson({ status: "ok", goals: rows });
    return 0;
  }
  ctx.print(
    formatMarkdownTable(
      ["goal", "horizon", "circle", "status", "due", "strategies", "projects"],
      rows.map((g) => [g.title, g.horizon === "year" ? `${g.year} ${g.kind}` : g.horizon, g.circle, g.status, g.due, g.strategies.length ? `${g.strategies.filter((s) => s.status === "done").length}/${g.strategies.length}` : null, g.projects.join(", ") || null]),
    ),
  );
  warnProblems(ctx, plan);
  return 0;
}

async function projects(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { values: ["circle", "status", "owner"], command: "plan projects" });
  noArgs(a, "projects");
  const { plan } = await loadPlan(ctx);
  const owner = a.values.get("owner");
  const list = plan.projects.filter(
    (p) => matches(p.circle, a.values.get("circle")) && matches(p.status, a.values.get("status")) && (owner === undefined || (p.owner !== null && normName(p.owner.name) === normName(owner))),
  );
  if (ctx.json) {
    ctx.printJson({ status: "ok", projects: list });
    return 0;
  }
  ctx.print(
    formatMarkdownTable(
      ["project", "circle", "serves", "status", "owner", "next milestone", "due", "open", "inbox", "problems"],
      list.map((p) => [p.title, p.circle, p.serves, p.status, p.owner?.name ?? null, p.nextMilestone?.text ?? null, p.nextMilestone?.due ?? null, p.openTasks, p.inboxTasks, p.problems.length || null]),
    ),
  );
  warnProblems(ctx, plan);
  return 0;
}

function commitmentLine(c: Commitment): string {
  return `${box(c.status)} ${c.text}${c.serves ? ` · serves ${c.serves}` : c.circle ? ` · ${c.circle}` : " · serves nothing"}`;
}

async function quarter(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { command: "plan quarter" });
  if (a.positional.length > 1) throw new UsageError("usage: exo plan quarter [<yyyy-Qn>]");
  const { plan } = await loadPlan(ctx);
  const id = (a.positional[0] ?? plan.now.quarter).toUpperCase().replace(/^(\d{4})-Q/, "$1-Q");
  const p = parsePeriod(id);
  if (p === null || p.kind !== "quarter") throw new UsageError(`"${a.positional[0]}" is not a quarter like 2026-Q4`);
  const listing = quarterListing(plan, id);
  const { section: q, commitments } = listing;
  const months = listing.months;
  const rocks = months.flatMap((m) => m.rocks);
  if (ctx.json) {
    ctx.printJson({ status: "ok", ...listing });
    return 0;
  }
  if (q === null) {
    ctx.print(`${id} has no plan yet: exo plan period new ${id}`);
    return 0;
  }
  ctx.print(`${id} · ${q.heading} (${q.path}:${q.line})`);
  ctx.print(`Focus: ${q.focus ?? "not written"}`);
  ctx.print(commitments.length ? "Commitments:" : "Commitments: none");
  for (const c of commitments) ctx.print(`  ${commitmentLine(c)}`);
  const start = (p.quarter - 1) * 3 + 1;
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  for (let m = start; m < start + 3; m++) {
    const mid = `${p.year}-${String(m).padStart(2, "0")}`;
    const sec = months.find((x) => x.id === mid);
    const n = rocks.filter((r) => r.period === mid).length;
    ctx.print(`${names[m - 1]}: ${sec === undefined ? "no section" : `${n} rock(s)`}`);
  }
  return 0;
}

async function month(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { command: "plan month" });
  if (a.positional.length > 1) throw new UsageError("usage: exo plan month [<yyyy-mm>]");
  const { plan } = await loadPlan(ctx);
  const id = a.positional[0] ?? plan.now.month;
  const p = parsePeriod(id);
  if (p === null || p.kind !== "month") throw new UsageError(`"${id}" is not a month like 2026-12`);
  const listing = monthListing(plan, id);
  const { section: m, rocks } = listing;
  if (ctx.json) {
    ctx.printJson({ status: "ok", ...listing });
    return 0;
  }
  if (m === null) {
    ctx.print(`${id} has no plan yet: exo plan period new ${id}`);
    return 0;
  }
  ctx.print(`${id} · ${m.heading} (${m.path}:${m.line})${m.focus ? ` · focus: ${m.focus}` : ""}`);
  if (rocks.length === 0) ctx.print("No rocks yet.");
  for (const r of rocks) ctx.print(`  ${commitmentLine(r)}`);
  return 0;
}

async function show(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { command: "plan show" });
  if (a.positional.length !== 1) throw new UsageError('usage: exo plan show "<year goal or project>"');
  const { plan } = await loadPlan(ctx);
  const found = findRecord(plan, a.positional[0]!);
  if (found.kind === "goal") {
    const g = found.record;
    const { strategies, commitments, projects: projectsOf } = goalDetail(plan, g);
    if (ctx.json) {
      ctx.printJson({ status: "ok", kind: "goal", record: g, strategies, commitments, projects: projectsOf });
      return 0;
    }
    ctx.print(`goal ${g.title} (${g.path}:${g.line})`);
    for (const [k, v] of [["horizon", g.horizon === "year" ? `${g.year} ${g.kind}` : g.horizon], ["circle", g.circle], ["status", g.status], ["due", g.due]] as const)
      if (v !== null && v !== undefined) ctx.print(`  ${k}: ${v}`);
    if (strategies.length) {
      ctx.print("  strategies:");
      for (const s of strategies) ctx.print(`    ${strategyLine(s, plan.today)}`);
    }
    if (commitments.length) {
      ctx.print("  served by:");
      for (const c of commitments) ctx.print(`    ${c.period} ${c.kind} ${box(c.status)} ${c.text}`);
    }
    for (const p of projectsOf) ctx.print(`  ${projectLine(p)}`);
    for (const p of g.problems) ctx.print(`  ${p.severity}: ${p.message}`);
    return 0;
  }
  const rec = found.record;
  const { milestones, tasks: openTasks, tickets } = projectDetail(plan, rec);
  if (ctx.json) {
    ctx.printJson({ status: "ok", kind: "project", record: rec, milestones, tasks: openTasks, tickets });
    return 0;
  }
  ctx.print(`project ${rec.title} (${rec.path})`);
  const props: [string, unknown][] = [
    ["circle", rec.circle], ["serves", rec.serves], ["status", rec.status], ["owner", rec.owner?.name], ["due", rec.due], ["outcome", rec.outcome],
    ["tracker", rec.tracker.join(", ")], ["inbox", rec.inbox], ["reviewed", rec.reviewed], ["aliases", rec.aliases.join(", ")],
  ];
  for (const [k, v] of props) if (v !== null && v !== undefined && v !== "") ctx.print(`  ${k}: ${String(v)}`);
  if (milestones.length) {
    ctx.print("  roadmap:");
    for (const m of milestones) ctx.print(`    ${box(m.status)} ${m.text}${m.due ? ` · ${m.due}` : " · no date"}`);
  }
  const week = openTasks.filter((t) => t.place === "week");
  const inbox = openTasks.filter((t) => t.place === "inbox");
  if (week.length) {
    ctx.print("  this week:");
    for (const t of week) ctx.print(`    ${t.handle}  ${box(t.status)} ${t.text}`);
  }
  if (inbox.length) {
    ctx.print("  inbox:");
    for (const t of inbox) ctx.print(`    ${t.handle}  ${box(t.status)} ${t.text}`);
  }
  if (tickets.length) {
    ctx.print("  tickets:");
    for (const t of tickets) ctx.print(`    ${t.key} ${t.title} · ${t.assignee?.name ?? "unassigned"} · ${t.state}${t.signals.length ? ` · ${t.signals.join(", ")}` : ""}`);
  }
  for (const p of rec.problems) ctx.print(`  ${p.severity}: ${p.message}`);
  return 0;
}

export function problemLine(p: Problem): string {
  return `${p.severity}: ${p.message}`;
}

async function check(ctx: Context, argv: string[]): Promise<number> {
  noArgs(parseArgs(argv, { command: "plan check" }), "check");
  const { plan } = await loadPlan(ctx);
  const outside = migrate.inventoryOf(ctx, plan);
  const problems = [...plan.problems];
  if (outside.length > 0) {
    const lines = outside.reduce((n, x) => n + x.open, 0);
    problems.push({
      severity: "warning",
      code: "outside-plan",
      message: `${outside.length} note(s) and ${lines} unchecked task line(s) are outside the plan; exo plan inventory lists them`,
    });
  }
  const errors = problems.filter((p) => p.severity === "error");
  const warnings = problems.filter((p) => p.severity === "warning");
  const code = checkStatus(problems);
  if (ctx.json) {
    ctx.printJson({ status: code === 0 ? "ok" : "failed", errors: errors.length, warnings: warnings.length, problems, blindSpots: plan.blindSpots });
    return code;
  }
  for (const p of [...errors, ...warnings]) ctx.print(problemLine(p));
  ctx.print(
    `${code === 0 ? "ok" : "FAILED"}: ${plan.goals.length} goal(s), ${plan.projects.length} project(s), ${plan.tasks.filter((t) => t.place !== "history").length} task(s); ${errors.length} error(s), ${warnings.length} warning(s)`,
  );
  return code;
}

async function review(ctx: Context, argv: string[]): Promise<number> {
  noArgs(parseArgs(argv, { command: "plan review" }), "review");
  const { plan, today } = await loadPlan(ctx);
  const due = reviewDue(plan, today);
  if (ctx.json) {
    ctx.printJson({ status: "ok", today, due });
    return 0;
  }
  if (due.length === 0) {
    ctx.print("Nothing is due for review.");
    return 0;
  }
  ctx.print(formatMarkdownTable(["project", "status", "reviewed", "days", "every"], due.map((d) => [d.title, d.status, d.reviewed ?? "never", d.days, d.interval])));
  return 0;
}

const TASK_STATUSES = ["todo", "started", "done", "dropped", "carried"];

async function tasks(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["all", "today"], values: ["project", "circle", "status", "older-than", "place", "day"], command: "plan tasks" });
  noArgs(a, "tasks");
  const { plan } = await loadPlan(ctx);
  const status = a.values.get("status");
  if (status !== undefined && !TASK_STATUSES.includes(status)) throw new UsageError(`--status must be one of ${TASK_STATUSES.join(", ")}`);
  const place = a.values.get("place");
  if (place !== undefined && !["week", "inbox", "unsorted"].includes(place)) throw new UsageError("--place must be week, inbox or unsorted");
  const olderRaw = a.values.get("older-than");
  const older = olderRaw === undefined ? undefined : Number(olderRaw);
  if (older !== undefined && (!Number.isInteger(older) || older < 0)) throw new UsageError("--older-than takes a whole number of days");
  if (a.flags.has("today") && a.values.has("day")) throw new UsageError("give --today or --day, not both");
  const day = a.flags.has("today") ? plan.today : a.values.get("day");
  if (day !== undefined && !isDate(day)) throw new UsageError(`--day ${day}: expected a date YYYY-MM-DD`);
  const project = a.values.has("project") ? findProject(plan, a.values.get("project")!) : undefined;
  const circle = a.values.has("circle") ? findCircle(plan, a.values.get("circle")!) : undefined;
  const base = (t: Task): boolean => {
    if (!a.flags.has("all") && t.place === "history") return false;
    if (status !== undefined ? t.status !== status : !a.flags.has("all") && !isOpen(t.status)) return false;
    if (place === "unsorted" ? !t.unsorted : place !== undefined && t.place !== place) return false;
    if (project && t.projectPath !== project.path) return false;
    if (circle && t.circle !== circle) return false;
    if (older !== undefined && (t.ageDays === null || t.ageDays <= older)) return false;
    return true;
  };
  let list: Task[] = plan.tasks.filter((t) => base(t) && (day === undefined || t.scheduled === day));
  if (older !== undefined) list = [...list].sort((x, y) => (y.ageDays ?? 0) - (x.ageDays ?? 0));
  const passed = day === undefined ? [] : dayListing(plan, day, project?.path).passed;
  if (ctx.json) {
    ctx.printJson({ status: "ok", today: plan.today, week: plan.weeks.activeWeek, ahead: plan.weeks.ahead, currentHasNote: plan.weeks.currentHasNote, ...(day ? { day } : {}), tasks: list, ...(day ? { passed } : {}) });
    return 0;
  }
  if (plan.weeks.ahead) ctx.warn(`note: tasks come from next week's note ${plan.weeks.activeWeek}; ${plan.weeks.current} still runs until Sunday`);
  else if (!plan.weeks.currentHasNote) ctx.warn(`note: the current week ${plan.weeks.current} has no note yet; tasks come from ${plan.weeks.activeWeek ?? "no week"}`);
  ctx.print(
    formatMarkdownTable(
      ["handle", "status", "task", "project or circle", "place", "age", "scheduled", "due", "owner", "ticket"],
      list.map((t) => [
        t.handle, t.status, t.text, t.project ?? t.circle ?? (t.label ? `unsorted: ${t.label}` : "unsorted"), t.place, ageText(t.ageDays), t.scheduled, t.due,
        t.owner?.name ?? null, t.ticket?.key ?? null,
      ]),
    ),
  );
  if (day !== undefined && passed.length > 0) {
    ctx.print("");
    ctx.print(`Days that passed (${passed.length}):`);
    ctx.print(formatMarkdownTable(["handle", "task", "project or circle", "scheduled", "days"], passed.map((t) => [t.handle, t.text, t.project ?? t.circle, t.scheduled, t.daysPassed])));
  }
  return 0;
}

// --- writing ---------------------------------------------------------------------------------------

const PROJECT_KEYS = ["title", "circle", "serves", "status", "owner", "due", "outcome", "tracker", "inbox", "reviewed", "aliases"];
const ROOT_KEYS = ["title", "circles", "values", "tasks_heading"];
const YEAR_KEYS = ["title", "year"];
const LIST_KEYS = new Set(["aliases", "tracker", "circles", "values"]);

/** A `key=value` argument as a YAML value; lists are comma-separated, `key=` removes the property. */
function propValue(key: string, raw: string): string | null {
  if (raw === "") return null;
  if (LIST_KEYS.has(key))
    return yamlValue(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s !== ""),
    );
  if ((key === "due" || key === "reviewed") && !isDate(raw)) throw new UsageError(`${key}=${raw}: expected a real date YYYY-MM-DD; nothing changed`, { code: "bad-date" });
  if (key === "year") {
    if (!/^\d{4}$/.test(raw)) throw new UsageError(`year=${raw}: expected a calendar year like 2027`);
    return raw;
  }
  return yamlValue(raw);
}

function allowedKeys(kind: string): string[] {
  return kind === "project" ? PROJECT_KEYS : kind === "root" ? ROOT_KEYS : kind === "year" ? YEAR_KEYS : [];
}

/** Problems of one note in a plan built with the edit applied, minus those it had before. */
function newProblems(before: Plan, after: Plan, path: string): Problem[] {
  const key = (p: Problem): string => `${p.code}\u0000${p.field ?? ""}\u0000${p.message}`;
  const old = new Set(before.problems.filter((p) => p.file === path || p.message.includes(path)).map(key));
  return after.problems.filter((p) => p.severity === "error" && (p.file === path || p.message.includes(path)) && !old.has(key(p)));
}

export function report(ctx: Context, written: string[], payload: Record<string, unknown>, line: string): void {
  if (ctx.json) ctx.printJson({ status: "ok", written, ...payload });
  else {
    ctx.print(line);
    if (written.length > 0) ctx.print(`Changed ${written.join(", ")}; not committed (the next sync picks it up).`);
  }
}

function projectNote(title: string, today: string, props: [string, string | null][]): string {
  return [
    "---",
    `title: ${yamlValue(title)}`,
    `created: ${today}`,
    `updated: ${today}`,
    "type: project",
    "tags: [project]",
    "ai_page: true",
    "plan: project",
    ...props.filter(([k, v]) => v !== null && k !== "title").map(([k, v]) => `${k}: ${v}`),
    "---",
    methodLine("project"),
    "",
    `# ${title}`,
    "",
    "## Roadmap",
    "",
  ].join("\n");
}

function safeFileName(title: string): string {
  const s = title.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();
  if (s === "" || s === "." || s === "..") throw new UsageError(`cannot make a file name from "${title}"; give --path`);
  return s;
}

async function create(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { values: ["path"], props: true, command: "plan new" });
  const [kind, title] = a.positional;
  if (kind !== "project" || title === undefined || a.positional.length !== 2)
    throw new UsageError('usage: exo plan new project "<title>" [key=value...] [--path <note>] (years and months: exo plan period new)');
  const loaded = await loadPlan(ctx);
  const props: [string, string | null][] = [];
  for (const [k, v] of a.props) {
    if (!PROJECT_KEYS.includes(k)) throw new UsageError(`${k} is not a property of a project; allowed: ${PROJECT_KEYS.join(", ")}`);
    props.push([k, propValue(k, v)]);
  }
  if (!props.some(([k]) => k === "status")) props.push(["status", "active"]);
  const path = a.values.get("path") ?? `Projects/${safeFileName(title)}/${safeFileName(title)}.md`;
  if (!path.endsWith(".md") || path.startsWith("/") || path.split("/").includes("..")) throw new UsageError(`--path must be a vault-relative .md path, got ${path}`);
  const text = projectNote(title, loaded.today, props);
  const bad = newProblems(loaded.plan, planWith(loaded, new Map([[path, text]])), path);
  if (bad.length > 0) throw new UsageError(`the new project would not be valid; nothing written:\n${bad.map((p) => `  ${p.message}`).join("\n")}`, { code: "invalid-record" });
  const { written } = await editNotes(ctx, (tx) => tx.create(path, text));
  report(ctx, written, { kind, title, path }, `Created project ${title} at ${path}.`);
  return 0;
}

async function adopt(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { values: ["as"], props: true, command: "plan adopt" });
  const as = a.values.get("as");
  if (a.positional.length !== 1 || as === undefined) throw new UsageError("usage: exo plan adopt <note> --as root|year|project [key=value...]");
  if (as !== "root" && as !== "year" && as !== "project") throw new UsageError("--as must be root, year or project");
  const path = a.positional[0]!.replace(/^\.\//, "");
  const loaded = await loadPlan(ctx);
  const keys = allowedKeys(as);
  const entries: [string, string | null][] = [["plan", as]];
  for (const [k, v] of a.props) {
    if (!keys.includes(k)) throw new UsageError(`${k} is not a property of a ${as === "root" ? "vision" : as}; allowed: ${keys.join(", ")}`);
    entries.push([k, propValue(k, v)]);
  }
  const level: MethodLevel = as === "root" ? "root" : as;
  const { result, written } = await editNotes(ctx, (tx) => {
    const text = tx.read(path);
    if (text === null) throw new UsageError(`${path} does not exist`, { code: "no-note" });
    const existing = parsePlanNote(path, text);
    if (existing !== null && existing.kind !== "invalid") throw new UsageError(`${path} is already a plan note (plan: ${existing.kind}); change it with exo plan set`);
    const r = setProperties(text, entries, path);
    if (!r.ok) throw new UsageError(r.problem.message, { code: r.problem.code });
    const withMethod = ensureMethodLine(r.edit.text, level).text;
    const bad = newProblems(loaded.plan, planWith(loaded, new Map([[path, withMethod]])), path);
    if (bad.length > 0) throw new UsageError(`adopting ${path} as ${as} would leave errors; nothing written:\n${bad.map((p) => `  ${p.message}`).join("\n")}`, { code: "invalid-record" });
    tx.write(path, withMethod);
    return r.edit;
  });
  report(ctx, written, { path, as, linesChanged: result.inserted.length + 1 }, `Adopted ${path} as ${as}: its front matter gained the plan properties and its body the method line.`);
  return 0;
}

async function set(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { props: true, command: "plan set" });
  if (a.positional.length !== 1 || a.props.length === 0) throw new UsageError('usage: exo plan set "<project | vision>" key=value...');
  const loaded = await loadPlan(ctx);
  const ref = a.positional[0]!;
  let path: string;
  let kind: "project" | "root";
  let title: string;
  if (["vision", "root"].includes(normName(ref)) && loaded.plan.root !== null) {
    path = loaded.plan.root.path;
    kind = "root";
    title = loaded.plan.root.title;
  } else {
    const found = findRecord(loaded.plan, ref);
    if (found.kind === "goal") throw new UsageError(`${found.record.title} is a year goal; it lives in ${found.record.path}, which Alex edits himself`, { code: "not-a-note-record" });
    path = found.record.path;
    kind = "project";
    title = found.record.title;
  }
  const keys = allowedKeys(kind);
  const entries: [string, string | null][] = [];
  for (const [k, v] of a.props) {
    if (!keys.includes(k)) throw new UsageError(`${k} is not a property of a ${kind === "root" ? "vision" : kind}; allowed: ${keys.join(", ")}`);
    entries.push([k, propValue(k, v)]);
  }
  entries.push(["updated", loaded.today]);
  const { written } = await editNotes(ctx, (tx) => {
    const text = tx.read(path);
    if (text === null) throw new UsageError(`${path} no longer exists`);
    const r = setProperties(text, entries, path);
    if (!r.ok) throw new UsageError(r.problem.message, { code: r.problem.code });
    const bad = newProblems(loaded.plan, planWith(loaded, new Map([[path, r.edit.text]])), path);
    if (bad.length > 0) throw new UsageError(`nothing changed:\n${bad.map((p) => `  ${p.message}`).join("\n")}`, { code: "invalid-value" });
    tx.write(path, r.edit.text);
  });
  const changed = a.props.map(([k, v]) => (v === "" ? `${k} removed` : `${k}=${v}`)).join(", ");
  report(ctx, written, { kind, record: title, path, set: Object.fromEntries(a.props) }, `${kind === "root" ? "vision" : kind} ${title}: ${changed}.`);
  return 0;
}

async function milestone(ctx: Context, argv: string[]): Promise<number> {
  const sub = argv[0];
  const a = parseArgs(argv.slice(1), { values: ["due"], command: "plan milestone" });
  if ((sub !== "add" && sub !== "done" && sub !== "due") || a.positional.length !== 2)
    throw new UsageError('usage: exo plan milestone add <project> "<text>" --due <date> | exo plan milestone done <project> "<text>" | exo plan milestone due <project> "<text>" --due <date>');
  const loaded = await loadPlan(ctx);
  const project = findProject(loaded.plan, a.positional[0]!);
  const text = a.positional[1]!.trim();
  if (sub === "add") {
    const due = a.values.get("due");
    if (due === undefined || !isDate(due)) throw new UsageError("--due takes a real date YYYY-MM-DD; nothing changed", { code: "bad-date" });
    if (text === "" || /[\r\n]/.test(text)) throw new UsageError("the milestone needs a one-line text");
    const line = `- [ ] ${text} [due:: ${due}]`;
    const { written } = await editNotes(ctx, (tx) => {
      const note = tx.read(project.path);
      if (note === null) throw new UsageError(`${project.path} no longer exists`);
      const r = addToSection(note, "Roadmap", [line], project.path);
      if (!r.ok) throw new UsageError(r.problem.message);
      tx.write(project.path, r.edit.text);
    });
    report(ctx, written, { project: project.title, milestone: text, due }, `Milestone added to ${project.title}: ${text} on ${due}.`);
    return 0;
  }
  const due = a.values.get("due");
  if (sub === "done" && due !== undefined) throw new UsageError("--due is for milestone add and milestone due");
  if (sub === "due" && (due === undefined || !isDate(due))) throw new UsageError("--due takes a real date YYYY-MM-DD; nothing changed", { code: "bad-date" });
  const want = normName(text);
  const open = loaded.plan.milestones.filter((m) => m.projectPath === project.path && isOpen(m.status));
  const exact = open.filter((m) => normName(m.text) === want);
  const hits = exact.length > 0 ? exact : open.filter((m) => normName(m.text).includes(want));
  if (hits.length !== 1)
    throw new UsageError(
      hits.length === 0
        ? `no open milestone of ${project.title} matches "${text}"`
        : `"${text}" matches ${hits.length} milestones of ${project.title}: ${hits.map((m) => m.text).join("; ")}; nothing changed`,
    );
  const m = hits[0]!;
  if (sub === "due") {
    const { written } = await editNotes(ctx, (tx) => {
      const note = tx.read(project.path);
      if (note === null) throw new UsageError(`${project.path} no longer exists`);
      const lines = splitLines(note);
      const at = lines.findIndex((l) => l.raw === m.raw);
      if (at < 0) throw new UsageError(`the milestone line "${m.raw}" changed in ${project.path}; nothing changed. Run the command again`, { code: "stale-line" });
      tx.write(project.path, lines.map((l, k) => (k === at ? setField(l.raw, "due", due!) : l.raw) + l.eol).join(""));
    });
    report(ctx, written, { project: project.title, milestone: m.text, from: m.due, due }, `Milestone of ${project.title} moved: ${m.text}, ${m.due ?? "no date"} → ${due}.`);
    return 0;
  }
  const { written } = await editNotes(ctx, (tx) => {
    const note = tx.read(project.path);
    if (note === null) throw new UsageError(`${project.path} no longer exists`);
    const at = splitLines(note).findIndex((l) => l.raw === m.raw);
    if (at < 0) throw new UsageError(`the milestone line "${m.raw}" changed in ${project.path}; nothing changed. Run the command again`, { code: "stale-line" });
    const r = setTaskStatus(note, at, m.raw, "done", loaded.today, project.path);
    if (!r.ok) throw new UsageError(r.problem.message, { code: r.problem.code });
    tx.write(project.path, r.edit.text);
  });
  report(ctx, written, { project: project.title, milestone: m.text, completion: loaded.today }, `Milestone reached: ${m.text} (${project.title}) on ${loaded.today}.`);
  return 0;
}

async function period(ctx: Context, argv: string[]): Promise<number> {
  const a = parseArgs(argv, { flags: ["dry-run"], command: "plan period" });
  if (a.positional[0] !== "new" || a.positional.length !== 2) throw new UsageError("usage: exo plan period new <yyyy | yyyy-Qn | yyyy-mm>");
  const ref = parsePeriod(a.positional[1]!);
  if (ref === null) throw new UsageError(`"${a.positional[1]}" is not a year (2027), a quarter (2027-Q1) or a month (2027-01)`);
  const loaded = await loadPlan(ctx);
  const existing = loaded.plan.years.find((y) => y.year === ref.year);
  const path = existing?.path ?? `${YEARS_DIR}/${ref.year}.md`;
  const id = a.positional[1]!.toUpperCase();
  const { result, written } = await editNotes(
    ctx,
    (tx) => {
      const created: string[] = [];
      let text = tx.read(path);
      if (text === null) {
        text = newYearText(ref.year, loaded.today);
        created.push(String(ref.year));
        if (ref.kind === "year") {
          tx.create(path, text);
          return { created, text };
        }
      } else if (ref.kind === "year") throw new UsageError(`${path} exists; nothing written`, { code: "exists" });
      const r = scaffoldPeriod(text, ref, path);
      if (!r.ok) throw new UsageError(r.problem.message, { code: r.problem.code });
      created.push(...r.created);
      if (created.includes(String(ref.year))) tx.create(path, r.edit.text);
      else tx.write(path, r.edit.text);
      return { created, text: r.edit.text };
    },
    { dryRun: a.flags.has("dry-run") },
  );
  report(ctx, written, { period: id, path, created: result.created, dryRun: a.flags.has("dry-run") }, `${a.flags.has("dry-run") ? "Would add" : "Added"} to ${path}: ${result.created.join(", ")}.`);
  return 0;
}
