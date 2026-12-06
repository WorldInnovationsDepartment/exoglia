// exo tracker: credentials (4.3), the Linear and Jira fetchers (4.4, 4.5) and pull, ingest and
// status (4.6), against fake trackers and the sample plan vault.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupTemps } from "./helpers/repo.ts";
import { makePlanVault } from "./helpers/plan-vault.ts";
import { type Fake, LINEAR_STATES, startFakeTrackers } from "./helpers/fake-tracker.ts";

afterAll(cleanupTemps);

type J = Record<string, unknown>;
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
    { key: "ATL-15", title: "Flaky end-to-end suite", state: S("In Review"), assignee: mira, project: atlas, subscribed: true },
    { key: "ATL-20", title: "Pricing page copy", state: S("Todo"), assignee: mira, project: atlas, due: "2026-11-27", subscribed: true },
    { key: "ATL-30", title: "Retry queue", state: S("Todo"), assignee: me, project: atlas, subscribed: false },
    { key: "ATL-41", title: "Onboarding emails", state: S("In Progress"), assignee: mira, project: atlas, subscribed: true },
    { key: "ATL-42", title: "Invoice export", state: S("Todo"), assignee: me, project: null, subscribed: false },
    { key: "ATL-43", title: "Nobody watches this", state: S("In Progress"), assignee: mira, project: atlas, subscribed: false },
  ];
  fake.jira.issues = [{ key: "GBX-7", title: "Seminar room booking", status: { name: "In Progress", category: "indeterminate" }, assignee: fake.jira.users[1]!, due: "2026-08-28", watching: true }];
});
afterEach(() => fake.stop());

function appended(v: ReturnType<typeof makePlanVault>, rel = LOG, from = 12): J[] {
  return v.lines(rel).slice(from);
}

describe("credentials (4.3)", () => {
  test("no Jira token yet: acme is read, globex is skipped and the missing setting named", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "pull"], { env: { ...fake.env, GLOBEX_JIRA_API_KEY: "" } });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("globex: skipped, no credentials (set GLOBEX_JIRA_API_KEY)");
    expect(appended(v).filter((l) => l.kind === "pull").map((l) => l.source)).toEqual(["acme", "home"]);
  });

  test("credentials file inside the vault: nothing read, an error", async () => {
    const v = makePlanVault();
    const file = join(v.root, "creds");
    writeFileSync(file, "ACME_LINEAR_API_KEY=x\n");
    chmodSync(file, 0o600);
    const r = await v.exo(["tracker", "pull"], { env: { ...fake.env, EXO_CREDENTIALS: file } });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("lies inside the vault");
    expect(appended(v)).toEqual([]);
  });

  test("credentials file other users can read: refused", async () => {
    const v = makePlanVault();
    const dir = v.root + "-outside";
    require("node:fs").mkdirSync(dir);
    const file = join(dir, "credentials");
    writeFileSync(file, "ACME_LINEAR_API_KEY=x\n");
    chmodSync(file, 0o644);
    const r = await v.exo(["tracker", "pull"], { env: { ...fake.env, EXO_CREDENTIALS: file } });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("chmod 600");
  });

  test("rejected credential: the error names the source and never the credential", async () => {
    const v = makePlanVault();
    fake.linear.fail = "401";
    const r = await v.exo(["tracker", "pull"], { env: fake.env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("acme: the tracker rejected the credential");
    expect(r.stdout + r.stderr).not.toContain("lin_api_test_secret_0001");
  });
});

