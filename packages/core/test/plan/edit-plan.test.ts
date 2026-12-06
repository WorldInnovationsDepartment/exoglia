// The edits of the cascade and the hourly refresh: the sweep (2.16), periods, method lines, Home
// links, delegated callouts and ticket sync (2.17), with the byte-preservation property over them.
import { describe, expect, test } from "bun:test";
import {
  buildPlan,
  type Edit,
  ensureMethodLine,
  homeLines,
  type NoteText,
  parsePeriod,
  reduceTracker,
  rewriteDelegated,
  rewriteHome,
  scaffoldPeriod,
  setField,
  spliceLines,
  splitLines,
  sweepTags,
  syncTaskLine,
  type Ticket,
} from "../../src/index.ts";
import { inbox, project, root, week, year } from "./helpers.ts";

function preserved(oldText: string, e: Edit): void {
  const a = splitLines(oldText).filter((l) => !e.removed.includes(l.i)).map((l) => l.raw + l.eol);
  const b = splitLines(e.text).filter((l) => !e.inserted.includes(l.i)).map((l) => l.raw + l.eol);
  expect(b).toEqual(a);
}

const NOTES = [root(), project("Exoglia", { circle: "Business", status: "active" }), project("Studies", { circle: "Job", status: "focus" })];

function sweep(weeks: NoteText[], inboxes: NoteText[], today = "2026-12-01") {
  const plan = buildPlan({ notes: NOTES, weeks, inboxes, today });
  const texts = new Map([...weeks, ...inboxes].map((n) => [n.path, n.text]));
  return { plan, r: sweepTags(plan, texts, today) };
}

describe("the sweep (2.16)", () => {
  test("idea sent to the inbox: the line leaves the week and ends the project's inbox, stamped", () => {
    const w = week("2026-W49", "### Exoglia\n- [ ] ship it\n- [ ] idea: map zoom shortcuts #i\n");
    const ib = inbox("Projects/Exoglia/INBOX.md", "- [ ] older\n");
    const { r } = sweep([w], [ib]);
    expect(r.texts.get(w.path)).not.toContain("map zoom");
    expect(r.texts.get(ib.path)!.trimEnd().split("\n").pop()).toBe("- [ ] idea: map zoom shortcuts [created:: 2026-11-30]");
    expect(r.applied.map((a) => [a.tag, a.to])).toEqual([["inbox", "Projects/Exoglia/INBOX.md"]]);
  });

  test("picked for the week: the line leaves the inbox and stands under the Studies label, tag removed", () => {
    const w = week("2026-W49", "### Studies\n- [ ] existing\n\n### Exoglia\n- [ ] other\n");
    const ib = inbox("Projects/Studies/INBOX.md", "- [ ] write the introduction #w [created:: 2026-10-02]\n- [ ] stays\n");
    const { r } = sweep([w], [ib]);
    expect(r.texts.get(ib.path)).toBe("Method: [[Inboxes and tags]]\n\n- [ ] stays\n");
    expect(r.texts.get(w.path)).toContain("### Studies\n- [ ] existing\n- [ ] write the introduction [created:: 2026-10-02]\n");
  });

  test("put on today: the week line gains scheduled and stays where it is", () => {
    const w = week("2026-W49", "### Studies\n- [ ] pilot kickoff doc #d\n- [ ] next\n");
    const { r } = sweep([w], []);
    expect(r.texts.get(w.path)).toContain("### Studies\n- [ ] pilot kickoff doc [scheduled:: 2026-12-01]\n- [ ] next\n");
  });

  test("#d in an inbox: into the week and on today", () => {
    const w = week("2026-W49", "### Studies\n- [ ] existing\n");
    const ib = inbox("Projects/Studies/INBOX.md", "- [ ] call the office #d\n");
    const { r } = sweep([w], [ib]);
    expect(r.texts.get(w.path)).toContain("- [ ] call the office [created:: 2026-12-01] [scheduled:: 2026-12-01]");
  });

  test("subtasks travel with their parent", () => {
    const w = week("2026-W49", "### Studies\n- [ ] existing\n");
    const ib = inbox("Projects/Studies/INBOX.md", "- [ ] slides #w\n\t- [ ] outline\n\t- [ ] figures\n");
    const { r } = sweep([w], [ib]);
    expect(r.texts.get(w.path)).toContain("- [ ] existing\n- [ ] slides [created:: 2026-12-01]\n\t- [ ] outline\n\t- [ ] figures\n");
  });

  test("no week to pull into: the inbox line keeps its tag and the output says why", () => {
    const w = week("2026-W48", "### Studies\n- [ ] x\n");
    const ib = inbox("Projects/Studies/INBOX.md", "- [ ] write the introduction #w\n");
    const { r } = sweep([w], [ib], "2026-11-30");
    expect(r.texts.size).toBe(0);
    expect(r.refused[0]!.reason).toContain("2026-W49 has no note");
  });

  test("task without a project goes to Plan/INBOX.md, created when missing", () => {
    const w = week("2026-W49", "### Inbox\n- [ ] buy a gift #i\n");
    const { r } = sweep([w], []);
    expect(r.texts.get("Plan/INBOX.md")).toBe("---\ntitle: \"Inbox\"\ncreated: 2026-12-01\nupdated: 2026-12-01\ntype: plan\ntags: [plan, inbox]\nai_page: true\n---\nMethod: [[Inboxes and tags]]\n\n# Inbox\n\n- [ ] buy a gift [created:: 2026-11-30]\n");
  });

  test("a sweep with nothing to do writes nothing", () => {
    const w = week("2026-W49", "### Studies\n- [ ] plain\n");
    expect(sweep([w], []).r.texts.size).toBe(0);
  });

  test("a tag on a subtask is refused", () => {
    const w = week("2026-W49", "### Studies\n- [ ] parent\n\t- [ ] child #i\n");
    const { r } = sweep([w], []);
    expect(r.texts.size).toBe(0);
    expect(r.refused[0]!.reason).toContain("subtask");
  });
});

