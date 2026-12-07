// The Map, headless (OpenSpec change add-life-map, tasks 10.1-10.7): the BUILT main.js loaded against
// the fake Obsidian API in harness.ts, on a copy of the sample plan vault (fixtures/vault-plan). The
// plan the plugin builds is compared with the CLI's, and the task actions with the matching `exo task`
// commands run on a second copy. Scenarios follow specs/plan-map/spec.md, set on the fixture's data.
//
// What this cannot show: real layout, real fonts and theme variables, touch, iOS WebKit.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { rowsToObjects } from "@exoglia/core";
import { createContext } from "../../cli/src/context.ts";
import { loadPlan } from "../../cli/src/plan-cli.ts";
import { makePlanVault } from "../../cli/test/helpers/plan-vault.ts";
import { cleanupTemps, tempDir } from "../../cli/test/helpers/repo.ts";
import type { TestVault } from "../../cli/test/helpers/vault.ts";
import { bundleProblems, buildPlugin, PLUGIN_DIR } from "../build.ts";
import { createHarness, type Harness, until } from "./harness.ts";

const ROOT = resolve(PLUGIN_DIR, "..", "..");
const NOW = "2026-11-24T10:00:00.000Z"; // Tuesday of 2026-W48
const TZ = "Europe/Kyiv";
const W48 = "Journal/Weeks/2026-W48.md";
const YEAR = "Plan/Years/2026.md";
const LOG = "Plan/tracker/2026-11/mac.jsonl";
const P1 = "goal:Plan/Years/2026.md#P1 Finish the thesis";
const P3 = "goal:Plan/Years/2026.md#P3 Bakery fund started";
const THESIS = "project:Projects/Thesis/Thesis.md";

let code = "";
let bytes = 0;

beforeAll(async () => {
  const r = await buildPlugin(tempDir("exo-map-build-"));
  code = readFileSync(r.mainJs, "utf8");
  bytes = r.bytes;
});
afterAll(cleanupTemps);

const running: Harness[] = [];
afterEach(() => {
  for (const hx of running.splice(0).reverse()) {
    try {
      hx.plugin.unload();
    } catch {
      /* already unloaded */
    }
    hx.restore();
  }
});

// --- helpers ---------------------------------------------------------------------------------------

function vault(now = NOW): TestVault {
  return makePlanVault({ now });
}

function boot(v: TestVault, o: { now?: string; width?: number; data?: unknown } = {}): Harness {
  const hx = createHarness(code, v.root);
  running.push(hx);
  if (o.data !== undefined) hx.pluginData.value = o.data;
  const now = o.now ?? NOW;
  hx.plugin.debug.now = () => new Date(now);
  hx.plugin.debug.tz = TZ;
  hx.layout.width = o.width ?? 1280;
  hx.plugin.load();
  return hx;
}

/** Shuts a harness down as Obsidian quitting would. */
function quit(hx: Harness): void {
  const i = running.indexOf(hx);
  if (i >= 0) running.splice(i, 1);
  hx.plugin.unload();
  hx.restore();
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Waits until no load is running and the leaf's width has been reported. */
async function idle(ctl: any): Promise<void> {
  await tick(5);
  await until(() => ctl.loading === null && ctl.ready, "the Map is drawn");
}

/** After a vault event: the refresh is debounced, then the plan is read again. */
async function refreshed(ctl: any, loadsBefore: number): Promise<void> {
  await until(() => ctl.stats.loads > loadsBefore, "the Map refreshes");
  await idle(ctl);
}

async function openMap(hx: Harness): Promise<any> {
  await hx.runCommand("open-map");
  await until(() => hx.plugin.debug.maps().length === 1, "the Map opens");
  const ctl = hx.plugin.debug.maps()[0];
  await idle(ctl);
  return ctl;
}

const txt = (e: Element | null | undefined): string => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
const all = (ctl: any, sel: string): HTMLElement[] => [...ctl.root.querySelectorAll(sel)] as HTMLElement[];
const one = (ctl: any, sel: string): HTMLElement | null => ctl.root.querySelector(sel);
const region = (ctl: any): HTMLElement => one(ctl, "main.region")!;
const withAttr = (ctl: any, attr: string, value: string): HTMLElement | undefined => all(ctl, `[${attr}]`).find((x) => x.getAttribute(attr) === value);
const checkOf = (ctl: any, path: string, text: string): HTMLElement | undefined => all(ctl, "[data-check]").find((b) => b.dataset.check!.endsWith(`|${path}|${text}`));
const trail = (ctl: any): string[] => all(ctl, "ol.trail li").map((li) => txt(li));
const groupOf = (x: Element): HTMLDetailsElement | null => x.closest("details");

function press(hx: Harness, ctl: any, key: string, o: KeyboardEventInit = {}): void {
  const active = hx.win.document.activeElement as unknown as HTMLElement | null;
  const target = active && ctl.root.contains(active) ? active : ctl.root;
  target.dispatchEvent(new (hx.win as any).KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o }));
}

/** The element with keyboard focus, which must sit in a row marked as focused. */
function focused(hx: Harness, ctl: any): HTMLElement {
  const a = hx.win.document.activeElement as unknown as HTMLElement;
  expect(ctl.root.contains(a)).toBe(true);
  const marked = all(ctl, ".kb");
  expect(marked.length).toBe(1);
  expect(marked[0]!.contains(a) || marked[0] === a).toBe(true);
  return a;
}

/** Every file of the vault outside .git with its text, to prove nothing was written. */
function snapshot(root: string, dir = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (e.name === ".git") continue;
    const p = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) for (const [k, v] of snapshot(root, p)) out.set(k, v);
    else out.set(p, readFileSync(join(root, p), "utf8"));
  }
  return out;
}