describe("the fetchers (4.4, 4.5)", () => {
  test("watched ticket of a colleague, own ticket, and a ticket nobody watches", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "pull"], { env: fake.env });
    expect(r.code).toBe(0);
    const tickets = appended(v).filter((l) => l.kind === "ticket");
    expect(tickets.map((t) => [t.key, t.watch, (t.assignee as J).name])).toEqual([
      ["ATL-41", ["watched"], "Mira Stone"],
      ["ATL-42", ["assigned"], "Dana Reyes"],
    ]);
    expect(tickets[0]).toMatchObject({ part: { kind: "project", id: "5c1e2f", name: "Atlas" }, state_type: "started", src: "mac" });
    expect(tickets.some((t) => t.key === "ATL-43")).toBe(false);
    // The subscriber filter is sent to Linear: one request per rule.
    const filters = fake.linear.calls.filter((c) => c.op === "issues").map((c) => c.variables.f as J);
    expect(filters.map((f) => Object.keys(f).sort().join(","))).toEqual(["assignee,state", "assignee,state,subscribers"]);
  });

  test("Jira: the enhanced search with the two bounded JQL queries, and a ticket's epic as its part", async () => {
    const v = makePlanVault();
    fake.jira.issues.push({ key: "GBX-9", title: "Course outline", status: { name: "To Do", category: "new" }, assignee: fake.jira.users[2]!, epic: { key: "GBX-1", summary: "Seminar" }, watching: true });
    const r = await v.exo(["tracker", "pull", "--source", "globex"], { env: fake.env });
    expect(r.code).toBe(0);
    const jql = fake.jira.calls.filter((c) => c.path.startsWith("/rest/api/3/search/jql")).map((c) => new URLSearchParams(c.path.split("?")[1]).get("jql"));
    expect(jql).toEqual([
      "assignee = currentUser() AND statusCategory != Done ORDER BY key ASC",
      "watcher = currentUser() AND assignee != currentUser() AND assignee IS NOT EMPTY AND statusCategory != Done ORDER BY key ASC",
    ]);
    expect(appended(v).find((l) => l.key === "GBX-9")).toMatchObject({ part: { kind: "epic", id: "GBX-1", name: "Seminar" }, state_type: "todo", url: `${fake.url}/jira/browse/GBX-9` });
    expect(JSON.stringify(v.lines(LOG))).not.toContain("@example.com");
  });

  test("tickets that stop matching: unwatched, and deleted (unreachable)", async () => {
    const v = makePlanVault();
    fake.linear.issues.find((i) => i.key === "ATL-20")!.subscribed = false;
    fake.linear.issues = fake.linear.issues.filter((i) => i.key !== "ATL-15");
    await v.exo(["tracker", "pull", "--source", "acme"], { env: fake.env });
    const t = appended(v).filter((l) => l.kind === "ticket");
    expect(t.find((x) => x.key === "ATL-20")).toMatchObject({ watch: [], left: "unwatched" });
    expect(t.find((x) => x.key === "ATL-15")).toMatchObject({ watch: [], left: "unreachable", title: "Flaky end-to-end suite" });
  });
});

