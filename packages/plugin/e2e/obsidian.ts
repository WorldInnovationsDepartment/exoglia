// Starts the installed Obsidian on a throwaway vault with its own settings folder, and attaches to
// it over the Chrome DevTools Protocol (OpenSpec change add-plugin-e2e, design decisions 1-3).
//
// Playwright's own Electron launch cannot drive Obsidian: the app's EnableNodeCliInspectArguments
// fuse is off. A Chromium debugging port is not covered by that fuse. The connection needs Node:
// under Bun the CDP WebSocket never opens, so this file runs on `node --experimental-strip-types`.
//
// Isolation is by folders: Obsidian keeps its vault list, its single-instance lock, its local
// storage and its downloaded app packages in the --user-data-dir. The user's own folder is only
// ever read, to copy the newest app package so the run tests the version the user runs.

import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";

export const OBSIDIAN_APP = process.env.EXO_E2E_OBSIDIAN ?? "/Applications/Obsidian.app";
export const USER_OBSIDIAN_DIR = join(homedir(), "Library", "Application Support", "obsidian");
/** Any 16 hex digits; Obsidian names a vault's window state and trust flag by it. */
export const VAULT_ID = "e2e0000000000001";
export const PLUGIN_ID = "exo-dashboards";

export type Obsidian = { proc: ChildProcess; browser: Browser; page: Page; port: number; version: string | null; display: string; stop: () => Promise<void> };

export function obsidianBinary(app: string = OBSIDIAN_APP): string {
  return join(app, "Contents", "MacOS", "Obsidian");
}

/** The newest `obsidian-X.Y.Z.asar` Obsidian downloaded for the user, or null. */
export function userAppPackage(dir: string = USER_OBSIDIAN_DIR): { path: string; version: string } | null {
  if (!existsSync(dir)) return null;
  const found = readdirSync(dir)
    .map((f) => /^obsidian-(\d+)\.(\d+)\.(\d+)\.asar$/.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ file: m[0], v: [Number(m[1]), Number(m[2]), Number(m[3])] }))
    .sort((a, b) => b.v[0]! - a.v[0]! || b.v[1]! - a.v[1]! || b.v[2]! - a.v[2]!);
  const top = found[0];
  return top ? { path: join(dir, top.file), version: top.v.join(".") } : null;
}

/** Refuses a settings folder that is, or is inside, the user's own Obsidian folder. */
export function assertIsolated(profile: string): void {
  const p = resolve(profile) + sep;
  const user = resolve(USER_OBSIDIAN_DIR) + sep;
  if (p.startsWith(user) || user.startsWith(p)) throw new Error(`refusing to use ${profile}: it overlaps the user's Obsidian folder ${USER_OBSIDIAN_DIR}`);
}

/**
 * Seeds a fresh settings folder: the vault listed and open, updates off (without it the profile
 * downloads a new app package on every run), and a 1280x800 window. Key names come from Obsidian's
 * own launcher code (spike of 2026-12-07, design.md).
 */
export function seedProfile(profile: string, vault: string): { version: string | null } {
  assertIsolated(profile);
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "obsidian.json"), JSON.stringify({ updateDisabled: true, vaults: { [VAULT_ID]: { path: resolve(vault), ts: Date.now(), open: true } } }));
  writeFileSync(join(profile, `${VAULT_ID}.json`), JSON.stringify({ x: 40, y: 40, width: 1280, height: 800, isMaximized: false }));
  const pkg = userAppPackage();
  if (pkg) copyFileSync(pkg.path, join(profile, `obsidian-${pkg.version}.asar`));
  return { version: pkg?.version ?? null };
}

/** Classic scrollbars that take width, whatever the Mac's own setting (design decision 4). */
export function seedScrollbars(vault: string): void {
  const dir = join(vault, ".obsidian", "snippets");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "e2e-scrollbars.css"),
    "/* written by the e2e run: scrollbars that take space, as with a mouse attached */\n::-webkit-scrollbar { width: 12px !important; height: 12px !important; display: block !important; }\n::-webkit-scrollbar-thumb { background-color: rgba(128, 128, 128, 0.6) !important; border-radius: 6px; }\n::-webkit-scrollbar-track { background-color: rgba(128, 128, 128, 0.1) !important; }\n",
  );
  writeFileSync(join(vault, ".obsidian", "appearance.json"), JSON.stringify({ enabledCssSnippets: ["e2e-scrollbars"] }));
}

export function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once("error", rej);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      const port = typeof a === "object" && a ? a.port : 0;
      s.close(() => res(port));
    });
  });
}

