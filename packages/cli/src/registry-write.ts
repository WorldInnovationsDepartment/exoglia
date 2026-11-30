// Shared parts of the registry maintenance commands (`exo alias`, `exo entity`): argument
// parsing, the optional capture of the user's message, and the one locked write.
//
// Each command appends registry records only (plus, with --text, one capture record in this
// writer's event file that the registry records name), with ONE applyWrite under the clone lock,
// like every other writing command. A name that does not resolve writes nothing and the error
// lists the closest entities.

import { buildCapture, fold, type CaptureRecord, type Registry, type RegistryRecord, type Result } from "@exoglia/core";
import { closestNames } from "./batch.ts";
import type { Context } from "./context.ts";
import { UsageError } from "./errors.ts";
import { withLock } from "./lock.ts";
import { loadVault, type Vault } from "./store.ts";
import type { SyncResult } from "./sync.ts";
import { applyWrite, assertWritableRepo, newIds } from "./write.ts";

export interface RegistryArgs {
  /** Positional arguments, in order. */
  positional: string[];
  text?: string;
  noSync: boolean;
  help: boolean;
}

/** Parses `--text <message>`, `--no-sync`, `--help`; everything else is positional. */
export function parseRegistryArgs(argv: readonly string[], usage: string, command: string): RegistryArgs {
  const o: RegistryArgs = { positional: [], noSync: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--no-sync") o.noSync = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--text") {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${command}: --text needs a value\n${usage}`);
      o.text = v;
    } else if (a.startsWith("--text=")) o.text = a.slice("--text=".length);
    else if (a.startsWith("--")) throw new UsageError(`${command}: unknown option ${JSON.stringify(a)}\n${usage}`);
    else o.positional.push(a);
  }
  if (o.text !== undefined && o.text.trim() === "") throw new UsageError(`${command}: --text must not be empty\n${usage}`);
  return o;
}

export function must<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`exo built an invalid ${what}: ${r.problems.map((p) => p.message).join("; ")}`);
  return r.value;
}

/** What a command decided to write, built inside the lock. */
export interface RegistryChange<T> {
  records: RegistryRecord[];
  message: string;
  /** Anything the command wants to print afterwards. */
  result: T;
}

/** The capture of `--text`, built by `runRegistryWrite` before `build` runs (records name its id). */
export interface WriteEnv {
  vault: Vault;
  now: Date;
  writer: string;
  newId: () => string;
  /** The capture id of --text, when given. */
  capture?: string;
}

/**
 * Takes the lock, refuses an unwritable repository, loads the vault, lets `build` decide the
 * records (it throws UsageError to write nothing), then writes the capture (with --text) and the
 * records with one applyWrite.
 */
export async function runRegistryWrite<T>(
  ctx: Context,
  args: RegistryArgs,
  build: (env: WriteEnv) => RegistryChange<T>,
): Promise<{ result: T; sync: SyncResult; capture: string | null; records: RegistryRecord[] }> {
  const writer = await ctx.writerId();
  return withLock(ctx, async () => {
    await assertWritableRepo(ctx); // refuse before reading or writing anything
    const vault = loadVault(ctx.root);
    const now = ctx.now();
    const newId = newIds(ctx);
    let cap: CaptureRecord | undefined;
    if (args.text !== undefined) cap = must(buildCapture({ id: newId(), recorded_at: now.toISOString(), src: writer, text: args.text }), "capture record");
    const change = build({ vault, now, writer, newId, ...(cap === undefined ? {} : { capture: cap.id }) });
    // Nothing to change (the name already means that): write nothing, not even the capture.
    if (change.records.length === 0) cap = undefined;
    const res = await applyWrite(ctx, {
      writer,
      logRecords: cap === undefined ? [] : [cap],
      registryRecords: change.records,
      notes: [],
      message: change.message,
      noSync: args.noSync,
    });
    return { result: change.result, sync: res.sync, capture: cap?.id ?? null, records: change.records };
  });
}

/** The declared metric, or a UsageError naming the declared ones. */
export function metricOrThrow(reg: Registry, metric: string, command: string): NonNullable<ReturnType<Registry["metric"]>> {
  const def = reg.metric(metric);
  if (!def) throw new UsageError(`${command}: unknown metric ${JSON.stringify(metric)}; declared: ${reg.metrics.map((m) => m.metric).join(", ")}. Nothing written.`, { code: "unknown-metric" });
  return def;
}

/**
 * The live entity a name resolves to EXACTLY (merges followed), or a UsageError (code
 * `unknown-entity`) that lists the closest entities. Nothing is ever resolved by similarity.
 */
export function entityOrThrow(reg: Registry, metric: string, kind: string, name: string, command: string, role: string): NonNullable<ReturnType<Registry["canonicalEntity"]>> {
  const r = reg.resolveEntity(metric, name, kind);
  if (r.kind === "exact") return r.target;
  const what = r.kind === "close" && r.ambiguous ? `names more than one ${kind} of ${metric}` : `is not a known ${kind} of ${metric}`;
  throw new UsageError(`${command}: ${role} ${JSON.stringify(name)} ${what}; closest: ${closestNames(reg, metric, name, kind)}. Nothing written.`, { code: "unknown-entity" });
}

/** Live events of `metric` whose entity attribute resolves to `name` in `reg` (canonical name compared folded). */
export function countEventsUnder(vault: Vault, reg: Registry, metric: string, kind: string, name: string): number {
  const f = fold(name);
  let n = 0;
  for (const e of vault.log.events) {
    if (e.metric !== metric) continue;
    const v = e.attrs[kind];
    if (typeof v !== "string") continue;
    const c = reg.canonicalEntity(metric, v, kind);
    if (c !== undefined && fold(c.name) === f) n++;
  }
  return n;
}

export function quote(s: string): string {
  return `"${s}"`;
}
