// exo plan refresh (5.1) with its steps: status writes and the line sync (4.10), own tickets as
// lines (4.9), the delegated blocks (4.12) and the Home links (5.2), against fake trackers.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanupTemps } from "./helpers/repo.ts";
import { makePlanVault } from "./helpers/plan-vault.ts";
import { type Fake, LINEAR_STATES, startFakeTrackers } from "./helpers/fake-tracker.ts";

afterAll(cleanupTemps);

type J = Record<string, unknown>;
const WEEK = "Journal/Weeks/2026-W48.md";
const LOG = "Plan/tracker/2026-11/mac.jsonl";
const S = (name: string) => LINEAR_STATES.find((s) => s.name === name)!;
let fake: Fake;

beforeEach(() => {
  fake = startFakeTrackers();
  const me = fake.linear.me;
  const mira = fake.linear.users[1]!;
  const atlas = { slugId: "5c1e2f", name: "Atlas" };
  fake.linear.issues = [
    { key: "ATL-12", title: "Sync on pricing", state: S("In Progress"), assignee: me, project: atlas, subscribed: true },
    { key: "ATL-15", title: "Flaky end-to-end suite", state: S("In Review"), assignee: mira, project: atlas, subscribed: true, history: [{ createdAt: "2026-11-01T10:00:00.000Z", toState: "s_review" }] },
    { key: "ATL-20", title: "Pricing page copy", state: S("Todo"), assignee: mira, project: atlas, due: "2026-11-27", subscribed: true },
    { key: "ATL-30", title: "Retry queue", state: S("Todo"), assignee: me, project: atlas, subscribed: false },
    { key: "ATL-41", title: "Onboarding emails", state: S("In Progress"), assignee: mira, project: atlas, subscribed: true },
    { key: "ATL-42", title: "Invoice export", state: S("Todo"), assignee: me, project: null, subscribed: false },
  ];
  fake.jira.issues = [{ key: "GBX-7", title: "Seminar room booking", status: { name: "In Progress", category: "indeterminate" }, assignee: fake.jira.users[1]!, due: "2026-08-28", watching: true }];
});
afterEach(() => fake.stop());

const tick = (v: ReturnType<typeof makePlanVault>, from: string, to: string) => v.write(WEEK, v.read(WEEK).replace(from, to));
const SYNC_LINE = "- [ ] Sync on pricing https://linear.app/acme/issue/ATL-12/sync-on-pricing";
const tail = (v: ReturnType<typeof makePlanVault>, n = 12) => v.lines(LOG).slice(n);