describe("pull, ingest and status (4.6)", () => {
  test("one source down: acme is recorded, nothing for globex, and the command fails naming globex", async () => {
    const v = makePlanVault();
    fake.jira.fail = "500";
    const r = await v.exo(["tracker", "pull"], { env: fake.env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("globex: HTTP 500");
    expect(appended(v).filter((l) => l.kind === "pull").map((l) => l.source)).toEqual(["acme", "home"]);
  });

  test("a source that does not answer in time is named", async () => {
    const v = makePlanVault();
    fake.jira.fail = "hang";
    const r = await v.exo(["tracker", "pull"], { env: fake.env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("globex: could not reach the tracker (no answer within 2 s)");
  });

  test("dry run: prints what it would record and appends nothing", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "pull", "--dry-run"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("ATL-41 · Onboarding emails · Mira Stone · In Progress");
    expect(r.stdout).toContain("Dry run: nothing appended.");
    expect(appended(v)).toEqual([]);
  });

  test("nothing changed: only the pull records are appended", async () => {
    const v = makePlanVault();
    fake.linear.issues = fake.linear.issues.filter((i) => !["ATL-41", "ATL-42", "ATL-43"].includes(i.key));
    await v.exo(["tracker", "pull"], { env: fake.env });
    expect(appended(v).map((l) => [l.kind, l.source, l.seen, l.recorded])).toEqual([
      ["pull", "acme", 4, 0],
      ["pull", "globex", 1, 0],
      // The notion source home: its three open to-dos are as the log saw them.
      ["pull", "home", 3, 0],
    ]);
  });

  test("beside an edited weekly note: the commit holds the tracker log only", async () => {
    const v = makePlanVault();
    const week = "Journal/Weeks/2026-W48.md";
    v.write(week, v.read(week) + "\ntyping in progress\n");
    const head = v.git(["rev-parse", "HEAD"]).trim();
    const r = await v.exo(["tracker", "pull"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(v.git(["rev-parse", "HEAD~1"]).trim()).toBe(head);
    expect(v.git(["show", "--name-only", "--format=", "HEAD"]).trim()).toBe(LOG);
    expect(v.git(["status", "--porcelain"]).trim()).toBe(`M ${week}`);
  });

  test("offline after reading: the lines are committed and the push is pending", async () => {
    const v = makePlanVault();
    v.git(["remote", "add", "origin", join(v.root, "no-such-remote.git")]);
    v.git(["config", "branch.main.remote", "origin"]);
    v.git(["config", "branch.main.merge", "refs/heads/main"]);
    v.git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    const r = await v.exo(["--json", "tracker", "pull"], { env: { ...fake.env, EXO_NO_SYNC: undefined } });
    expect(r.code).toBe(0);
    expect((r.json as J).pushPending).toBeTruthy();
    expect(v.git(["show", "--name-only", "--format=", "HEAD"]).trim()).toBe(LOG);
  });

  test("tickets fetched by an agent are recorded as a pull of that source", async () => {
    const v = makePlanVault();
    const tickets = [
      { key: "GBX-21", url: "https://globex.atlassian.net/browse/GBX-21", title: "Syllabus review", state: "In Review", state_type: "started", assignee: { id: "j_olena", name: "Olena Koval" }, watched: true, watch: ["watched"] },
      { key: "GBX-22", title: "Room for the defense", state: "To Do", state_type: "todo", assignee: { id: "j_me", name: "Dana Reyes" }, watched: false, watch: ["assigned"] },
    ];
    const r = await v.exo(["tracker", "ingest", "--source", "globex"], { stdin: JSON.stringify(tickets) });
    expect(r.code).toBe(0);
    expect(appended(v).map((l) => [l.kind, l.key ?? l.source])).toEqual([
      ["ticket", "GBX-21"],
      ["ticket", "GBX-22"],
      ["pull", "globex"],
    ]);
  });

  test("ticket without a state type: nothing is appended and the error names the ticket and the field", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "ingest", "--source", "globex"], { stdin: JSON.stringify([{ key: "GBX-21", title: "x", state: "In Review", assignee: null, watch: ["watched"] }]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("ticket 1 (GBX-21)");
    expect(r.stderr).toContain("state_type");
    expect(appended(v)).toEqual([]);
  });

  test("status: the age of each source and its credentials", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "status"], { env: { ...fake.env, GLOBEX_JIRA_EMAIL: "" } });
    expect(r.stdout).toContain("acme (linear): read 0 h ago; credentials set; 2 own and 2 delegated open ticket(s), 2 need attention");
    expect(r.stdout).toContain("globex (jira): read 48 h ago, stale; credentials missing GLOBEX_JIRA_EMAIL; 0 own and 1 delegated open ticket(s), 1 need attention");
  });
});

describe("validation covers the tracker log (4.7)", () => {
  test("tracker log line edited: the staged check fails and names the file", async () => {
    const v = makePlanVault();
    v.write(LOG, v.read(LOG).replace("Sync on pricing", "Sync on prices"));
    v.git(["add", LOG]);
    const r = await v.exo(["check", "--staged"]);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain(LOG);
    expect(r.stdout).toContain("not-append-only");
  });

  test("an appended line that is not valid fails; a valid append passes", async () => {
    const v = makePlanVault();
    v.write(LOG, v.read(LOG) + '{"kind":"ticket","id":"x"}\n');
    v.git(["add", LOG]);
    expect((await v.exo(["check", "--staged"])).code).toBe(1);
    const w = makePlanVault();
    await w.exo(["tracker", "pull", "--source", "acme"], { env: { ...fake.env, EXO_NO_SYNC: "1" } });
    w.git(["reset", "-q", "--soft", "HEAD~1"]);
    expect((await w.exo(["check", "--staged"])).code).toBe(0);
  });

  test("an iCloud conflict copy in the tracker log is an error in exo check", async () => {
    const v = makePlanVault();
    v.write("Plan/tracker/2026-11/mac 2.jsonl", v.read(LOG));
    const r = await v.exo(["check"]);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("icloud-conflict-copy");
  });

  test("a commit touching only ordinary notes passes unchecked", async () => {
    const v = makePlanVault();
    v.write("Projects/Garden/Garden.md", v.read("Projects/Garden/Garden.md") + "\nmore\n");
    v.git(["add", "Projects/Garden/Garden.md"]);
    const r = await v.exo(["check", "--staged"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Nothing to check");
  });
});

describe("tickets on request (4.11)", () => {
  test("task created for a colleague: the ticket in Linear, a trace line in the week, no description in the log", async () => {
    const v = makePlanVault();
    const desc = join(v.root + "-desc.txt");
    writeFileSync(desc, "Back off exponentially.\nCap at five tries.\n");
    const r = await v.exo(["tracker", "create", "--source", "acme", "--project", "Atlas", "--assignee", "Andrew", "--title", "Retry queue backoff", "--description-file", desc, "--due", "2026-12-04"], { env: fake.env });
    expect(r.code).toBe(0);
    const made = fake.linear.calls.find((c) => c.op === "issueCreate")!.variables.i as J;
    expect(made).toMatchObject({ teamId: "t_atl", title: "Retry queue backoff", assigneeId: "u_olek", dueDate: "2026-12-04", projectId: "p_5c1e2f" });
    expect(v.read("Journal/Weeks/2026-W48.md")).toContain("- [ ] Retry queue backoff [ticket:: ATL-100] [owner:: Andrew Nash] [due:: 2026-12-04] [created:: 2026-11-23]\n");
    const w = appended(v).find((l) => l.kind === "write")!;
    expect(w).toMatchObject({ action: "create", key: "ATL-100", ok: true, fields: ["title", "assignee", "due", "description", "part"] });
    expect(v.read(LOG)).not.toContain("Back off");
  });

  test("two people match: nothing is created and both are returned", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "tracker", "create", "--source", "acme", "--assignee", "Tom", "--title", "x"], { env: fake.env });
    expect(r.code).toBe(1);
    expect(((r.json as J).details as { candidates: J[] }).candidates.map((c) => c.name)).toEqual(["Tom Petrov", "Tom Ivanenko"]);
    expect(fake.linear.calls.some((c) => c.op === "issueCreate")).toBe(false);
  });

  test("dry run shows the draft and sends nothing", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "create", "--source", "globex", "--assignee", "Olena Koval", "--title", "Syllabus review", "--dry-run"], { env: fake.env });
    expect(r.stdout).toContain('Would create in globex/GBX (Task): "Syllabus review" for Olena Koval. Nothing sent.');
    expect(fake.jira.calls.some((c) => c.method === "POST")).toBe(false);
  });

  test("update: the assignee and the date change in Jira and the write is recorded", async () => {
    const v = makePlanVault();
    const r = await v.exo(["tracker", "update", "GBX-7", "--assignee", "Olena Koval", "--due", "2026-12-11"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(fake.jira.issues[0]).toMatchObject({ assignee: { name: "Olena Koval" }, due: "2026-12-11" });
    expect(appended(v).find((l) => l.kind === "write")).toMatchObject({ key: "GBX-7", source: "globex", action: "update", fields: ["due", "assignee"], ok: true });
  });
});

