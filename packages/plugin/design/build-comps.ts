// Builds the static Map comps (design.md decision 18) from snapshots of real plan data.
// Usage: bun packages/plugin/design/build-comps.ts
// Input: design/data/*.json (exo plan --json, exo plan quarter|month --json, exo plan delegated --by person --json,
// exo plan show "AI powered SDLC" --json, and week-open.json). Output: design/comps/*.html, light and dark.
// Both folders are git-ignored: they hold personal plan data.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = import.meta.dir;
const OUT = join(DIR, "comps");
const read = (f: string): any => JSON.parse(readFileSync(join(DIR, "data", f), "utf8"));
const plan = read("plan.json");
const del = read("delegated.json");
const quarter = read("quarter.json");
const month = read("month.json");
const week = read("week-open.json");
const sdlc = read("node-pipeline.json");
const URLS: Record<string, string> = read("ticket-urls.json");
const TODAY: string = plan.today;

// ---- text ------------------------------------------------------------------------------------
const esc = (s: unknown) =>
  String(s ?? "").replace(/(\w)'(\w)/g, "$1’$2").replace(/'([^']*)'/g, "‘$1’").replace(/"([^"]*)"/g, "“$1”").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clean = (s: string) =>
  String(s ?? "")
    .replace(/\s*→\s*\[\[[^\]]*\]\]\s*$/, "")
    .replace(/\[\[[^|\]]*\|([^\]]*)\]\]/g, "$1")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s*\[[a-z]+::[^\]]*\]/g, "")
    .trim();
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (iso?: string | null) => {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const near = y === Number(TODAY.slice(0, 4)) || Math.abs(Date.parse(iso.slice(0, 10)) - Date.parse(TODAY)) <= 300 * 86400000;
  return `${MONTHS[m - 1]} ${d}${near ? "" : `, ${y}`}`;
};
// Tracker states typed in capitals (Jira's "IN OBSERVATION") are shown in sentence case.
const sentence = (s: string) => (s && s === s.toUpperCase() && /[A-Z]{3}/.test(s) ? s.charAt(0) + s.slice(1).toLowerCase() : s);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- glyphs: shape carries the state, colour repeats it ----------------------------------------
const SPRITE = `<svg style="position:absolute;width:0;height:0" aria-hidden="true" focusable="false">
<symbol id="i-todo" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75"/></symbol>
<symbol id="i-backlog" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75" stroke-dasharray="2 2.5"/></symbol>
<symbol id="i-started" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75"/><path class="fill" d="M8 4.25a3.75 3.75 0 0 1 0 7.5z"/></symbol>
<symbol id="i-done" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75"/><path d="M5.4 8.2l1.8 1.8 3.4-3.7"/></symbol>
<symbol id="i-cancel" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75"/><path d="M5.6 10.4l4.8-4.8"/></symbol>
<symbol id="i-root" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75"/><circle class="fill" cx="8" cy="8" r="2.4"/></symbol>
<symbol id="i-ring" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75"/><circle cx="8" cy="8" r="2.6"/></symbol>
<symbol id="i-goal" viewBox="0 0 16 16"><path d="M8 2.25 13.75 8 8 13.75 2.25 8z"/></symbol>
<symbol id="i-five" viewBox="0 0 16 16"><path d="M8 2.25 13.75 8 8 13.75 2.25 8z"/><path d="M4.75 8h6.5"/></symbol>
<symbol id="i-none" viewBox="0 0 16 16"><path d="M8 2.25 13.75 8 8 13.75 2.25 8z" stroke-dasharray="2 2.2"/></symbol>
<symbol id="i-ms" viewBox="0 0 16 16"><path d="M8 3.25 12.75 8 8 12.75 3.25 8z"/></symbol>
<symbol id="i-ms-done" viewBox="0 0 16 16"><path d="M8 3.25 12.75 8 8 12.75 3.25 8z"/><path class="fill" d="M8 5.5 10.5 8 8 10.5 5.5 8z"/></symbol>
<symbol id="i-p-focus" viewBox="0 0 16 16"><rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2.5"/><rect class="fill" x="5.25" y="5.25" width="5.5" height="5.5" rx="1.2"/></symbol>
<symbol id="i-p-active" viewBox="0 0 16 16"><rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2.5"/><path d="M5.5 10.5h5"/></symbol>
<symbol id="i-p-maintain" viewBox="0 0 16 16"><rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2.5"/></symbol>
<symbol id="i-warn" viewBox="0 0 16 16"><path d="M8 2.6 13.9 13H2.1z"/><path d="M8 6.6v3"/><circle class="fill" cx="8" cy="11.3" r=".85"/></symbol>
<symbol id="i-clock" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75"/><path d="M8 5v3.2l2.1 1.3"/></symbol>
<symbol id="i-pause" viewBox="0 0 16 16"><path d="M6 4.5v7M10 4.5v7"/></symbol>
<symbol id="i-moved" viewBox="0 0 16 16"><path d="M4.5 11.5l7-7M6.5 4.5h5v5"/></symbol>
<symbol id="i-still" viewBox="0 0 16 16"><path d="M3.5 8h9"/></symbol>
<symbol id="i-chev" viewBox="0 0 16 16"><path d="M6 3.5 10.5 8 6 12.5"/></symbol>
<symbol id="i-search" viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.25"/><path d="M10.2 10.2 13.5 13.5"/></symbol>
<symbol id="i-plus" viewBox="0 0 16 16"><path d="M8 3.25v9.5M3.25 8h9.5"/></symbol>
<symbol id="i-pull" viewBox="0 0 16 16"><path d="M8 2.5v7M5 6.5l3 3 3-3M2.75 10.5v2.75h10.5V10.5"/></symbol>
<symbol id="i-error" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.75"/><path d="M8 5v3.5"/><circle class="fill" cx="8" cy="10.9" r=".85"/></symbol>
<symbol id="i-out" viewBox="0 0 16 16"><path d="M9.5 2.75h3.75V6.5M13.25 2.75 8 8M11.5 9.5v3.75H2.75V4.5H6.5"/></symbol>
</svg>`;
const g = (name: string, cls = "", label = "") =>
  `<svg class="g ${cls}" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>${label ? `<span class="sr">${esc(label)}</span>` : ""}`;
const stateGlyph = (t: string, label = true) => {
  const map: Record<string, [string, string, string]> = {
    backlog: ["backlog", "", "Backlog"], todo: ["todo", "", "To do"], unstarted: ["todo", "", "To do"],
    started: ["started", "started", "In progress"], done: ["done", "done", "Done"], completed: ["done", "done", "Done"],
    cancelled: ["cancel", "", "Cancelled"], canceled: ["cancel", "", "Cancelled"], dropped: ["cancel", "", "Dropped"],
  };
  const [n, c, l] = map[t] ?? map.todo;
  return g(n, c, label ? l : "");
};
// Groups and folded rows use the browser's own disclosure: they fold with no script, from the
// keyboard too, and the plugin keeps the same markup.
const group = (head: string, body: string, open = true) =>
  `<details class="group"${open ? " open" : ""}><summary class="group-h">${g("chev", "chev")}${head}</summary>${body}</details>`;
const foldRow = (glyph: string, label: string, rows: string, end = "", cls = "more") =>
  `<li class="fold-row"><details><summary class="row ${cls}">${glyph}<span class="t">${label}</span><span class="end">${end}${g("chev", "chev")}</span></summary><ul class="rows">${rows}</ul></details></li>`;
const projGlyph = (s: string) => g(s === "focus" ? "p-focus" : s === "active" ? "p-active" : "p-maintain", "ink", `Project, ${s}`);