describe("periods (2.17)", () => {
  test("month scaffolded: quarter and month appended, each with its method line, nothing else changes", () => {
    const text = year(2027, "## GPS\n**Goal:** x\n").text;
    const r = scaffoldPeriod(text, parsePeriod("2027-01") as never);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe(`${text}\n## Q1 · Jan–Mar\nMethod: [[How to plan a quarter]]\n\n### January\nMethod: [[How to plan a month]]\n`);
    expect(r.created).toEqual(["Q1 · Jan–Mar", "January"]);
    preserved(text, r.edit);
  });

  test("month inserted in calendar order inside its quarter", () => {
    const text = year(2026, "## Q4 · Oct–Dec\nMethod: [[How to plan a quarter]]\n\n### October\n- [ ] a\n\n### December\n- [ ] c\n").text;
    const r = scaffoldPeriod(text, parsePeriod("2026-11") as never);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toContain("### October\n- [ ] a\n\n### November\nMethod: [[How to plan a month]]\n\n### December\n");
    preserved(text, r.edit);
  });

  test("section already there: nothing written, the section named", () => {
    const text = year(2026, "## Q4 · Oct–Dec\n### December\n").text;
    const r = scaffoldPeriod(text, parsePeriod("2026-12") as never);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem.message).toContain("December");
  });

  test("parsePeriod", () => {
    expect(parsePeriod("2027")).toEqual({ kind: "year", year: 2027 });
    expect(parsePeriod("2027-Q1")).toEqual({ kind: "quarter", year: 2027, quarter: 1 });
    expect(parsePeriod("2027-13")).toBeNull();
  });
});

describe("method lines and Home (2.17)", () => {
  test("method line added after front matter; unchanged when present", () => {
    const text = "---\nplan: project\n---\n# Studies\n";
    const e = ensureMethodLine(text, "project");
    expect(e.text).toBe("---\nplan: project\n---\nMethod: [[How to run a project]]\n# Studies\n");
    preserved(text, e);
    expect(ensureMethodLine(e.text, "project").text).toBe(e.text);
  });

  test("first day of a month: Home links to the year, quarter and month", () => {
    const plan = buildPlan({ notes: [root(), year(2027, "## Q1 · Jan–Mar\n### January\n")], weeks: [], today: "2027-01-01" });
    expect(homeLines(plan)).toEqual(["- Year: [[2027]]", "- Quarter: [[2027#Q1 · Jan–Mar]]", "- Month: [[2027#January]]"]);
    const home = "# Home\n<!-- exo:plan-links -->\n- Year: [[2026]]\n<!-- /exo:plan-links -->\nmore\n";
    const r = rewriteHome(home, homeLines(plan));
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe("# Home\n<!-- exo:plan-links -->\n- Year: [[2027]]\n- Quarter: [[2027#Q1 · Jan–Mar]]\n- Month: [[2027#January]]\n<!-- /exo:plan-links -->\nmore\n");
    preserved(home, r.edit);
  });

  test("month not planned yet: the line says so and names the command", () => {
    const plan = buildPlan({ notes: [root(), year(2027, "## Q1 · Jan–Mar\n")], weeks: [], today: "2027-01-01" });
    expect(homeLines(plan)[2]).toBe("- Month: 2027-01 has no plan yet: exo plan period new 2027-01");
  });
});