describe("the hourly refresh (5.1)", () => {
  test("normal hour: a ticked own ticket moves, a tagged line moves, the delegated blocks are rewritten", async () => {
    const v = makePlanVault();
    tick(v, SYNC_LINE, "- [x] Sync on pricing https://linear.app/acme/issue/ATL-12/sync-on-pricing [completion:: 2026-11-23]");
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(fake.linear.issues.find((i) => i.key === "ATL-12")!.state.name).toBe("Done");
    expect(r.stdout).toContain("writes: ATL-12: In Progress → Done");
    expect(r.stdout).toContain("sweep: #w get the act signed by the department → Journal/Weeks/2026-W48.md");
    const w = v.read(WEEK);
    expect(w).toContain("> [!exo-delegated]- Delegated (3) · acme · 12:00\n> - ATL-15 · Flaky end-to-end suite · Mira Stone · In Review · 22d · stalled\n> - ATL-20");
    expect(w).toContain("> - ATL-41 · Onboarding emails · Mira Stone · In Progress");
    const writes = tail(v).filter((l) => l.kind === "write");
    expect(writes).toMatchObject([{ key: "ATL-12", action: "status", from: "In Progress", to: "Done", ok: true, line: WEEK }]);
    // Only the tracker log is committed.
    expect(v.git(["show", "--name-only", "--format=", "HEAD"]).trim()).toBe(LOG);
    expect(v.git(["status", "--porcelain"])).toContain(`M ${WEEK}`);
  });

  test("tracker down: the other steps still run and the output names the source", async () => {
    const v = makePlanVault();
    fake.jira.fail = "500";
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("error: pull: globex: HTTP 500");
    expect(r.stdout).toContain("sweep: #i idea: a glossary of terms → Projects/Thesis/INBOX.md");
    expect(r.stdout).toContain("own tickets: ATL-30: added to Projects/Atlas/INBOX.md");
  });

  test("nothing to do: the second run writes no note and appends no log line", async () => {
    const v = makePlanVault();
    await v.exo(["plan", "refresh"], { env: fake.env });
    const before = { status: v.git(["status", "--porcelain"]), diff: v.git(["diff"]), log: v.read(LOG), head: v.git(["rev-parse", "HEAD"]) };
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Nothing to do.");
    expect({ status: v.git(["status", "--porcelain"]), diff: v.git(["diff"]), log: v.read(LOG), head: v.git(["rev-parse", "HEAD"]) }).toEqual(before);
  });

  test("dry run: reads the trackers, writes nothing", async () => {
    const v = makePlanVault();
    tick(v, SYNC_LINE, SYNC_LINE.replace("[ ]", "[x]"));
    v.git(["commit", "-qam", "ticked"]);
    const r = await v.exo(["plan", "refresh", "--dry-run"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("writes: ATL-12: In Progress → Done");
    // The week's delegated blocks would change: the dry run says so, though it writes nothing.
    expect(r.stdout).toMatch(/^delegated: .+: \d+ delegated ticket\(s\)$/m);
    expect(fake.linear.calls.some((c) => c.op === "issueUpdate")).toBe(false);
    expect(v.git(["status", "--porcelain"])).toBe("");
  });
});

describe("own tickets become lines (4.9)", () => {
  test("a new own ticket goes to its project's inbox or Plan/INBOX.md, once; one already in the week gets none", async () => {
    const v = makePlanVault();
    await v.exo(["plan", "refresh"], { env: fake.env });
    expect(v.read("Projects/Atlas/INBOX.md")).toBe("---\ntitle: \"Inbox · Atlas\"\ncreated: 2026-11-23\nupdated: 2026-11-23\ntype: plan\ntags: [plan, inbox]\nai_page: true\n---\nMethod: [[Inboxes and tags]]\n\n# Inbox · Atlas\n\n- [ ] Retry queue [ticket:: ATL-30] [created:: 2026-11-23]\n");
    expect(v.read("Plan/INBOX.md")).toContain("- [ ] Invoice export [ticket:: ATL-42] [created:: 2026-11-23]");
    expect(v.read("Plan/INBOX.md") + v.read("Projects/Atlas/INBOX.md")).not.toContain("ATL-12");
    // Alex deletes the line: it does not come back.
    v.write("Plan/INBOX.md", v.read("Plan/INBOX.md").replace(/- \[ \] Invoice export.*\n/, ""));
    await v.exo(["plan", "refresh"], { env: fake.env });
    expect(v.read("Plan/INBOX.md")).not.toContain("ATL-42");
  });
});

describe("status sync (4.10)", () => {
  test("reopened in Linear: the done line becomes in progress and loses its completion", async () => {
    const v = makePlanVault();
    tick(v, SYNC_LINE, `${SYNC_LINE.replace("[ ]", "[x]")} [completion:: 2026-11-23]`);
    await v.exo(["plan", "refresh"], { env: fake.env });
    fake.linear.issues.find((i) => i.key === "ATL-12")!.state = S("In Progress");
    const r = await v.exo(["plan", "refresh"], { env: { ...fake.env, EXO_NOW: "2026-11-23T11:00:00.000Z" } });
    expect(r.stdout).toContain("lines: ATL-12: line → started");
    expect(v.read(WEEK)).toContain(`${SYNC_LINE.replace("[ ]", "[/]")}\n`);
  });

  test("both changed: the tracker wins, nothing is sent, the conflict is recorded", async () => {
    const v = makePlanVault();
    tick(v, SYNC_LINE, SYNC_LINE.replace("[ ]", "[x]"));
    fake.linear.issues.find((i) => i.key === "ATL-12")!.state = S("Canceled");
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.stdout).toContain("ATL-12: line → dropped (both changed; the tracker won)");
    expect(fake.linear.calls.some((c) => c.op === "issueUpdate")).toBe(false);
    expect(v.read(WEEK)).toContain("- [-] Sync on pricing");
    expect(tail(v).find((l) => l.kind === "sync" && l.key === "ATL-12")).toMatchObject({ line_status: "dropped", ticket_type: "cancelled", conflict: true });
  });

  test("two done states: nothing is sent, the reason is recorded and the ticket named", async () => {
    const v = makePlanVault();
    fake.linear.states.push({ id: "s_rel", name: "Released", type: "completed" });
    tick(v, SYNC_LINE, SYNC_LINE.replace("[ ]", "[x]"));
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.stdout).toContain("writes: ATL-12: not sent, the team has 2 completed states (Done, Released)");
    expect(tail(v).find((l) => l.kind === "write")).toMatchObject({ key: "ATL-12", ok: false });
    expect(fake.linear.issues.find((i) => i.key === "ATL-12")!.state.name).toBe("In Progress");
  });

  test("Jira transition with a required field: nothing is sent, named with the reason", async () => {
    const v = makePlanVault();
    fake.jira.issues.push({ key: "GBX-30", title: "Book the hall", status: { name: "In Progress", category: "indeterminate" }, assignee: fake.jira.me, watching: true });
    fake.jira.transitions[1]!.required = ["Resolution"];
    v.write(WEEK, v.read(WEEK).replace("**Atlas**\n", "**Atlas**\n- [x] Book the hall [ticket:: GBX-30]\n"));
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.stdout).toContain('writes: GBX-30: not sent, the transition "Done" of GBX-30 requires Resolution');
  });

  test("ticket handed to a colleague: the line gains the owner", async () => {
    const v = makePlanVault();
    fake.linear.issues.find((i) => i.key === "ATL-12")!.assignee = fake.linear.users[2]!;
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.stdout).toContain("lines: ATL-12: owner Andrew Nash");
    expect(v.read(WEEK)).toContain(`${SYNC_LINE} [owner:: Andrew Nash]\n`);
  });

  test("delegated line ticked: nothing is sent and the line is named", async () => {
    const v = makePlanVault();
    v.write(WEEK, v.read(WEEK).replace("**Atlas**\n", "**Atlas**\n- [x] Flaky suite [ticket:: ATL-15] [owner:: Mira Stone]\n"));
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.stdout).toContain("lines: ATL-15: the line is ticked but the ticket of Mira Stone is In Review; nothing sent");
    expect(fake.linear.calls.some((c) => c.op === "issueUpdate")).toBe(false);
  });

  test("weekly note pasted with old ticks: more than ten writes sends none and names the count", async () => {
    const v = makePlanVault();
    const keys = Array.from({ length: 11 }, (_, k) => `ATL-${50 + k}`);
    for (const key of keys) fake.linear.issues.push({ key, title: `t ${key}`, state: S("In Progress"), assignee: fake.linear.me, project: null, subscribed: false });
    v.write(WEEK, v.read(WEEK).replace("**Atlas**\n", `**Atlas**\n${keys.map((k) => `- [x] t ${k} [ticket:: ${k}]`).join("\n")}\n`));
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("11 ticked line(s) would change tickets, more than the ceiling of 10; nothing was sent");
    expect(fake.linear.calls.some((c) => c.op === "issueUpdate")).toBe(false);
    const go = await v.exo(["plan", "refresh", "--max-writes", "11"], { env: fake.env });
    expect(go.code).toBe(0);
    expect(fake.linear.calls.filter((c) => c.op === "issueUpdate").length).toBe(11);
  });
});