// ---- the plan model the views read ---------------------------------------------------------------
const circles: any[] = plan.circles;
const goals = circles.flatMap((c) => c.goals);
const blind: any[] = plan.blindSpots;
const flagFor = (kind: string, subject: string) => blind.find((b) => b.kind === kind && b.subject === subject);
const goalFlag = (goal: any) => flagFor("goal-nothing-this-quarter", goal.key ?? goal.title) ?? flagFor("goal-nothing-this-quarter", goal.title);
const delegatedBy = new Map<string, number>();
for (const grp of del.groups) for (const it of grp.items) delegatedBy.set(it.project, (delegatedBy.get(it.project) ?? 0) + 1);
const weekOpen = (project: string) => week.open.filter((t: any) => t.project === project);
const goalOfProject = new Map<string, any>();
for (const goal of goals) for (const p of goal.projects) goalOfProject.set(p.title, goal);
const movedGoal = (goalTitle: string) =>
  goals.find((x) => x.title === goalTitle)?.projects.some((p: any) => (week.moved14[p.title] ?? 0) > 0) ?? false;

// ---- the shell -----------------------------------------------------------------------------------
type View = "strategic" | "operational" | "delegated" | "node";
const VIEWS: [View, string, string][] = [
  ["strategic", "Strategic", "1"],
  ["operational", "Operational", "2"],
  ["delegated", "Delegated", "3"],
];
let MODE: "light" | "dark" = "light";
const href = (page: string) => `${page}${MODE === "dark" ? "-dark" : ""}.html`;

function shell(o: { view: View; title: string; desc: string; trail: { label: string; page?: string }[]; body: string }) {
  const tabs = VIEWS.map(
    ([v, label, key]) =>
      `<a href="${href(v)}"${o.view === v ? ' aria-current="page"' : ""}>${label} <kbd>${key}</kbd></a>`,
  ).join("");
  const trail = o.trail
    .map((t, i) => {
      const last = i === o.trail.length - 1;
      const sep = i > 0 ? g("chev") : "";
      const up = !last && i < o.trail.length - 2 ? ' class="up"' : "";
      return `<li${up}>${sep}${last ? `<span aria-current="page" title="${esc(t.label)}">${esc(t.label)}</span>` : `<a href="${href(t.page ?? "strategic")}" title="${esc(t.label)}">${esc(t.label)}</a>`}</li>`;
    })
    .join("");
  return `<!doctype html>
<html lang="en" data-mode="${MODE}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.desc)}">
<link rel="stylesheet" href="../map.css">
</head>
<body>
${SPRITE}
<div class="exo-map">
<header class="bar">
<nav class="seg" aria-label="Views">${tabs}</nav>
<nav class="crumbs" aria-label="Trail"><ol class="trail">${trail}</ol></nav>
<div class="bar-end">
<label class="field">${g("search")}<span class="sr">Filter the map</span><input type="search" name="filter" placeholder="Filter" autocomplete="off"><kbd>/</kbd></label>
<button class="btn btn-primary" type="button">${g("plus")}<span class="label">Add task</span><kbd>N</kbd></button>
</div>
</header>
${o.body}
</div>
</body>
</html>
`;
}

// ---- blind spots -------------------------------------------------------------------------------
function blindList() {
  const goalTitle = (s: string) => goals.find((x) => x.key === s || x.title === s)?.title ?? s;
  const direction = blind
    .filter((b) => b.kind === "goal-nothing-this-quarter" || b.kind === "circle-empty")
    .map((b) =>
      b.kind === "circle-empty"
        ? { t: b.subject, m: "No year goal and no project" }
        : { t: goalTitle(b.subject), m: `Nothing planned in ${plan.now.quarter.slice(5)}` },
    );
  const idle = blind
    .filter((b) => b.kind === "project-idle")
    .map((b) => ({ t: b.subject, m: /in focus/.test(b.message) ? "In focus, no task this week, no ticket moving" : "Active, no task this week, no ticket moving" }));
  const tickets = blind.filter((b) => b.kind === "ticket-attention").length;
  const row = (r: { t: string; m: string }, page = "node") =>
    `<li><a class="bs" href="${href(page)}" title="${esc(r.t)}">${g("warn", "warn", "Blind spot")}<span class="t">${esc(fit(r.t, 216, 13, 2).text)}</span><span class="m">${esc(r.m)}</span></a></li>`;
  return {
    count: blind.length,
    html: `<h3>Direction ${direction.length}</h3><ul>${direction.map((r) => row(r)).join("")}</ul>
<h3>Execution ${idle.length + tickets}</h3><ul>${idle.map((r) => row(r)).join("")}${row({ t: `${tickets} delegated tickets`, m: "Overdue or stalled, worst first in Delegated" }, "delegated")}</ul>`,
  };
}
const panel = (inner?: string) => {
  const b = blindList();
  return `<aside class="panel" aria-label="Blind spots"><div class="panel-h"><h2>Blind spots</h2><span class="n">${inner === undefined ? b.count : ""}</span></div>${inner ?? b.html}</aside>`;
};
const phoneBlind = (inner?: string) => {
  const b = blindList();
  return `<details class="bs-phone"><summary>${g("chev", "chev")}<h2>Blind spots</h2><span class="n">${inner === undefined ? b.count : ""}</span></summary><div>${inner ?? b.html}</div></details>`;
};

// ---- the mind map ------------------------------------------------------------------------------
type Kind = "vision" | "circle" | "goal" | "five" | "none" | "project" | "task" | "item";
interface N {
  kind: Kind; col: number; title: string; key?: string; glyph: string; meta: string[]; right: string; flag?: string;
  page: string; kids: N[]; sel?: boolean; on?: boolean; x?: number; y?: number; h?: number;
  shown?: string; lines?: number; om?: string; max?: number;
}
// Columns: the vision's root dot, circles, year goals, projects, this week. With the 32px gaps they
// fill the 960px the region has at 1280 beside the panel. The plugin spreads extra width over them.
const YEAR_COLW = [16, 168, 232, 200, 216];
// The quarter and month horizons end at their commitments or rocks, which take the rest of the width.
const HORIZON_COLW = [16, 168, 232, 448];
let COLW = YEAR_COLW;
const GAP = 32;
const TOP = 28;
const colX = (c: number) => COLW.slice(0, c).reduce((a, b) => a + b, 0) + c * GAP;
// Text in the tree is never clipped by CSS: a title gets two lines and a meta line one, and longer
// text is cut at a word with an ellipsis here, so the page holds exactly what it paints. The full
// text is in the title attribute and on the node page. The plugin measures with canvas measureText;
// the comps sum the same measurements from charw.json (no kerning, plus 3%), so a cut title never
// needs more lines than it was given.
const CHARW = JSON.parse(readFileSync(join(DIR, "charw.json"), "utf8"));
const textW = (t: string, px: number, bold = false) => {
  const table = CHARW[`${px}/${bold ? 600 : 400}`];
  return [...t].reduce((a, c) => a + (table[c] ?? px * 0.7), 0) * 1.03;
};
function wrap(t: string, w: number, px: number, bold = false): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of t.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (textW(next, px, bold) <= w || !line) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}
function fit(t: string, w: number, px: number, max: number, bold = false): { text: string; lines: number } {
  const lines = wrap(t, w, px, bold);
  if (lines.length <= max) return { text: t, lines: lines.length };
  const kept = lines.slice(0, max);
  let last = kept[max - 1];
  while (last.includes(" ") && textW(`${last}…`, px, bold) > w) last = last.slice(0, last.lastIndexOf(" "));
  kept[max - 1] = `${last.replace(/[\s,;:—-]+$/, "")}…`;
  return { text: kept.join(" "), lines: max };
}
const cut = (t: string, w: number) => fit(t, w, 12, 1).text;
const innerW = (col: number) => COLW[col] - 36;
const metaCut = (t: string, col: number, fixed: string) => {
  const shown = cut(t, innerW(col) - (fixed ? textW(fixed, 12) + 8 : 0));
  return `<span${shown === t ? "" : ` title="${esc(t)}"`}>${esc(shown)}</span>`;
};
function prepare(n: N) {
  if (n.kind !== "vision") {
    const w = innerW(n.col) - (n.flag ? 18 : 0);
    const r = fit(`${n.key ?? ""}${n.title}`, w, 13, n.max ?? 2, n.kind === "circle");
    n.shown = r.text.slice((n.key ?? "").length);
    n.lines = r.lines;
  }
  n.kids.forEach(prepare);
}
const height = (n: N) => (n.kind === "vision" ? 28 : 8 + 20 * n.lines! + 16 * n.meta.length);

