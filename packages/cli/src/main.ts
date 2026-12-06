#!/usr/bin/env bun
// exo: argument parsing and dispatch.
//
// Global flags (recognised anywhere before a literal "--"; removed before the command sees argv):
//   --vault <path> | --vault=<path>   vault root (default: git top level of the current directory)
//   --json                            machine output; errors become {"status":"error",...}
//   --help, -h                        without a command: global usage. After a command it is
//                                     passed through to the command.
//   --version                         prints "exo <version>"
//
// Each command lives in commands/<name>.ts and exports run(ctx, argv): Promise<number>.
// Replacing a command file never requires editing this file.
//
// Exit codes: 0 done, 1 usage/validation (UsageError), 2 environment (EnvironmentError,
// and any unexpected internal error).

import { createContext, type Context, type Output } from "./context.ts";
import { describeError, EXIT_OK, EXIT_USAGE, UsageError } from "./errors.ts";
import { VERSION } from "./version.ts";

export interface CommandModule {
  run(ctx: Context, argv: string[]): Promise<number>;
}
export type CommandLoader = () => Promise<CommandModule>;

/** Command name -> lazy module. `hooks`, `import`, `panels`, `alias`, `entity`, `plan`, `task` and `week` receive their subcommand in argv. */
export const COMMANDS: Record<string, CommandLoader> = {
  log: () => import("./commands/log.ts"),
  confirm: () => import("./commands/confirm.ts"),
  undo: () => import("./commands/undo.ts"),
  fix: () => import("./commands/fix.ts"),
  alias: () => import("./commands/alias.ts"),
  entity: () => import("./commands/entity.ts"),
  query: () => import("./commands/query.ts"),
  status: () => import("./commands/status.ts"),
  check: () => import("./commands/check.ts"),
  hooks: () => import("./commands/hooks.ts"),
  import: () => import("./commands/import.ts"),
  metrics: () => import("./commands/metrics.ts"),
  entities: () => import("./commands/entities.ts"),
  panel: () => import("./commands/panel.ts"),
  panels: () => import("./commands/panels.ts"),
  plan: () => import("./commands/plan.ts"),
  task: () => import("./commands/task.ts"),
  week: () => import("./commands/week.ts"),
  tracker: () => import("./commands/tracker.ts"),
  schedule: () => import("./commands/schedule.ts"),
};

export const USAGE = `exo ${VERSION}: the metrics event log and the plan of an Obsidian vault

Usage: exo [--vault <path>] [--json] <command> [args]

Commands:
  log [--dry-run] [--no-sync]                     log one JSON batch from stdin
  confirm <proposal-id> [--no-sync]               apply a parked batch
  undo <capture-id|last> [--text "..." [--dedupe <key>]] [--no-sync]
  undo --event <event-id>... [--text "..." [--dedupe <key>]] [--no-sync]
                                                  delete single events
  fix <event-id> key=value... [--text "..." [--dedupe <key>]] [--no-sync]
                                                  correct one event (key= removes an attribute)
  alias add <metric> "<alias>" "<entity or metric>" [--text "..."] [--no-sync]
  alias rm <metric> "<alias>" ["<entity or metric>"] [--text "..."] [--no-sync]
  entity merge <metric> "<from>" "<into>" [--text "..."] [--no-sync]
  entity unmerge <metric> "<from>" [--text "..."] [--no-sync]
  entity rename <metric> "<old>" "<new>" [--text "..."] [--no-sync]
  entity set <metric> "<name>" [description="..."] [<facet>=<value>...] [--text "..."] [--no-sync]
  query "<sql>" [--limit N] [--timeout <seconds>] read-only SQL over the resolved views
  status [--period week|month]                    progress against goals
  check [--staged] [--strict]                     validate event and registry files
  hooks install [--force]                         install the pre-commit hook
  import wetware <export.json> [--dry-run] [--no-sync] [--map "<name>=<metric id>"]...
  metrics                                         list metrics
  entities [--metric <id>]                        list entities
  panel <note-path>#<index|title> [--timeout <seconds>]
                                                  run one exo panel of a note, print its rows
  panels fill [--dry-run]                         add default panels to metric notes that have none

Plan (exo <group> --help for details):
  plan [goals|projects|quarter|month|show|check|review|tasks|inventory]
                                                  read the plan: vision, year, quarter, month, projects, tasks
  plan new|adopt|set|milestone|period|ignore|retire|move ...
                                                  change plan notes (note-editing clone only)
  task add|done|start|drop|reopen|move|sweep|import ...
                                                  add, change and move tasks (note-editing clone only)
  plan delegated [--by person|project|state] [--attention]
                                                  delegated tickets and tasks, attention first
  plan refresh [--dry-run] [--max-writes N]       the hourly refresh: trackers, writes, lines, sweep, blocks, Home
  week new [--dry-run]                            create next week's note, carrying open tasks
  week report --facts | --write                   the Sunday accountability report
  tracker pull|ingest|status|create|update ...    read Linear, Jira and Notion into the log; tickets on request
  schedule install|remove|status                  the hourly refresh and the Sunday report under launchd (Mac)

Global flags: --vault <path>, --json, --help, --version
Exit codes: 0 done, 1 invalid input or failed check, 2 environment problem.`;

