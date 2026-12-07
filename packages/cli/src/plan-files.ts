// Finds the plan's sources in the vault (docs/plan.md "Where plan notes are searched"): notes with a `plan`
// property anywhere outside the excluded folders, the notes of the weekly notes folder, the inboxes
// of the projects and `Plan/INBOX.md`, and the tracker log. Core parses them; this module only
// lists and reads.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { inboxPaths, localDate, mayBePlanNote, type NoteText, parseFrontMatter, type PersonNote, PLAN_EXCLUDED, TRACKER_DIR, WEEKS_DIR } from "@exoglia/core";
import type { Context } from "./context.ts";
import { readUtf8 } from "./files.ts";

export { DAILY_DIR, PLAN_EXCLUDED, WEEKS_DIR } from "@exoglia/core";
export const WEEKLY_TEMPLATE = "Templates/Weekly Note Template.md";
export const YEARS_DIR = "Plan/Years";
export const VISION_NOTE = "Plan/Vision.md";
export const HOME_NOTE = "Home.md";

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Every `.md` note of the vault outside the excluded and hidden folders, as sorted vault-relative paths. */
export function listVaultNotes(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    let entries;
    try {
      entries = readdirSync(rel === "" ? root : join(root, ...rel.split("/")), { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of entries) {
      if (d.name.startsWith(".")) continue;
      const p = rel === "" ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) {
        if (rel === "" && (PLAN_EXCLUDED as readonly string[]).includes(d.name)) continue;
        walk(p);
      } else if (d.isFile() && d.name.toLowerCase().endsWith(".md")) out.push(p);
    }
  };
  walk("");
  return out.sort(byName);
}

export function readNote(root: string, rel: string): string {
  return readUtf8(join(root, ...rel.split("/"))).text;
}

const PERSON_RE = /^---[\s\S]*?^type:[ \t]*["']?person["']?[ \t]*$/m;

export type PlanSources = {
  /** Notes whose front matter has a `plan` line (weekly notes excluded). */
  notes: NoteText[];
  /** Every note directly in the weekly notes folder. */
  weeks: NoteText[];
  /** The inboxes that exist: `Plan/INBOX.md` and each project's inbox. */
  inboxes: NoteText[];
  /** Files of the tracker log, `Plan/tracker/YYYY-MM/<writer>.jsonl`. */
  trackerLog: NoteText[];
  /** Person notes (`type: person`), to join names written in notes with tracker users. */
  people: PersonNote[];
  /** Notes that could not be read (an iCloud file not downloaded to this machine, say), skipped. */
  unreadable: { path: string; reason: string }[];
};

/** Lists and reads the plan's sources. A note that cannot be read is skipped and named, never fatal. */
export function listPlanSources(root: string): PlanSources {
  const notes: NoteText[] = [];
  const weeks: NoteText[] = [];
  const unreadable: { path: string; reason: string }[] = [];
  const texts = new Map<string, string>();
  const people: PersonNote[] = [];
  for (const path of listVaultNotes(root)) {
    const inWeeks = path.startsWith(`${WEEKS_DIR}/`) && !path.slice(WEEKS_DIR.length + 1).includes("/");
    let text: string;
    try {
      text = readNote(root, path);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? "error";
      unreadable.push({ path, reason: code === "EDEADLK" ? "not downloaded from iCloud (EDEADLK)" : code });
      continue;
    }
    texts.set(path, text);
    if (PERSON_RE.test(text.slice(0, 2000))) {
      const fm = parseFrontMatter(text, path).data;
      if (fm !== null && String(fm.type).toLowerCase() === "person") {
        const aliases = Array.isArray(fm.aliases) ? fm.aliases.filter((x): x is string => typeof x === "string") : [];
        people.push({ path, title: typeof fm.title === "string" ? fm.title : path.split("/").pop()!.replace(/\.md$/i, ""), aliases });
      }
    }
    if (inWeeks) weeks.push({ path, text });
    else if (mayBePlanNote(text)) notes.push({ path, text });
  }
  const inboxes: NoteText[] = [];
  for (const path of inboxPaths(notes)) {
    const known = texts.get(path);
    if (known !== undefined) inboxes.push({ path, text: known });
    else if (existsSync(join(root, ...path.split("/")))) {
      try {
        inboxes.push({ path, text: readNote(root, path) });
      } catch (e) {
        unreadable.push({ path, reason: (e as NodeJS.ErrnoException).code ?? "error" });
      }
    }
  }
  return { notes, weeks, inboxes, trackerLog: listTrackerLog(root, unreadable), people, unreadable };
}

/** Files of the tracker log, sorted by path. */
export function listTrackerLog(root: string, unreadable: { path: string; reason: string }[] = []): NoteText[] {
  const out: NoteText[] = [];
  const dir = join(root, ...TRACKER_DIR.split("/"));
  let months: string[];
  try {
    months = readdirSync(dir).filter((m) => /^\d{4}-\d{2}$/.test(m)).sort();
  } catch {
    return out;
  }
  for (const m of months) {
    let names: string[];
    try {
      names = readdirSync(join(dir, m)).filter((n) => n.endsWith(".jsonl")).sort();
    } catch {
      continue;
    }
    for (const n of names) {
      const path = `${TRACKER_DIR}/${m}/${n}`;
      try {
        out.push({ path, text: readNote(root, path) });
      } catch (e) {
        unreadable.push({ path, reason: (e as NodeJS.ErrnoException).code ?? "error" });
      }
    }
  }
  return out;
}

/** Today's date in the clone's time zone (EXO_NOW respected). */
export async function today(ctx: Pick<Context, "now" | "defaultTz">): Promise<string> {
  return localDate(ctx.now().toISOString(), await ctx.defaultTz());
}