describe("the delegated blocks (4.12)", () => {
  test("a ticket that becomes done leaves its block; a ticket with a task line is shown only by its line", async () => {
    const v = makePlanVault();
    v.write(WEEK, v.read(WEEK).replace("**Atlas**\n", "**Atlas**\n- [ ] chase the suite [ticket:: ATL-15] [owner:: Mira Stone]\n"));
    fake.linear.issues.find((i) => i.key === "ATL-20")!.state = S("Done");
    await v.exo(["plan", "refresh"], { env: fake.env });
    const w = v.read(WEEK);
    expect(w).toContain("> [!exo-delegated]- Delegated (1) · acme · 12:00\n> - ATL-41 · Onboarding emails");
    expect(w).not.toContain("> - ATL-15");
    expect(w).not.toContain("> - ATL-20");
    expect(w).toContain("> [!exo-delegated]- Delegated (1) · globex · 12:00\n> - GBX-7 · Seminar room booking · Ivan Petrenko · In Progress");
  });
});

describe("Home links (5.2)", () => {
  const HOME = "# Home\n\n<!-- exo:plan-links -->\n- old\n<!-- /exo:plan-links -->\n\nMore text.\n";

  test("first day of a month: links to the year, quarter and month", async () => {
    const v = makePlanVault();
    v.write("Home.md", HOME);
    v.git(["add", "Home.md"]);
    v.git(["commit", "-qm", "home"]);
    await v.exo(["plan", "refresh"], { env: { ...fake.env, EXO_NOW: "2026-12-01T06:00:00.000Z" } });
    expect(v.read("Home.md")).toBe("# Home\n\n<!-- exo:plan-links -->\n- Year: [[2026]]\n- Quarter: [[2026#Q4 · Oct–Dec]]\n- Month: [[2026#December]]\n<!-- /exo:plan-links -->\n\nMore text.\n");
  });

  test("month not planned yet: the line says so and names the command", async () => {
    const v = makePlanVault();
    v.write("Home.md", HOME);
    await v.exo(["plan", "refresh"], { env: { ...fake.env, EXO_NOW: "2026-10-05T06:00:00.000Z" } });
    expect(v.read("Home.md")).toContain("- Month: 2026-10 has no plan yet: exo plan period new 2026-10");
  });
});