function projectNode(p: any): N {
  const m = p.nextMilestone;
  const late = m?.due && m.due < TODAY;
  const today = m?.due === TODAY;
  const when = m ? `${late ? "overdue " : ""}${today ? "today" : fmt(m.due)}` : "";
  const mline = m ? metaCut(clean(m.text), 3, "") : `<span>No milestone</span>`;
  const whenSpan = m ? `<span${late || today ? ' class="late"' : ""}>${esc(when)}</span>` : "";
  const open = weekOpen(p.title);
  const tickets = delegatedBy.get(p.title) ?? 0;
  const idle = flagFor("project-idle", p.title);
  // Counts that are zero say nothing, and an idle project already carries its blind-spot triangle.
  // The week's tasks are drawn in the next column, so the node does not count them again.
  const counts = [tickets ? plural(tickets, "ticket") : "", p.inboxTasks ? `${p.inboxTasks} inbox` : ""].filter(Boolean);
  return {
    kind: "project", col: 3, title: p.title, glyph: projGlyph(p.status), page: p.title === "Plinth" ? "node-empty" : "node",
    meta: [mline, ...(whenSpan || counts.length ? [whenSpan + counts.map((c) => `<span>${c}</span>`).join("")] : [])],
    om: m ? `<span class="trunc">${esc(clean(m.text))}</span><span${late || today ? ' class="late"' : ""}>${esc(when)}</span>` : "",
    right: open.length ? `${open.length} this week` : `${p.inboxTasks} inbox`,
    flag: idle?.message,
    kids: open.map((t: any) => ({ kind: "task", col: 4, title: t.text, glyph: "", meta: [], right: "", page: "node", kids: [] }) as N),
  };
}
function goalNode(goal: any): N {
  const s: any[] = goal.strategies ?? [];
  const reached = s.filter((x) => x.status === "done").length;
  const next = s.find((x) => x.status !== "done");
  const late = next?.due && next.due < TODAY;
  const key = goal.key ? `${goal.key} ` : "";
  const title = goal.key ? goal.title.replace(new RegExp(`^${goal.key}\\s+`), "") : goal.title;
  return {
    kind: "goal", col: 2, key, title, glyph: g("goal", "ink", "Year goal"), page: "node",
    meta: [
      `<span>${reached} of ${s.length} reached</span>${goal.due ? `<span class="d">by ${esc(fmt(goal.due))}</span>` : ""}`,
      next ? `${metaCut(`Next ${clean(next.text)}`, 2, `${late ? "overdue " : ""}${fmt(next.due)}`)}<span class="d${late ? " late" : ""}">${late ? "overdue " : ""}${esc(fmt(next.due))}</span>` : `<span>Every strategy reached</span>`,
    ],
    right: `${reached} of ${s.length}`,
    om: next ? `<span class="trunc">Next ${esc(clean(next.text))}</span><span${late ? ' class="late"' : ""}>${late ? "overdue " : ""}${esc(fmt(next.due))}</span>` : "",
    flag: goalFlag(goal)?.message,
    kids: goal.projects.map(projectNode),
  };
}
function buildTree(): N {
  const kids: N[] = circles.map((c) => {
    const five = c.vision.filter((v: any) => v.horizon === "five-year");
    const k: N[] = [...c.goals.map(goalNode), ...c.projects.map(projectNode)];
    k.push(...five.map((v: any) => ({ kind: "five", col: 2, title: v.title, glyph: g("five", "", "Five-year goal"), meta: ["<span>Five-year goal</span>"], right: "5 years", page: "node", kids: [], max: 1 }) as N));
    const nGoals = c.goals.length;
    const nProjects = c.projects.length + c.goals.reduce((a: number, x: any) => a + x.projects.length, 0);
    return {
      kind: "circle", col: 1, title: c.circle, glyph: g("ring", "ink", "Circle"), page: "node",
      meta: [`<span>${nGoals || nProjects ? `${plural(nGoals, "goal")}, ${plural(nProjects, "project")}` : "Nothing planned"}</span>`],
      right: nGoals || nProjects ? plural(nGoals + nProjects, "branch", "branches") : "",
      flag: flagFor("circle-empty", c.circle)?.message,
      kids: k,
    } as N;
  });
  return { kind: "vision", col: 0, title: "Vision", glyph: g("root", "ink"), meta: [], right: "", page: "strategic", kids };
}
function select(root: N, goalKey: string) {
  const biz = root.kids.find((c) => c.kids.some((k) => k.key === `${goalKey} `))!;
  const goal = biz.kids.find((k) => k.key === `${goalKey} `)!;
  root.on = biz.on = true;
  goal.sel = true;
  const mark = (n: N) => { n.on = true; n.kids.forEach(mark); };
  goal.kids.forEach(mark);
  return { biz, goal };
}
function lay(n: N, y: number): number {
  n.x = colX(n.col); n.y = y; n.h = height(n);
  let bottom = y + n.h;
  if (n.kids.length) {
    let cy = y;
    let last = 0;
    for (const k of n.kids) { last = k.kind === "circle" ? 20 : 8; cy = lay(k, cy) + last; }
    bottom = Math.max(bottom, cy - last);
  }
  return bottom;
}
// Wires leave a node at the middle of its first title line. A node with branches has its fold
// button on the wire, just past its edge; the elbow turns after it.
function wires(n: N, out: string[] = []) {
  if (!n.kids.length) return out;
  const px = n.x! + COLW[n.col];
  const py = n.y! + 14;
  const sx = px + 22;
  for (const k of n.kids) {
    const cx = k.x!;
    const cy = k.y! + 14;
    const on = n.on && k.on || n.sel && k.on || n.on && k.sel ? ' class="on"' : "";
    const dy = cy - py;
    const d = Math.abs(dy) < 1
      ? `M${px} ${py}H${cx}`
      : (() => { const r = Math.min(6, Math.abs(dy) / 2); const s = Math.sign(dy);
          return `M${px} ${py}H${sx - r}Q${sx} ${py} ${sx} ${py + s * r}V${cy - s * r}Q${sx} ${cy} ${sx + r} ${cy}H${cx}`; })();
    out.push(`<path${on} d="${d}"/>`);
    wires(k, out);
  }
  return out;
}
function nodesHtml(n: N, level = 1, out: string[] = []) {
  const style = `left:${n.x}px;top:${n.y + TOP}px;width:${COLW[n.col]}px;height:${n.h}px`;
  const flag = n.flag ? `<span title="${esc(n.flag)}">${g("warn", "warn", `Blind spot: ${n.flag}`)}</span>` : "";
  const sel = n.sel ? ' aria-selected="true"' : "";
  const exp = n.kids.length ? ' aria-expanded="true"' : "";
  if (n.kind === "vision") {
    out.push(`<a class="node vision" role="treeitem" aria-level="${level}"${exp} href="${href(n.page)}" style="${style}" title="Vision">${n.glyph}<span class="sr">Vision</span></a>`);
  } else if (n.kind === "task") {
    out.push(`<div class="node task" role="treeitem" aria-level="${level}" style="${style}"><button class="check" type="button" role="checkbox" aria-checked="false" aria-label="Done: ${esc(n.title)}">${g("todo")}</button><a class="t" href="${href(n.page)}" title="${esc(n.title)}">${esc(n.shown!)}</a></div>`);
  } else {
    const meta = n.meta.map((m) => `<span class="m">${m}</span>`).join("");
    out.push(`<a class="node ${n.kind}" role="treeitem" aria-level="${level}"${sel}${exp} href="${href(n.page)}" style="${style}" title="${esc((n.key ?? "") + n.title)}">${n.glyph || "<span></span>"}<span class="l1"><span class="t">${n.key ? `<span class="key">${esc(n.key)}</span>` : ""}${esc(n.shown!)}</span>${flag}</span>${meta}</a>`);
    if (n.kids.length && n.kind !== "vision")
      out.push(`<button class="fold node-fold" type="button" aria-expanded="true" aria-label="Fold ${esc(n.title)}" style="left:${n.x! + COLW[n.col] + 1}px;top:${n.y! + TOP + 6}px">${g("chev", "chev")}</button>`);
  }
  n.kids.forEach((k) => nodesHtml(k, level + 1, out));
  return out;
}
function outlineHtml(n: N, level = 1): string {
  const fold = n.kids.length ? `<button class="fold" type="button" aria-expanded="true" aria-label="Fold ${esc(n.title)}">${g("chev", "chev")}</button>` : "<span></span>";
  const glyph = n.kind === "task" ? `<button class="check" type="button" role="checkbox" aria-checked="false" aria-label="Done: ${esc(n.title)}">${g("todo")}</button>` : n.glyph || "<span></span>";
  const flag = n.flag ? g("warn", "warn", `Blind spot: ${n.flag}`) : "";
  const right = flag || n.right ? `<span class="r">${flag}${n.flag ? "" : esc(n.right)}</span>` : "<span></span>";
  const om = n.om ? `<span class="om">${n.om}</span>` : "";
  const row = `<div class="o-row ${n.kind}"${n.sel ? ' aria-selected="true"' : ""}>${fold}${glyph}<a class="t" href="${href(n.page)}">${n.key ? `<span class="muted">${esc(n.key)}</span>` : ""}${esc(n.title)}</a>${right}${om}</div>`;
  const kids = n.kids.length ? `<ul role="group">${n.kids.map((k) => outlineHtml(k, level + 1)).join("")}</ul>` : "";
  return `<li role="treeitem" aria-level="${level}"${n.kids.length ? ' aria-expanded="true"' : ""}>${row}${kids}</li>`;
}
function treeBlock(root: N, cols = ["", "Circles", "Year goals", "Projects", "This week"]) {
  prepare(root);
  const bottom = lay(root, 0);
  const height = bottom + TOP + 16;
  const last = COLW.length - 1;
  const width = colX(last) + COLW[last];
  const heads = cols
    .map((h, i) => (h ? `<span class="col-h" style="left:${colX(i) + 4}px">${h}</span>` : ""))
    .join("");
  return `<div class="tree-scroll"><div class="tree" role="tree" aria-label="Plan as a mind map" style="width:${width}px;height:${height}px">
<svg class="wires" aria-hidden="true" focusable="false" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g transform="translate(0 ${TOP})">${wires(root).join("")}</g></svg>
${heads}
${nodesHtml(root).join("\n")}
</div></div>
<ul class="outline" role="tree" aria-label="Plan as an outline">${outlineHtml(root)}</ul>`;
}
function treeSkeleton(root: N) {
  prepare(root);
  const bottom = lay(root, 0);
  const height = bottom + TOP + 16;
  const width = colX(4) + COLW[4];
  const out: string[] = [];
  const walk = (n: N) => {
    const w = Math.round(COLW[n.col] * (n.kind === "task" ? 0.8 : 0.66));
    const lines = n.kind === "task" || n.kind === "none" || n.kind === "vision" ? 1 : n.kind === "circle" || n.kind === "five" ? 2 : 3;
    const bars = Array.from({ length: lines }, (_, i) => `<span class="sk${i === 0 ? " t" : ""}" style="width:${i === 0 ? w : Math.round(w * 0.7)}px"></span>`).join("");
    out.push(`<span class="sk-node" style="left:${n.x}px;top:${n.y! + TOP}px">${bars}</span>`);
    n.kids.forEach(walk);
  };
  walk(root);
  const rows = Array.from({ length: 14 }, (_, i) => `<div class="sk-row" style="padding-left:${[0, 1, 2, 3, 3, 4, 2, 1, 2, 3, 4, 1, 2, 2][i] * 16}px"><span class="sk-glyph"></span><span class="sk" style="width:${[40, 60, 75, 55, 70, 80, 65, 45, 70, 60, 75, 50, 66, 58][i]}%"></span><span></span></div>`).join("");
  return `<div class="tree-scroll" aria-hidden="true"><div class="tree" style="width:${width}px;height:${height}px">${out.join("")}</div></div><div class="outline" aria-hidden="true">${rows}</div>`;
}