describe("where new tickets go: each person's default place", () => {
  const PEOPLE = `people:
  - name: Andrew Nash
    source: acme
    team: OPS
  - name: Olena Koval
    source: globex
    project: OPS
    issue_type: Story
`;
  // The fixture's note already lists Sam Rivera (home): these people join the same list.
  const withPeople = (v: ReturnType<typeof makePlanVault>) => v.write("Plan/Trackers.md", v.read("Plan/Trackers.md").replace("people:\n", PEOPLE));

  test("no source given: the ticket goes to the person's source and team, found by last name", async () => {
    const v = makePlanVault();
    withPeople(v);
    const r = await v.exo(["tracker", "create", "--assignee", "Nash", "--title", "Eval harness"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(fake.linear.calls.find((c) => c.op === "issueCreate")!.variables.i).toMatchObject({ teamId: "t_ops", assigneeId: "u_olek" });
  });

  test("Jira person: their project and issue type; --in names another project for one ticket", async () => {
    const v = makePlanVault();
    withPeople(v);
    const d = await v.exo(["tracker", "create", "--assignee", "Olena", "--title", "Syllabus review", "--dry-run"], { env: fake.env });
    expect(d.stdout).toContain('Would create in globex/OPS (Story): "Syllabus review" for Olena Koval. Nothing sent.');
    const r = await v.exo(["tracker", "create", "--assignee", "Olena Koval", "--in", "lab", "--title", "Steering notes"], { env: fake.env });
    expect(r.code).toBe(0);
    const post = fake.jira.calls.find((c) => c.method === "POST" && /\/issue$/.test(c.path))!;
    expect((post.body as { fields: J }).fields).toMatchObject({ project: { key: "LAB" }, issuetype: { name: "Story" } });
  });

  test("no default and no source: refused, nothing sent", async () => {
    const v = makePlanVault();
    withPeople(v);
    const r = await v.exo(["--json", "tracker", "create", "--assignee", "Mira", "--title", "x"], { env: fake.env });
    expect(r.code).toBe(1);
    expect((r.json as J).code).toBe("no-default-place");
    expect(fake.linear.calls.some((c) => c.op === "issueCreate")).toBe(false);
  });

  test("a Jira project that requires a component (Alex, 2026-12-04): the refusal names the components; --component or the person's component: sets one", async () => {
    const v = makePlanVault();
    withPeople(v);
    fake.jira.componentRequired.add("GBX");
    // Without a component Jira refuses, and the error lists the project's components and both ways to give one.
    const r = await v.exo(["--json", "tracker", "create", "--source", "globex", "--in", "GBX", "--assignee", "Olena Koval", "--title", "Plinth launch"], { env: fake.env });
    expect(r.code).toBe(2);
    expect((r.json as J).message).toBe(
      "globex: HTTP 400: components: Field Components is required.; the ticket was not created. GBX requires a component: give --component <name> or set component: under Olena Koval in the trackers note; its components are AI & Automation, Data, Web",
    );
    expect(appended(v).find((l) => l.kind === "write")).toMatchObject({ action: "create", ok: false });
    // A component the project lacks is refused before anything is sent; letter case does not matter.
    const posts = () => fake.jira.calls.filter((c) => c.method === "POST" && /\/issue$/.test(c.path)).length;
    const before = posts();
    const bad = await v.exo(["--json", "tracker", "create", "--source", "globex", "--in", "GBX", "--assignee", "Olena Koval", "--component", "AI", "--title", "x"], { env: fake.env });
    expect(bad.code).toBe(1);
    expect((bad.json as J).message).toBe('--component: GBX has no component "AI"; its components are AI & Automation, Data, Web. Nothing was sent');
    expect(posts()).toBe(before);
    const d = await v.exo(["tracker", "create", "--source", "globex", "--in", "GBX", "--assignee", "Olena Koval", "--component", "ai & automation", "--title", "Plinth launch", "--due", "2026-12-31", "--dry-run"], { env: fake.env });
    expect(d.stdout).toContain('Would create in globex/GBX (Story): "Plinth launch" for Olena Koval, component AI & Automation, due 2026-12-31. Nothing sent.');
    const ok = await v.exo(["tracker", "create", "--source", "globex", "--in", "GBX", "--assignee", "Olena Koval", "--component", "AI & Automation", "--component", "Data", "--title", "Plinth launch"], { env: fake.env });
    expect(ok.code).toBe(0);
    const key = [...fake.jira.createdComponents.keys()].at(-1)!;
    expect(fake.jira.createdComponents.get(key)).toEqual(["AI & Automation", "Data"]);
    expect(appended(v).filter((l) => l.kind === "write").at(-1)).toMatchObject({ key, ok: true, fields: ["title", "assignee", "components"] });
    // The person's default: component: in the trackers note.
    v.write("Plan/Trackers.md", v.read("Plan/Trackers.md").replace("    issue_type: Story\n", "    issue_type: Story\n    component: Platform\n"));
    fake.jira.componentRequired.add("OPS");
    const own = await v.exo(["tracker", "create", "--assignee", "Olena Koval", "--title", "Rota"], { env: fake.env });
    expect(own.code).toBe(0);
    expect(fake.jira.createdComponents.get([...fake.jira.createdComponents.keys()].at(-1)!)).toEqual(["Platform"]);
    // Linear has no components.
    const lin = await v.exo(["--json", "tracker", "create", "--source", "acme", "--assignee", "Andrew", "--component", "Data", "--title", "x"], { env: fake.env });
    expect(lin.code).toBe(1);
    expect((lin.json as J).message).toContain("only Jira tickets have components");
  });

  test("a person with a team on a Jira source is a problem of the trackers note", async () => {
    const v = makePlanVault();
    v.write("Plan/Trackers.md", v.read("Plan/Trackers.md").replace("people:\n", "people:\n  - name: Olena Koval\n    source: globex\n    team: OPS\n"));
    const r = await v.exo(["plan", "check"]);
    expect(r.stdout + r.stderr).toContain("team is for a linear source; globex is jira");
  });
});

describe("names, never e-mail addresses", () => {
  test("a Linear user whose name is an address is logged by the name made from it", async () => {
    const v = makePlanVault();
    fake.linear.issues.push({ key: "ATL-50", title: "Ledger import", state: S("In Progress"), assignee: fake.linear.users.find((u) => u.id === "u_kit")!, project: null, subscribed: true });
    const r = await v.exo(["tracker", "pull", "--source", "acme"], { env: fake.env });
    expect(r.code).toBe(0);
    const t = appended(v).find((l) => l.kind === "ticket" && l.key === "ATL-50")!;
    expect(t.assignee).toEqual({ id: "u_kit", name: "Kit Lam" });
    expect(v.read(LOG)).not.toContain("@");
  });

  test("an address in a title is replaced; the rest of the title stays", async () => {
    const v = makePlanVault();
    fake.linear.issues.push({ key: "ATL-51", title: "Handle mail sent to deals@acme.test", state: S("Todo"), assignee: fake.linear.me, project: null, subscribed: false });
    const r = await v.exo(["tracker", "pull", "--source", "acme"], { env: fake.env });
    expect(r.code).toBe(0);
    expect(appended(v).find((l) => l.kind === "ticket" && l.key === "ATL-51")!.title).toBe("Handle mail sent to [e-mail]");
    expect((await v.exo(["check"])).code).toBe(0);
  });
});

describe("the delegated listing (4.13)", () => {
  test("grouped by person, attention items first, with the age of each source", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "delegated"]);
    const groups = (r.json as { groups: { group: string; count: number; items: J[] }[] }).groups;
    expect(groups.map((g) => [g.group, g.count])).toEqual([["Mira Stone", 3], ["Sam Rivera", 2], ["Ivan Petrenko", 1], ["unassigned", 1]]);
    expect(groups[0]!.items.map((i) => [i.key ?? i.kind, i.signals])).toEqual([["ATL-20", ["due-soon"]], ["ATL-15", ["stalled"]], ["task", []]]);
    // Family to-dos of the notion source home: due soon first, and never stalled (FAM-3 stood 34 days in progress).
    expect(groups[1]!.items.map((i) => [i.key, i.signals])).toEqual([["FAM-5", ["due-soon"]], ["FAM-3", []]]);
    expect(groups[3]!.items.map((i) => i.key)).toEqual(["FAM-8"]);
    const text = await v.exo(["plan", "delegated"]);
    expect(text.stdout.split("\n")[0]).toBe("Tracker data: acme read 0 h ago, globex read 48 h ago (STALE), home read 49 h ago (STALE).");
  });

  test("attention only: overdue, due soon and stalled items, each with its signal", async () => {
    const v = makePlanVault();
    const r = await v.exo(["--json", "plan", "delegated", "--attention", "--by", "project"]);
    const groups = (r.json as { groups: { group: string; items: J[] }[] }).groups;
    expect(groups.map((g) => [g.group, g.items.map((i) => [i.key, i.signals])])).toEqual([
      ["Atlas", [["ATL-20", ["due-soon"]], ["ATL-15", ["stalled"]]]],
      ["no project", [["GBX-7", ["overdue"]], ["FAM-5", ["due-soon"]]]],
    ]);
  });

  test("Mac was off over the weekend: the source is flagged stale", async () => {
    const v = makePlanVault();
    const r = await v.exo(["plan", "delegated"], { env: { EXO_NOW: "2026-11-25T14:00:00.000Z" } });
    expect(r.stdout.split("\n")[0]).toBe("Tracker data: acme read 52 h ago (STALE), globex read 100 h ago (STALE), home read 101 h ago (STALE).");
  });
});