/** A tracker record of a ticket held by `who` in the source acme, read with the last full pull. */
let seq = 100;
function ticket(o: { key: string; who: [string, string]; type: "started" | "todo" | "backlog"; title?: string; due?: string | null; since?: string }): string {
  seq++;
  const state = o.type === "started" ? "In Progress" : o.type === "todo" ? "Todo" : "Backlog";
  return `${JSON.stringify({
    id: `01JD${String(seq).padStart(22, "0")}`,
    kind: "ticket",
    recorded_at: "2026-11-23T09:00:04.500Z",
    src: "mac",
    source: "acme",
    url: `https://linear.app/acme/issue/${o.key}`,
    state_since: o.since ?? "2026-11-20T10:00:00.000Z",
    author: { id: "u_me", name: "Dana Reyes" },
    watched: true,
    due: o.due ?? null,
    part: { kind: "project", id: "5c1e2f", name: "Atlas" },
    created_at: "2026-10-01T09:00:00.000Z",
    started_at: null,
    closed_at: null,
    updated_at: "2026-11-23T09:00:04.500Z",
    key: o.key,
    title: o.title ?? `Ticket ${o.key}`,
    state,
    state_type: o.type,
    assignee: { id: o.who[0], name: o.who[1] },
    watch: ["watched"],
  })}\n`;
}
const ADA: [string, string] = ["u_ada", "Ada North"];
const BEN: [string, string] = ["u_ben", "Ben Okafor"];
const CLEO: [string, string] = ["u_cleo", "Cleo Park"];

/** The handle the CLI prints for a task, by its words. */
async function handleOf(v: TestVault, text: string): Promise<string> {
  const r = await v.exo(["--json", "plan", "tasks", "--all"]);
  const tasks = (r.json as { tasks: { handle: string; text: string }[] }).tasks;
  const t = tasks.find((x) => x.text === text);
  if (!t) throw new Error(`no task ${text}: ${r.stdout}${r.stderr}`);
  return t.handle;
}

// --- 10.1 the plan store -----------------------------------------------------------------------------

describe("plan store (10.1)", () => {
  test("the store builds the same plan as the CLI from the fixture vault", async () => {
    const v = vault();
    const hx = boot(v);
    await openMap(hx);
    const snap = hx.plugin.debug.planStore()!.snapshot()!;
    expect(snap.unreadable).toEqual([]);
    const ctx = await createContext({ vault: v.root, env: { EXO_NOW: NOW }, stderr: { write: () => {} } });
    const cli = await loadPlan(ctx);
    expect(JSON.parse(JSON.stringify(snap.plan))).toEqual(JSON.parse(JSON.stringify(cli.plan)));
  });

  test("a second build reads only what changed, and a vault event redraws the Map", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    const store = hx.plugin.debug.planStore()!;
    const reads = store.stats.reads;
    await ctl.refresh(true);
    expect(store.stats.reads).toBe(reads);
    // The hourly refresh moves a tagged task into the week while the Operational view is open.
    click(withAttr(ctl, "data-view", "operational")!);
    const before = ctl.stats.loads;
    v.write(W48, v.read(W48).replace("- [ ] pick the next paper", "- [ ] pick the next paper\n- [ ] book the defence room"));
    hx.vault.trigger("modify", hx.vault.getAbstractFileByPath(W48));
    await refreshed(ctl, before);
    expect(store.stats.reads).toBe(reads + 1);
    expect(checkOf(ctl, W48, "book the defence room")).toBeDefined();
  });

  test("a change no event reports (iCloud) is found by the poll", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    v.write(W48, v.read(W48).replace("- [ ] pick the next paper", "- [ ] pick the next paper\n- [ ] return the library books"));
    const before = ctl.stats.loads;
    await hx.plugin.pollMaps();
    await refreshed(ctl, before);
    expect(checkOf(ctl, W48, "return the library books")).toBeDefined();
  });
});

function click(x: Element): void {
  (x as HTMLElement).click();
}

// --- 10.2 the view ----------------------------------------------------------------------------------

describe("Map view (10.2)", () => {
  test("opened by command: the Strategic view, in one tab however often it is run", async () => {
    const v = vault();
    const hx = boot(v);
    expect(hx.ribbon.map((r) => [r.icon, r.title])).toEqual([["exoglia", "Open Exo-Map"]]);
    // The ribbon icon is the logo kit's, registered before the ribbon uses it.
    const ribbonSvg = readFileSync(resolve(PLUGIN_DIR, "../../design/logo/obsidian/exoglia-ribbon.svg"), "utf8");
    expect(hx.icons.get("exoglia")).toBe(/<svg[^>]*>(.*)<\/svg>/s.exec(ribbonSvg)![1]!.trim());
    expect(hx.plugin.debug.planStore()).toBeNull(); // nothing of the Map before it is shown
    const ctl = await openMap(hx);
    expect(ctl.root.dataset.view).toBe("strategic");
    expect(txt(one(ctl, "[data-view][aria-current=page]"))).toContain("Strategic");
    expect(one(ctl, ".tree [data-id='circle:Job']")).not.toBeNull();
    await hx.runCommand("open-map");
    await hx.ribbon[0]!.click();
    expect(hx.workspace.getLeavesOfType("exo-map").length).toBe(1);
    expect(hx.commands.get("open-map")!.name).toBe("Open Exo-Map");
    expect(hx.workspace.getLeavesOfType("exo-map")[0]!.view.getDisplayText()).toBe("Exo-Map");
  });

  test("reopened after a restart on the node page it was left on", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    const saves = hx.layoutSaves();
    click(one(ctl, `.tree [data-ref='${P1}']`)!);
    expect(ctl.state.node).toBe(P1);
    expect(hx.layoutSaves()).toBeGreaterThan(saves);
    ctl.state.by = "project";
    ctl.applyFilter("thesis");
    const saved = hx.workspace.getLeavesOfType("exo-map")[0].getViewState();
    quit(hx);

    const hx2 = boot(v);
    const leaf = hx2.workspace.getLeaf("tab");
    await leaf.setViewState({ type: "exo-map", state: JSON.parse(JSON.stringify(saved.state)) });
    const ctl2 = hx2.plugin.debug.maps()[0];
    await idle(ctl2);
    expect(ctl2.state).toMatchObject({ node: P1, by: "project", filter: "thesis" });
    expect(ctl2.root.dataset.view).toBe("node");
    expect(txt(one(ctl2, "main.region h1"))).toBe("P1 Finish the thesis");
    expect((one(ctl2, "input[name=filter]") as HTMLInputElement).value).toBe("thesis");
  });
});

// --- folds and order kept (Alex, 2026-12-04) ----------------------------------------------------------

describe("folds and order (Map feedback of 2026-12-04)", () => {
  const circles = (ctl: any, sel = ".tree"): string[] => all(ctl, `${sel} [data-order=circle]`).map((x) => x.dataset.orderKey!);
  const heads = (ctl: any): string[] => all(ctl, "main.region details.group > summary[data-order]").map((x) => txt(x.querySelector(".name")));
  const prefs = (hx: Harness): any => (hx.pluginData.value as any)?.map;
  const saved = (hx: Harness, what: string) => until(() => hx.pluginData.saves.length > 0 && JSON.stringify(prefs(hx)).includes(what), `the prefs hold ${what}`);

  /** Pointer events as a mouse or a finger sends them; the item's box is given, since the test DOM has no layout. */
  function pointer(hx: Harness, x: Element, type: string, y: number, touch = false): void {
    const P = (hx.win as any).PointerEvent ?? (hx.win as any).MouseEvent;
    const ev = new P(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: y, pointerId: 7, pointerType: touch ? "touch" : "mouse" });
    if (ev.pointerId === undefined) Object.defineProperty(ev, "pointerId", { value: 7 });
    if (ev.pointerType === undefined) Object.defineProperty(ev, "pointerType", { value: touch ? "touch" : "mouse" });
    x.dispatchEvent(ev);
  }
  function boxes(items: HTMLElement[], h = 40, gap = 100): void {
    items.forEach((x, i) => {
      const b = x.classList.contains("o-row") || x.tagName === "SUMMARY" ? x.parentElement! : x;
      const top = i * gap;
      b.getBoundingClientRect = () => ({ top, bottom: top + h, height: h, left: 0, right: 200, width: 200, x: 0, y: top, toJSON() {} }) as DOMRect;
    });
  }

  test("a folded circle stays folded in a new Map tab, after a restart and when another device folds it", async () => {
    const v = vault();
    const hx = boot(v);
    let ctl = await openMap(hx);
    click(withAttr(ctl, "data-fold", "circle:Job")!);
    expect(one(ctl, `.tree [data-ref='${P1}']`)).toBeNull();
    await saved(hx, "circle:Job");
    expect(prefs(hx).folded).toEqual(["circle:Job"]);
    // The tab keeps its view and node; folds are no longer part of it.
    expect(hx.workspace.getLeavesOfType("exo-map")[0].getViewState().state.folded).toBeUndefined();
    // The tab is closed and the Map opened again: a new tab, still folded.
    await hx.workspace.getLeavesOfType("exo-map")[0].close();
    expect(hx.plugin.debug.maps().length).toBe(0);
    ctl = await openMap(hx);
    expect(ctl.state.folded).toEqual(["circle:Job"]);
    expect(one(ctl, `.tree [data-ref='${P1}']`)).toBeNull();
    const data = hx.pluginData.value;
    quit(hx);

    // A restart reads the data file.
    const hx2 = boot(v, { data });
    const ctl2 = await openMap(hx2);
    expect(one(ctl2, `.tree [data-ref='${P1}']`)).toBeNull();
    // The iPhone unfolds Job and folds Business; the synced data file reaches the open Map.
    hx2.pluginData.value = { map: { folded: ["circle:Business"] } };
    await hx2.plugin.onExternalSettingsChange();
    expect(one(ctl2, `.tree [data-ref='${P1}']`)).not.toBeNull();
    expect(withAttr(ctl2, "data-fold", "circle:Business")!.getAttribute("aria-expanded")).toBe("false");
  });

  test("a closed group stays closed in every Map, and other data in the file is kept", async () => {
    const hx = boot(vault(), { data: { other: 1 } });
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "delegated")!);
    const first = all(ctl, "details.group")[0] as HTMLDetailsElement;
    const id = first.dataset.group!;
    first.open = false;
    first.dispatchEvent(new hx.win.Event("toggle") as unknown as Event);
    await saved(hx, id);
    expect(prefs(hx).closed).toEqual([id]);
    expect((hx.pluginData.value as any).other).toBe(1);
  });

  test("circles are dragged into a new order: the mind map, the outline and the Add form follow, and the order is saved", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    const before = circles(ctl);
    expect(before).toEqual(["Job", "Business", "Finances", "Physical health", "Personal life", "Key relationships", "Spiritual life"]);
    const nodes = all(ctl, ".tree [data-order=circle]");
    boxes(nodes);
    const last = nodes.at(-1)!;
    // Spiritual life is pressed and dragged above Job; a click alone would open it.
    pointer(hx, last, "pointerdown", 620);
    pointer(hx, last, "pointermove", 300);
    expect(ctl.root.classList.contains("reordering")).toBe(true);
    expect(one(ctl, ".drop-line")).not.toBeNull();
    // A refresh during the drag waits for its end, so the item stays in hand.
    const renders = ctl.stats.renders;
    ctl.render();
    expect(ctl.stats.renders).toBe(renders);
    expect(ctl.root.classList.contains("reordering")).toBe(true);
    pointer(hx, last, "pointermove", 5);
    pointer(hx, last, "pointerup", 5);
    // The click that ends a drag does not open the circle.
    click(withAttr(ctl, "data-order-key", "Spiritual life")!);
    expect(ctl.state.node).toBeNull();
    expect(one(ctl, ".drop-line")).toBeNull();
    const after = ["Spiritual life", "Job", "Business", "Finances", "Physical health", "Personal life", "Key relationships"];
    expect(circles(ctl)).toEqual(after);
    await saved(hx, "Spiritual life");
    expect(prefs(hx).order.circle).toEqual(after);
    // The Add form lists the circles in the same order.
    click(one(ctl, "[data-act=add]")!);
    expect(all(ctl, "select[name=where] optgroup[label=Circles] option").map((o) => txt(o))).toEqual(after);
    click(one(ctl, "[data-act=add-close]")!);
    // A mouse press that does not move is a click: it opens the circle.
    pointer(hx, withAttr(ctl, "data-order-key", "Job")!, "pointerdown", 100);
    pointer(hx, withAttr(ctl, "data-order-key", "Job")!, "pointerup", 101);
    click(withAttr(ctl, "data-order-key", "Job")!);
    expect(ctl.state.node).toBe("circle:Job");
    // On a phone: the outline, a long press, then the drag. Business goes below Finances.
    const data = hx.pluginData.value;
    quit(hx);
    const hx2 = boot(v, { width: 390, data });
    const ctl2 = await openMap(hx2);
    expect(circles(ctl2, ".o-tree")).toEqual(after);
    const rows = all(ctl2, ".o-tree .o-row[data-order=circle]");
    boxes(rows);
    const biz = rows[2]!;
    pointer(hx2, biz, "pointerdown", 220, true);
    // A finger that moves at once is scrolling: no drag.
    pointer(hx2, biz, "pointermove", 260, true);
    await tick(450);
    expect(ctl2.root.classList.contains("reordering")).toBe(false);
    pointer(hx2, biz, "pointerup", 260, true);
    pointer(hx2, biz, "pointerdown", 220, true);
    await tick(450);
    expect(ctl2.root.classList.contains("reordering")).toBe(true);
    pointer(hx2, biz, "pointermove", 335, true);
    pointer(hx2, biz, "pointerup", 335, true);
    expect(circles(ctl2, ".o-tree")).toEqual(["Spiritual life", "Job", "Finances", "Business", "Physical health", "Personal life", "Key relationships"]);
  });

  test("people and projects move with Alt+↑ and Alt+↓ in the Delegated view, keep their place, and the order can be reset", async () => {
    const v = vault();
    appendFileSync(join(v.root, LOG), ticket({ key: "ATL-41", who: ADA, type: "started" }) + ticket({ key: "ATL-43", who: BEN, type: "started" }));
    const hx = boot(v);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "delegated")!);
    const bySize = heads(ctl);
    expect(bySize.length).toBeGreaterThan(2);
    // The third person is moved to the top from the keyboard; focus stays on it.
    const third = all(ctl, "main.region details.group > summary[data-order]")[2]!;
    third.focus();
    press(hx, ctl, "ArrowUp", { altKey: true });
    press(hx, ctl, "ArrowUp", { altKey: true });
    const moved = [bySize[2]!, bySize[0]!, bySize[1]!, ...bySize.slice(3)];
    expect(heads(ctl)).toEqual(moved);
    expect(txt((hx.win.document.activeElement as any)?.querySelector(".name"))).toBe(bySize[2]!);
    // Alt+↑ on the first does nothing.
    press(hx, ctl, "ArrowUp", { altKey: true });
    expect(heads(ctl)).toEqual(moved);
    await saved(hx, "person");
    // Grouped by project and back: the people keep the order given.
    click(withAttr(ctl, "data-by", "project")!);
    const projects = heads(ctl);
    expect(projects.length).toBeGreaterThan(1);
    const second = all(ctl, "main.region details.group > summary[data-order]")[1]!;
    second.focus();
    press(hx, ctl, "ArrowUp", { altKey: true });
    expect(heads(ctl)).toEqual([projects[1]!, projects[0]!, ...projects.slice(2)]);
    click(withAttr(ctl, "data-by", "person")!);
    expect(heads(ctl)).toEqual(moved);
    // The order is in the data file; the reset command gives back the order by size.
    await saved(hx, projects[1]!.toLowerCase());
    expect(prefs(hx).order.person.slice(0, 3)).toEqual(moved.slice(0, 3).map((n) => n.toLowerCase()));
    await hx.runCommand("reset-map-order");
    expect(heads(ctl)).toEqual(bySize);
    await until(() => prefs(hx).order.person.length === 0, "the reset order is saved");
  });

  test("projects under one goal or circle move with Alt+↓ on the mind map, and keep that order wherever projects are listed", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    const projects = (): HTMLElement[] => all(ctl, ".tree [data-order=project]");
    const bySib = new Map<string, string[]>();
    for (const x of projects()) bySib.set(x.dataset.orderSib!, [...(bySib.get(x.dataset.orderSib!) ?? []), txt(x.querySelector(".t"))]);
    const [sib, names] = [...bySib].find(([, n]) => n.length >= 2)!;
    const first = projects().find((x) => x.dataset.orderSib === sib)!;
    first.focus();
    press(hx, ctl, "ArrowDown", { altKey: true });
    const now = projects().filter((x) => x.dataset.orderSib === sib).map((x) => txt(x.querySelector(".t")));
    expect(now.slice(0, 2)).toEqual([names[1]!, names[0]!]);
    // Projects of other parents keep their places, and the Add form lists the moved one first too.
    for (const [s2, n2] of bySib) if (s2 !== sib) expect(projects().filter((x) => x.dataset.orderSib === s2).map((x) => txt(x.querySelector(".t")))).toEqual(n2);
    click(one(ctl, "[data-act=add]")!);
    const options = all(ctl, "select[name=where] optgroup[label=Projects] option").map((o) => txt(o));
    expect(options.indexOf(names[1]!)).toBeLessThan(options.indexOf(names[0]!));
    await saved(hx, names[1]!.toLowerCase());
  });
});

// --- 10.3 views, node pages, blind spots ---------------------------------------------------------------

describe("Strategic view (10.3)", () => {
  test("priority with its strategies: P1 shows 1 of 3 reached and S2 marked overdue", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    const p1 = one(ctl, `.tree [data-id='${P1}']`)!;
    expect(txt(p1)).toContain("1 of 3 reached");
    expect(txt(p1)).toContain("Next S2 Thesis to the department");
    const late = [...p1.querySelectorAll(".late")].map(txt);
    expect(late.join(" ")).toContain("overdue");
  });

  test("from a circle to a task: vision → Job → P1 → Thesis → its open tasks of the week", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    const ids = all(ctl, ".tree [data-id]").map((x) => x.dataset.id!);
    for (const id of ["vision", "circle:Job", P1, THESIS]) expect(ids).toContain(id);
    const tasks = all(ctl, ".tree .node.task [data-check]").filter((b) => b.dataset.check!.includes("|Journal/Weeks/2026-W48.md|"));
    const words = tasks.map((b) => b.dataset.check!.split("|")[2]);
    expect(words).toContain("Submit the grant application");
    expect(words).toContain("rewrite the introduction");
    expect(words).not.toContain("find a title page template"); // done this week: not a branch
  });

  test("quarter horizon: the Q4 commitment hangs from P1, and P3 shows that nothing is planned in Q4", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-horizon", "quarter")!);
    expect(ctl.state.horizon).toBe("quarter");
    const ids = all(ctl, ".tree [data-id]").map((x) => x.dataset.id!);
    const none = `none:${P3.slice(5)}`;
    expect(ids).toContain(none);
    expect(txt(all(ctl, ".tree [data-id]").find((x) => x.dataset.id === none))).toBe("Nothing planned in Q4");
    const commitment = ids.find((id) => id.startsWith("commitment:2026-Q4|P1 S2 and S3 land"));
    expect(commitment).toBeDefined();
    const wire = all(ctl, ".tree [data-id]").find((x) => x.dataset.id === commitment)!;
    expect(wire.getAttribute("aria-level")).toBe("4"); // vision 1, circle 2, goal 3, commitment 4
  });

  test("circle with nothing planned: Spiritual life says so", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    expect(txt(one(ctl, ".tree [data-id='circle:Spiritual life']"))).toContain("Nothing planned");
  });

  test("on a narrow screen the same branches are an outline", async () => {
    const hx = boot(vault(), { width: 390 });
    const ctl = await openMap(hx);
    expect(one(ctl, ".tree")).toBeNull();
    const ids = all(ctl, ".o-tree [data-id]").map((x) => x.dataset.id!);
    for (const id of ["circle:Job", P1, THESIS]) expect(ids).toContain(id);
    expect(one(ctl, "details.bs-phone")).not.toBeNull();
    // The vision is the root: it has no fold, and the circles are its branches, one level in.
    const vision = one(ctl, ".o-tree > li > .o-row.vision")!;
    expect(vision.querySelector("[data-fold]")).toBeNull();
    expect(one(ctl, ".o-tree > li > ul > li > .o-row[data-id='circle:Job']")).not.toBeNull();
    expect(one(ctl, ".o-tree > li > ul > li > ul > li > .o-row[data-id='circle:Job']")).toBeNull();
  });

  test("a tap keeps the place on the page; another page starts at its top, and back returns to the place", async () => {
    const hx = boot(vault(), { width: 390 });
    const ctl = await openMap(hx);
    const scroller = ctl.root.parentElement as HTMLElement;
    scroller.scrollTop = 700;
    click(one(ctl, ".o-tree [data-fold='circle:Job']")!);
    expect(one(ctl, ".o-tree [data-fold='circle:Job']")!.getAttribute("aria-expanded")).toBe("false");
    expect(scroller.scrollTop).toBe(700);
    click(one(ctl, ".o-tree a[data-ref='circle:Business']")!);
    expect(txt(one(ctl, "main.region h1"))).toBe("Business");
    expect(scroller.scrollTop).toBe(0);
    scroller.scrollTop = 120;
    ctl.render();
    expect(scroller.scrollTop).toBe(120);
    ctl.back();
    expect(ctl.root.dataset.view).toBe("strategic");
    expect(scroller.scrollTop).toBe(700);
  });

  test("no plan yet: the view says so and names the conversation that fills it", async () => {
    const v = vault();
    rmSync(join(v.root, "Plan/Vision.md"));
    const hx = boot(v);
    const ctl = await openMap(hx);
    expect(txt(region(ctl))).toContain("No plan yet");
    expect(txt(region(ctl))).toContain("Ask the plan skill to migrate your lists");
    expect(hx.notices).toEqual([]);
  });

  test("loading after a restart: the skeleton has the shape of the map last shown, and nodes land on it", async () => {
    const v = vault();
    const hx = boot(v);
    await openMap(hx);
    const saved = JSON.parse(JSON.stringify(hx.workspace.getLeavesOfType("exo-map")[0].getViewState().state));
    expect(saved.layout.boxes.length).toBeGreaterThan(10);
    quit(hx);

    const hx2 = boot(v);
    let release!: () => void;
    hx2.faults.hold = new Promise<void>((r) => (release = r));
    const leaf = hx2.workspace.getLeaf("tab");
    await leaf.setViewState({ type: "exo-map", state: saved });
    const ctl = hx2.plugin.debug.maps()[0];
    await tick(20);
    expect(ctl.ready).toBe(false);
    const sk = new Map(all(ctl, ".sk-node").map((x) => [x.dataset.id!, x.getAttribute("style")!.match(/left:[^;]+;top:[^;]+/)![0]]));
    expect(sk.size).toBe(saved.layout.boxes.length);
    hx2.faults.hold = null;
    release();
    await idle(ctl);
    const drawn = all(ctl, ".tree [data-id]").filter((x) => !x.classList.contains("sk-node"));
    let matched = 0;
    for (const n of drawn) {
      const at = sk.get(n.dataset.id!);
      if (at === undefined) continue;
      expect({ id: n.dataset.id, at: n.getAttribute("style")!.match(/left:[^;]+;top:[^;]+/)![0] }).toEqual({ id: n.dataset.id, at });
      matched++;
    }
    expect(matched).toBe(sk.size);
  });
});

describe("Operational view (10.3)", () => {
  test("December rocks: each with what it serves, and only the personal one is not moving", async () => {
    const hx = boot(vault("2026-12-02T10:00:00.000Z"), { now: "2026-12-02T10:00:00.000Z" });
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    const month = all(ctl, "section.level").find((s) => txt(s.querySelector("h2")) === "December")!;
    const rocks = [...month.querySelectorAll("[data-ref^='commitment:2026-12|']")].map((a) => a.closest("li")!);
    expect(rocks.length).toBe(3);
    const pro = rocks.find((r) => txt(r).includes("extended session"))!;
    const personal = rocks.find((r) => txt(r).includes("plant the tulips"))!;
    expect(txt(pro)).toContain("P1");
    expect(txt(personal)).toContain("Personal life");
    expect(txt(pro)).not.toContain("not moving");
    expect(txt(pro)).toContain("moved");
    expect(txt(personal)).toContain("not moving");
  });

  test("milestone due today: today lists it with its project and the words due today", async () => {
    const at = "2026-12-04T10:00:00.000Z";
    const hx = boot(vault(at), { now: at });
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    const today = all(ctl, "section.level").find((s) => txt(s.querySelector("h2")) === "Today")!;
    const row = [...today.querySelectorAll("li")].find((li) => txt(li).includes("Beta to first customers"))!;
    expect(txt(row)).toContain("Atlas");
    expect(txt(row)).toContain("due today");
  });

  test("week without a note: the tasks of week 48 under a notice that week 49 has no note yet", async () => {
    const at = "2026-11-30T10:00:00.000Z";
    const hx = boot(vault(at), { now: at });
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    const week = all(ctl, "section.level").find((s) => txt(s.querySelector("h2")).startsWith("Week"))!;
    expect(txt(week.querySelector(".exo-notice"))).toContain("49 has no note yet");
    expect(checkOf(ctl, W48, "Submit the grant application")).toBeDefined();
  });

  test("the week's tasks are grouped by label and the done ones are folded", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    const done = withAttr(ctl, "data-group", "week:done") as HTMLDetailsElement;
    expect(done.open).toBe(false);
    expect(txt(done.querySelector("summary"))).toContain("Done");
    expect(groupOf(checkOf(ctl, W48, "Submit the grant application")!)!.dataset.group).toBe("week:Thesis");
  });
});

// --- stepping between weeks (OpenSpec change add-map-week-navigation) ---------------------------------

describe("stepping between weeks (add-map-week-navigation)", () => {
  const W47 = "Journal/Weeks/2026-W47.md";
  const W40 = "Journal/Weeks/2026-W40.md";
  const RANGE = "Journal/Weeks/2025-04-14 to 2025-04-21.md";
  const levelNamed = (ctl: any, name: string): HTMLElement | undefined => all(ctl, "section.level").find((s) => txt(s.querySelector("h2")) === name);
  const weekLevel = (ctl: any): HTMLElement => all(ctl, "section.level").find((s) => s.querySelector(".week-step"))!;
  const stepBtn = (ctl: any, dir: "prev" | "next" | "now"): HTMLButtonElement | undefined => withAttr(ctl, "data-week", dir) as HTMLButtonElement | undefined;
  async function operationalOn(v: TestVault, o: { now?: string; width?: number } = {}): Promise<{ hx: Harness; ctl: any }> {
    const hx = boot(v, o);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    return { hx, ctl };
  }

  test("the store keeps the text of every weekly note, past ones included", async () => {
    const v = vault();
    const hx = boot(v);
    await openMap(hx);
    const store = hx.plugin.debug.planStore()!;
    for (const n of store.snapshot()!.plan.weeks.notes) expect(store.text(n.path)).toBe(v.read(n.path));
  });

  test("one week back: W47 with its dates, and the quarter, month and today unchanged", async () => {
    const { ctl } = await operationalOn(vault());
    const others = () => all(ctl, "section.level").filter((s) => !s.querySelector(".week-step")).map((s) => s.outerHTML);
    const before = others();
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 48");
    expect(stepBtn(ctl, "now")).toBeUndefined();
    click(stepBtn(ctl, "prev")!);
    const w = weekLevel(ctl);
    expect(txt(w.querySelector("h2"))).toBe("Week 47");
    expect(txt(w.querySelector(".level-h"))).toContain("Nov 16 to Nov 22");
    expect(w.dataset.weekPath).toBe(W47);
    expect(others()).toEqual(before);
  });

  test("back to the active week from W44", async () => {
    const { ctl } = await operationalOn(vault());
    for (let i = 0; i < 4; i++) click(stepBtn(ctl, "prev")!);
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 44");
    click(stepBtn(ctl, "now")!);
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 48");
    expect(ctl.week).toBeNull();
    expect(checkOf(ctl, W48, "Submit the grant application")).toBeDefined();
  });

  test("nothing ahead: forward is disabled on the active week when no next note exists", async () => {
    const { ctl } = await operationalOn(vault());
    expect(stepBtn(ctl, "next")!.disabled).toBe(true);
    ctl.stepWeek(1);
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 48");
  });

  test("next week planned ahead: forward reaches it, and no further; it is read-only", async () => {
    const at = "2026-11-26T10:00:00.000Z"; // Thursday of W48; W49 starts in four days
    const v = vault(at);
    v.write("Journal/Weeks/2026-W49.md", v.read(W48).replace(/2026-W48/g, "2026-W49"));
    const { ctl } = await operationalOn(v, { now: at });
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 48");
    expect(stepBtn(ctl, "next")!.disabled).toBe(false);
    click(stepBtn(ctl, "next")!);
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 49");
    expect(stepBtn(ctl, "next")!.disabled).toBe(true);
    expect(weekLevel(ctl).querySelector("[data-check]")).toBeNull();
  });

  test("the oldest note, named by dates, comes last; back is disabled on it", async () => {
    const { ctl } = await operationalOn(vault());
    let guard = 0;
    while (!stepBtn(ctl, "prev")!.disabled && guard++ < 50) click(stepBtn(ctl, "prev")!);
    const w = weekLevel(ctl);
    expect(w.dataset.weekPath).toBe(RANGE);
    expect(txt(w.querySelector("h2"))).toBe("2025-04-14 to 2025-04-21");
    expect(txt(w)).toContain("no task section");
    click(stepBtn(ctl, "next")!);
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 37");
  });

  test("week 47 reviewed: lines under their label, each with its outcome, the carried one to W48", async () => {
    const { ctl } = await operationalOn(vault());
    click(stepBtn(ctl, "prev")!);
    const w = weekLevel(ctl);
    expect(txt(w.querySelector(".level-h"))).toContain("1 done, 1 carried, 2 left open");
    const thesis = withAttr(ctl, "data-group", "past:Thesis")!;
    const rowsOf = (g: Element) => [...g.querySelectorAll("li.row")].map((r) => [txt(r.querySelector(".t")), (r as HTMLElement).dataset.outcome, txt(r.querySelector(".gl .sr")), txt(r.querySelector(".end"))]);
    expect(rowsOf(thesis)).toEqual([
      ["Submit the grant application", "open", "Left open", ""],
      ["submit the pre-defense papers", "done", "Done", ""],
      ["Submit the report to the department", "carried", "Carried", "→ W48"],
    ]);
    expect(rowsOf(withAttr(ctl, "data-group", "past:Garden")!)).toEqual([["plant the tulips", "open", "Left open", ""]]);
  });

  test("dropped and left open differ by shape and label", async () => {
    const { ctl } = await operationalOn(vault());
    for (let i = 0; i < 8; i++) click(stepBtn(ctl, "prev")!);
    expect(weekLevel(ctl).dataset.weekPath).toBe(W40);
    const dropped = all(ctl, "li.row.past[data-outcome=dropped]")[0]!;
    const open = all(ctl, "li.row.past[data-outcome=open]")[0]!;
    expect(txt(dropped.querySelector(".sr"))).toBe("Dropped");
    expect(txt(open.querySelector(".sr"))).toBe("Left open");
    expect(dropped.querySelector("svg")!.innerHTML).not.toBe(open.querySelector("svg")!.innerHTML);
  });

  test("a past week is read-only: no checks, Space and x write nothing, and the model refuses the line", async () => {
    const v = vault();
    const before = snapshot(v.root);
    const { hx, ctl } = await operationalOn(v);
    click(stepBtn(ctl, "prev")!);
    const w = weekLevel(ctl);
    expect(w.querySelector("[data-check], [data-pull]")).toBeNull();
    const done = all(ctl, "li.row.past[data-outcome=done] .t")[0]!;
    done.focus();
    press(hx, ctl, " ");
    press(hx, ctl, "x");
    // The done line of W47 is in the model as history: asking to toggle it writes nothing either.
    const t = hx.plugin.debug.planStore()!.snapshot()!.plan.tasks.find((x: any) => x.path === W47 && x.status === "done")!;
    await ctl.toggleTask(`task:${t.handle}|${t.path}|${t.text}`);
    await idle(ctl);
    expect(hx.writes).toEqual([]);
    expect(snapshot(v.root)).toEqual(before);
  });

  test("the source of a past line: the note opens at that line", async () => {
    const v = vault();
    const { hx, ctl } = await operationalOn(v);
    click(stepBtn(ctl, "prev")!);
    const link = all(ctl, "li.row.past .t").find((a) => txt(a) === "Submit the report to the department")!;
    click(link);
    const line = v.read(W47).split("\n").indexOf("- [>] Submit the report to the department");
    expect(hx.opened).toEqual([{ path: W47, line }]);
  });

  test("reopened after a restart: the active week, whatever week was shown", async () => {
    const v = vault();
    const { hx, ctl } = await operationalOn(v);
    for (let i = 0; i < 4; i++) click(stepBtn(ctl, "prev")!);
    expect(ctl.week).toBe("Journal/Weeks/2026-W44.md");
    const saved = hx.workspace.getLeavesOfType("exo-map")[0].getViewState();
    expect(JSON.stringify(saved.state)).not.toContain("W44");
    quit(hx);
    const hx2 = boot(v);
    const leaf = hx2.workspace.getLeaf("tab");
    await leaf.setViewState({ type: "exo-map", state: JSON.parse(JSON.stringify(saved.state)) });
    const ctl2 = hx2.plugin.debug.maps()[0];
    await idle(ctl2);
    expect(ctl2.root.dataset.view).toBe("operational");
    expect(txt(weekLevel(ctl2).querySelector("h2"))).toBe("Week 48");
  });

  test("three weeks back without a pointer, the focused control marked", async () => {
    const { hx, ctl } = await operationalOn(vault());
    for (let i = 0; i < 3; i++) press(hx, ctl, "[");
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 45");
    const a = focused(hx, ctl);
    expect(a.dataset.week).toBeDefined();
    press(hx, ctl, "]");
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 46");
    // This week is reachable by focus: a row the arrow keys reach, and a native button (Enter clicks it in a browser).
    const now = stepBtn(ctl, "now")!;
    expect(ctl.items()).toContain(now);
    for (let i = 0; i < 3 && hx.win.document.activeElement !== (now as any); i++) press(hx, ctl, "ArrowDown");
    expect(focused(hx, ctl)).toBe(now);
    click(now);
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 48");
  });

  test("typing [ in the filter goes into the filter; the week does not change", async () => {
    const { hx, ctl } = await operationalOn(vault());
    const f = one(ctl, "input[name=filter]") as HTMLInputElement;
    f.focus();
    f.dispatchEvent(new (hx.win as any).KeyboardEvent("keydown", { key: "[", bubbles: true, cancelable: true }));
    expect(ctl.week).toBeNull();
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 48");
  });

  test("[ and ] do nothing outside the Operational view", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    press(hx, ctl, "[");
    expect(ctl.week).toBeNull();
    expect(ctl.root.dataset.view).toBe("strategic");
  });

  test("a refresh while W46 is shown keeps W46", async () => {
    const v = vault();
    const { hx, ctl } = await operationalOn(v);
    click(stepBtn(ctl, "prev")!);
    click(stepBtn(ctl, "prev")!);
    const before = ctl.stats.loads;
    v.write(W48, v.read(W48).replace("- [ ] pick the next paper", "- [ ] pick the next paper\n- [ ] book the defence room"));
    hx.vault.trigger("modify", hx.vault.getAbstractFileByPath(W48));
    await refreshed(ctl, before);
    expect(txt(weekLevel(ctl).querySelector("h2"))).toBe("Week 46");
  });

  test("on a narrow leaf the stepper and the past rows are drawn as on a wide one", async () => {
    const { ctl } = await operationalOn(vault(), { width: 390 });
    click(stepBtn(ctl, "prev")!);
    const w = weekLevel(ctl);
    expect(txt(w.querySelector("h2"))).toBe("Week 47");
    expect(w.querySelectorAll("li.row.past").length).toBe(4);
    expect(w.querySelector(".level-h .week-step")).not.toBeNull();
  });
});

describe("node pages (10.3)", () => {
  test("from a circle to today, and back again", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    click(one(ctl, ".tree [data-ref='circle:Job']")!);
    expect(txt(one(ctl, "main.region h1"))).toBe("Job");
    click(all(ctl, `main.region [data-ref='${P1}']`)[0]!);
    expect(trail(ctl).slice(-2)).toEqual(["Job", "P1 Finish the thesis"]);
    click(all(ctl, `main.region [data-ref='${THESIS}']`)[0]!);
    expect(trail(ctl).slice(-3)).toEqual(["Job", "P1 Finish the thesis", "Thesis"]);
    const task = all(ctl, "main.region a[data-ref^='task:']").find((a) => a.dataset.ref!.endsWith(`|${W48}|Submit the grant application`))!;
    click(task);
    expect(trail(ctl).slice(-4)).toEqual(["Job", "P1 Finish the thesis", "Thesis", "Submit the grant application"]);
    expect(one(ctl, "main.region [data-check]")).not.toBeNull();
    for (const want of ["Thesis", "P1 Finish the thesis", "Job"]) {
      ctl.back();
      expect(txt(one(ctl, "main.region h1"))).toBe(want);
    }
    ctl.back();
    expect(ctl.root.dataset.view).toBe("strategic");
  });

  test("the Vision step leads back to the map, whose trail names the vision alone", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    click(one(ctl, ".tree [data-ref='circle:Job']")!);
    expect(trail(ctl)).toEqual(["Vision", "Job"]);
    click(one(ctl, "ol.trail [data-crumb='0']")!);
    expect(ctl.root.dataset.view).toBe("strategic");
    expect(trail(ctl)).toEqual(["Vision"]);
    expect(one(ctl, ".tree [aria-selected='true']")?.dataset.ref).toBe("circle:Job");
  });

  test("from a rock up: the priority and circle above it, and what moved for it", async () => {
    const at = "2026-12-02T10:00:00.000Z";
    const hx = boot(vault(at), { now: at });
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    click(all(ctl, "[data-ref^='commitment:2026-12|Professional: extended session']")[0]!);
    expect(trail(ctl)).toContain("Job");
    expect(trail(ctl)).toContain("P1 Finish the thesis");
    const moved = all(ctl, "section.level").find((s) => txt(s.querySelector("h2")).startsWith("Moved"))!;
    expect(txt(moved)).toContain("find a title page template");
  });

  test("an element that is gone says so and offers the way back", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    ctl.go({ view: "strategic", node: "project:Projects/Nowhere.md" });
    expect(txt(region(ctl))).toContain("This element is gone.");
    click(withAttr(ctl, "data-act", "back")!);
    expect(ctl.root.dataset.view).toBe("strategic");
  });
});

describe("blind spots (10.3)", () => {
  const items = (ctl: any): string[] => all(ctl, ".bs").map(txt);

  test("toolkit past due: a strategy past due by its days under its priority", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    const s2 = items(ctl).find((t) => t.includes("S2 Thesis to the department"));
    expect(s2).toContain("Past due by 4 days under P1");
  });

  test("priority with nothing this quarter: P3 is listed and leads to its page", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    const p3 = all(ctl, ".bs").find((x) => txt(x).includes("P3 Bakery fund started"))!;
    expect(txt(p3)).toContain("Nothing planned in Q4");
    click(p3);
    expect(ctl.state.node).toBe(P3);
  });

  test("the panel is on the Strategic and Operational views only", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    expect(all(ctl, ".bs").length).toBeGreaterThan(3);
    click(withAttr(ctl, "data-view", "operational")!);
    expect(all(ctl, ".bs").length).toBeGreaterThan(3);
    click(withAttr(ctl, "data-view", "delegated")!);
    expect(all(ctl, ".bs").length).toBe(0);
  });
});

describe("Delegated view (10.3)", () => {
  const groups = (ctl: any) =>
    all(ctl, "main.region details.group").map((d) => ({
      name: txt(d.querySelector("summary .name")),
      n: txt(d.querySelector("summary .n")),
      keys: [...d.querySelectorAll("li.tk[data-key]")].map((x) => (x as HTMLElement).dataset.key),
    }));

  test("five people and the unassigned: groups by name and count, each overdue ticket leading its group, as the CLI lists them", async () => {
    const v = vault();
    appendFileSync(join(v.root, LOG), ticket({ key: "ATL-41", who: ADA, type: "started" }) + ticket({ key: "ATL-42", who: ADA, type: "started", due: "2026-11-20" }) + ticket({ key: "ATL-43", who: BEN, type: "started" }));
    const hx = boot(v);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "delegated")!);
    const g = groups(ctl);
    // Ada, Ben, Ivan and Mira hold tickets; Sam holds family to-dos of the notion source home, and one to-do has nobody.
    expect(g.length).toBe(6);
    const cli = (await v.exo(["--json", "plan", "delegated", "--by", "person"], { env: { EXO_NOW: NOW } })).json as { groups: { group: string; count: number; items: { key: string | null; signals: string[] }[] }[] };
    // The unassigned to-do is only to do: its group is a folded row of the last group, "Nothing in work".
    expect(g.at(-1)!.name).toBe("Nothing in work");
    expect(withAttr(ctl, "data-group", "del:person:quiet:unassigned")).not.toBeNull();
    expect(g.slice(0, -1).map((x) => [x.name, Number(x.n)])).toEqual(cli.groups.filter((x) => x.group !== "unassigned").map((x) => [x.group, x.count]));
    const ada = g.find((x) => x.name === "Ada North")!;
    expect(ada.keys[0]).toBe("ATL-42");
    const ivan = g.find((x) => x.name === "Ivan Petrenko")!;
    expect(ivan.keys[0]).toBe("GBX-7");
    for (const cg of cli.groups.filter((x) => x.group !== "unassigned")) {
      const over = cg.items.filter((i) => i.signals.includes("overdue")).map((i) => i.key ?? undefined);
      const mine = g.find((x) => x.name === cg.group)!;
      expect(mine.keys.slice(0, over.length)).toEqual(over);
    }
  });

  test("family to-dos (add-notion-family-todos 4.2): grouped by holder and Unassigned, due soon first, never stalled", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "delegated")!);
    const g = groups(ctl);
    const sam = g.find((x) => x.name === "Sam Rivera")!;
    // FAM-5 is due tomorrow and leads; FAM-3 has stood in progress for 34 days and is not stalled.
    expect(sam.keys).toEqual(["FAM-5", "FAM-3"]);
    // FAM-8 has nobody and is only to do: the unassigned row under "Nothing in work".
    const nobody = withAttr(ctl, "data-group", "del:person:quiet:unassigned")!;
    expect([...nobody.querySelectorAll("li.tk[data-key]")].map((x) => (x as HTMLElement).dataset.key)).toEqual(["FAM-8"]);
    const rows = all(ctl, "main.region li.tk[data-key]").filter((x) => /^FAM-/.test((x as HTMLElement).dataset.key ?? ""));
    expect(rows.length).toBe(3);
    expect(rows.some((x) => x.querySelector(".sig.stall") !== null)).toBe(false);
  });

  test("a project that links the notion source's database holds its to-dos (add-notion-family-todos 8.3)", async () => {
    const v = vault();
    mkdirSync(join(v.root, "Projects/Family"), { recursive: true });
    writeFileSync(
      join(v.root, "Projects/Family/Family.md"),
      `---\ntitle: "Family"\nplan: project\ncircle: Key relationships\nstatus: maintain\ntracker: ["https://www.notion.so/0123456789abcdef0123456789abcdef"]\n---\nMethod: [[How to run a project]]\n\n# Family\n`,
    );
    writeFileSync(join(v.root, "Projects/Family/INBOX.md"), "Method: [[Inboxes and tags]]\n\n- [ ] Pay the kindergarten [ticket:: FAM-9] [created:: 2026-11-23]\n");
    const hx = boot(v);
    const ctl = await openMap(hx);
    const FAMILY = "project:Projects/Family/Family.md";
    // The node counts the three to-dos held by others and the inbox line.
    expect(txt(one(ctl, `.tree [data-ref='${FAMILY}']`))).toContain("3 tickets");
    expect(txt(one(ctl, `.tree [data-ref='${FAMILY}']`))).toContain("1 inbox");
    click(withAttr(ctl, "data-view", "delegated")!);
    click(withAttr(ctl, "data-by", "project")!);
    const fam = groups(ctl).find((x) => x.name === "Family");
    const cli = (await v.exo(["--json", "plan", "delegated", "--by", "project"], { env: { EXO_NOW: NOW } })).json as { groups: { group: string; items: { key: string }[] }[] };
    expect(cli.groups.find((x) => x.group === "Family")!.items.map((i) => i.key).sort()).toEqual(["FAM-3", "FAM-5", "FAM-8"]);
    expect(fam === undefined ? withAttr(ctl, "data-group", "del:project:quiet:Family") : fam).toBeTruthy();
    click(withAttr(ctl, "data-view", "strategic")!);
    click(one(ctl, `.tree [data-ref='${FAMILY}']`)!);
    expect(txt(one(ctl, "main.region h1"))).toBe("Family");
    const keys = all(ctl, "main.region li.tk[data-key]").map((x) => x.dataset.key).sort();
    expect(keys).toEqual(["FAM-3", "FAM-5", "FAM-8"]);
    expect(txt(region(ctl))).toContain("Pay the kindergarten");
  });

  test("a group closes from its head by Person and by Project: the click is not cancelled, and the group stays closed across a redraw", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "delegated")!);
    for (const by of ["person", "project"]) {
      click(withAttr(ctl, "data-by", by)!);
      const first = all(ctl, "details.group")[0] as HTMLDetailsElement;
      const id = first.dataset.group!;
      expect(first.open).toBe(true);
      // The Map leaves the click alone: cancelling it would keep a real browser from closing the group.
      const renders = ctl.stats.renders;
      const ev = new hx.win.MouseEvent("click", { bubbles: true, cancelable: true }) as unknown as MouseEvent;
      first.querySelector("summary .name")!.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
      expect(ctl.stats.renders).toBe(renders);
      first.open = false;
      first.dispatchEvent(new hx.win.Event("toggle") as unknown as Event);
      expect(ctl.state.closed).toContain(id);
      first.open = true;
      first.dispatchEvent(new hx.win.Event("toggle") as unknown as Event);
      click(first.querySelector("summary")!);
      // The state changes in the click itself: a redraw before the toggle event keeps the group closed.
      expect(ctl.state.closed).toContain(id);
      ctl.render();
      expect((withAttr(ctl, "data-group", id) as HTMLDetailsElement).open).toBe(false);
      click(withAttr(ctl, "data-group", id)!.querySelector("summary")!);
      expect(ctl.state.closed).not.toContain(id);
      ctl.render();
      expect((withAttr(ctl, "data-group", id) as HTMLDetailsElement).open).toBe(true);
    }
  });

  test("parked tickets: 21 in the backlog are one folded row with the count", async () => {
    const v = vault();
    let lines = ticket({ key: "ATL-50", who: BEN, type: "started" });
    for (let i = 0; i < 21; i++) lines += ticket({ key: `ATL-${60 + i}`, who: BEN, type: "backlog" });
    appendFileSync(join(v.root, LOG), lines);
    const hx = boot(v);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "delegated")!);
    const parked = withAttr(ctl, "data-group", "del:person:Ben Okafor:parked") as HTMLDetailsElement;
    expect(parked.open).toBe(false);
    expect(txt(parked.querySelector("summary"))).toContain("21 tickets to do or in backlog");
    // It opens by pointer and by keyboard (a native disclosure), and stays open across a redraw.
    parked.open = true;
    parked.dispatchEvent(new hx.win.Event("toggle") as unknown as Event);
    expect(ctl.state.opened).toContain("del:person:Ben Okafor:parked");
    ctl.render();
    expect((withAttr(ctl, "data-group", "del:person:Ben Okafor:parked") as HTMLDetailsElement).open).toBe(true);
  });

  test("overdue in the backlog: three overdue to-dos lead the group, the five others are one folded row", async () => {
    const v = vault();
    let lines = "";
    for (let i = 0; i < 3; i++) lines += ticket({ key: `ATL-${70 + i}`, who: CLEO, type: "todo", due: "2026-11-10" });
    for (let i = 0; i < 5; i++) lines += ticket({ key: `ATL-${80 + i}`, who: CLEO, type: "todo" });
    appendFileSync(join(v.root, LOG), lines);
    const hx = boot(v);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "delegated")!);
    const cleo = withAttr(ctl, "data-group", "del:person:Cleo Park") as HTMLDetailsElement;
    const shown = [...cleo.querySelectorAll(":scope > ul.rows > li.tk")].map((x) => (x as HTMLElement).dataset.key);
    expect(shown.sort()).toEqual(["ATL-70", "ATL-71", "ATL-72"]);
    const fold = cleo.querySelector("details[data-group='del:person:Cleo Park:parked']") as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(txt(fold.querySelector("summary"))).toContain("5 tickets to do or in backlog");
  });

  test("malformed line in the tracker log: drawn from the valid lines with a notice naming the skipped one", async () => {
    const v = vault();
    appendFileSync(join(v.root, LOG), '{"id": "01JD", "kind": tick\n');
    const hx = boot(v);
    const ctl = await openMap(hx);
    expect(txt(region(ctl))).not.toContain("tracker log");
    click(withAttr(ctl, "data-view", "delegated")!);
    const n = all(ctl, ".exo-notice").find((x) => txt(x).includes("tracker log"))!;
    expect(txt(n)).toContain("One line of the tracker log was skipped.");
    expect(txt(n)).toContain("mac.jsonl, line 13");
    expect(all(ctl, "li.tk[data-key='ATL-15']").length).toBe(1);
  });

  test("a stale source is named with its age", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "delegated")!);
    expect(all(ctl, ".exo-notice").map(txt).join(" ")).toContain("globex was last read in full 72 hours ago.");
  });
});