// ---- the horizons: this quarter and this month on the same map ---------------------------------------
type Horizon = "year" | "quarter" | "month";
const MONTH_NAME = new Date(`${month.section.start}T12:00:00Z`).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
const Q_NAME = (quarter.quarter as string).slice(5);
const HZ = {
  quarter: { name: Q_NAME, items: quarter.commitments as any[], word: "commitment", head: `${Q_NAME} commitments`, section: quarter.section },
  month: { name: MONTH_NAME, items: month.rocks as any[], word: "rock", head: `${MONTH_NAME} rocks`, section: month.section },
};
function itemNode(it: any): N {
  const m = /^(Professional|Personal):\s*(.*)$/.exec(clean(it.text));
  const done = it.status === "done";
  const moved = !!it.serves && movedGoal(it.serves);
  const mark = done ? "<span>Done</span>" : moved ? `<span class="mk">${g("moved", "done")}moved</span>` : `<span class="mk">${g("still", "warn")}not moving</span>`;
  return {
    kind: "item", col: 3, key: m ? `${m[1]} ` : "", title: m ? m[2] : clean(it.text), glyph: stateGlyph(done ? "done" : "todo"),
    meta: [mark], right: done ? "done" : moved ? "moved" : "not moving", page: "operational", kids: [],
  };
}
// The same circles and year goals, each goal carrying what this quarter or month commits to it. A goal
// with nothing gets a dashed "Nothing planned" node: the blind spot, drawn where it is. A rock that
// serves a circle rather than a goal takes the long wire past the goals column.
function buildHorizonTree(h: "quarter" | "month"): N {
  const { name, items, word } = HZ[h];
  const kids: N[] = circles.map((c) => {
    const k: N[] = c.goals.map((goal: any) => {
      const gn = goalNode(goal);
      gn.meta = gn.meta.slice(0, 1);
      const mine = items.filter((i) => i.serves === goal.title);
      gn.kids = mine.length
        ? mine.map(itemNode)
        : [{ kind: "none", col: 3, title: `Nothing planned in ${name}`, glyph: g("none"), meta: [], right: "", page: "operational", kids: [] }];
      return gn;
    });
    k.push(...items.filter((i) => !i.serves && i.circle === c.circle).map(itemNode));
    const n = items.filter((i) => i.circle === c.circle).length;
    return {
      kind: "circle", col: 1, title: c.circle, glyph: g("ring", "ink", "Circle"), page: "node",
      meta: [`<span>${n ? plural(n, word) : c.goals.length ? `Nothing in ${name}` : "Nothing planned"}</span>`],
      right: n ? plural(n, word) : "", flag: flagFor("circle-empty", c.circle)?.message, kids: k,
    } as N;
  });
  return { kind: "vision", col: 0, title: "Vision", glyph: g("root", "ink"), meta: [], right: "", page: "strategic", kids };
}

