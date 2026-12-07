// The tracker log (4.1) and the state types, open-until-done rule, time in a state and attention
// signals (4.2).
import { describe, expect, test } from "bun:test";
import {
  jiraStateType,
  linearStateType,
  needsSnapshot,
  notionHolder,
  notionStateType,
  parseTrackerLog,
  reduceTracker,
  serializeTrackerRecord,
  type TicketSnapshot,
  validateTrackerRecord,
} from "../../src/index.ts";

let n = 0;
const id = (): string => `01JD${String(++n).padStart(22, "0")}`;
const base = (at: string, f: Record<string, unknown>) => ({
  id: id(),
  kind: "ticket",
  recorded_at: at,
  src: "mac",
  source: "orion",
  url: null,
  title: "Update MCP docs",
  state: "In Progress",
  state_type: "started",
  state_since: null,
  assignee: { id: "u_1", name: "Tom" },
  author: { id: "u_0", name: "Alex" },
  watched: true,
  due: null,
  part: null,
  created_at: "2026-03-01T10:00:00.000Z",
  started_at: null,
  closed_at: null,
  updated_at: at,
  key: "AI-666",
  watch: ["watched"],
  ...f,
});
const file = (records: object[]) => [{ path: "Plan/tracker/2026-11/mac.jsonl", text: records.map((r) => JSON.stringify(r)).join("\n") + "\n" }];
const reduce = (records: object[], today = "2026-11-30") => reduceTracker(file(records), { today, now: `${today}T12:00:00.000Z`, stalledDays: 14, sources: ["orion"] });

describe("records and validation (4.1)", () => {
  test("ticket, write, sync and pull records validate and serialise in their field order", () => {
    const t = base("2026-12-01T09:00:02.114Z", {});
    const w = { id: id(), kind: "write", recorded_at: "2026-12-01T09:00:03.020Z", src: "mac", source: "orion", key: "ORN-142", action: "status", from: "In Progress", to: "Done", line: "Projects/Exoglia/INBOX.md", ok: true };
    const s = { id: id(), kind: "sync", recorded_at: "2026-12-01T09:00:03.100Z", src: "mac", source: "orion", key: "ORN-142", line_status: "done", ticket_type: "done" };
    const p = { id: id(), kind: "pull", recorded_at: "2026-12-01T09:00:02.114Z", src: "mac", source: "orion", seen: 97, recorded: 3 };
    for (const r of [t, w, s, p]) {
      const v = validateTrackerRecord(r);
      expect(v.ok).toBe(true);
      if (v.ok) expect(JSON.parse(serializeTrackerRecord(v.value))).toEqual(r);
    }
    expect(serializeTrackerRecord(w as never).startsWith('{"id":')).toBe(true);
  });

  test("ticket with a long description: the record is refused, nothing of it is stored", () => {
    const v = validateTrackerRecord(base("2026-12-01T09:00:00.000Z", { description: "a long text", comments: [] }));
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.problems.map((p) => p.code)).toContain("forbidden-field");
  });

  test("an e-mail address as a name is refused", () => {
    expect(validateTrackerRecord(base("2026-12-01T09:00:00.000Z", { assignee: { id: "u", name: "tom@example.com" } })).ok).toBe(false);
  });

  test("bad lines are skipped and named; a missing final newline is reported", () => {
    const r = parseTrackerLog(`${JSON.stringify(base("2026-12-01T09:00:00.000Z", {}))}\n{"kind":"nope"}\n<<<<<<< HEAD`, "Plan/tracker/2026-12/mac.jsonl");
    expect(r.records.length).toBe(1);
    expect(r.problems.map((p) => p.code)).toEqual(["missing-final-newline", "unknown-kind", "conflict-marker"]);
  });

  test("latest snapshot wins by recorded_at, then by id", () => {
    const d = reduce([base("2026-11-20T09:00:00.000Z", { state: "Todo", state_type: "todo" }), base("2026-11-25T13:39:24.117Z", { state: "Ready for QA [PROD]" })]);
    expect(d.tickets.map((t) => [t.key, t.state])).toEqual([["AI-666", "Ready for QA [PROD]"]]);
  });

  test("nothing changed: no snapshot is needed; a state change needs one", () => {
    const d = reduce([base("2026-11-20T09:00:00.000Z", {})]);
    const prev = d.tickets[0]!;
    const same = base("2026-11-30T09:00:00.000Z", {}) as unknown as TicketSnapshot;
    expect(needsSnapshot(prev, same)).toBe(false);
    expect(needsSnapshot(prev, { ...same, state: "Ready for QA [PROD]" })).toBe(true);
    expect(needsSnapshot(undefined, same)).toBe(true);
    expect(needsSnapshot(prev, { ...same, updated_at: "2026-11-30T10:00:00.000Z" })).toBe(false);
  });

  test("write recorded: the write and the snapshot after it", () => {
    const d = reduce([
      base("2026-11-20T09:00:00.000Z", { key: "AI-412", assignee: { id: "me", name: "Alex" }, watch: ["assigned"] }),
      { id: id(), kind: "write", recorded_at: "2026-11-30T09:00:00.000Z", src: "mac", source: "orion", key: "AI-412", action: "status", from: "In Progress", to: "Done", ok: true },
      base("2026-11-30T09:00:01.000Z", { key: "AI-412", state: "Done", state_type: "done", assignee: { id: "me", name: "Alex" }, watch: ["assigned"] }),
    ]);
    expect(d.writes.map((w) => [w.key, w.from, w.to, w.ok])).toEqual([["AI-412", "In Progress", "Done", true]]);
    expect(d.tickets[0]!.open).toBe(false);
  });

  test("deleted ticket: recorded as unreachable, it leaves the watch", () => {
    const d = reduce([base("2026-11-20T09:00:00.000Z", {}), base("2026-11-30T09:00:00.000Z", { watch: [], left: "unreachable" })]);
    expect([d.tickets[0]!.left, d.tickets[0]!.watch]).toEqual(["unreachable", []]);
  });
});