// --- 10.4 keyboard and sources -----------------------------------------------------------------------

describe("keyboard and sources (10.4)", () => {
  test("week reviewed without a pointer", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    press(hx, ctl, "2");
    expect(ctl.root.dataset.view).toBe("operational");
    focused(hx, ctl);
    // Down the rows to the first task of the week, each step marked.
    let steps = 0;
    let at = focused(hx, ctl);
    while (!(at.closest("li")?.querySelector("[data-check]") && groupOf(at)?.dataset.group?.startsWith("week:"))) {
      press(hx, ctl, "ArrowDown");
      at = focused(hx, ctl);
      if (++steps > 40) throw new Error("no week task reached");
    }
    expect(steps).toBeGreaterThanOrEqual(3);
    const ref = at.closest("li")!.querySelector<HTMLElement>("[data-check]")!.dataset.check!;
    const words = ref.split("|")[2]!;
    press(hx, ctl, "x");
    await until(() => v.read(W48).includes(`- [x] ${words}`), "the task is checked");
    await idle(ctl);
    await until(() => (hx.win.document.activeElement as any)?.closest?.("li")?.querySelector("[data-check]")?.dataset.check?.endsWith(`|${words}`), "focus stays on the task");
    focused(hx, ctl);
    press(hx, ctl, "ArrowLeft");
    expect(ctl.root.dataset.view).toBe("node");
    expect(ctl.state.node).toBe(THESIS);
    focused(hx, ctl);
  });

  test("ticket row: o opens its page in the tracker", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    press(hx, ctl, "3");
    const link = one(ctl, "li.tk[data-key='ATL-15'] [data-nav]")!;
    link.focus();
    press(hx, ctl, "o");
    expect(hx.urls).toEqual(["https://linear.app/acme/issue/ATL-15"]);
    expect(hx.opened).toEqual([]);
  });

  test("strategy row: o opens the year note at its line", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    ctl.go({ view: "strategic", node: P1 });
    const row = all(ctl, `main.region [data-ref^='strategy:${P1.slice(5)}|']`).find((x) => x.dataset.ref!.includes("S2 Thesis to the department"))!;
    row.focus();
    press(hx, ctl, "o");
    const line = v.read(YEAR).split("\n").findIndex((l) => l.includes("S2 Thesis to the department")) + 1;
    expect(hx.opened).toEqual([{ path: YEAR, line: line - 1 }]);
  });

  test("filter, views and back from the keyboard", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    press(hx, ctl, "/");
    const field = hx.win.document.activeElement as any;
    expect(field.name).toBe("filter");
    field.value = "Atlas";
    press(hx, ctl, "Enter");
    expect(all(ctl, ".tree [data-id^='project:']").map((x) => x.dataset.id)).toEqual(["project:Projects/Atlas/Atlas.md"]);
    press(hx, ctl, "Escape");
    expect(ctl.state.filter).toBe("");
    focused(hx, ctl);
    press(hx, ctl, "3");
    press(hx, ctl, "1");
    press(hx, ctl, "Backspace");
    expect(ctl.root.dataset.view).toBe("delegated");
  });
});