function strategic(state: "full" | "empty" | "loading" | "error", horizon: Horizon = "year") {
  COLW = horizon === "year" ? YEAR_COLW : HORIZON_COLW;
  const root = horizon === "year" ? buildTree() : buildHorizonTree(horizon);
  const { biz, goal } = select(root, "P1");
  const values = plan.root.values as string[];
  const switcher = `<nav class="seg" aria-label="Horizon">${(["year", "quarter", "month"] as const).map((h) => `<a href="${href(h === "year" ? "strategic" : `strategic-${h}`)}"${h === horizon ? ' aria-current="page"' : ""}>${h === "year" ? "Year" : HZ[h].name}</a>`).join("")}</nav>`;
  const tools = `<div class="tools">${switcher}${horizon === "year" ? '<button class="btn btn-quiet" type="button">Fold to projects</button>' : ""}<button class="btn btn-quiet" type="button">Unfold all</button></div>`;
  let ledes = `<p class="lede">${esc(plan.year.statement)}</p><p class="lede">Values: ${esc(values.slice(0, 3).join(", "))}, then ${esc(values.slice(3).join(" and "))}.</p>`;
  if (horizon !== "year") {
    const { name, items, word, section } = HZ[horizon];
    const done = items.filter((i) => i.status === "done").length;
    ledes = `<p class="lede">${esc(name)}, ${esc(fmt(section.start))} to ${esc(fmt(section.end))}: ${plural(items.length, word)}, ${done} done.</p><p class="lede">${section.focus ? `Focus: ${esc(section.focus)}.` : `No focus is written for ${esc(name)}.`}</p>`;
  }
  const head = `<div class="region-head"><h1>Plan ${plan.year.year}</h1>${tools}<div class="ledes">${ledes}</div></div>`;
  const cols = horizon === "year" ? undefined : ["", "Circles", "Year goals", HZ[horizon].head];
  const trail = state === "empty" ? [{ label: "Plan" }] : [{ label: "Vision", page: "strategic" }, { label: biz.title, page: "node" }, { label: `${goal.key}${goal.title}` }];
  let main = "";
  let side = panel();
  let phone = phoneBlind();
  if (state === "full") main = head + phone + treeBlock(root, cols);
  if (state === "loading") {
    main = `<div class="region-head" aria-busy="true"><span class="sk t" style="width:120px"></span><div class="ledes"><p class="lede"><span class="sk" style="width:60%"></span></p></div></div><p class="sr" role="status">Reading the plan</p>${treeSkeleton(root)}`;
    const sk = Array.from({ length: 6 }, () => `<div class="sk-row"><span class="sk-glyph"></span><span class="sk"></span><span></span></div>`).join("");
    side = panel(sk);
    phone = "";
  }
  if (state === "empty") {
    main = `<div class="empty">${g("none")}<h2>No plan yet</h2><p>No note declares the vision, so the map has nothing to grow from. Ask the plan skill to migrate your lists: it proposes the vision, the circles, this year’s goals and the projects, and writes each one after your yes.</p><button class="btn" type="button">Open How to set goals</button></div>`;
    side = panel(`<p class="inline-empty">Blind spots appear once the plan exists.</p>`);
    phone = "";
  }
  if (state === "error") {
    main = head + `<div class="notice" role="alert">${g("error", "danger")}<div><b>The plan could not be read, so this is the last map that could.</b><p>Plan/Years/2026.md, line 18: the heading has two circle fields, <code>[circle:: Business]</code> and <code>[circle:: Job]</code>. Keep one and the map redraws when the note is saved.</p></div><button class="btn" type="button">Open the line</button></div>` + phone + treeBlock(root);
  }
  return shell({
    view: "strategic",
    title: state === "full" ? (horizon === "year" ? "Strategic map" : `Strategic map, ${HZ[horizon].name}`) : `Strategic map, ${state}`,
    desc: "The plan as a mind map, from the vision through the circles of life and the year goals to this week’s tasks.",
    trail,
    body: `<div class="body"><main class="region map">${main}</main>${side}</div>`,
  });
}

// ---- operational -------------------------------------------------------------------------------
const servesChip = (serves: string | null, circle?: string) => {
  const goal = serves ? goals.find((x) => x.title === serves) : null;
  return goal ? `<span class="chip" title="${esc(goal.title)}">${esc(goal.key ?? goal.title)}</span>` : `<span class="chip">${esc(circle ?? "No goal")}</span>`;
};
const movedMark = (serves: string | null) =>
  serves && movedGoal(serves)
    ? `<span>${g("moved", "done")}<span class="lbl">moved</span></span>`
    : `<span>${g("still", "warn")}<span class="lbl">not moving</span></span>`;
