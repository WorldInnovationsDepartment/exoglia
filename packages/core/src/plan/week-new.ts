// The next weekly note (docs/plan.md "exo week new"). Pure: from the active note, the weekly template and
// the plan, the text of the new note and the edit that marks the copied lines carried in the active one.
//
// The task section of the new note holds every open task of the active week, under the labels it
// stood under there, with its open subtasks and the lines nested under it; done, dropped and carried
// lines are left behind. A copied line without `created` gains one, set to the day its age runs from.
// Each `focus` or `active` project that gets no task gains a heading of its own, and every project
// label gets a folded callout that embeds the project's inbox. The note starts with its method line.

import { blockEnd, findSection, type HeadingLine, type LabelLine, scanNote, type ScannedLine, splitLines, walkSection } from "./lines.ts";
import { carryLines, dedentBlock, type EditResult } from "./edit.ts";
import { BOX_STATUS, isOpen, type Plan } from "./model.ts";
import { noteTaskLines } from "./build.ts";
import { ensureMethodLine, inboxEmbed, labelRegions } from "./edit-plan.ts";
import { NameIndex } from "./refs.ts";
import { planProblem } from "./records.ts";
import type { Problem } from "../types.ts";

export type NewWeek = {
  /** Text of the new weekly note. */
  text: string;
  /** Edit of the active note: the copied lines marked carried. */
  carry: Extract<EditResult, { ok: true }>;
  /** Open task lines copied (subtasks included). */
  carried: number;
  /** Titles of projects given an empty heading. */
  emptyLabels: string[];
  /** Titles of projects whose inbox is embedded under their label. */
  embeds: string[];
};