// --- 10.5 task actions -------------------------------------------------------------------------------

describe("task actions (10.5)", () => {
  test("checked on the Operational view: the row flips at once and the note changes as `exo task done` changes it", async () => {
    const at = "2026-12-02T10:00:00.000Z";
    const v = vault(at);
    const hx = boot(v, { now: at });
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    const b = checkOf(ctl, W48, "Submit the grant application")!;
    click(b);
    expect(b.getAttribute("aria-checked")).toBe("true");
    await until(() => v.read(W48).includes("- [x] Submit the grant application"), "the note is written");
    expect(v.read(W48)).toContain("- [x] Submit the grant application [completion:: 2026-12-02]");
    await until(() => groupOf(checkOf(ctl, W48, "Submit the grant application")!)?.dataset.group === "week:done", "the row moves to the done tasks");

    const cli = vault(at);
    expect((await cli.exo(["task", "done", await handleOf(cli, "Submit the grant application")], { env: { EXO_NOW: at } })).code).toBe(0);
    expect(v.read(W48)).toBe(cli.read(W48));
    expect(hx.writes).toEqual([W48]);
  });

  test("a check that cannot be written returns the row with a message", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    const before = v.read(W48);
    hx.faults.writeFails = (p) => p === W48;
    const b = checkOf(ctl, W48, "Submit the grant application")!;
    click(b);
    expect(b.getAttribute("aria-checked")).toBe("true");
    await until(() => hx.notices.length > 0, "the failure is reported");
    await idle(ctl);
    const now = checkOf(ctl, W48, "Submit the grant application")!;
    expect(now.getAttribute("aria-checked")).toBe("false");
    expect(txt(now.closest("li")!.querySelector(".row-error"))).toContain("Not saved: EPERM");
    expect(v.read(W48)).toBe(before);
  });

  test("pulled into the week: the line leaves the inbox and stands under the project's label, as `exo task move --week` does", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    ctl.go({ view: "strategic", node: THESIS });
    const pull = all(ctl, "[data-pull]").find((x) => x.dataset.pull!.endsWith("|Projects/Thesis/INBOX.md|reread the methods chapter"))!;
    click(pull);
    expect(pull.closest("li")!.classList.contains("moving")).toBe(true);
    await until(() => !v.read("Projects/Thesis/INBOX.md").includes("reread the methods chapter"), "the line leaves the inbox");
    await idle(ctl);
    expect(hx.notices).toEqual(["Pulled into 2026-W48"]);

    const cli = vault();
    const r = await cli.exo(["task", "move", await handleOf(cli, "reread the methods chapter"), "--week"], { env: { EXO_NOW: NOW } });
    expect(r.code).toBe(0);
    expect(v.read("Projects/Thesis/INBOX.md")).toBe(cli.read("Projects/Thesis/INBOX.md"));
    expect(v.read(W48)).toBe(cli.read(W48));
    expect(hx.writes.sort()).toEqual(["Projects/Thesis/INBOX.md", W48].sort());
  });

  test("line changed in the note meanwhile: nothing is written, the task is shown as it is now, and a message says so", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    const b = checkOf(ctl, W48, "Submit the grant application")!;
    // Edited on the phone; the change has not reached the Map yet (no vault event).
    const edited = v.read(W48).replace("- [ ] Submit the grant application", "- [ ] Submit the grant application by Friday");
    v.write(W48, edited);
    click(b);
    await until(() => hx.notices.length > 0, "the refusal is reported");
    await idle(ctl);
    expect(v.read(W48)).toBe(edited);
    expect(hx.writes).toEqual([]);
    expect(hx.notices[0]).toBe("Not saved: the line changed in 2026-W48 after the Map read it. Shown as it is now.");
    expect(checkOf(ctl, W48, "Submit the grant application by Friday")).toBeDefined();
  });

  test("added from the form: the line lands in the week as `exo task add` writes it", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    press(hx, ctl, "n");
    const form = one(ctl, "form.exo-add")!;
    (form.querySelector("input[name=text]") as HTMLInputElement).value = "buy a present";
    expect(await ctl.submitAdd()).toBe(true);
    const cli = vault();
    expect((await cli.exo(["task", "add", "buy a present"], { env: { EXO_NOW: NOW } })).code).toBe(0);
    expect(v.read(W48)).toBe(cli.read(W48));
    expect(one(ctl, "form.exo-add")).toBeNull();
  });

  test("a day of looking: refreshed, filtered and navigated, the Map changes no file", async () => {
    const v = vault();
    const before = snapshot(v.root);
    const hx = boot(v);
    const ctl = await openMap(hx);
    for (const h of ["quarter", "month", "year"]) click(withAttr(ctl, "data-horizon", h)!);
    click(withAttr(ctl, "data-act", "fold-projects")!);
    click(withAttr(ctl, "data-act", "unfold")!);
    for (const view of ["operational", "delegated", "strategic"]) {
      click(withAttr(ctl, "data-view", view)!);
      for (const by of ["project", "state", "person"]) {
        const b = withAttr(ctl, "data-by", by);
        if (b) click(b);
      }
    }
    for (const node of ["circle:Job", P1, THESIS, "project:Projects/Atlas/Atlas.md"]) ctl.go({ view: "strategic", node });
    ctl.applyFilter("thesis");
    ctl.applyFilter("");
    for (const w of [390, 900, 1280]) {
      hx.resizeAll(w);
      await tick(5);
    }
    hx.win.document.dispatchEvent(new hx.win.Event("visibilitychange"));
    await hx.plugin.pollMaps();
    await ctl.refresh(true);
    await idle(ctl);
    expect(hx.writes).toEqual([]);
    expect(snapshot(v.root)).toEqual(before);
  });
});

