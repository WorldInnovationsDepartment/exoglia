// The family to-dos of a Notion database (add-notion-family-todos 3.1 to 3.6): the HTTP retry, the
// token, the fake Notion, the client, the refresh's writes and `exo tracker create` and `update`,
// against the fake server and the sample plan vault's source `home`. Names and to-dos are made up.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { request, TrackerError } from "../src/tracker/http.ts";
import { dueDate, NOTION_VERSION, paragraphs } from "../src/tracker/notion.ts";
import { cleanupTemps } from "./helpers/repo.ts";
import { makePlanVault } from "./helpers/plan-vault.ts";
import { type Fake, LINEAR_STATES, NOTION_DB, NOTION_OTHER_DBS, type NotionTodo, startFakeTrackers } from "./helpers/fake-tracker.ts";

afterAll(cleanupTemps);

type J = Record<string, any>;
type V = ReturnType<typeof makePlanVault>;
const LOG = "Plan/tracker/2026-11/mac.jsonl";
const WEEK = "Journal/Weeks/2026-W48.md";
const TOKEN = "ntn_test_secret_0003";
let fake: Fake;

beforeEach(() => {
  fake = startFakeTrackers();
});
afterEach(() => fake.stop());

const DANA = () => fake.notion.users[0]!;
const SAM = () => fake.notion.users[1]!;
const appended = (v: V): J[] => v.lines(LOG).slice(12);
const home = (v: V): J[] => appended(v).filter((l) => l.source === "home");
const patches = () => fake.notion.calls.filter((c) => c.method === "PATCH");
const inWeek = (v: V, line: string) => v.write(WEEK, v.read(WEEK).replace("### Inbox\n", `### Inbox\n${line}\n`));
const todo = (n: number, f: Partial<NotionTodo> = {}): NotionTodo => ({ n, title: `To-do ${n}`, status: "Not started", assignees: [], edited: "2026-11-22T10:00:00.000Z", ...f });

