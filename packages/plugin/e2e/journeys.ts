// The journeys of `bun run e2e` (OpenSpec change add-plugin-e2e, spec plugin-e2e "Journeys cover the
// Map's main use"). Each acts through the visible interface, clicks and keys, on the real Obsidian,
// and checks what is shown and, for the pull, what is written to disk. The sample plan is
// fixtures/vault-plan with "today" pinned to Tuesday of 2026-W48.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "playwright-core";
import { PLUGIN_ID, setWindowHeight } from "./obsidian.ts";

export type Ctx = {
  page: Page;
  /** The run's vault on disk. */
  vault: string;
  /** Names the step a failure is reported in. */
  step: (name: string) => void;
  /** Runs the exo CLI on the run's vault with the pinned clock; returns its parsed JSON. */
  exo: (args: string[]) => Promise<any>;
};

export type Journey = { name: string; title: string; run: (x: Ctx) => Promise<void> };

const WAIT = 10_000;
const W48 = "Journal/Weeks/2026-W48.md";

/** Polls `cond` until it holds, or fails with `message` and the last value seen. */
export async function check<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, message: string, ms: number = WAIT): Promise<T> {
  const end = Date.now() + ms;
  let last: T;
  for (;;) {
    last = await get();
    if (ok(last)) return last;
    if (Date.now() > end) throw new Error(`${message} (last seen: ${JSON.stringify(last)})`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const read = (x: Ctx, rel: string): string => readFileSync(join(x.vault, rel), "utf8");
const map = (p: Page): Locator => p.locator(".exo-map");
const tab = (p: Page, view: string): Locator => p.locator(`.exo-map nav.seg [data-view="${view}"]`);
const h1 = (p: Page): Promise<string> => p.locator(".exo-map .region-head h1").first().innerText().catch(() => "");
/**
 * Error notices on the Map, less the one the test vault asks for: build.ts adds a malformed tracker
 * line so the Delegated view's skipped-line notice can be seen.
 */
const EXPECTED_NOTICE = "One line of the tracker log was skipped.";
const errorNotices = async (p: Page): Promise<string[]> => (await p.locator(".exo-map .exo-notice:not(.warn)").allInnerTexts()).filter((t) => !t.startsWith(EXPECTED_NOTICE));
const inboxGroup = (p: Page, name: string): Locator => p.locator("details.group[data-group^='inboxv:']").filter({ has: p.locator(".group-h .name", { hasText: new RegExp(`^${name}$`) }) });
const weekLevel = (p: Page): Locator => p.locator(".exo-map section.level").filter({ has: p.locator(".week-step") });

/** Waits until the Map has finished drawing: one Map, ready, nothing loading. */
export async function mapIdle(p: Page): Promise<void> {
  await p.waitForFunction(
    (id) => {
      const maps = (window as any).app.plugins.plugins[id]?.debug.maps?.() ?? [];
      return maps.length === 1 && maps[0].ready && maps[0].loading === null;
    },
    PLUGIN_ID,
    { timeout: WAIT },
  );
}

/** Closes every Map, so each journey starts from the command palette. */
export async function closeMaps(p: Page): Promise<void> {
  await p.evaluate(() => (window as any).app.workspace.detachLeavesOfType("exo-map"));
  await p.locator(".exo-map").waitFor({ state: "detached", timeout: WAIT });
}

async function openMapFromPalette(x: Ctx): Promise<void> {
  const p = x.page;
  x.step("open the command palette");
  await p.locator("body").click({ position: { x: 640, y: 10 } }).catch(() => undefined);
  await p.keyboard.press("Meta+P");
  const input = p.locator(".prompt-input");
  await input.waitFor({ timeout: WAIT });
  x.step("run Open Exo-Map");
  await input.fill("Open Exo-Map");
  await p.locator(".suggestion-item.is-selected", { hasText: "Open Exo-Map" }).waitFor({ timeout: WAIT });
  await p.keyboard.press("Enter");
  await map(p).waitFor({ timeout: WAIT });
  await mapIdle(p);
}

async function showView(x: Ctx, view: string): Promise<void> {
  await tab(x.page, view).click();
  await check(() => map(x.page).getAttribute("data-view"), (v) => v === view, `the Map shows the ${view} view`);
  await mapIdle(x.page);
}

/** What each view must draw (spec scenario "Switch views"). */
async function expectViewDrawn(x: Ctx, view: string): Promise<void> {
  const p = x.page;
  if (view === "strategic") await check(() => h1(p), (t) => t === "Plan 2026", "Strategic shows the heading Plan 2026");
  if (view === "operational") await check(() => weekLevel(p).locator("h2").first().innerText(), (t) => t === "Week 48", "Operational shows Week 48");
  if (view === "delegated") await check(() => h1(p), (t) => t === "Delegated", "Delegated shows its heading");
  if (view === "inbox") {
    await check(() => h1(p), (t) => t === "Inbox", "Inbox shows its heading");
    await check(() => p.locator("details.group[data-group^='inboxv:']").count(), (n) => n > 0, "Inbox shows its groups");
  }
  const errors = await errorNotices(p);
  if (errors.length) throw new Error(`the ${view} view shows an error notice: ${errors.join(" | ")}`);
}


/** The Map pane's scroller: its visible height, its content height, and the width its scrollbar takes. */
const scroller = (p: Page): Promise<{ ch: number; sh: number; bar: number; content: number; win: number }> =>
  p.evaluate(() => {
    const host = document.querySelector(".exo-map-host") as HTMLElement;
    // The Map stretches to its pane, so the content's height is where the last drawn element ends.
    const top = host.getBoundingClientRect().top - host.scrollTop;
    let bottom = 0;
    for (const e of document.querySelectorAll<HTMLElement>(".exo-map .region > *")) bottom = Math.max(bottom, e.getBoundingClientRect().bottom - top);
    return { ch: host.clientHeight, sh: host.scrollHeight, bar: host.offsetWidth - host.clientWidth, content: Math.round(bottom), win: window.outerHeight };
  });

export const JOURNEYS: Journey[] = [
  {
    name: "open-map",
    title: "Open the Map",
    async run(x) {
      await openMapFromPalette(x);
      const p = x.page;
      x.step("the four tabs");
      const tabs = (await p.locator(".exo-map nav.seg [data-view]").evaluateAll((els) => els.map((e) => e.getAttribute("data-view")))) as string[];
      if (tabs.join() !== "strategic,operational,delegated,inbox") throw new Error(`tabs are ${tabs.join()}`);
      x.step("the Inbox tab's count equals `exo plan tasks --place inbox`");
      const cli = await x.exo(["plan", "tasks", "--place", "inbox", "--json"]);
      const open = (cli.tasks as { status: string }[]).filter((t) => t.status !== "done" && t.status !== "cancelled").length;
      await check(() => tab(p, "inbox").locator("[data-count]").innerText(), (t) => t.trim() === String(open), `the Inbox tab counts ${open}`);
    },
  },
  {
    name: "views",
    title: "Switch through the four views by tab and by key",
    async run(x) {
      await openMapFromPalette(x);
      const views = ["strategic", "operational", "delegated", "inbox"];
      for (const v of views) {
        x.step(`tab ${v}`);
        await showView(x, v);
        await expectViewDrawn(x, v);
      }
      for (const [i, v] of views.entries()) {
        x.step(`key ${i + 1} (${v})`);
        await tab(x.page, views[(i + 1) % views.length]!).focus();
        await x.page.keyboard.press(String(i + 1));
        await check(() => map(x.page).getAttribute("data-view"), (got) => got === v, `key ${i + 1} shows the ${v} view`);
        await mapIdle(x.page);
        await expectViewDrawn(x, v);
      }
    },
  },
  {
    name: "inbox-fold",
    title: "An Inbox group opened stays open across redraws",
    async run(x) {
      const p = x.page;
      await openMapFromPalette(x);
      await showView(x, "inbox");
      x.step("every group starts folded");
      const groups = p.locator("details.group[data-group^='inboxv:']");
      const open0 = await groups.evaluateAll((els) => els.filter((e) => (e as HTMLDetailsElement).open).length);
      if (open0 !== 0) throw new Error(`${open0} groups are open at the start`);
      // The bug of 2026-12-07 needs the folded Inbox to just fit its pane, so that opening a group
      // brings a scrollbar, the pane's width changes and the Map redraws before the toggle event.
      x.step("shrink the window until the folded Inbox just fits");
      const fit = await scroller(p);
      // The smallest window height with no scrollbar: a binary search on real resizes.
      const fitsAt = async (h: number): Promise<boolean> => {
        await setWindowHeight(p, h);
        await p.waitForTimeout(120);
        await mapIdle(p);
        const s = await scroller(p);
        return s.bar === 0 && s.sh <= s.ch;
      };
      if (!(await fitsAt(fit.win))) throw new Error("the folded Inbox does not fit the 1280x800 window");
      let lo = 300;
      let hi = fit.win;
      while (hi - lo > 4) {
        const mid = Math.round((lo + hi) / 2);
        if (await fitsAt(mid)) hi = mid;
        else lo = mid;
      }
      await check(() => fitsAt(hi), (v) => v, "the folded Inbox fits with little room to spare");
      await mapIdle(p);
      try {
        x.step("open Thesis by its summary");
        const g = inboxGroup(p, "Thesis");
        await g.locator("summary").click();
        x.step("a scrollbar appears and takes width");
        await check(() => scroller(p), (s) => s.sh > s.ch && s.bar > 0, "opening Thesis brings a scrollbar that takes width");
        await mapIdle(p);
        x.step("Thesis stays open after the redraw");
        await check(() => inboxGroup(p, "Thesis").evaluate((e) => (e as HTMLDetailsElement).open), (o) => o, "Thesis is still open once the Map settles");
      } finally {
        await setWindowHeight(p, fit.win);
      }
      await mapIdle(p);
      x.step("redraw by resizing the pane (right sidebar)");
      for (let i = 0; i < 2; i++) {
        await p.evaluate(() => (window as any).app.commands.executeCommandById("app:toggle-right-sidebar"));
        await p.waitForTimeout(400);
        await mapIdle(p);
        await check(() => inboxGroup(p, "Thesis").evaluate((e) => (e as HTMLDetailsElement).open), (o) => o, `Thesis is still open after resize ${i + 1}`);
      }
      x.step("its tasks are visible");
      await check(() => inboxGroup(p, "Thesis").locator("li.row").first().isVisible(), (v) => v, "a Thesis task is visible");
      x.step("open Garden too");
      await inboxGroup(p, "Garden").locator("summary").click();
      await mapIdle(p);
      await check(() => inboxGroup(p, "Garden").evaluate((e) => (e as HTMLDetailsElement).open), (o) => o, "Garden is open");
      await check(() => inboxGroup(p, "Thesis").evaluate((e) => (e as HTMLDetailsElement).open), (o) => o, "Thesis is still open");
    },
  },
  {
    name: "week-stepper",
    title: "Step the Operational view through weeks and back to Today",
    async run(x) {
      const p = x.page;
      await openMapFromPalette(x);
      await showView(x, "operational");
      const label = () => weekLevel(p).locator("h2").first().innerText();
      const hasTask = async (text: string) => ((await weekLevel(p).textContent()) ?? "").includes(text);
      // A task only W47 holds, and one W48 holds (the sample plan; checked so a fixture edit is named).
      const w47 = "submit the pre-defense papers";
      if (!read(x, "Journal/Weeks/2026-W47.md").includes(w47) || read(x, W48).includes(w47)) throw new Error(`the sample plan changed: "${w47}" is expected in W47 only`);
      x.step("starts on Week 48");
      await check(label, (t) => t === "Week 48", "Operational starts on Week 48");
      const steps: [string, string, string | null][] = [
        ["prev", "Week 47", w47],
        ["next", "Week 48", "Submit the grant application"],
        ["prev", "Week 47", w47],
        ["now", "Week 48", "Submit the grant application"],
      ];
      for (const [dir, want, task] of steps) {
        x.step(`${dir} -> ${want}`);
        await p.locator(`.exo-map [data-week="${dir}"]`).click();
        await check(label, (t) => t === want, `${dir} shows ${want}`);
        if (task) await check(() => hasTask(task), (v) => v, `${want} shows the task "${task}"`);
      }
      if ((await p.locator('.exo-map [data-week="now"]').count()) !== 0) throw new Error("Today is still offered on the current week");
    },
  },
  {
    name: "pull-from-inbox",
    title: "Pull a task from the Inbox into the week",
    async run(x) {
      const p = x.page;
      const TASK = "water the thujas in winter";
      const INBOX = "Projects/Garden/INBOX.md";
      if (!read(x, INBOX).includes(TASK) || read(x, W48).includes(TASK)) throw new Error(`the sample plan changed: "${TASK}" is expected in ${INBOX} only`);
      await openMapFromPalette(x);
      await showView(x, "inbox");
      const g = inboxGroup(p, "Garden");
      if (!(await g.evaluate((e) => (e as HTMLDetailsElement).open))) await g.locator("summary").click();
      await mapIdle(p);
      const before = Number(await g.locator(".group-h .n").innerText());
      x.step(`pull "${TASK}"`);
      await g.locator("li.row", { hasText: TASK }).locator("[data-pull]").click();
      x.step("the files change");
      await check(() => read(x, INBOX).includes(TASK), (v) => !v, `${INBOX} no longer holds the task`);
      await check(() => read(x, W48).includes(TASK), (v) => v, `${W48} holds the task`);
      x.step("the row leaves its group");
      await mapIdle(p);
      await check(() => g.locator(".group-h .n").innerText(), (n) => Number(n) === before - 1, `Garden counts ${before - 1}`);
      await check(() => g.locator("li.row", { hasText: TASK }).count(), (n) => n === 0, "the task's row is gone from Garden");
    },
  },
];

/** Only with EXO_E2E_SELFTEST=1: a journey that throws inside the page, to check the error watch. */
export const SELFTEST: Journey = {
  name: "selftest-throw",
  title: "Self-test: an uncaught error from the plugin fails the journey",
  async run(x) {
    await openMapFromPalette(x);
    x.step("throw from the plugin's code");
    await x.page.evaluate((id) => {
      const ctl = (window as any).app.plugins.plugins[id].debug.maps()[0];
      setTimeout(() => ctl.render.call(null), 0);
    }, PLUGIN_ID);
    await x.page.waitForTimeout(500);
  },
};