// --- 10.6 styles ---------------------------------------------------------------------------------------

describe("styles (10.6)", () => {
  const css = readFileSync(join(PLUGIN_DIR, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const mapCss = css.slice(css.indexOf(".exo-map {"));
  /** The wide layout: the Map's rules before its container queries. */
  const wide = mapCss.slice(0, mapCss.indexOf("@container exo-map (max-width: 959.98px)"));
  /** The declarations of the rules whose selector list holds `sel`: in the wide layout, or from the at-rule `inside` on. */
  const decls = (sel: string, inside?: string): string => {
    const scope = inside ? mapCss.slice(mapCss.indexOf(inside)) : wide;
    const out: string[] = [];
    for (const m of scope.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1]!.split(",").some((x) => x.trim() === sel)) out.push(m[2]!);
    return out.join(";");
  };

  test("on a phone the last row clears Obsidian's floating toolbar", () => {
    expect(decls(".exo-map")).toContain("--exo-end: var(--view-bottom-spacing, 0px)");
    expect(decls(".exo-map::after")).toContain("height: var(--exo-end)");
  });

  test("long ticket title: the row keeps the common height, the title is cut, and the full title is on the row", async () => {
    const v = vault();
    const long = "Move the billing exports to the new warehouse schema and keep the nightly reconciliation job green through the cutover";
    expect(long.length).toBe(118);
    appendFileSync(join(v.root, LOG), ticket({ key: "ATL-90", who: ADA, type: "started", title: long }));
    const hx = boot(v);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "delegated")!);
    const row = one(ctl, "li.tk[data-key='ATL-90']")!;
    expect(row.classList.contains("row")).toBe(true);
    const link = row.querySelector(".t") as HTMLElement;
    expect(link.getAttribute("title")).toBe(long);
    expect(txt(link)).toBe(long);
    expect(decls(".exo-map .row")).toContain("height: var(--exo-row)");
    expect(decls(".exo-map .row .t")).toMatch(/overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap/);
    expect(decls(".exo-map .tk")).not.toContain("height");
    // On a phone the title takes two lines at most.
    expect(decls(".exo-map .tk .t", "@container exo-map (max-width: 639.98px)")).toContain("-webkit-line-clamp: 2");
  });

  test("reduced motion: every transition and press movement of the Map is switched off, and nothing else moves", async () => {
    const reduced = mapCss.slice(mapCss.indexOf("@media (prefers-reduced-motion: reduce)"));
    const off = new Set([...reduced.matchAll(/([^{}]+)\{\s*transition: none;/g)].flatMap((m) => m[1]!.split(",").map((x) => x.trim())));
    const still = new Set([...reduced.matchAll(/([^{}]+)\{\s*transform: none;/g)].flatMap((m) => m[1]!.split(",").map((x) => x.trim())));
    const before = mapCss.slice(0, mapCss.indexOf("@media (prefers-reduced-motion: reduce)"));
    for (const m of before.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sels = m[1]!.split(",").map((x) => x.trim().replace(/^@media[^{]*$/, ""));
      const body = m[2]!;
      if (/transition:/.test(body)) {
        expect(body).not.toMatch(/transition:\s*all|transition:[^;]*\b(?:width|height|top|left)\b/);
        for (const sel of sels) expect({ sel, off: off.has(sel) }).toEqual({ sel, off: true });
      }
      if (/transform: translateY/.test(body)) for (const sel of sels) expect({ sel, still: still.has(sel) }).toEqual({ sel, still: true });
    }
    expect(mapCss).not.toMatch(/animation\s*:/);
    // Stepping from P1 to a project redraws the page at once: nothing in the code animates it.
    const hx = boot(vault());
    const ctl = await openMap(hx);
    ctl.go({ view: "strategic", node: P1 });
    click(all(ctl, `main.region [data-ref='${THESIS}']`)[0]!);
    expect(txt(one(ctl, "main.region h1"))).toBe("Thesis");
    for (const f of readdirSync(join(PLUGIN_DIR, "src", "map"))) expect({ f, moves: /\.animate\(|style\.transition|requestAnimationFrame/.test(readFileSync(join(PLUGIN_DIR, "src", "map", f), "utf8")) }).toEqual({ f, moves: false });
  });
});

// --- 10.7 safe start ---------------------------------------------------------------------------------

describe("safe start (10.7)", () => {
  test("bundle: only require('obsidian'), under 2.5 MB, no SQL engine on the Map's path", () => {
    expect(bundleProblems(code)).toEqual([]);
    expect(bytes).toBeLessThan(2.5 * 1024 * 1024);
  });

  test("vault opened without the Map: nothing of it is loaded or read", async () => {
    const v = vault();
    const hx = boot(v);
    hx.win.document.dispatchEvent(new hx.win.Event("visibilitychange"));
    await tick(50);
    expect(hx.plugin.debug.planStore()).toBeNull();
    expect(hx.plugin.debug.maps()).toEqual([]);
    expect(hx.plugin.debug.engineInits()).toBe(0);
    expect(hx.adapterLog.paths).toEqual([]);
    expect(hx.intervals.size).toBe(0);
  });

  test("the Map never starts the SQL engine", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    for (const view of ["operational", "delegated"]) click(withAttr(ctl, "data-view", view)!);
    expect(hx.plugin.debug.engineInits()).toBe(0);
  });

  test("plan data cannot be read: the failure stays in the view, and Try again recovers", async () => {
    const hx = boot(vault());
    hx.faults.listFails = true;
    await hx.runCommand("open-map");
    const ctl = hx.plugin.debug.maps()[0];
    await idle(ctl);
    const n = one(ctl, "main.region .exo-notice")!;
    expect(txt(n)).toContain("The plan could not be read.");
    expect(one(ctl, "header.bar")).not.toBeNull();
    expect(hx.notices).toEqual([]);
    hx.faults.listFails = false;
    click(withAttr(ctl, "data-act", "retry")!);
    await until(() => ctl.stats.loads >= 2, "retried");
    await idle(ctl);
    expect(one(ctl, `.tree [data-id='${P1}']`)).not.toBeNull();
  });

  test("plan data for SQL is read only when a query names a plan_ view, and matches `exo panel`", async () => {
    const v = vault();
    cpSync(join(ROOT, "fixtures", "vault", "Metrics"), join(v.root, "Metrics"), { recursive: true });
    v.write("Metric panel.md", "# Metric\n\n```exo\ntype: table\nsql: select count(*) as n from events\n```\n");
    v.write("Plan panel.md", "# Plan\n\n```exo\ntype: table\nsql: |\n  select status, count(*) as n from plan_tasks group by status order by status\n```\n");
    const hx = boot(v);
    const metric = hx.openNote("Metric panel.md");
    await until(() => hx.plugin.debug.panels().every((p: any) => p.state !== "loading"), "the metric panel renders");
    expect(hx.plugin.debug.planStore()).toBeNull();
    metric.close();
    const plan = hx.openNote("Plan panel.md");
    await until(() => hx.plugin.debug.panels().length > 0 && hx.plugin.debug.panels().every((p: any) => p.state !== "loading"), "the plan panel renders");
    expect(hx.plugin.debug.planStore()).not.toBeNull();
    const run = (hx.plugin.debug.panels()[0] as any).lastRun;
    const cli = (await v.exo(["--json", "panel", "Plan panel.md"], { env: { EXO_NOW: NOW } })).json as { rows: Record<string, unknown>[]; status: string };
    expect(cli.status).toBe("ok");
    expect(rowsToObjects(run.columns, run.rows)).toEqual(cli.rows);
    plan.close();
  });
});

// --- the Inbox view (change add-map-inbox-view) -------------------------------------------------------
// The fixture's inboxes on 2026-11-24: Garden 3 (one a subtask), Choir 1, Pottery 1, Thesis 2, and two
// lines of Plan/INBOX.md without a project (one under the circle label Finances): 9 tasks in 5 inboxes.

describe("Inbox view (add-map-inbox-view)", () => {
  const groups = (ctl: any): HTMLDetailsElement[] => all(ctl, "details.group[data-group^='inboxv:']") as HTMLDetailsElement[];
  const groupNamed = (ctl: any, name: string): HTMLDetailsElement | undefined => groups(ctl).find((g) => txt(g.querySelector(".group-h .name")) === name);
  const rowTexts = (x: Element): string[] => [...x.querySelectorAll("li.row a.t")].map((a) => txt(a));
  const toggle = (hx: Harness, d: HTMLDetailsElement, open: boolean): void => {
    d.open = open;
    d.dispatchEvent(new hx.win.Event("toggle") as unknown as Event);
  };
  async function inboxOn(v: TestVault, o: { width?: number } = {}): Promise<{ hx: Harness; ctl: any }> {
    const hx = boot(v, o);
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "inbox")!);
    expect(ctl.root.dataset.view).toBe("inbox");
    return { hx, ctl };
  }
  /** Appends task lines to a note of the vault copy (the fixture itself stays as the other tests know it). */
  const append = (v: TestVault, path: string, lines: string[]): void => v.write(path, `${v.read(path).replace(/\n*$/, "\n")}${lines.join("\n")}\n`);

  test("2.2 the Inbox tab and the key 4 open the view, and the tab names how many tasks wait", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    const tab = withAttr(ctl, "data-view", "inbox")!;
    expect(txt(tab)).toBe("Inbox 9 4");
    press(hx, ctl, "4");
    expect(ctl.root.dataset.view).toBe("inbox");
    expect(tab.getAttribute("aria-current")).toBe("page");
    press(hx, ctl, "1");
    click(tab);
    expect(ctl.state.view).toBe("inbox");
  });

  test("3.1 all inboxes in one place, and an empty state when every inbox is empty", async () => {
    const { ctl } = await inboxOn(vault());
    expect(txt(one(ctl, ".region-head h1"))).toBe("Inbox");
    expect(txt(one(ctl, ".region-head .muted"))).toBe("9 tasks in 5 inboxes");
    expect(groups(ctl).map((g) => txt(g.querySelector(".name")))).toEqual(["Thesis", "Garden", "Choir", "Pottery", "Unsorted"]);
    expect(groups(ctl).reduce((n, g) => n + Number(txt(g.querySelector(".group-h .n"))), 0)).toBe(9);

    const v = vault();
    for (const path of ["Plan/INBOX.md", "Projects/Garden/INBOX.md", "Projects/Hobbies/INBOX.md", "Projects/Hobbies/Pottery inbox.md", "Projects/Thesis/INBOX.md"])
      v.write(path, v.read(path).replace(/^\s*- \[ \].*\n/gm, ""));
    const { ctl: empty } = await inboxOn(v);
    expect(txt(one(empty, ".empty h2"))).toBe("Every inbox is empty");
    expect(one(empty, ".empty [data-act=add]")).not.toBeNull();
    expect(txt(withAttr(empty, "data-view", "inbox"))).toBe("Inbox 0 4");
  });

  test("3.2 the grouping control sets the Inbox grouping and leaves the Delegated one alone", async () => {
    const { ctl } = await inboxOn(vault());
    ctl.state.by = "state";
    for (const b of ["project", "age", "circle"]) {
      click(withAttr(ctl, "data-inbox-by", b)!);
      expect(ctl.state.inboxBy).toBe(b);
      expect(withAttr(ctl, "data-inbox-by", b)!.getAttribute("aria-pressed")).toBe("true");
    }
    expect(ctl.state.by).toBe("state");
  });

  test("3.3 by circle: projects under their circles, Unsorted last; a labelled line of the plan inbox joins its project", async () => {
    const v = vault();
    append(v, "Plan/INBOX.md", ["", "### Garden", "- [ ] mulch the beds [created:: 2026-11-20]"]);
    const { ctl } = await inboxOn(v);
    const sections = all(ctl, "section.inbox-circle").map((s) => [txt(s.querySelector("h2")), [...s.querySelectorAll("details.group .group-h .name")].map((n) => txt(n))]);
    expect(sections).toEqual([
      ["Job", ["Thesis"]],
      ["Personal life", ["Garden", "Choir", "Pottery"]],
      ["Unsorted", ["Unsorted"]],
    ]);
    const garden = groupNamed(ctl, "Garden")!;
    expect(txt(garden.querySelector(".group-h .n"))).toBe("4");
    expect(rowTexts(garden)).toContain("mulch the beds");
    const unsorted = groupNamed(ctl, "Unsorted")!;
    expect(rowTexts(unsorted)).toEqual(["replace the bulb in the hallway", "compare two insurance offers"]);
    // A line under a circle label has no project: it waits in Unsorted and names its circle.
    expect(txt([...unsorted.querySelectorAll("li.row")].find((r) => txt(r).includes("insurance"))!.querySelector(".chip"))).toBe("Finances");
  });

  test("3.4 a group starts folded; opened, a large inbox shows 8 rows and one row for the rest; the page's own fold is untouched", async () => {
    const v = vault();
    append(v, "Projects/Hobbies/INBOX.md", Array.from({ length: 10 }, (_, i) => `- [ ] carol ${i + 1} [created:: 2026-11-2${i % 3}]`));
    const { hx, ctl } = await inboxOn(v);
    const choir = groupNamed(ctl, "Choir")!;
    expect(choir.open).toBe(false);
    toggle(hx, choir, true);
    expect(ctl.state.opened).toContain("inboxv:Projects/Hobbies/Choir.md");
    expect(ctl.state.opened.some((x: string) => x.startsWith("inbox:"))).toBe(false);
    const g = groupNamed(ctl, "Choir")!;
    expect(txt(g.querySelector(".group-h .n"))).toBe("11");
    const top = [...g.querySelectorAll(":scope > ul.rows > li.row")];
    expect(top.length).toBe(8);
    expect(txt(g.querySelector(":scope > ul.rows > li.fold-row summary .t"))).toBe("3 more");
    // Header: name, status, count, oldest age, and the week mark only for a project with tasks this week.
    const pottery = groupNamed(ctl, "Pottery")!;
    expect(txt(pottery.querySelector(".group-h .chip"))).toBe("someday");
    expect(pottery.querySelector(".in-week")).toBeNull();
    const thesis = groupNamed(ctl, "Thesis")!;
    expect(txt(thesis.querySelector(".in-week"))).toContain("this week");
    expect(thesis.querySelector(".in-week svg, .in-week [aria-label]")).not.toBeNull();
    expect(txt(thesis.querySelector(".group-h .sum"))).toContain("oldest 50d");
  });

  test("3.4 a group opened just before a redraw stays open: a scrollbar appearing must not close it again", async () => {
    // In Obsidian the toggle event runs after the click; opening the first group of the short, folded
    // page adds a scrollbar, the leaf narrows, and the Map redraws before that event reaches it.
    const { hx, ctl } = await inboxOn(vault());
    const before = groupNamed(ctl, "Garden")!;
    // The test DOM fires toggle at once; hold it back, as the browser does until after the redraw.
    const hold = (e: Event): void => e.stopPropagation();
    hx.win.addEventListener("toggle", hold as any, true);
    before.open = true; // what the click does
    ctl.onWidth(1265);
    (hx.win as any).removeEventListener("toggle", hold, true);
    const after = groupNamed(ctl, "Garden")!;
    expect(after).not.toBe(before);
    expect(after.open).toBe(true);
    expect(ctl.state.opened).toContain("inboxv:Projects/Garden/Garden.md");
    // A group left as drawn is not taken as a fold.
    expect(ctl.state.opened.filter((x: string) => x.startsWith("inboxv:"))).toEqual(["inboxv:Projects/Garden/Garden.md"]);
  });

  test("3.5 oldest first: by age, each row naming its project, unknown ages last", async () => {
    const { ctl } = await inboxOn(vault());
    click(withAttr(ctl, "data-inbox-by", "age")!);
    const list = all(ctl, "main.region ul.rows > li.row");
    expect(list.map((r) => txt(r.querySelector("a.t")))).toEqual([
      "reread the methods chapter",
      "build raised beds",
      "get the act signed by the department",
      "find the sheet music for the Christmas concert",
      "replace the bulb in the hallway",
      "compare two insurance offers",
      "buy boards",
      "water the thujas in winter",
      "try the wheel class",
    ]);
    expect(txt(list[0]!.querySelector(".chip"))).toBe("Thesis");
    expect(txt(list[4]!.querySelector(".chip"))).toBe("Unsorted");
    expect(txt(list[0]!.querySelector(".days"))).toBe("50d");
  });

  test("3.6 the filter matches text, ticket, project and owner, opens the groups it hits, and saves no fold", async () => {
    const { hx, ctl } = await inboxOn(vault());
    ctl.applyFilter("thujas");
    expect(groups(ctl).map((g) => txt(g.querySelector(".name")))).toEqual(["Garden"]);
    const g = groupNamed(ctl, "Garden")!;
    expect(g.open).toBe(true);
    g.dispatchEvent(new hx.win.Event("toggle") as unknown as Event);
    expect(ctl.state.opened).not.toContain("inboxv:Projects/Garden/Garden.md");
    expect(txt(one(ctl, ".toolbar .muted"))).toBe("1 of 9 match");
    ctl.applyFilter("pottery");
    expect(rowTexts(groupNamed(ctl, "Pottery")!)).toEqual(["try the wheel class"]);
    ctl.applyFilter("nothing like this");
    expect(txt(one(ctl, ".inline-empty"))).toBe("No inbox task holds “nothing like this”.");
    ctl.applyFilter("");
    expect(groups(ctl).every((x) => !x.open)).toBe(true);
  });

  test("4.1 a row carries its ticket, owner, due date (marked when past), age and the three actions", async () => {
    const v = vault();
    append(v, "Projects/Thesis/INBOX.md", ["- [ ] send the draft to the reviewer [ticket:: TH-7] [owner:: Ada North] [due:: 2026-11-20] [created:: 2026-11-10]"]);
    const { ctl } = await inboxOn(v);
    ctl.applyFilter("TH-7");
    const r = all(ctl, "li.row").find((x) => txt(x).includes("send the draft"))!;
    expect(txt(r.querySelector(".key"))).toBe("TH-7");
    expect(txt(r)).toContain("Ada North");
    expect(r.querySelector(".sig.late [aria-label='Overdue']") ?? r.querySelector(".sig.late")).not.toBeNull();
    expect(txt(r.querySelector(".sig.late"))).toContain("overdue 4d");
    expect(txt(r.querySelector(".days"))).toBe("14d");
    expect(r.querySelector("[data-pull]")).not.toBeNull();
    expect(r.querySelector("[data-check]")).not.toBeNull();
    expect(r.querySelector("[data-ref]")).not.toBeNull();
  });

  test("4.2 pulled from the Inbox view: the line leaves its inbox for the week as `exo task move --week` writes it; a failed write brings the row back", async () => {
    const v = vault();
    const { hx, ctl } = await inboxOn(v);
    toggle(hx, groupNamed(ctl, "Garden")!, true);
    const pull = all(ctl, "[data-pull]").find((x) => x.dataset.pull!.endsWith("|Projects/Garden/INBOX.md|water the thujas in winter"))!;
    click(pull);
    await until(() => !v.read("Projects/Garden/INBOX.md").includes("water the thujas in winter"), "the line leaves the inbox");
    await idle(ctl);
    expect(txt(groupNamed(ctl, "Garden")!.querySelector(".group-h .n"))).toBe("2");
    const cli = vault();
    const r = await cli.exo(["task", "move", await handleOf(cli, "water the thujas in winter"), "--week"], { env: { EXO_NOW: NOW } });
    expect(r.code).toBe(0);
    expect(v.read("Projects/Garden/INBOX.md")).toBe(cli.read("Projects/Garden/INBOX.md"));
    expect(v.read(W48)).toBe(cli.read(W48));

    // A write that fails: the row comes back with the message.
    const v2 = vault();
    const { hx: hx2, ctl: ctl2 } = await inboxOn(v2);
    toggle(hx2, groupNamed(ctl2, "Thesis")!, true);
    hx2.faults.writeFails = (p) => p === "Projects/Thesis/INBOX.md";
    const before = v2.read("Projects/Thesis/INBOX.md");
    click(all(ctl2, "[data-pull]").find((x) => x.dataset.pull!.endsWith("|reread the methods chapter"))!);
    await until(() => hx2.notices.length > 0, "the failure is reported");
    await idle(ctl2);
    const back = all(ctl2, "li.row").find((x) => txt(x).includes("reread the methods chapter"))!;
    expect(back).toBeDefined();
    expect(txt(back.querySelector(".row-error"))).toContain("Not saved: EPERM");
    expect(v2.read("Projects/Thesis/INBOX.md")).toBe(before);
  });

  test("4.3 walked from the keyboard: 4 opens it, a group opens, a task is pulled with p", async () => {
    const v = vault();
    const hx = boot(v);
    const ctl = await openMap(hx);
    press(hx, ctl, "4");
    expect(ctl.root.dataset.view).toBe("inbox");
    focused(hx, ctl);
    let steps = 0;
    let at = focused(hx, ctl);
    while (!(at.tagName === "SUMMARY" && groupOf(at)?.dataset.group === "inboxv:Projects/Hobbies/Choir.md")) {
      press(hx, ctl, "ArrowDown");
      at = focused(hx, ctl);
      if (++steps > 40) throw new Error("the Choir group was not reached");
    }
    press(hx, ctl, "ArrowRight");
    await until(() => groupNamed(ctl, "Choir")!.open, "the group opens");
    press(hx, ctl, "ArrowDown");
    at = focused(hx, ctl);
    expect(txt(at.closest("li"))).toContain("find the sheet music for the Christmas concert");
    press(hx, ctl, "p");
    await until(() => !v.read("Projects/Hobbies/INBOX.md").includes("find the sheet music"), "the task is pulled");
  });

  test("5.1 the active week says how many tasks wait and leads to the Inbox view; a past week does not", async () => {
    const hx = boot(vault());
    const ctl = await openMap(hx);
    click(withAttr(ctl, "data-view", "operational")!);
    const line = one(ctl, ".inbox-line")!;
    expect(txt(line.querySelector("span"))).toBe("9 tasks wait in 5 inboxes");
    expect(txt(line.querySelector("button"))).toBe("Open Inbox 4");
    expect(line.querySelector(".row")).toBeNull();
    ctl.stepWeek(-1);
    expect(one(ctl, ".inbox-line")).toBeNull();
    ctl.stepWeek(1);
    click(one(ctl, ".inbox-line [data-view=inbox]")!);
    expect(ctl.root.dataset.view).toBe("inbox");
  });

  test("6.1 the same tasks and counts as `exo plan tasks --place inbox`", async () => {
    const v = vault();
    const { hx, ctl } = await inboxOn(v);
    for (const g of groups(ctl)) toggle(hx, g, true);
    for (const f of all(ctl, "li.fold-row > details")) toggle(hx, f as HTMLDetailsElement, true);
    const r = await v.exo(["--json", "plan", "tasks", "--place", "inbox"], { env: { EXO_NOW: NOW } });
    const listed = (r.json as { tasks: { text: string; project: string | null }[] }).tasks;
    const shown = all(ctl, "li.row[data-task]").map((x) => txt(x.querySelector("a.t")));
    expect(shown.sort()).toEqual(listed.map((t) => t.text).sort());
    const perProject = new Map<string, number>();
    for (const t of listed) perProject.set(t.project ?? "Unsorted", (perProject.get(t.project ?? "Unsorted") ?? 0) + 1);
    for (const g of groups(ctl)) expect(Number(txt(g.querySelector(".group-h .n")))).toBe(perProject.get(txt(g.querySelector(".group-h .name")))!);
  });

  test("6.2 at 390 px the toolbar and the groups are drawn as on a wide leaf", async () => {
    const { ctl } = await inboxOn(vault(), { width: 390 });
    expect(all(ctl, "[data-inbox-by]").length).toBe(3);
    expect(groups(ctl).length).toBe(5);
    expect(one(ctl, ".toolbar")).not.toBeNull();
  });
});