const CREATED_RE = /\[created::/i;
const BLOCK_ID_AT_END = /(\s\^[A-Za-z0-9-]+)\s*$/;

function stampCreated(raw: string, date: string): string {
  if (CREATED_RE.test(raw)) return raw;
  const field = `[created:: ${date}]`;
  const m = BLOCK_ID_AT_END.exec(raw);
  if (m) return `${raw.slice(0, m.index)} ${field}${raw.slice(m.index)}`;
  return `${raw.replace(/[ \t]+$/, "")} ${field}`;
}

export function newWeekNote(input: {
  plan: Plan;
  activePath: string;
  activeText: string;
  /** Text of the weekly template, or null when there is none. */
  template: string | null;
}): { ok: true; week: NewWeek } | { ok: false; problem: Problem } {
  const { plan, activePath, activeText } = input;
  const heading = plan.root?.tasksHeading ?? "Active Projects";
  const lines = scanNote(activeText);
  const section = findSection(lines, heading);
  if (section === null) return { ok: false, problem: planProblem("error", "no-task-section", activePath, undefined, `the active note has no \`${heading}\` section`) };

  const handles = new Map(noteTaskLines(activePath, activeText, "week", heading).map((t) => [t.line, t.handle]));
  const taskByHandle = new Map(plan.tasks.filter((t) => t.path === activePath && t.place === "week").map((t) => [t.handle, t]));
  const fallbackAge = plan.weeks.notes.find((n) => n.path === activePath)?.period?.monday ?? plan.today;
  const ageOf = (i: number): string => taskByHandle.get(handles.get(i) ?? "")?.ageFrom ?? fallbackAge;
  const openAt = (l: ScannedLine): boolean => l.kind === "checkbox" && l.box.text !== "" && isOpen(BOX_STATUS[l.box.box] ?? "todo");

  const out: string[] = [];
  const carryIdx: number[] = [];
  const projectsWithTasks = new Set<string>();
  let headings: HeadingLine[] = [];
  let bold: LabelLine | null = null;
  const blankBefore = (): void => {
    if (out.length > 0 && out[out.length - 1] !== "") out.push("");
  };

  const walked = walkSection(lines, section);
  const openLine = new Set(walked.filter((w) => openAt(w.line)).map((w) => w.line.i));
  for (const w of walked) {
    if (!openLine.has(w.line.i)) continue;
    if (w.parent !== null && openLine.has(w.parent)) continue; // copied with its parent
    // Labels: headings outermost first, then the bold label.
    const hs = w.labels.filter((l): l is HeadingLine => l.kind === "heading").reverse();
    const b = (w.labels.find((l) => l.kind === "label") as LabelLine | undefined) ?? null;
    let same = 0;
    while (same < hs.length && same < headings.length && hs[same]!.i === headings[same]!.i) same++;
    if (same < hs.length || same < headings.length) {
      headings = hs.slice(0, same);
      for (const h of hs.slice(same)) {
        blankBefore();
        out.push(h.raw);
        headings.push(h);
      }
      bold = null;
    }
    if (b !== null && bold?.i !== b.i) {
      if (out.length > 0 && !out[out.length - 1]!.startsWith("#")) blankBefore();
      out.push(b.raw);
      bold = b;
    }
    // The block, without closed nested tasks (and what is nested under them).
    const end = blockEnd(lines, w.line.i, section.end);
    const block: string[] = [];
    let skip: number | null = null;
    for (let k = w.line.i; k < end; k++) {
      const l = lines[k]!;
      if (skip !== null && l.indent > skip) continue;
      skip = null;
      if (k > w.line.i && l.kind === "checkbox" && !openAt(l)) {
        skip = l.indent;
        continue;
      }
      if (openAt(l)) {
        carryIdx.push(k);
        block.push(stampCreated(l.raw, ageOf(k)));
      } else block.push(l.raw);
    }
    out.push(...dedentBlock(block));
    const t = taskByHandle.get(handles.get(w.line.i) ?? "");
    if (t?.projectPath) projectsWithTasks.add(t.projectPath);
  }

  const emptyLabels: string[] = [];
  const level = Math.min(6, section.level + 1);
  for (const p of plan.projects) {
    if ((p.status === "focus" || p.status === "active") && !projectsWithTasks.has(p.path)) {
      blankBefore();
      out.push(`${"#".repeat(level)} ${p.title}`);
      emptyLabels.push(p.title);
    }
  }

  // Under every label that names a project, a folded callout that embeds its inbox.
  const index = new NameIndex(plan.projects);
  const scanned = scanNote(out.join("\n"));
  const regions = labelRegions(scanned, 0, scanned.length);
  // One embed per project, under the first label that names it.
  const seen = new Set<string>();
  const chosen: { region: (typeof regions)[number]; title: string; inbox: string }[] = [];
  for (const r of regions) {
    const res = index.resolveName(r.text);
    if (!res.ok || seen.has(res.item.path)) continue;
    seen.add(res.item.path);
    chosen.push({ region: r, title: res.item.title, inbox: res.item.inbox });
  }
  for (const c of [...chosen].reverse()) {
    let at = c.region.end;
    while (at > c.region.i + 1 && scanned[at - 1]!.kind === "blank") at--;
    out.splice(at, 0, ...inboxEmbed(c.inbox));
  }
  const embeds = chosen.map((c) => c.title);

  const body = ["", ...out, ""];
  let text: string;
  if (input.template === null) text = [`${"#".repeat(section.level)} ${heading}`, ...body].join("\n");
  else {
    const t = scanNote(input.template);
    const ts = findSection(t, heading);
    const raws = splitLines(input.template).map((l) => l.raw);
    if (ts === null) text = [...raws, "", `${"#".repeat(section.level)} ${heading}`, ...body].join("\n");
    else text = [...raws.slice(0, ts.start), ...body, ...raws.slice(ts.end)].join("\n");
  }
  if (!text.endsWith("\n")) text += "\n";
  text = ensureMethodLine(text, "week").text;

  const items = carryIdx.map((i) => ({ line: i, expect: lines[i]!.raw }));
  const carry = carryLines(activeText, items, activePath);
  if (!carry.ok) return { ok: false, problem: carry.problem };
  return { ok: true, week: { text, carry, carried: items.length, emptyLabels, embeds } };
}