function levelHead(name: string, period: string, count: string, focus?: string) {
  return `<header class="level-h"><h2>${esc(name)}</h2><span class="muted">${esc(period)}</span><span class="muted">${esc(count)}</span>${focus !== undefined ? `<p class="focus"><b>Focus</b> ${focus}</p>` : ""}</header>`;
}
function operational(state: "full" | "empty" | "loading" | "error") {
  const qs = quarter.section;
  const commits: any[] = quarter.commitments;
  const qRows = commits.map((c) =>
    `<li class="row${c.status === "done" ? " done" : ""}">${stateGlyph(c.status === "done" ? "done" : "todo")}<a class="t" href="${href("node")}" title="${esc(clean(c.text))}">${esc(clean(c.text))}</a><span class="end">${servesChip(c.serves, c.circle)}${movedMark(c.serves)}</span></li>`).join("");
  const rocks: any[] = month.rocks;
  const mRows = rocks.map((r) => {
    const m = /^(Professional|Personal):\s*(.*)$/.exec(clean(r.text));
    const kind = m ? m[1] : "";
    const text = m ? m[2] : clean(r.text);
    return `<li class="row">${stateGlyph(r.status === "done" ? "done" : "todo")}<a class="t" href="${href("node")}" title="${esc(text)}"><span class="kind">${esc(kind)}</span> ${esc(text)}</a><span class="end">${servesChip(r.serves, r.circle)}${movedMark(r.serves)}</span></li>`;
  }).join("");
  const labels = [...new Set(week.open.map((t: any) => t.project))] as string[];
  const writeError = state === "error";
  const wGroups = labels.map((l, gi) => {
    const rows = weekOpen(l).map((t: any, i: number) => {
      const err = writeError && gi === 0 && i === 0;
      return `<li class="row${err ? " has-error" : ""}"><button class="check" type="button" role="checkbox" aria-checked="false" aria-label="Done: ${esc(t.text)}">${g("todo")}</button><a class="t" href="${href("node")}" title="${esc(t.text)}">${esc(t.text)}</a><span class="end"></span>${err ? `<span class="row-error" role="alert">Not saved: the line changed in the week note after the Map read it. Shown as it is now.</span>` : ""}</li>`;
    }).join("");
    return group(`<span class="name">${esc(l)}</span><span class="n">${weekOpen(l).length}</span>`, `<ul class="rows">${rows}</ul>`);
  }).join("");
  const done = group(`<span class="name">Done</span><span class="n">${week.done.length}</span>`, `<ul class="rows">${week.done.map((t: any) => `<li class="row done">${g("done", "done", "Done")}<a class="t" href="${href("node")}" title="${esc(t.text)}">${esc(t.text)}</a><span class="end"><span class="chip">${esc(t.project)}</span></span></li>`).join("")}</ul>`, false);
  const t4 = circles.flatMap((c) => c.projects).find((p: any) => p.title === "Northwind");
  const todayRows = t4?.nextMilestone?.due === TODAY
    ? `<li class="row">${g("ms", "", "Milestone")}<a class="t" href="${href("node")}" title="${esc(clean(t4.nextMilestone.text))}">${esc(clean(t4.nextMilestone.text))}</a><span class="end"><span class="chip">Northwind</span><span>due today</span></span></li>`
    : "";
  const todayEmpty = `<p class="inline-empty">No task is scheduled for today. A week task lands here with <code>[scheduled:: ${TODAY}]</code> on its line.</p>`;
  const d = new Date(`${TODAY}T12:00:00Z`);
  const dayName = d.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
  let main = "";
  if (state === "full" || state === "error") {
    const todayBlock = state === "error"
      ? `<div class="notice" role="alert">${g("error", "danger")}<div><b>Today could not be read.</b><p>Journal/Daily Notes/${TODAY}.md is locked by iCloud while it syncs. The quarter, month and week above are current.</p></div><button class="btn" type="button">Try again</button></div>`
      : `<ul class="rows">${todayRows}</ul>${todayEmpty}`;
    main = `<section class="level">${levelHead(`Quarter ${qs.id.slice(5)}`, "Oct 1 to Dec 31", `${plural(commits.length, "commitment")}, ${commits.filter((c) => c.status === "done").length} done`, esc(qs.focus))}<ul class="rows">${qRows}</ul></section>
<section class="level">${levelHead("December", "Dec 1 to Dec 31", plural(rocks.length, "rock"))}<ul class="rows">${mRows}</ul></section>
<section class="level">${levelHead("Week 49", "Nov 30 to Dec 6", `${week.open.length} open, ${week.done.length} done`, '<span class="muted">not written yet</span>')}${wGroups}${done}</section>
<section class="level">${levelHead("Today", `${dayName}, ${fmt(TODAY)}`, todayRows ? "1 due" : "0 scheduled")}${todayBlock}</section>`;
  }
  if (state === "empty") {
    main = `<section class="level">${levelHead("Quarter Q1", "Jan 1 to Mar 31", "no section")}<div class="inline-empty">${g("none")}<span>2027 has no Q1 section yet. Scaffold it with <code>exo plan period new 2027-Q1</code>, then write its focus and commitments.</span></div></section>
<section class="level">${levelHead("January", "Jan 1 to Jan 31", "no rocks")}<div class="inline-empty">${g("none")}<span>January has no rocks. Scaffold it with <code>exo plan period new 2027-01</code>.</span></div></section>
<section class="level">${levelHead("Week 1", "Jan 4 to Jan 10", "no note")}<div class="notice warn">${g("warn", "warn")}<div><b>Week 1 has no note yet.</b><p>Showing the open tasks of week 53 until Journal/Weeks/2027-W01.md exists.</p></div><button class="btn" type="button">Create the week note</button></div></section>
<section class="level">${levelHead("Today", "Monday, Jan 4", "0 scheduled")}${todayEmpty.replace(TODAY, "2027-01-04")}</section>`;
  }
  if (state === "loading") {
    const sk = (n: number) => `<div aria-hidden="true">${Array.from({ length: n }, (_, i) => `<div class="sk-row"><span class="sk-glyph"></span><span class="sk" style="width:${[62, 48, 70, 55, 66][i % 5]}%"></span><span class="sk"></span></div>`).join("")}</div>`;
    main = `<p class="sr" role="status">Reading the quarter, month, week and today</p>${["Quarter", "Month", "Week", "Today"].map((n, i) => `<section class="level"><header class="level-h"><span class="sk t" style="width:${[96, 80, 88, 64][i]}px"></span></header>${sk([2, 6, 5, 1][i])}</section>`).join("")}`;
  }
  const side = state === "loading" ? panel(Array.from({ length: 6 }, () => `<div class="sk-row"><span class="sk-glyph"></span><span class="sk"></span><span></span></div>`).join("")) : panel();
  return shell({
    view: "operational",
    title: state === "full" ? "Operational view" : `Operational view, ${state}`,
    desc: "This quarter, this month, this week and today: what is planned, what it serves, and what moved.",
    trail: [{ label: "Vision", page: "strategic" }, { label: state === "empty" ? "2027" : "2026", page: "strategic" }, { label: state === "empty" ? "Q1" : "Q4" }],
    body: `<div class="body"><main class="region">${state === "loading" ? "" : phoneBlind()}${main}</main>${side}</div>`,
  });
}

