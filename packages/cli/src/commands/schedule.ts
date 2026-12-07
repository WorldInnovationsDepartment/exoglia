// `exo schedule install|remove|status` (docs/plan.md "The schedule"): two launchd jobs for the current
// user on the Mac. The hourly refresh runs `exo plan refresh`; the report job runs Claude Code
// headless on Sunday at 22:00 with the plan skill's report conversation and an allowlist of the two
// `exo week report` commands it needs. launchd runs a calendar job missed during sleep when the Mac
// wakes. Each run appends its output and a closing line with its exit status to a log outside the
// vault, `~/Library/Logs/exo/`. The definitions are written by the tool, never edited by hand.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Context } from "../context.ts";
import { EnvironmentError, UsageError } from "../errors.ts";
import { isNoteEditor } from "../note-write.ts";
import { parseArgs } from "../plan-cli.ts";

export const HELP = `Usage: exo schedule install [--dry-run] | remove | status [--json]

  install   writes the two LaunchAgent definitions and loads them with launchctl:
            exo.plan.refresh  every hour: exo plan refresh
            exo.plan.report   Sunday 22:00: Claude Code headless writes the Sunday report
            --dry-run prints both definitions and installs nothing
  remove    unloads both jobs and deletes their definitions
  status    whether each job is loaded, when it last ran, with what result, and its next run

Logs: ~/Library/Logs/exo/<job>.log. Only on the note-editing clone (the Mac).`;

export type Job = { label: string; name: string; plist: string; log: string };

export const JOBS = {
  refresh: "exo.plan.refresh",
  report: "exo.plan.report",
} as const;

/** The marker line each run appends after its output: `exo-schedule: exit <code> at <instant>`. */
export const EXIT_LINE_RE = /^exo-schedule: exit (\d+) at (\S+)$/;

export const REPORT_PROMPT =
  "You are running the plan skill's Sunday report conversation, unattended. Run `bun Metrics/tools/exo.js --json week report --facts`, " +
  "compare the user's answers in the review with the facts, and write at most six lines with " +
  "`bun Metrics/tools/exo.js week report --write --text \"...\"`: the week in numbers with the Focus result, what he said against what happened, " +
  "what is not moving, and one question back to him. If the facts show the report is already written, do nothing. Change nothing else.";

export const REPORT_TOOLS = ["Bash(bun Metrics/tools/exo.js --json week report --facts)", "Bash(bun Metrics/tools/exo.js week report --write:*)", "Skill"];

function env(): NodeJS.ProcessEnv {
  return process.env;
}

function dirs(): { agents: string; logs: string } {
  const home = env().HOME ?? "~";
  return {
    agents: env().EXO_LAUNCHAGENTS_DIR ?? join(home, "Library", "LaunchAgents"),
    logs: env().EXO_LOG_DIR ?? join(home, "Library", "Logs", "exo"),
  };
}

function launchctl(): string {
  return env().EXO_LAUNCHCTL ?? "/bin/launchctl";
}

function domain(): string {
  return `gui/${process.getuid?.() ?? 501}`;
}

function which(cmd: string): string | null {
  const r = spawnSync("/bin/sh", ["-c", `command -v ${cmd}`], { encoding: "utf8", env: env() });
  const p = r.stdout.trim();
  return r.status === 0 && p !== "" ? p : null;
}

function xml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The shell command of a job: the run, its output, and the exit line, appended to the log. */
function wrapped(command: string, log: string): string {
  return `{ echo "exo-schedule: start at $(date -u +%Y-%m-%dT%H:%M:%SZ)"; ${command}; echo "exo-schedule: exit $? at $(date -u +%Y-%m-%dT%H:%M:%SZ)"; } >> ${shellQuote(log)} 2>&1`;
}

export type Binaries = { bun: string; claude: string | null };