export interface GlobalArgs {
  vault?: string;
  json: boolean;
  help: boolean;
  version: boolean;
  command?: string;
  /** Command arguments, global flags removed. */
  rest: string[];
}

/** Parses global flags. Throws UsageError for a malformed global flag. */
export function parseGlobalArgs(argv: readonly string[]): GlobalArgs {
  const out: GlobalArgs = { json: false, help: false, version: false, rest: [] };
  let i = 0;
  let terminated = false;
  for (; i < argv.length; i++) {
    const a = argv[i]!;
    if (terminated) {
      out.rest.push(a);
      continue;
    }
    if (a === "--") {
      terminated = true;
      if (out.command !== undefined) out.rest.push(a);
      continue;
    }
    if (a === "--json") out.json = true;
    else if (a === "--version") out.version = true;
    else if (a === "--vault") {
      const v = argv[i + 1];
      if (v === undefined || v === "") throw new UsageError("--vault needs a path");
      out.vault = v;
      i++;
    } else if (a.startsWith("--vault=")) {
      const v = a.slice("--vault=".length);
      if (!v) throw new UsageError("--vault needs a path");
      out.vault = v;
    } else if ((a === "--help" || a === "-h") && out.command === undefined) out.help = true;
    else if (out.command === undefined) {
      if (a.startsWith("-") && a !== "-") throw new UsageError(`unknown global option ${a}`);
      out.command = a;
    } else out.rest.push(a);
  }
  return out;
}

export interface MainOptions {
  /** Command table (tests inject extra commands). Defaults to COMMANDS. */
  commands?: Record<string, CommandLoader>;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stdout?: Output;
  stderr?: Output;
}

const processOut: Output = { write: (t) => void process.stdout.write(t) };
const processErr: Output = { write: (t) => void process.stderr.write(t) };

/** Runs exo with `argv` (without "bun main.ts"); returns the exit code. Never throws. */
export async function runMain(argv: readonly string[], opts: MainOptions = {}): Promise<number> {
  const stdout = opts.stdout ?? processOut;
  const stderr = opts.stderr ?? processErr;
  const commands = opts.commands ?? COMMANDS;
  let json = argv.includes("--json");
  try {
    const args = parseGlobalArgs(argv);
    json = args.json;
    if (args.version) {
      stdout.write(`exo ${VERSION}\n`);
      return EXIT_OK;
    }
    if (args.help) {
      stdout.write(`${USAGE}\n`);
      return EXIT_OK;
    }
    if (args.command === undefined) {
      throw new UsageError(`no command given\n\n${USAGE}`);
    }
    const loader = Object.hasOwn(commands, args.command) ? commands[args.command] : undefined;
    if (!loader) throw new UsageError(`unknown command "${args.command}"; run exo --help`);
    const mod = await loader();
    const ctx = await createContext({
      ...(args.vault === undefined ? {} : { vault: args.vault }),
      json: args.json,
      ...(opts.cwd === undefined ? {} : { cwd: opts.cwd }),
      ...(opts.env === undefined ? {} : { env: opts.env }),
      stdout,
      stderr,
    });
    const code = await mod.run(ctx, args.rest);
    return Number.isInteger(code) ? code : EXIT_USAGE;
  } catch (err) {
    const d = describeError(err);
    if (json) {
      stdout.write(
        `${JSON.stringify({
          status: "error",
          error: d.kind,
          message: d.message,
          ...(d.code === undefined ? {} : { code: d.code }),
          ...(d.details === undefined ? {} : { details: d.details }),
        })}\n`,
      );
    } else {
      stderr.write(`exo: ${d.message}\n`);
    }
    return d.exitCode;
  }
}

if (import.meta.main) {
  process.exitCode = await runMain(process.argv.slice(2));
}