// ---- delegated ------------------------------------------------------------------------------------
// A tracker title's leading emoji is the tracker's decoration: the Map drops it and keeps the words,
// since its own glyphs carry the state.
const bare = (t: string) => t.replace(/^(?:\p{Extended_Pictographic}[\uFE0F\u200D]*)+\s*/u, "");
function ticketRow(t: any, colA: string) {
  const sig: string[] = t.signals ?? [];
  let s = "<span></span>";
  if (sig.includes("overdue") && t.due) s = `<span class="sig late">${g("clock", "danger", "Overdue")}<span class="lbl">overdue ${daysBetween(t.due, TODAY)}d</span></span>`;
  else if (sig.includes("due-soon")) s = `<span class="sig">${g("clock", "warn", "Due soon")}<span class="lbl">due ${esc(fmt(t.due))}</span></span>`;
  else if (sig.includes("stalled")) s = `<span class="sig stall">${g("pause", "warn", "Stalled")}<span class="lbl">stalled</span></span>`;
  return `<li class="row tk">${stateGlyph(t.stateType)}<span class="key">${esc(t.key)}</span><a class="t" href="${esc(URLS[t.key] ?? "#")}" target="_blank" rel="noopener noreferrer" title="${esc(bare(t.title))}">${esc(bare(t.title))}</a><span class="col who">${esc(colA)}</span><span class="col st">${esc(sentence(t.state))}</span>${s}<span class="days">${t.days}d<span class="unit"> in state</span></span></li>`;
}
function delegated(state: "full" | "empty" | "loading" | "error") {
  const fresh = del.sources
    .map((s: any) => {
      const hhmm = new Date(s.lastPull).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" });
      const stale = state === "error" && s.source === "orion";
      return `<span>${stale ? g("warn", "warn", "Stale") : ""}${esc(s.source)} read ${stale ? "53 h ago" : hhmm}</span>`;
    })
    .join("");
  const toolbar = `<div class="toolbar"><div class="seg" role="group" aria-label="Group by"><button type="button" aria-pressed="true">Person</button><button type="button" aria-pressed="false">Project</button><button type="button" aria-pressed="false">State</button></div><button class="btn btn-quiet" type="button" aria-pressed="false">Attention only</button><div class="fresh">${fresh}</div></div>`;
  // One person is one group, whichever trackers they hold tickets in (exo groups by tracker identity).
  const byName = new Map<string, any[]>();
  for (const grp of del.groups) byName.set(grp.group, [...(byName.get(grp.group) ?? []), ...grp.items]);
  const people = [...byName].map(([name, items]) => ({ name, items })).sort((a, b) => b.items.length - a.items.length);
  // A ticket shows as a row when it is in work or needs attention; the rest fold into one row.
  const attention = (t: any) => (t.signals ?? []).some((x: string) => x === "overdue" || x === "due-soon");
  const shown = (t: any) => t.stateType === "started" || attention(t);
  const rank = (t: any) => ((t.signals ?? []).includes("overdue") ? 0 : (t.signals ?? []).includes("due-soon") ? 1 : (t.signals ?? []).includes("stalled") ? 2 : 3);
  const active = people.filter((p) => p.items.some(shown));
  const quiet = people.filter((p) => !p.items.some(shown));
  const groups = active.map(({ name, items }) => {
    const rowsOf = items.filter(shown).sort((a, b) => rank(a) - rank(b) || b.days - a.days);
    const parked = items.length - rowsOf.length;
    const over = items.filter((t) => (t.signals ?? []).includes("overdue")).length;
    const stall = items.filter((t) => (t.signals ?? []).includes("stalled")).length;
    const sum = `${over ? `<span>${g("clock", "danger")}${over}<span class="lbl"> overdue</span></span>` : ""}${stall ? `<span>${g("pause", "warn")}${stall}<span class="lbl"> stalled</span></span>` : ""}`;
    const rows = rowsOf.map((t) => ticketRow(t, t.project)).join("");
    const parkedRows = items.filter((t) => !shown(t)).sort((a, b) => b.days - a.days).map((t) => ticketRow(t, t.project)).join("");
    const more = parked ? foldRow(g("backlog"), `${plural(parked, "ticket")} to do or in backlog`, parkedRows) : "";
    return group(`<span class="name">${esc(name)}</span><span class="n">${items.length}</span><span class="sum">${sum}</span>`, `<ul class="rows">${rows}${more}</ul>`);
  }).join("") + (quiet.length
    ? group(`<span class="name">Nothing in work</span><span class="n">${plural(quiet.length, "person", "people")}</span>`, `<ul class="rows">${quiet.map(({ name, items }) => foldRow(g("backlog"), esc(name), items.sort((a, b) => b.days - a.days).map((t) => ticketRow(t, t.project)).join(""), `<span>${plural(items.length, "ticket")}<span class="lbl"> to do or in backlog</span></span>`, "person")).join("")}</ul>`)
    : "");
  const colHead = `<div class="row tk tk-head" aria-hidden="true"><span></span><span>Key</span><span>Title</span><span>Project</span><span>State</span><span></span><span class="days">In state</span></div>`;
  const total = del.groups.reduce((a: number, x: any) => a + x.count, 0);
  const head = `<div class="region-head"><h1>Delegated</h1><span class="muted">${total} open tickets held by ${people.length} people</span></div>`;
  let main = "";
  if (state === "full") main = head + toolbar + colHead + groups;
  if (state === "error")
    main = head + `<div class="notice warn" role="status">${g("warn", "warn")}<div><b>orion was last read in full 53 hours ago.</b><p>Its rows may be out of date. The hourly refresh writes why it failed to ~/Library/Logs/exo/refresh.log.</p></div><button class="btn" type="button">Open the log</button></div>
<div class="notice" role="alert">${g("error", "danger")}<div><b>One line of the initech tracker log was skipped.</b><p>Line 1204 is not valid JSON. Every other row is drawn.</p></div></div>` + toolbar + colHead + groups;
  if (state === "empty")
    main = `<div class="region-head"><h1>Delegated</h1></div><div class="empty">${g("todo")}<h2>Nothing is delegated</h2><p>Tickets that someone else holds, and that you created or watch, appear here after the hourly refresh reads your trackers. A project lists its trackers in its <code>tracker</code> property.</p><button class="btn" type="button">Open Trackers and delegation</button></div>`;
  if (state === "loading")
    main = `<div class="region-head" aria-hidden="true"><span class="sk t" style="width:110px"></span></div><p class="sr" role="status">Reading the tracker logs</p><div aria-hidden="true">${Array.from({ length: 3 }, (_, gi) => `<div class="group"><div class="group-h"><span class="sk t" style="width:${[140, 120, 132][gi]}px"></span></div>${Array.from({ length: [5, 4, 3][gi] }, (_, i) => `<div class="sk-row"><span class="sk-glyph"></span><span class="sk" style="width:${[70, 55, 64, 48, 60][i]}%"></span><span class="sk"></span></div>`).join("")}</div>`).join("")}</div>`;
  return shell({
    view: "delegated",
    title: state === "full" ? "Delegated work" : `Delegated work, ${state}`,
    desc: "Open tickets held by other people, grouped by person, with overdue and stalled work first.",
    trail: [{ label: "Vision", page: "strategic" }, { label: "Delegated" }],
    body: `<div class="body solo"><main class="region">${main}</main></div>`,
  });
}