describe("HTTP for Notion (3.1)", () => {
  const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

  test("Linear and Jira: a 429 fails at once, as before", async () => {
    let n = 0;
    const fetcher = async () => (n++, answer(429, {}, { "Retry-After": "0" }));
    await expect(request("acme", "http://x", {}, { fetcher })).rejects.toThrow("acme: rate limited (HTTP 429");
    expect(n).toBe(1);
  });

  test("with retries: sent again after the wait asked for, at most three more times", async () => {
    const waits: number[] = [];
    let n = 0;
    const fetcher = async () => (n++ < 2 ? answer(429, {}, { "Retry-After": "2" }) : answer(200, { ok: true }));
    const res = await request("home", "http://x", {}, { fetcher, retries: 3, sleep: async (ms) => void waits.push(ms) });
    expect(res.status).toBe(200);
    expect(waits).toEqual([2000, 2000]);
    n = 0;
    const always = async () => (n++, answer(429, {}, { "Retry-After": "1" }));
    await expect(request("home", "http://x", {}, { fetcher: always, retries: 3, sleep: async () => {} })).rejects.toThrow("home: rate limited");
    expect(n).toBe(4);
  });

  test("a wait longer than a minute is not slept: the request fails", async () => {
    let n = 0;
    const fetcher = async () => (n++, answer(429, {}, { "Retry-After": "120" }));
    await expect(request("home", "http://x", {}, { fetcher, retries: 3, sleep: async () => {} })).rejects.toThrow("retry after 120 s");
    expect(n).toBe(1);
  });

  test("Notion's error shape is the detail", async () => {
    const fetcher = async () => answer(400, { object: "error", status: 400, code: "validation_error", message: "Status is not a property that exists." });
    const e = await request("home", "http://x", {}, { fetcher }).catch((x) => x);
    expect(e).toBeInstanceOf(TrackerError);
    expect(e.message).toBe("home: HTTP 400: validation_error: Status is not a property that exists.");
  });

  test("slowed down once: the query is sent again after one second and the pull completes", async () => {
    const v = makePlanVault();
    fake.notion.limited = 1;
    fake.notion.retryAfter = "1";
    const r = await v.exo(["tracker", "pull", "--source", "home"], { env: fake.env });
    expect(r.code).toBe(0);
    const [first, second] = fake.notion.calls;
    expect(second!.path).toBe(first!.path);
    expect(second!.at - first!.at).toBeGreaterThanOrEqual(900);
    expect(home(v).filter((l) => l.kind === "pull")).toMatchObject([{ seen: 3 }]);
  });

  test("a persistent limit: home fails and is named, the other sources are read", async () => {
    const v = makePlanVault();
    fake.notion.limited = 99;
    fake.notion.retryAfter = "0";
    const r = await v.exo(["tracker", "pull"], { env: fake.env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("home: rate limited (HTTP 429");
    expect(fake.notion.calls.length).toBe(4);
    expect(appended(v).filter((l) => l.kind === "pull").map((l) => l.source)).toEqual(["acme", "globex"]);
  });

  test("requests are spaced", async () => {
    const v = makePlanVault();
    await v.exo(["tracker", "pull", "--source", "home"], { env: { ...fake.env, EXO_NOTION_SPACING_MS: "200" } });
    const at = fake.notion.calls.map((c) => c.at);
    expect(at.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(190);
  });
});

describe("the Notion token (3.2)", () => {
  test("token in the credentials file: home is read with it, on the pinned API version", async () => {
    const v = makePlanVault();
    const dir = v.root + "-outside";
    mkdirSync(dir);
    const file = join(dir, "credentials");
    writeFileSync(file, "HOME_NOTION_TOKEN=ntn_file_secret_0004\n");
    chmodSync(file, 0o600);
    const { HOME_NOTION_TOKEN: _, ...env } = fake.env;
    const r = await v.exo(["tracker", "pull", "--source", "home"], { env: { ...env, EXO_CREDENTIALS: file } });
    expect(r.code).toBe(0);
    expect(fake.notion.auth).toBe("Bearer ntn_file_secret_0004");
    expect(fake.notion.version).toBe(NOTION_VERSION);
    expect(r.stdout + r.stderr).not.toContain("ntn_file_secret_0004");
  });

  test("no token: the refresh skips home, names HOME_NOTION_TOKEN and reads the other sources", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "refresh"], { env: { ...fake.env, HOME_NOTION_TOKEN: "" } });
    expect(r.stdout).toContain("home: skipped, no credentials (set HOME_NOTION_TOKEN)");
    expect(fake.notion.calls).toEqual([]);
    expect(appended(v).filter((l) => l.kind === "pull").map((l) => l.source)).toContain("acme");
  });

  test("rejected token: the error names home and never the token", async () => {
    const v = makePlanVault();
    fake.notion.fail = "401";
    const r = await v.exo(["tracker", "pull"], { env: fake.env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("home: the tracker rejected the credential (HTTP 401)");
    expect(r.stdout + r.stderr + v.read(LOG)).not.toContain(TOKEN);
  });
});

describe("the fake Notion (3.3)", () => {
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${fake.url}/notion${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as J, retry: res.headers.get("retry-after") };
  };

  test("schema, filtered and paged queries, users with addresses, pages created and updated, and its failures", async () => {
    const db = await call("GET", `/databases/${NOTION_DB}`);
    expect(db.body.properties.Status.status.groups.map((g: J) => g.name)).toEqual(["To-do", "In progress", "Complete"]);
    expect(db.body.properties.ID).toMatchObject({ type: "unique_id", unique_id: { prefix: "FAM" } });
    expect((await call("GET", `/databases/${NOTION_OTHER_DBS[0]}`)).status).toBe(404);
    fake.notion.todos.push(todo(9, { status: "Done" }));
    fake.notion.pageSize = 2;
    const p1 = await call("POST", `/databases/${NOTION_DB}/query`, { filter: { property: "Status", status: { does_not_equal: "Done" } } });
    expect(p1.body.results.map((p: J) => p.properties.ID.unique_id.number)).toEqual([3, 5]);
    const p2 = await call("POST", `/databases/${NOTION_DB}/query`, { filter: { property: "Status", status: { does_not_equal: "Done" } }, start_cursor: p1.body.next_cursor });
    expect([p2.body.results.length, p2.body.has_more]).toEqual([1, false]);
    const byId = await call("POST", `/databases/${NOTION_DB}/query`, { filter: { or: [{ property: "ID", unique_id: { equals: 9 } }] } });
    expect(byId.body.results[0].properties.Status.status.name).toBe("Done");
    const users = await call("GET", "/users");
    expect(users.body.results[1].person.email).toContain("@");
    const created = await call("POST", "/pages", { parent: { database_id: NOTION_DB }, properties: { "Task name": { title: [{ text: { content: "Water the plants" } }] }, Assign: { people: [{ id: "n_sam" }] } } });
    expect(created.body.properties.ID.unique_id).toEqual({ prefix: "FAM", number: 100 });
    await call("PATCH", "/pages/page-100", { properties: { Status: { status: { id: "o_done" } } } });
    expect(fake.notion.todos.at(-1)).toMatchObject({ title: "Water the plants", status: "Done", assignees: [{ id: "n_sam" }] });
    fake.notion.props.assignees = "Owner";
    expect(Object.keys((await call("GET", `/databases/${NOTION_DB}`)).body.properties)).toContain("Owner");
    fake.notion.hasId = false;
    expect((await call("GET", `/databases/${NOTION_DB}`)).body.properties.ID).toBeUndefined();
    fake.notion.usersForbidden = true;
    expect((await call("GET", "/users")).body.code).toBe("restricted_resource");
    fake.notion.limited = 1;
    expect((await call("GET", "/users")).retry).toBe("1");
    fake.notion.fail = "401";
    expect((await call("GET", "/users")).status).toBe(401);
  });
});

describe("the Notion client (3.4)", () => {
  /** The vault before the first pull of home: its log has none of the fixture's family records. */
  const fresh = (): V => {
    const v = makePlanVault();
    v.git(["rm", "-q", "Plan/tracker/2026-11/phone.jsonl"]);
    v.git(["commit", "-q", "-m", "no home records yet"]);
    return v;
  };

  test("first pull: 27 open and 14 done give 27 snapshots and one pull record; shared to-dos are Dana's", async () => {
    const v = fresh();
    const t: NotionTodo[] = [];
    let n = 10;
    for (let i = 0; i < 6; i++) t.push(todo(n++, { assignees: [DANA()] }));
    for (let i = 0; i < 13; i++) t.push(todo(n++, { assignees: [SAM()], status: i % 2 ? "In progress" : "Not started" }));
    for (let i = 0; i < 5; i++) t.push(todo(n++, { assignees: [SAM(), DANA()] }));
    for (let i = 0; i < 3; i++) t.push(todo(n++));
    for (let i = 0; i < 14; i++) t.push(todo(n++, { assignees: [SAM()], status: "Done" }));
    fake.notion.todos = t;
    fake.notion.pageSize = 10;
    const r = await v.exo(["tracker", "pull", "--source", "home"], { env: fake.env });
    expect(r.code).toBe(0);
    const recs = home(v);
    expect(recs.filter((l) => l.kind === "ticket").length).toBe(27);
    expect(recs.filter((l) => l.kind === "pull")).toMatchObject([{ seen: 27, recorded: 27, me: { id: "n_me", name: "Dana Reyes" } }]);
    const tickets = recs.filter((l) => l.kind === "ticket");
    expect(tickets.filter((l) => l.assignee?.name === "Dana Reyes" && l.watch.includes("assigned")).length).toBe(11);
    expect(tickets.filter((l) => l.assignee?.name === "Sam Rivera" && l.watch.includes("watched")).length).toBe(13);
    expect(tickets.filter((l) => l.assignee === null && l.watch.includes("watched")).length).toBe(3);
    expect(tickets[0]).toMatchObject({ key: "FAM-10", url: "https://www.notion.so/Task-10", title: "To-do 10", state: "Not started", state_type: "todo", author: { name: "Dana Reyes" }, part: null, state_since: null });
    expect(r.code).toBe(0);
  });

  test("other databases are never read, and only the declared properties are asked for", async () => {
    const v = makePlanVault();
    await v.exo(["tracker", "pull", "--source", "home"], { env: fake.env });
    const paths = fake.notion.calls.map((c) => c.path);
    expect(paths.some((p) => NOTION_OTHER_DBS.some((d) => p.includes(d)))).toBe(false);
    for (const p of paths.filter((x) => x.startsWith("/databases/"))) expect(p).toContain(NOTION_DB);
    const query = paths.find((p) => p.includes("/query"))!;
    expect(new URL(`http://x${query}`).searchParams.getAll("filter_properties").sort()).toEqual(["dt01", "id01", "pp01", "st01", "title"]);
    expect(v.read(LOG)).not.toContain("never read");
  });

  test("property renamed in Notion: the pull of home fails naming it, records nothing, and the others are read", async () => {
    const v = makePlanVault();
    fake.notion.props.assignees = "Owner";
    const r = await v.exo(["tracker", "pull"], { env: fake.env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('home: the database has no property "Assign" (assignees)');
    expect(home(v)).toEqual([]);
    expect(appended(v).filter((l) => l.kind === "pull").map((l) => l.source)).toEqual(["acme", "globex"]);
  });

  test("no ID property, or one without a prefix: the pull says to add one and records nothing", async () => {
    const v = makePlanVault();
    fake.notion.hasId = false;
    let r = await v.exo(["tracker", "pull", "--source", "home"], { env: fake.env });
    expect(r.stderr).toContain('home: the database has no ID property "ID"; add an ID property with a prefix (such as FAM) in Notion');
    fake.notion.hasId = true;
    fake.notion.prefix = null;
    r = await v.exo(["tracker", "pull", "--source", "home"], { env: fake.env });
    expect(r.stderr).toContain('home: the ID property "ID" has no prefix; set one (such as FAM) in Notion');
    expect(home(v)).toEqual([]);
  });

  test("deleted in Notion: FAM-8 is recorded as unreachable and leaves every listing", async () => {
    const v = makePlanVault();
    fake.notion.todos.find((t) => t.n === 8)!.deleted = true;
    await v.exo(["tracker", "pull", "--source", "home"], { env: fake.env });
    expect(home(v).filter((l) => l.kind === "ticket")).toMatchObject([{ key: "FAM-8", left: "unreachable" }]);
    const d = await v.exo(["--json", "plan", "delegated"]);
    expect(JSON.stringify(d.json)).not.toContain("FAM-8");
  });

  test("a user with an address: the log names the person and holds no address", async () => {
    const v = makePlanVault();
    fake.notion.todos.push(todo(20, { assignees: [SAM(), DANA()], creator: SAM() }));
    await v.exo(["tracker", "pull", "--source", "home"], { env: fake.env });
    const recs = home(v);
    expect(recs.find((l) => l.key === "FAM-20")).toMatchObject({ assignee: { name: "Dana Reyes" }, author: { name: "Sam Rivera" }, watch: ["assigned"] });
    expect(JSON.stringify(recs)).not.toContain("@");
  });

  test("users not readable (403): Dana is found among the people on the to-dos", async () => {
    const v = makePlanVault();
    fake.notion.usersForbidden = true;
    let r = await v.exo(["tracker", "pull", "--source", "home"], { env: fake.env });
    expect(r.stderr).toContain('home: "Dana Reyes" (me in the trackers note) is not among the people of the workspace (Sam Rivera)');
    fake.notion.todos.push(todo(21, { assignees: [DANA()], status: "Done" }));
    r = await v.exo(["tracker", "pull", "--source", "home"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(home(v).filter((l) => l.kind === "pull")).toMatchObject([{ me: { id: "n_me", name: "Dana Reyes" } }]);
  });

  test("a due date with a time is the day in the vault's zone; a description becomes paragraphs", () => {
    expect(dueDate({ start: "2026-12-05", time_zone: null }, "Europe/Kyiv")).toBe("2026-12-05");
    expect(dueDate({ start: "2026-12-04T23:30:00.000+00:00", time_zone: null }, "Europe/Kyiv")).toBe("2026-12-05");
    expect(dueDate({ start: "2026-12-05T10:00:00.000", time_zone: "Europe/Kyiv" }, "Europe/Kyiv")).toBe("2026-12-05");
    expect(dueDate(null, "Europe/Kyiv")).toBeNull();
    expect(paragraphs("one\n\ntwo")).toHaveLength(3);
    expect(paragraphs("x".repeat(4500))).toHaveLength(3);
  });
});

describe("status writes to Notion in the refresh (3.5)", () => {
  const DENTIST = "- [x] Book the dentist [ticket:: FAM-12] [completion:: 2026-11-23]";

  test("ticked in the week: the refresh sets FAM-12 to Done in Notion and records the write", async () => {
    const v = makePlanVault();
    fake.notion.todos.push(todo(12, { title: "Book the dentist", assignees: [DANA()] }));
    inWeek(v, DENTIST);
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.stdout).toContain("writes: FAM-12: Not started → Done");
    expect(fake.notion.todos.find((t) => t.n === 12)!.status).toBe("Done");
    expect(patches().map((c) => [c.path, c.body])).toEqual([["/pages/page-12", { properties: { Status: { status: { id: "o_done" } } } }]]);
    expect(home(v).find((l) => l.kind === "write")).toMatchObject({ key: "FAM-12", action: "status", from: "Not started", to: "Done", ok: true, line: WEEK });
  });

  test("two done options: nothing is sent, and the refresh names FAM-12 and the two options", async () => {
    const v = makePlanVault();
    fake.notion.options.push({ id: "o_wont", name: "Won't do", group: "Complete" });
    fake.notion.todos.push(todo(12, { title: "Book the dentist", assignees: [DANA()] }));
    inWeek(v, DENTIST);
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.stdout).toContain("writes: FAM-12: not sent, 2 status options of the group Complete fit FAM-12 (Done, Won't do); name the one to use as done_state in the trackers note");
    expect(patches()).toEqual([]);
    expect(home(v).find((l) => l.kind === "write")).toMatchObject({ key: "FAM-12", ok: false });
  });

  test("reopened in Notion: the line becomes open again and loses its completion", async () => {
    const v = makePlanVault();
    fake.notion.todos.push(todo(12, { title: "Book the dentist", assignees: [DANA()] }));
    inWeek(v, DENTIST);
    await v.exo(["plan", "refresh"], { env: fake.env });
    Object.assign(fake.notion.todos.find((t) => t.n === 12)!, { status: "Not started", edited: "2026-11-23T10:30:00.000Z" });
    const r = await v.exo(["plan", "refresh"], { env: { ...fake.env, EXO_NOW: "2026-11-23T11:00:00.000Z" } });
    expect(r.stdout).toContain("lines: FAM-12: line → todo");
    expect(v.read(WEEK)).toContain("- [ ] Book the dentist [ticket:: FAM-12]\n");
  });

  test("a line of Sam's to-do ticked: nothing is sent and the line is named", async () => {
    const v = makePlanVault();
    inWeek(v, "- [x] Renew the car insurance [ticket:: FAM-3]");
    const r = await v.exo(["plan", "refresh"], { env: fake.env });
    expect(r.stdout).toContain("lines: FAM-3: the line is ticked but the ticket of Sam Rivera is In progress; nothing sent");
    expect(patches()).toEqual([]);
  });

  test("an own to-do becomes a line in Plan/INBOX.md with the circle, once; the week gets nothing", async () => {
    const v = makePlanVault();
    fake.notion.todos.push(todo(14, { title: "Call the plumber", assignees: [DANA(), SAM()] }));
    // One of Mira's Linear tickets, so the week has a delegated block to compare with.
    fake.linear.issues = [{ key: "ATL-41", title: "Onboarding emails", state: LINEAR_STATES[2]!, assignee: fake.linear.users[1]!, project: { slugId: "5c1e2f", name: "Atlas" }, subscribed: true }];
    await v.exo(["plan", "refresh"], { env: fake.env });
    expect(v.read("Plan/INBOX.md")).toContain("- [ ] Call the plumber [ticket:: FAM-14] [circle:: Key relationships] [created:: 2026-11-23]\n");
    expect(v.read(WEEK).includes("FAM-14")).toBe(false);
    // Family to-dos are never listed in the weekly note's delegated blocks (weekly_block is off for notion).
    expect(v.read(WEEK)).toContain("> - ATL-41 · Onboarding emails · Mira Stone");
    expect(v.read(WEEK)).not.toMatch(/^> - FAM-/m);
    await v.exo(["plan", "refresh"], { env: { ...fake.env, EXO_NOW: "2026-11-23T11:00:00.000Z" } });
    expect(v.read("Plan/INBOX.md").split("FAM-14").length).toBe(2);
  });
});

describe("to-dos created and changed on request (3.6)", () => {
  test("to-do for Sam: created in Notion for Sam, the write and the snapshot recorded, no note changed", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "create", "--assignee", "Sam", "--title", "Buy a gift for mum", "--due", "2026-11-27"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Created FAM-100 in home for Sam Rivera: https://www.notion.so/Task-100");
    expect(fake.notion.todos.at(-1)).toMatchObject({ n: 100, title: "Buy a gift for mum", assignees: [{ id: "n_sam" }], due: "2026-11-27", status: "Not started" });
    expect(home(v).map((l) => [l.kind, l.key])).toEqual([["write", "FAM-100"], ["ticket", "FAM-100"]]);
    expect(home(v)[1]).toMatchObject({ assignee: { name: "Sam Rivera" }, watch: ["watched"], due: "2026-11-27" });
    expect(v.git(["status", "--porcelain"]).trim()).toBe("");
    const d = await v.exo(["--json", "plan", "delegated"]);
    const sam = (d.json as { groups: { group: string; items: J[] }[] }).groups.find((g) => g.group === "Sam Rivera")!;
    expect(sam.items.map((i) => i.key)).toContain("FAM-100");
  });

  test("to-do for Dana: created, and Plan/INBOX.md gains its line with the key and the circle at once", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "create", "--source", "home", "--assignee", "Dana Reyes", "--title", "Pay the kindergarten"], { env: fake.env });
    expect(r.code).toBe(0);
    const line = "- [ ] Pay the kindergarten [ticket:: FAM-100] [circle:: Key relationships] [created:: 2026-11-23]";
    expect(r.stdout).toContain(`Line added to Plan/INBOX.md: ${line}`);
    expect(v.read("Plan/INBOX.md")).toContain(`${line}\n`);
    await v.exo(["plan", "refresh"], { env: { ...fake.env, EXO_NOW: "2026-11-23T11:00:00.000Z" } });
    expect(v.read("Plan/INBOX.md").split("FAM-100").length).toBe(2);
  });

  // add-notion-family-todos 8.2: a project whose tracker links the database holds the source.
  const familyProject = (v: V) => {
    v.write(
      "Projects/Personal/Family/Family.md",
      `---\ntitle: "Family"\nplan: project\ncircle: Personal life\nstatus: maintain\ntracker: ["https://www.notion.so/family/To-dos-${NOTION_DB}"]\n---\nMethod: [[How to run a project]]\n\n# Family\n`,
    );
    v.git(["add", "-A"]);
    v.git(["commit", "-q", "-m", "family project"]);
  };

  test("project holds the source: Dana's new to-do goes to the project's inbox, without the circle field", async () => {
    const v = makePlanVault();
    familyProject(v);
    const before = v.read("Plan/INBOX.md");
    const r = await v.exo(["tracker", "create", "--source", "home", "--assignee", "Dana Reyes", "--title", "Pay the kindergarten"], { env: fake.env });
    expect(r.code).toBe(0);
    const line = "- [ ] Pay the kindergarten [ticket:: FAM-100] [created:: 2026-11-23]";
    expect(r.stdout).toContain(`Line added to Projects/Personal/Family/INBOX.md: ${line}`);
    expect(v.read("Projects/Personal/Family/INBOX.md")).toContain(`${line}\n`);
    expect(v.read("Plan/INBOX.md")).toBe(before);
  });

  test("project holds the source: the refresh adds Dana's open to-dos to its inbox, and others' are listed under it", async () => {
    const v = makePlanVault();
    familyProject(v);
    fake.notion.todos.push(todo(14, { title: "Call the plumber", assignees: [DANA(), SAM()] }), todo(15, { title: "Wash the car", assignees: [SAM()] }));
    await v.exo(["plan", "refresh"], { env: fake.env });
    expect(v.read("Projects/Personal/Family/INBOX.md")).toContain("- [ ] Call the plumber [ticket:: FAM-14] [created:: 2026-11-23]\n");
    expect(v.read("Plan/INBOX.md").includes("FAM-14")).toBe(false);
    const d = await v.exo(["--json", "plan", "delegated", "--by", "project"]);
    const fam = (d.json as { groups: { group: string; items: J[] }[] }).groups.find((g) => g.group === "Family")!;
    expect(fam.items.length).toBeGreaterThan(0);
    expect(fam.items.every((i) => i.source === "home")).toBe(true);
  });

  test("a name that matches nobody: nothing is created and the error lists the people by name", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "create", "--source", "home", "--assignee", "Mira", "--title", "Water the plants"], { env: fake.env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('no user of home is called "Mira" (the people there: Dana Reyes, Ivy Chen, Sam Rivera); nothing was sent');
    expect(fake.notion.calls.some((c) => c.method === "POST" && c.path === "/pages")).toBe(false);
  });

  test("no team or project in a Notion source: --in and --project are refused before anything is sent", async () => {
    const v = makePlanVault();
    let r = await v.exo(["tracker", "create", "--source", "home", "--assignee", "Sam", "--title", "x", "--in", "OPS"], { env: fake.env });
    expect(r.stderr).toContain("home is a Notion database and has no teams or projects");
    r = await v.exo(["tracker", "create", "--source", "home", "--assignee", "Sam", "--title", "x", "--project", "Garden"], { env: fake.env });
    expect(r.stderr).toContain("belongs to no project");
    expect(fake.notion.calls).toEqual([]);
  });

  const pin = (v: V, account: string) =>
    v.write("Plan/Trackers.md", v.read("Plan/Trackers.md").replace("  - name: Sam Rivera\n    source: home\n", `  - name: Sam Rivera\n    source: home\n    account: ${account}\n`));
  const pagesPosted = () => fake.notion.calls.filter((c) => c.method === "POST" && c.path === "/pages").length;

  test("two accounts with one name (7.2): nothing is created, and the error lists both ids and names account:", async () => {
    fake.notion.users.push({ id: "n_sam2", name: "Sam Rivera" });
    const v = makePlanVault();
    const r = await v.exo(["tracker", "create", "--assignee", "Sam", "--title", "Wash the car"], { env: fake.env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('"Sam Rivera" matches 2 users of home with the same name: Sam Rivera (n_sam), Sam Rivera (n_sam2); pin the right one with account: under the person in people: of the trackers note. Nothing was sent');
    expect(pagesPosted()).toBe(0);
  });

  test("account pinned (7.2): create and update --assignee use it, with the write and the snapshot recorded", async () => {
    fake.notion.users.push({ id: "n_sam2", name: "Sam Rivera" });
    const v = makePlanVault();
    pin(v, "N_SAM2");
    expect((await v.exo(["check"])).code).toBe(0);
    let r = await v.exo(["tracker", "create", "--assignee", "Sam", "--title", "Wash the car", "--dry-run"], { env: fake.env });
    expect(r.stdout).toContain('Would create in home (Notion): "Wash the car" for Sam Rivera. Nothing sent.');
    r = await v.exo(["tracker", "create", "--assignee", "Sam", "--title", "Wash the car"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(fake.notion.todos.at(-1)).toMatchObject({ n: 100, title: "Wash the car", assignees: [{ id: "n_sam2" }] });
    expect(home(v).map((l) => [l.kind, l.key])).toEqual([["write", "FAM-100"], ["ticket", "FAM-100"]]);
    expect(home(v)[1]).toMatchObject({ assignee: { id: "n_sam2", name: "Sam Rivera" } });
    r = await v.exo(["tracker", "update", "FAM-8", "--assignee", "Sam Rivera"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(fake.notion.todos.find((t) => t.n === 8)!.assignees.map((u) => u.id)).toEqual(["n_sam2"]);
  });

  test("pinned account gone (7.2): nothing is sent, and the error names the account and the users with the name", async () => {
    const v = makePlanVault();
    pin(v, "n_gone");
    const r = await v.exo(["tracker", "create", "--assignee", "Sam", "--title", "Wash the car"], { env: fake.env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('the account of Sam Rivera in the trackers note (n_gone) is none of the users of home called "Sam Rivera" (Sam Rivera (n_sam)); correct the account: under people: of the trackers note. Nothing was sent');
    expect(pagesPosted()).toBe(0);
  });

  test("update: the title changes in Notion; a description update is refused and nothing is sent", async () => {
    const v = makePlanVault();
    let r = await v.exo(["tracker", "update", "FAM-3", "--title", "Renew the car insurance by Friday"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(fake.notion.todos.find((t) => t.n === 3)!.title).toBe("Renew the car insurance by Friday");
    const calls = fake.notion.calls.length;
    const f = join(v.root + "-desc.txt");
    writeFileSync(f, "the details\n");
    r = await v.exo(["tracker", "update", "FAM-3", "--description-file", f], { env: fake.env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("the contents of a to-do in home are not replaced");
    expect(fake.notion.calls.length).toBe(calls);
  });
});