function ticketsFrom(lines: Record<string, unknown>[], today = "2026-11-30"): Ticket[] {
  const text = lines.map((l, k) => JSON.stringify({ id: `01JD${String(k + 1).padStart(22, "0")}`, recorded_at: "2026-11-30T13:00:00.000Z", src: "mac", source: "initech", watched: true, due: null, part: null, url: null, state_since: null, author: null, created_at: null, started_at: null, closed_at: null, updated_at: "2026-11-20T10:00:00.000Z", kind: "ticket", ...l })).join("\n") + "\n";
  return reduceTracker([{ path: "Plan/tracker/2026-11/mac.jsonl", text }], { today, now: "2026-11-30T14:00:00.000Z", stalledDays: 14, sources: ["initech"] }).tickets;
}

describe("delegated callouts (2.17)", () => {
  const T = (key: string, title: string, state: string, type: string) => ({ key, title, state, state_type: type, assignee: { id: "u1", name: "Olena Koval" }, watch: ["watched"] });

  test("two delegated tickets under Pipeline", () => {
    const tickets = ticketsFrom([T("TL-171", "Indexes", "In Progress", "started"), T("TL-172", "Docs", "To Do", "todo")]);
    const text = "## Active Projects\n\n### Pipeline\n- [ ] mine\n\n### Other\n- [ ] x\n";
    const r = rewriteDelegated(text, "Active Projects", [{ project: { title: "Pipeline", aliases: [] }, tickets, stamp: "initech · 14:00" }]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe(
      "## Active Projects\n\n### Pipeline\n- [ ] mine\n> [!exo-delegated]- Delegated (2) · initech · 14:00\n> - TL-171 · Indexes · Olena Koval · In Progress · 10d\n> - TL-172 · Docs · Olena Koval · To Do · 10d\n\n### Other\n- [ ] x\n",
    );
    preserved(text, r.edit);
  });

  test("ticket done: the next rewrite lists one; an empty block is removed", () => {
    const text = "## Active Projects\n\n### Pipeline\n- [ ] mine\n> [!exo-delegated]- Delegated (2) · initech · 13:00\n> - TL-171 · a\n> - TL-172 · b\n\n## Review\n";
    const one = ticketsFrom([T("TL-172", "Docs", "To Do", "todo")]);
    const r = rewriteDelegated(text, "Active Projects", [{ project: { title: "Pipeline", aliases: [] }, tickets: one, stamp: "initech · 14:00" }]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toContain("> [!exo-delegated]- Delegated (1) · initech · 14:00\n> - TL-172 · Docs");
    const none = rewriteDelegated(text, "Active Projects", []);
    if (!none.ok) throw new Error(none.problem.message);
    expect(none.edit.text).toBe("## Active Projects\n\n### Pipeline\n- [ ] mine\n\n## Review\n");
  });

  test("under a label with its folded inbox: a callout of its own, the same after every rewrite", () => {
    const tickets = ticketsFrom([T("TL-171", "Indexes", "In Progress", "started")]);
    const blocks = [{ project: { title: "Pipeline", aliases: [] }, tickets, stamp: "initech · 14:00" }];
    const want =
      "## Active Projects\n\n### Pipeline\n- [ ] mine\n> [!note]- Inbox\n> ![[Projects/Pipeline/INBOX]]\n\n> [!exo-delegated]- Delegated (1) · initech · 14:00\n> - TL-171 · Indexes · Olena Koval · In Progress · 10d\n\n### Other\n- [ ] x\n";
    for (const text of [
      "## Active Projects\n\n### Pipeline\n- [ ] mine\n> [!note]- Inbox\n> ![[Projects/Pipeline/INBOX]]\n\n### Other\n- [ ] x\n",
      "## Active Projects\n\n### Pipeline\n- [ ] mine\n> [!note]- Inbox\n> ![[Projects/Pipeline/INBOX]]\n### Other\n- [ ] x\n",
      // Written before the fix: glued to the inbox.
      "## Active Projects\n\n### Pipeline\n- [ ] mine\n> [!note]- Inbox\n> ![[Projects/Pipeline/INBOX]]\n> [!exo-delegated]- Delegated (1) · initech · 13:00\n> - TL-171 · a\n\n### Other\n- [ ] x\n",
    ]) {
      const r = rewriteDelegated(text, "Active Projects", blocks);
      if (!r.ok) throw new Error(r.problem.message);
      expect(r.edit.text).toBe(want);
      const again = rewriteDelegated(r.edit.text, "Active Projects", blocks);
      if (!again.ok) throw new Error(again.problem.message);
      expect(again.edit.text).toBe(want);
    }
  });

  test("tickets of no project: one block at the end of the task section", () => {
    const tickets = ticketsFrom([T("AI-634", "Router", "In Review", "started")]);
    const text = "## Active Projects\n\n### A\n- [ ] x\n\n## Review\n";
    const r = rewriteDelegated(text, "Active Projects", [{ project: null, tickets, stamp: "initech · 14:00" }]);
    if (!r.ok) throw new Error(r.problem.message);
    expect(r.edit.text).toBe("## Active Projects\n\n### A\n- [ ] x\n\n> [!exo-delegated]- Delegated (1) · initech · 14:00\n> - AI-634 · Router · Olena Koval · In Review · 10d\n\n## Review\n");
  });
});

describe("a line follows its ticket (2.17)", () => {
  test("ticket done", () => {
    expect(syncTaskLine("- [ ] retry queue [ticket:: ORN-142]", { status: "done" }, "2026-12-02")).toBe("- [x] retry queue [ticket:: ORN-142] [completion:: 2026-12-02]");
  });
  test("reopened in Linear: the line becomes [/] and loses its completion", () => {
    expect(syncTaskLine("- [x] retry queue [ticket:: ORN-142] [completion:: 2026-12-02]", { status: "started" }, "2026-12-03")).toBe("- [/] retry queue [ticket:: ORN-142]");
  });
  test("cancelled: dropped with the date", () => {
    expect(syncTaskLine("- [x] q [ticket:: ORN-1] [completion:: 2026-12-02]", { status: "dropped" }, "2026-12-03")).toBe("- [-] q [ticket:: ORN-1] [cancelled:: 2026-12-03]");
  });
  test("ticket handed to a colleague: the line gains the owner; handed back, it loses it", () => {
    const a = syncTaskLine("- [ ] retry queue [ticket:: ORN-142]", { owner: "Andrew Nash" }, "2026-12-02");
    expect(a).toBe("- [ ] retry queue [ticket:: ORN-142] [owner:: Andrew Nash]");
    expect(syncTaskLine(a, { owner: null }, "2026-12-02")).toBe("- [ ] retry queue [ticket:: ORN-142]");
  });
  test("nothing differs: the line is unchanged", () => {
    const l = "- [/] x [ticket:: A-1] [owner:: Tom]";
    expect(syncTaskLine(l, { status: "started", owner: "Tom" }, "2026-12-02")).toBe(l);
  });
  test("setField replaces a field", () => {
    expect(setField("- [ ] a [scheduled:: 2026-11-01] ^b1", "scheduled", "2026-12-01")).toBe("- [ ] a [scheduled:: 2026-12-01] ^b1");
  });
});

describe("property: the new edits keep every byte outside the touched lines", () => {
  function rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }
  const PIECES = ["### Pipeline", "**Project**", "- [ ] task #d", "- [ ] t [ticket:: A-1]", "\t- [ ] sub", "> [!exo-delegated]- Delegated (1) · initech · 13:00", "> - A-9 · x", "", "text  ", "## Q1 · Jan–Mar", "### March"];
  test("random notes and random edits", () => {
    const rand = rng(7);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
    const tickets = ticketsFrom([{ key: "TL-1", title: "x", state: "In Progress", state_type: "started", assignee: { id: "u", name: "R" }, watch: ["watched"] }]);
    for (let run = 0; run < 300; run++) {
      const eol = rand() < 0.3 ? "\r\n" : "\n";
      const body = Array.from({ length: 3 + Math.floor(rand() * 12) }, () => pick(PIECES));
      const text = ["---", "plan: year", "year: 2027", "---", "## Active Projects", ...body, "## Review"].join(eol) + (rand() < 0.8 ? eol : "");
      const op = Math.floor(rand() * 4);
      let e: Edit | null = null;
      if (op === 0) {
        const r = rewriteDelegated(text, "Active Projects", rand() < 0.5 ? [] : [{ project: { title: "Pipeline", aliases: [] }, tickets, stamp: "initech · 14:00" }]);
        if (r.ok) e = r.edit;
      } else if (op === 1) {
        const r = scaffoldPeriod(text, pick([parsePeriod("2027-02"), parsePeriod("2027-Q3"), parsePeriod("2027-11")]) as never);
        if (r.ok) e = r.edit;
      } else if (op === 2) e = ensureMethodLine(text, "year");
      else {
        const lines = splitLines(text);
        const boxes = lines.filter((l) => /^\s*- \[.\] \S/.test(l.raw));
        if (boxes.length > 0) {
          const l = pick(boxes);
          e = spliceLines(text, l.i, 1, [syncTaskLine(l.raw, { status: pick(["done", "started", "dropped", "todo"] as const), owner: pick([null, "Tom"]) }, "2026-12-02")]);
        }
      }
      if (e !== null) preserved(text, e);
    }
  });
});
