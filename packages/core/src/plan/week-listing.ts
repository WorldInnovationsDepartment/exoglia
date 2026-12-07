// One weekly note as it stands in its file, for the Map's look back at a past week (OpenSpec change
// add-map-week-navigation). The plan model keeps only the done and dropped lines of past notes, so
// the blind spots, the report and the CLI count what they always did; this listing reads the note
// itself and returns every line of its task section with its outcome, grouped by the same labels.

import { INBOX_LABEL, resolveTaskLabels } from "./build.ts";
import { HandleCounter } from "./handle.ts";
import { findSection, normName, scanNote, walkSection } from "./lines.ts";
import { BOX_STATUS, type Plan } from "./model.ts";
import { NameIndex } from "./refs.ts";
import { noteName } from "./weeks.ts";
import { weekFocus } from "./report.ts";

/** What became of a line: done, dropped, carried into the next note, or still open. */
export type WeekOutcome = "done" | "dropped" | "carried" | "open";

export type WeekListingLine = {
  handle: string;
  path: string;
  /** Line number in the note, from 1. */
  line: number;
  /** The words, without inline fields. */
  text: string;
  outcome: WeekOutcome;
  /** The label written over the line, or null. */
  label: string | null;
  /** The project the labels resolve to, or null. */
  project: string | null;
  projectPath: string | null;
  circle: string | null;
  /** Handle of the line this one is nested under, or null. */
  parent: string | null;
  /** For a carried line: the week of the next weekly note, where the copy went; null when there is none. */
  carriedTo: string | null;
};

export type WeekListing = {
  path: string;
  /** The note's file name without `.md`. */
  name: string;
  /** ISO week (`YYYY-Www`) the note covers, or null when its name has no period. */
  week: string | null;
  /** How the note is named: by ISO week, by a date range, or by neither. */
  style: "iso" | "range" | null;
  start: string | null;
  end: string | null;
  /** The Focus line, or null when none is written. */
  focus: string | null;
  /** False when the note has no task section. */
  hasSection: boolean;
  counts: Record<WeekOutcome, number>;
  lines: WeekListingLine[];
  /** The weekly notes before and after this one, oldest first as `plan.weeks.notes`; null at either end. */
  previous: string | null;
  next: string | null;
};

const OUTCOME: Record<string, WeekOutcome> = { done: "done", dropped: "dropped", carried: "carried", todo: "open", started: "open" };

/** The note at `path` with `text`, read with the plan's projects, circles and weekly notes. */
export function weekListing(plan: Plan, path: string, text: string): WeekListing {
  const notes = plan.weeks.notes;
  const at = notes.findIndex((n) => n.path === path);
  const note = at >= 0 ? notes[at]! : null;
  const previous = at > 0 ? notes[at - 1]!.path : null;
  const nextNote = at >= 0 && at < notes.length - 1 ? notes[at + 1]! : null;
  const carriedTo = nextNote === null ? null : (nextNote.period?.week ?? null);
  const tasksHeading = plan.root?.tasksHeading;

  const projects = new NameIndex(plan.projects);
  const titleByPath = new Map(plan.projects.map((p) => [p.path, p.title]));
  const circleByNorm = new Map(plan.circles.map((c) => [normName(c.name), c.name]));

  const scanned = scanNote(text);
  const section = findSection(scanned, tasksHeading ?? "Active Projects");
  const lines: WeekListingLine[] = [];
  if (section !== null) {
    const counter = new HandleCounter(path);
    const handles = new Map<number, string>();
    for (const t of walkSection(scanned, section)) {
      if (t.line.box.text === "") continue;
      const handle = counter.next(t.line.raw);
      handles.set(t.line.i, handle);
      const outcome = OUTCOME[BOX_STATUS[t.line.box.box] ?? "todo"] ?? "open";
      const where = resolveTaskLabels(t.labels, projects, circleByNorm);
      const label = where.label !== null && normName(where.label) === normName(INBOX_LABEL) ? null : where.label;
      lines.push({
        handle,
        path,
        line: t.line.i + 1,
        text: t.line.box.text,
        outcome,
        label,
        project: where.projectPath === null ? null : (titleByPath.get(where.projectPath) ?? null),
        projectPath: where.projectPath,
        circle: where.circle,
        parent: t.parent === null ? null : (handles.get(t.parent) ?? null),
        carriedTo: outcome === "carried" ? carriedTo : null,
      });
    }
  }
  const counts: Record<WeekOutcome, number> = { done: 0, dropped: 0, carried: 0, open: 0 };
  for (const l of lines) counts[l.outcome]++;
  return {
    path,
    name: note?.name ?? noteName(path),
    week: note?.period?.week ?? null,
    style: note?.period?.style ?? null,
    start: note?.period?.start ?? null,
    end: note?.period?.end ?? null,
    focus: weekFocus(text, path, tasksHeading).text,
    hasSection: section !== null,
    counts,
    lines,
    previous,
    next: nextNote?.path ?? null,
  };
}