/** The two job definitions, as plist text. */
export function renderJobs(vault: string, bins: Binaries, d = dirs()): { job: Job; text: string }[] {
  const path = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin", join(env().HOME ?? "", ".bun", "bin"), join(env().HOME ?? "", ".local", "bin")].join(":");
  const exo = `${shellQuote(bins.bun)} ${shellQuote(join(vault, "Metrics", "tools", "exo.js"))} --vault ${shellQuote(vault)}`;
  const refreshLog = join(d.logs, "refresh.log");
  const reportLog = join(d.logs, "report.log");
  const claude = bins.claude ?? "claude";
  const report = [shellQuote(claude), "-p", shellQuote(REPORT_PROMPT), "--allowedTools", ...REPORT_TOOLS.map(shellQuote)].join(" ");
  const plist = (label: string, command: string, schedule: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by "exo schedule install"; do not edit by hand: run it again instead. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>${xml(command)}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(vault)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(path)}</string>
    <key>HOME</key>
    <string>${xml(env().HOME ?? "")}</string>
  </dict>
${schedule}
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
`;
  return [
    {
      job: { label: JOBS.refresh, name: "refresh", plist: join(d.agents, `${JOBS.refresh}.plist`), log: refreshLog },
      text: plist(JOBS.refresh, wrapped(`${exo} plan refresh`, refreshLog), "  <key>StartInterval</key>\n  <integer>3600</integer>\n  <key>RunAtLoad</key>\n  <true/>"),
    },
    {
      job: { label: JOBS.report, name: "report", plist: join(d.agents, `${JOBS.report}.plist`), log: reportLog },
      text: plist(
        JOBS.report,
        wrapped(`cd ${shellQuote(vault)} && ${report}`, reportLog),
        "  <key>StartCalendarInterval</key>\n  <dict>\n    <key>Weekday</key>\n    <integer>0</integer>\n    <key>Hour</key>\n    <integer>22</integer>\n    <key>Minute</key>\n    <integer>0</integer>\n  </dict>",
      ),
    },
  ];
}

export type JobStatus = { label: string; loaded: boolean; lastStart: string | null; lastExit: number | null; lastEnd: string | null; next: string | null; log: string };

/** The last run of a job, read from its log. */
export function lastRun(logText: string): { lastStart: string | null; lastExit: number | null; lastEnd: string | null } {
  let lastStart: string | null = null;
  let lastExit: number | null = null;
  let lastEnd: string | null = null;
  for (const line of logText.split("\n")) {
    const s = /^exo-schedule: start at (\S+)$/.exec(line);
    if (s) lastStart = s[1]!;
    const m = EXIT_LINE_RE.exec(line);
    if (m) {
      lastExit = Number(m[1]);
      lastEnd = m[2]!;
    }
  }
  return { lastStart, lastExit, lastEnd };
}

/** The next run: an hour after the last refresh; the next Sunday 22:00 (local) for the report. */
export function nextRun(name: "refresh" | "report", now: Date, lastStart: string | null): string {
  if (name === "refresh") {
    const base = lastStart === null ? now.getTime() : Math.max(Date.parse(lastStart) + 3_600_000, now.getTime());
    return new Date(base).toISOString();
  }
  const d = new Date(now);
  d.setHours(22, 0, 0, 0);
  const add = (7 - d.getDay()) % 7;
  d.setDate(d.getDate() + add);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 7);
  return d.toISOString();
}

async function guard(ctx: Context): Promise<void> {
  if (!(await isNoteEditor(ctx)))
    throw new EnvironmentError("this clone does not edit notes (git config --local exo.editNotes is not true): the scheduled jobs run on the Mac. Nothing installed.", {
      code: "not-note-editor",
    });
  if (process.platform !== "darwin" && env().EXO_LAUNCHCTL === undefined) throw new EnvironmentError("the scheduled jobs use launchd, which only the Mac has. Nothing installed.", { code: "not-a-mac" });
}

function loaded(label: string): boolean {
  return spawnSync(launchctl(), ["print", `${domain()}/${label}`], { stdio: "ignore" }).status === 0;
}

export async function run(ctx: Context, argv: string[]): Promise<number> {
  const sub = argv[0];
  if (sub === "--help" || sub === "-h" || sub === undefined) {
    ctx.print(HELP);
    return sub === undefined ? 1 : 0;
  }
  const a = parseArgs(argv.slice(1), { flags: ["dry-run"], command: `schedule ${sub}` });
  const vault = resolve(ctx.root);
  if (sub === "install") {
    const bun = which("bun") ?? process.execPath;
    const claude = which("claude");
    const jobs = renderJobs(vault, { bun, claude });
    if (a.flags.has("dry-run")) {
      if (ctx.json) ctx.printJson({ status: "ok", dryRun: true, jobs: jobs.map((j) => ({ ...j.job, text: j.text })) });
      else for (const j of jobs) ctx.print(`# ${j.job.plist}\n${j.text}`);
      return 0;
    }
    await guard(ctx);
    if (claude === null) ctx.warn("warning: claude is not on the PATH; the report job will look for it at run time");
    const d = dirs();
    mkdirSync(d.agents, { recursive: true });
    mkdirSync(d.logs, { recursive: true });
    for (const j of jobs) {
      if (loaded(j.job.label)) spawnSync(launchctl(), ["bootout", `${domain()}/${j.job.label}`], { stdio: "ignore" });
      writeFileSync(j.job.plist, j.text);
      try {
        execFileSync(launchctl(), ["bootstrap", domain(), j.job.plist], { stdio: ["ignore", "ignore", "pipe"] });
      } catch (e) {
        const err = (e as { stderr?: Buffer }).stderr?.toString().trim() ?? String(e);
        throw new EnvironmentError(`launchctl bootstrap ${j.job.label} failed: ${err}`, { code: "launchctl-failed" });
      }
    }
    if (ctx.json) ctx.printJson({ status: "ok", installed: jobs.map((j) => j.job) });
    else {
      for (const j of jobs) ctx.print(`Installed ${j.job.label}: ${j.job.plist} (log ${j.job.log})`);
      ctx.print("The refresh runs now and every hour; the report on Sunday at 22:00, or on wake when the Mac slept through it.");
    }
    return 0;
  }
  if (sub === "remove") {
    await guard(ctx);
    const removed: string[] = [];
    for (const j of renderJobs(vault, { bun: "bun", claude: null })) {
      if (loaded(j.job.label)) spawnSync(launchctl(), ["bootout", `${domain()}/${j.job.label}`], { stdio: "ignore" });
      if (existsSync(j.job.plist)) {
        rmSync(j.job.plist);
        removed.push(j.job.label);
      }
    }
    if (ctx.json) ctx.printJson({ status: "ok", removed });
    else ctx.print(removed.length ? `Removed ${removed.join(", ")}.` : "Nothing was installed.");
    return 0;
  }
  if (sub === "status") {
    const now = ctx.now();
    const rows: JobStatus[] = renderJobs(vault, { bun: "bun", claude: null }).map((j) => {
      const log = existsSync(j.job.log) ? readFileSync(j.job.log, "utf8") : "";
      const last = lastRun(log);
      const isLoaded = loaded(j.job.label);
      return { label: j.job.label, loaded: isLoaded, ...last, next: isLoaded ? nextRun(j.job.name as "refresh" | "report", now, last.lastStart) : null, log: j.job.log };
    });
    if (ctx.json) ctx.printJson({ status: "ok", jobs: rows });
    else
      for (const r of rows)
        ctx.print(
          `${r.label}: ${r.loaded ? "loaded" : "not loaded"}; ${r.lastEnd === null ? "never ran" : `last run ended ${r.lastEnd} with exit ${r.lastExit}${r.lastExit === 0 ? " (success)" : " (failed: see the log)"}`}${r.next ? `; next ${r.next}` : ""}`,
        );
    return 0;
  }
  throw new UsageError(`unknown subcommand "${sub}" for exo schedule; run exo schedule --help`);
}
