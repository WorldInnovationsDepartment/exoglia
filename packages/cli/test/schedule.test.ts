// exo schedule (5.4): the two launchd jobs, written by the tool and loaded with launchctl (a fake
// launchctl here), the agent host refused, and the status read from the logs.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupTemps, tempDir } from "./helpers/repo.ts";
import { makePlanVault } from "./helpers/plan-vault.ts";

afterAll(cleanupTemps);
type J = Record<string, unknown>;

function fakeLaunchd() {
  const dir = tempDir("exo-launchd-");
  const calls = join(dir, "calls");
  const script = join(dir, "launchctl");
  // print succeeds for a label that was bootstrapped and not booted out.
  writeFileSync(
    script,
    `#!/bin/sh\necho "$@" >> '${calls}'\ncase "$1" in\n  bootstrap) basename "$3" .plist > '${dir}/'"$(basename "$3" .plist)".loaded ;;\n  bootout) rm -f '${dir}/'"$(echo "$2" | sed 's#.*/##')".loaded ;;\n  print) [ -f '${dir}/'"$(echo "$2" | sed 's#.*/##')".loaded ] || exit 113 ;;\nesac\nexit 0\n`,
  );
  chmodSync(script, 0o755);
  const env = { EXO_LAUNCHCTL: script, EXO_LAUNCHAGENTS_DIR: join(dir, "agents"), EXO_LOG_DIR: join(dir, "logs") };
  return { dir, env, calls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []) };
}

describe("exo schedule (5.4)", () => {
  test("both definitions are rendered by the tool", async () => {
    const v = makePlanVault();
    const l = fakeLaunchd();
    const r = await v.exo(["--json", "schedule", "install", "--dry-run"], { env: l.env });
    const jobs = (r.json as { jobs: (J & { text: string })[] }).jobs;
    expect(jobs.map((j) => j.label)).toEqual(["exo.plan.refresh", "exo.plan.report"]);
    expect(jobs[0]!.text).toContain("<key>StartInterval</key>\n  <integer>3600</integer>");
    expect(jobs[0]!.text).toContain("plan refresh; echo \"exo-schedule: exit $? at");
    expect(jobs[1]!.text).toContain("<key>Weekday</key>\n    <integer>0</integer>\n    <key>Hour</key>\n    <integer>22</integer>");
    expect(jobs[1]!.text).toContain("--allowedTools 'Bash(bun Metrics/tools/exo.js --json week report --facts)' 'Bash(bun Metrics/tools/exo.js week report --write:*)'");
    expect(jobs[1]!.text).toContain(join(l.dir, "logs", "report.log"));
    expect(l.calls()).toEqual([]);
  });

  test("installed: both definitions written and loaded; status names them with their next run", async () => {
    const v = makePlanVault();
    const l = fakeLaunchd();
    const r = await v.exo(["schedule", "install"], { env: l.env });
    expect(r.code).toBe(0);
    expect(existsSync(join(l.env.EXO_LAUNCHAGENTS_DIR, "exo.plan.refresh.plist"))).toBe(true);
    expect(l.calls().filter((c) => c.startsWith("bootstrap")).length).toBe(2);
    mkdirSync(l.env.EXO_LOG_DIR, { recursive: true });
    writeFileSync(join(l.env.EXO_LOG_DIR, "refresh.log"), "exo-schedule: start at 2026-11-23T09:00:00Z\nNothing to do.\nexo-schedule: exit 0 at 2026-11-23T09:00:03Z\n");
    const s = await v.exo(["--json", "schedule", "status"], { env: l.env });
    expect((s.json as { jobs: J[] }).jobs).toMatchObject([
      { label: "exo.plan.refresh", loaded: true, lastExit: 0, lastEnd: "2026-11-23T09:00:03Z", next: "2026-11-23T10:00:00.000Z" },
      { label: "exo.plan.report", loaded: true, lastExit: null },
    ]);
    const rm = await v.exo(["schedule", "remove"], { env: l.env });
    expect(rm.stdout).toContain("Removed exo.plan.refresh, exo.plan.report.");
    expect(existsSync(join(l.env.EXO_LAUNCHAGENTS_DIR, "exo.plan.refresh.plist"))).toBe(false);
  });

  test("agent host: nothing installed, the message says the jobs run on the Mac", async () => {
    const v = makePlanVault({ editor: false });
    const l = fakeLaunchd();
    const r = await v.exo(["schedule", "install"], { env: l.env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("the scheduled jobs run on the Mac");
    expect(l.calls()).toEqual([]);
  });
});