describe("state types and signals (4.2)", () => {
  test("Ready for QA in Linear is started; its name is kept", () => {
    expect(linearStateType("started", "Ready for QA [PROD]")).toBe("started");
    expect(linearStateType("canceled", "Canceled")).toBe("cancelled");
    expect(linearStateType("completed", "Duplicate")).toBe("cancelled");
    expect(linearStateType("triage")).toBe("backlog");
  });

  test("Jira status in progress is started", () => {
    expect(jiraStateType("indeterminate", "In Review")).toBe("started");
    expect(jiraStateType("done", "Done")).toBe("done");
    expect(jiraStateType("new", "To Do")).toBe("todo");
    expect(jiraStateType("done", "Done", "Duplicate")).toBe("cancelled");
  });

  test("waiting for QA for eight months: still open", () => {
    const d = reduce([base("2026-03-01T09:00:00.000Z", { state: "Ready for QA [PROD]", state_since: "2026-03-30T09:00:00.000Z" })]);
    expect(d.tickets[0]!.open).toBe(true);
  });

  test("done: closed", () => {
    expect(reduce([base("2026-11-29T09:00:00.000Z", { state: "Done", state_type: "done" })]).tickets[0]!.open).toBe(false);
  });

  test("due this week: due soon", () => {
    const t = reduce([base("2026-11-29T09:00:00.000Z", { due: "2026-12-04", state_since: "2026-11-29T09:00:00.000Z" })]).tickets[0]!;
    expect([t.signals, t.dueInDays]).toEqual([["due-soon"], 4]);
  });

  test("three months late: overdue by 94 days", () => {
    const t = reduce([base("2026-11-29T09:00:00.000Z", { due: "2026-08-28", state_since: "2026-11-29T09:00:00.000Z" })]).tickets[0]!;
    expect([t.signals, t.overdueDays]).toEqual([["overdue"], 94]);
  });

  test("parked ticket: a backlog ticket unchanged for a year is not stalled", () => {
    const t = reduce([base("2025-11-01T09:00:00.000Z", { state: "Backlog", state_type: "backlog", updated_at: "2025-11-01T09:00:00.000Z" })]).tickets[0]!;
    expect(t.signals).toEqual([]);
  });

  test("first pull: time in the state runs from the tracker's last update, 7 days, not stalled", () => {
    const t = reduce([base("2026-11-30T09:00:00.000Z", { state: "Code Review", updated_at: "2026-11-23T10:00:00.000Z" })]).tickets[0]!;
    expect([t.daysInState, t.signals]).toEqual([7, []]);
  });

  test("time in a state runs from the first snapshot that shows it", () => {
    const t = reduce([
      base("2026-11-01T09:00:00.000Z", { state: "Todo", state_type: "todo" }),
      base("2026-11-10T09:00:00.000Z", { state: "In Review" }),
      base("2026-11-20T09:00:00.000Z", { state: "In Review", title: "renamed" }),
    ]).tickets[0]!;
    expect([t.daysInState, t.signals]).toEqual([20, ["stalled"]]);
  });

  test("the age of each source: stale after 24 hours", () => {
    const d = reduceTracker(file([{ id: id(), kind: "pull", recorded_at: "2026-11-28T07:00:00.000Z", src: "mac", source: "orion", seen: 1, recorded: 0 }]), {
      today: "2026-11-30",
      now: "2026-11-30T12:00:00.000Z",
      stalledDays: 14,
      sources: ["orion", "initech"],
    });
    expect(d.sources.map((s) => [s.source, s.hours, s.stale])).toEqual([
      ["initech", null, true],
      ["orion", 53, true],
    ]);
  });
});

describe("family to-dos of Notion: status types and the holder (add-notion-family-todos 2.3)", () => {
  const ME = { id: "n_me", name: "Alex Morgan" };
  const SAM = { id: "n_sam", name: "Sam Rivera" };
  const IVY = { id: "n_ivy", name: "Ivy Chen" };

  test("not started: the group To-do is todo", () => {
    expect(notionStateType("To-do")).toBe("todo");
    expect(notionStateType("to do")).toBe("todo");
  });

  test("done: the group Complete is done, In progress is started", () => {
    expect(notionStateType("Complete")).toBe("done");
    expect(notionStateType("In progress")).toBe("started");
  });

  test("a group with another name is not a status type", () => {
    expect(notionStateType("Archived")).toBeNull();
  });

  test("assigned to both: Alex holds it", () => {
    expect(notionHolder([SAM, ME], ME.id)).toEqual(ME);
  });

  test("assigned to others alone: the first in alphabetical order holds it", () => {
    expect(notionHolder([SAM], ME.id)).toEqual(SAM);
    expect(notionHolder([SAM, IVY], ME.id)).toEqual(IVY);
    expect(notionHolder([SAM, IVY], null)).toEqual(IVY);
  });

  test("nobody's: no holder", () => {
    expect(notionHolder([], ME.id)).toBeNull();
  });
});