// ---- node page ---------------------------------------------------------------------------------
function nodePage(state: "full" | "empty" | "loading" | "error") {
  const rec = sdlc.record;
  const goal = goals.find((x) => x.title === rec.serves);
  const plai = circles.flatMap((c) => c.projects).find((p: any) => p.title === "Plinth");
  const isEmpty = state === "empty" || state === "error";
  const p = isEmpty ? plai : rec;
  const trail = isEmpty
    ? [{ label: "Vision", page: "strategic" }, { label: "Business", page: "node" }, { label: "Plinth" }]
    : [{ label: "Vision", page: "strategic" }, { label: "Business", page: "node" }, { label: `${goal.key} ${goal.title.replace(/^P\d\s+/, "")}`, page: "node" }, { label: rec.title }];
  const trackers = (rec.tracker as string[]).map((u) => {
    const m = /\/team\/([A-Z0-9]+)/.exec(u) ?? /\/browse\/([A-Z0-9-]+)/.exec(u);
    return `<a href="${esc(u)}">${esc(m ? m[1] : u)}</a>`;
  }).join(", ");
  const props = isEmpty
    ? `<dl class="props"><dt>Status</dt><dd>Maintain</dd><dt>Serves</dt><dd>No year goal</dd><dt>Circle</dt><dd>Business</dd><dt>Owner</dt><dd>You</dd><dt>Tracker</dt><dd>None</dd><dt>Note</dt><dd><a href="#">Plinth.md</a></dd></dl>`
    : `<dl class="props"><dt>Status</dt><dd>Focus</dd><dt>Serves</dt><dd><a href="${href("node")}">${esc(goal.title)}</a></dd><dt>Circle</dt><dd>Business</dd><dt>Owner</dt><dd>You</dd><dt>Tracker</dt><dd>${trackers}</dd><dt>Inbox</dt><dd><a href="#">${rec.inboxTasks} lines in INBOX.md</a></dd><dt>Note</dt><dd><a href="#">${esc(rec.title)}.md</a></dd></dl>`;
  const head = `<div class="node-head">${projGlyph(p.status)}<h1>${esc(p.title)}</h1><p>${isEmpty ? "Business circle, serves no year goal" : `Serves ${esc(goal.key)}, Business circle`}</p></div>`;
  let main = "";
  if (state === "full") {
    const ms: any[] = sdlc.milestones;
    const nextIdx = ms.findIndex((m) => m.status !== "done");
    const msRows = ms.map((m, i) => `<li class="row">${g(m.status === "done" ? "ms-done" : "ms", m.status === "done" ? "done" : "", m.status === "done" ? "Milestone reached" : "Milestone")}<a class="t" href="#" title="${esc(clean(m.text))}">${esc(clean(m.text))}</a><span class="end">${i === nextIdx ? '<span class="chip">next</span>' : ""}<span>${esc(fmt(m.due))}</span></span></li>`).join("");
    const inbox: any[] = sdlc.tasks.filter((t: any) => t.place === "inbox");
    const inRow = (t: any) => `<li class="row"><button class="check" type="button" role="checkbox" aria-checked="false" aria-label="Done: ${esc(clean(t.text))}">${g("todo")}</button><a class="t" href="#" title="${esc(clean(t.text))}">${esc(clean(t.text))}</a><span class="end"><button class="btn btn-quiet act" type="button">${g("pull")}<span class="lbl">Pull into week</span></button></span></li>`;
    const inRows = inbox.slice(0, 8).map(inRow).join("");
    const tickets: any[] = sdlc.tickets;
    const others = tickets.filter((t) => !t.own);
    const mine = tickets.filter((t) => t.own);
    const tRow = (t: any) => ticketRow({ key: t.key, title: t.title, state: t.state, stateType: t.stateType, days: t.daysInState, due: t.due, signals: t.signals ?? [] }, t.assignee?.name ?? "Unassigned");
    main = `${head}<div class="props-phone">${props}</div>
<section class="level">${levelHead("Roadmap", "", plural(ms.length, "milestone"))}<ul class="rows">${msRows}</ul></section>
<section class="level">${levelHead("This week", "Week 49", "0 open")}<p class="inline-empty">No task this week. Pull one from the inbox below, or add one.</p></section>
<section class="level">${levelHead("Inbox", "", `${inbox.length} lines`)}<ul class="rows">${inRows}${foldRow(g("todo"), `${inbox.length - 8} more in the inbox`, inbox.slice(8).map(inRow).join(""))}</ul></section>
<section class="level">${levelHead("Tickets", "", `${tickets.length} open`)}${group(`<span class="name">Held by others</span><span class="n">${others.length}</span>`, `<ul class="rows">${others.map(tRow).join("")}</ul>`)}${group(`<span class="name">Mine</span><span class="n">${mine.length}</span>`, `<ul class="rows">${mine.map(tRow).join("")}</ul>`, false)}</section>`;
  }
  if (state === "empty") {
    const done = week.done.filter((t: any) => t.project === "Plinth");
    main = `${head}<div class="props-phone">${props}</div>
<section class="level">${levelHead("Roadmap", "", "no milestone")}<p class="inline-empty">${g("none")}<span>No milestone yet. Add the next one with <code>exo plan milestone add Plinth "…" --due 2026-12-31</code>.</span></p></section>
<section class="level">${levelHead("This week", "Week 49", `0 open, ${done.length} done`)}<ul class="rows">${done.map((t: any) => `<li class="row done">${g("done", "done", "Done")}<a class="t" href="#">${esc(t.text)}</a><span></span></li>`).join("")}</ul></section>
<section class="level">${levelHead("Inbox", "", "empty")}<p class="inline-empty">Nothing waits in Plinth’s inbox. Tasks tagged #plaibox anywhere in the vault land here with the next refresh.</p></section>
<section class="level">${levelHead("Tickets", "", "none")}<p class="inline-empty">No tracker is linked, so no ticket can show here. Add the project’s board to its <code>tracker</code> property.</p></section>`;
  }
  if (state === "error") {
    main = `<div class="notice" role="alert">${g("error", "danger")}<div><b>This project’s note is gone.</b><p>Projects/Initech/Plinth/Plinth.md was moved or deleted after the Map read it. Step back, or search for the project by name.</p></div><a class="btn" href="${href("strategic")}">Back to the map</a></div>`;
  }
  if (state === "loading") {
    main = `<div class="node-head" aria-hidden="true"><span class="sk" style="width:20px;height:20px"></span><span class="sk t" style="width:180px;height:18px"></span></div><p class="sr" role="status">Reading the project</p>${["Roadmap", "This week", "Inbox", "Tickets"].map((_, i) => `<section class="level" aria-hidden="true"><header class="level-h"><span class="sk t" style="width:${[80, 72, 56, 64][i]}px"></span></header>${Array.from({ length: [4, 1, 5, 4][i] }, (_, j) => `<div class="sk-row"><span class="sk-glyph"></span><span class="sk" style="width:${[64, 50, 72, 58, 46][j % 5]}%"></span><span class="sk"></span></div>`).join("")}</section>`).join("")}`;
  }
  const side = state === "loading"
    ? `<aside class="panel" aria-label="Properties" aria-hidden="true">${Array.from({ length: 6 }, () => `<div class="sk-row"><span></span><span class="sk"></span><span></span></div>`).join("")}</aside>`
    : state === "error" ? "" : `<aside class="panel" aria-label="Properties"><div class="panel-h"><h2>Properties</h2></div>${props}</aside>`;
  return shell({
    view: "node",
    title: state === "full" ? `${rec.title}, project` : `${state === "loading" ? rec.title : "Plinth"}, project, ${state}`,
    desc: "One element of the plan with its chain up to the circle and everything directly under it.",
    trail: state === "loading" ? [{ label: "Vision", page: "strategic" }, { label: "Business", page: "node" }, { label: rec.title }] : trail,
    body: `<div class="body${side ? "" : " solo"}"><main class="region"><div class="node-main">${main}</div></main>${side}</div>`,
  });
}

// ---- index and output --------------------------------------------------------------------------
const PAGES: [string, string, (s: any) => string][] = [
  ["strategic", "Strategic: the mind map", strategic],
  ["operational", "Operational: quarter, month, week, today", operational],
  ["delegated", "Delegated: tickets held by others", delegated],
  ["node", "Node page: a project and its trail", nodePage],
];
const STATES = ["full", "empty", "loading", "error"] as const;
function index() {
  const rows = PAGES.map(([slug, label]) =>
    `<section class="level">${levelHead(label, "", "")}<ul class="rows">${STATES.map((s) => {
      const page = s === "full" ? slug : `${slug}-${s}`;
      return `<li class="row">${g(s === "error" ? "error" : s === "empty" ? "none" : s === "loading" ? "backlog" : "done", s === "full" ? "done" : s === "error" ? "danger" : "")}<a class="t" href="${page}.html">${esc(s)}, light</a><span class="end"><a href="${page}-dark.html">dark</a></span></li>`;
    }).join("")}</ul></section>`).join("") + `<section class="level">${levelHead("Strategic: this quarter and this month", "", "")}<ul class="rows">${(["quarter", "month"] as const).map((h) => `<li class="row">${g("goal")}<a class="t" href="strategic-${h}.html">${esc(HZ[h].name)}, light</a><span class="end"><a href="strategic-${h}-dark.html">dark</a></span></li>`).join("")}</ul></section>`;
  return `<!doctype html>
<html lang="en" data-mode="light">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Map comps</title><meta name="description" content="Every comp of the Map tab: four views, four states each, light and dark."><link rel="stylesheet" href="../map.css"></head>
<body>${SPRITE}<div class="exo-map"><main class="region"><div class="region-head"><h1>Map comps</h1><p class="lede">Built from the plan as it stood on ${esc(fmt(TODAY))}, 2026. Open a comp on the Mac at full width and on the iPhone.</p></div>${rows}</main></div></body></html>
`;
}

mkdirSync(OUT, { recursive: true });
let n = 0;
for (const mode of ["light", "dark"] as const) {
  MODE = mode;
  for (const [slug, , fn] of PAGES)
    for (const s of STATES) {
      const name = `${s === "full" ? slug : `${slug}-${s}`}${mode === "dark" ? "-dark" : ""}.html`;
      writeFileSync(join(OUT, name), fn(s));
      n++;
    }
  for (const h of ["quarter", "month"] as const) {
    writeFileSync(join(OUT, `strategic-${h}${mode === "dark" ? "-dark" : ""}.html`), strategic("full", h));
    n++;
  }
}
MODE = "light";
writeFileSync(join(OUT, "index.html"), index());
console.log(`wrote ${n + 1} comps to ${OUT}`);
