// Builders for plan tests. Texts are invented.
import { buildPlan, type NoteText, type Plan } from "../../src/index.ts";

export const CIRCLES = ["Job", "Business", "Finances", "Physical health", "Personal life", "Key relationships", "Spiritual life"];

export function fm(props: Record<string, string>, body = ""): string {
  const lines = Object.entries(props).map(([k, v]) => `${k}: ${v}`);
  return `---\n${lines.join("\n")}\n---\n${body}`;
}

/** The vision, with its method line and optional someday and five-year goals. */
export function root(extra: Record<string, string> = {}, path = "Plan/Vision.md", body = "Method: [[How to set goals]]\n\n# Vision\n"): NoteText {
  return { path, text: fm({ plan: "root", circles: `[${CIRCLES.join(", ")}]`, values: "[Curiosity, Craft, Health]", ...extra }, body) };
}

/** A year note: `body` is everything after the method line. */
export function year(y: number, body: string, path = `Plan/Years/${y}.md`): NoteText {
  return { path, text: fm({ title: `"${y}"`, plan: "year", year: String(y) }, `Method: [[How to plan a year]]\n\n${body}`) };
}

/** A GPS with priorities P1..Pn, each in the circle given, with strategies. */
export const GPS_2026 = `## GPS
**Goal:** By Jul 2027 the thesis is defended

### P1 Finish the thesis [circle:: Job]
- [x] S1 First full draft [due:: 2026-09-30] [completion:: 2026-09-28]
- [ ] S2 Thesis to the department [due:: 2026-11-30]
### P2 Teach one seminar [circle:: Job]
- [ ] S1 Syllabus agreed [due:: 2027-02-01]
### P3 Dissertation [circle:: Job]

## Personal
### Move abroad [circle:: Key relationships] [due:: 2027-07-31]
- [ ] Country chosen [due:: 2027-03-31]
`;

export function project(title: string, props: Record<string, string>, body = "", folder = `Projects/${title}`): NoteText {
  return { path: `${folder}/${title}.md`, text: fm({ title: JSON.stringify(title), plan: "project", ...props }, `Method: [[How to run a project]]\n\n# ${title}\n${body}`) };
}

export function week(name: string, taskSection: string, extra: { before?: string; after?: string } = {}): NoteText {
  return {
    path: `Journal/Weeks/${name}.md`,
    text: `Method: [[How to plan a week]]\n\n${extra.before ?? ""}## Active Projects\n\n${taskSection}\n${extra.after ?? "## Sunday Review & Planning\n\n- [ ] Read the plan\n"}`,
  };
}

export function inbox(path: string, body: string): NoteText {
  return { path, text: `Method: [[Inboxes and tags]]\n\n${body}` };
}

export function plan(notes: NoteText[], weeks: NoteText[] = [], today = "2026-11-30", extra: { inboxes?: NoteText[]; trackerLog?: NoteText[]; now?: string } = {}): Plan {
  return buildPlan({ notes, weeks, today, ...extra });
}

export function codes(p: Plan, severity?: "error" | "warning"): string[] {
  return p.problems.filter((x) => severity === undefined || x.severity === severity).map((x) => x.code);
}