async function waitForCdp(port: number, proc: ChildProcess, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (proc.exitCode !== null) throw new Error(`Obsidian exited with code ${proc.exitCode} before its debugging port opened`);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Obsidian's debugging port ${port} did not open within ${ms} ms`);
}

/**
 * Starts Obsidian on `vault` with settings in `profile`, trusts the vault, and waits until the
 * plugin is loaded and no modal is open. `onLog` receives Obsidian's own stdout and stderr.
 */
export async function startObsidian(o: { vault: string; profile: string; onLog?: (line: string) => void }): Promise<Obsidian> {
  const bin = obsidianBinary();
  if (!existsSync(bin)) throw new Error(`Obsidian is not installed: no app at ${bin} (set EXO_E2E_OBSIDIAN to the .app to use another)`);
  const { version } = seedProfile(o.profile, o.vault);
  const port = await freePort();
  const proc = spawn(bin, [`--user-data-dir=${resolve(o.profile)}`, `--remote-debugging-port=${port}`], { stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [proc.stdout, proc.stderr]) s?.on("data", (b: Buffer) => o.onLog?.(b.toString()));
  let browser: Browser | null = null;
  const stop = async (): Promise<void> => {
    try {
      await browser?.close();
    } catch {
      // the app may already be gone
    }
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGTERM");
      const gone = await new Promise<boolean>((r) => {
        const t = setTimeout(() => r(false), 5000);
        proc.once("exit", () => (clearTimeout(t), r(true)));
      });
      if (!gone) proc.kill("SIGKILL");
    }
  };
  try {
    await waitForCdp(port, proc, 30_000);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 30_000 });
    const page = await firstPage(browser);
    await page.waitForFunction(() => Boolean((window as any).app?.appId), null, { timeout: 30_000 });
    // The trust prompt reads this flag from local storage, which lives in the profile's LevelDB and
    // cannot be seeded as a file: set it and reload.
    await page.evaluate(() => localStorage.setItem(`enable-plugin-${(window as any).app.appId}`, "true"));
    await page.reload();
    await page.waitForFunction((id) => Boolean((window as any).app?.workspace?.layoutReady && (window as any).app.plugins.plugins[id]), PLUGIN_ID, { timeout: 30_000 });
    const modals = await page.locator(".modal-container").count();
    if (modals > 0) throw new Error(`a modal is open after start: ${await page.locator(".modal-container").first().innerText()}`);
    const display = await placeWindow(page);
    return { proc, browser, page, port, version, display, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}

async function firstPage(browser: Browser): Promise<Page> {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith("app://obsidian.md/"));
    if (page) return page;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Obsidian opened no window");
}

export const WINDOW = { width: 1280, height: 800 };

/**
 * Moves the window to a second display when one is connected and the window fits on it, so the run
 * keeps out of the way; else it stays on the main display. EXO_E2E_DISPLAY=primary keeps it on the
 * main display. Electron's own window API (@electron/remote, which Obsidian ships) is used: the
 * browser's window commands are not implemented by Electron. Returns a line for the report.
 */
export async function placeWindow(page: Page, want: string = process.env.EXO_E2E_DISPLAY ?? "secondary"): Promise<string> {
  return page.evaluate(
    ({ want, w, h }) => {
      const remote = (window as any).require("@electron/remote");
      const all = remote.screen.getAllDisplays() as { id: number; workArea: { x: number; y: number; width: number; height: number } }[];
      const primary = remote.screen.getPrimaryDisplay().id as number;
      const fits = (d: (typeof all)[number]) => d.workArea.width >= w && d.workArea.height >= h;
      const second = want === "primary" ? undefined : all.find((d) => d.id !== primary && fits(d));
      const d = second ?? all.find((x) => x.id === primary)!;
      const a = d.workArea;
      remote.getCurrentWindow().setBounds({ x: Math.round(a.x + (a.width - w) / 2), y: Math.round(a.y + (a.height - h) / 2), width: w, height: h });
      const name = second ? "second display" : all.length > 1 && want !== "primary" ? "main display (no other display fits 1280x800)" : "main display";
      return `${name}, ${a.width}x${a.height} work area`;
    },
    { want, w: WINDOW.width, h: WINDOW.height },
  );
}

/** Resizes the window in place (Electron's window API; see placeWindow). */
export async function setWindowHeight(page: Page, height: number): Promise<void> {
  await page.evaluate((h) => {
    const win = (window as any).require("@electron/remote").getCurrentWindow();
    const b = win.getBounds();
    win.setBounds({ ...b, height: h });
  }, height);
}
