// Seeds event and registry files into a test vault with the core builders, without `exo log`.

import { buildCapture, buildDelete, buildEvent, buildSupersede, serializeRecords, type AnyRecord, type EventRecord } from "@exoglia/core";
import { createUlidFactory } from "@exoglia/core";
import type { TestVault } from "./vault.ts";

let counter = 0;
const nextId = createUlidFactory({ now: () => Date.UTC(2026, 10, 19, 16, 0, 0) + counter++, random: (b) => b.fill(0) });
export const newId = (): string => nextId();

function unwrap<T>(r: { ok: true; value: T } | { ok: false; problems: { message: string }[] }): T {
  if (!r.ok) throw new Error(r.problems.map((p) => p.message).join("; "));
  return r.value;
}

export const RECORDED = "2026-11-23T09:00:00.000Z";

/** An event at `ts` (default: noon UTC of `date`) in Europe/Kyiv. */
export function ev(o: { metric: string; date?: string; ts?: string; value?: number; attrs?: Record<string, unknown>; src?: string; id?: string; tz?: string }): EventRecord {
  return unwrap(
    buildEvent({
      id: o.id ?? newId(),
      ts: o.ts ?? `${o.date ?? "2026-11-23"}T10:00:00.000Z`,
      tz: o.tz ?? "Europe/Kyiv",
      recorded_at: RECORDED,
      metric: o.metric,
      ...(o.value === undefined ? {} : { value: o.value }),
      attrs: o.attrs ?? {},
      src: o.src ?? "mac",
    }),
  );
}

export const cap = (text: string, src = "mac"): AnyRecord => unwrap(buildCapture({ id: newId(), recorded_at: RECORDED, src, text }));
export const supersede = (event: EventRecord, src = "mac"): AnyRecord => unwrap(buildSupersede({ id: newId(), recorded_at: RECORDED, src, event }));
export const del = (target: string, src = "mac"): AnyRecord => unwrap(buildDelete({ id: newId(), recorded_at: RECORDED, src, target }));

/** Writes records as Metrics/events/<month>/<writer>.jsonl, then commits so the tree is clean. */
export function seedEvents(v: TestVault, records: AnyRecord[], opts: { writer?: string; month?: string } = {}): void {
  const writer = opts.writer ?? "mac";
  v.write(`Metrics/events/${opts.month ?? "2026-11"}/${writer}.jsonl`, serializeRecords(records));
  commit(v);
}

export function entityLine(o: { metric: string; kind: string; name: string; tags?: string[]; aliases?: string[] }): string {
  return JSON.stringify({ kind: "entity", id: newId(), recorded_at: RECORDED, src: "mac", metric: o.metric, entity_kind: o.kind, name: o.name, tags: o.tags ?? [], aliases: o.aliases ?? [] });
}
export function aliasLine(o: { alias: string; metric: string; kind: string; name: string }): string {
  return JSON.stringify({ kind: "alias", id: newId(), recorded_at: RECORDED, src: "mac", alias: o.alias, metric: o.metric, entity_kind: o.kind, name: o.name });
}

export function seedRegistry(v: TestVault, lines: string[], writer = "mac"): void {
  v.write(`Metrics/registry/${writer}.jsonl`, lines.map((l) => `${l}\n`).join(""));
  commit(v);
}

export function commit(v: TestVault): void {
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", "seed data"]);
}

/** Everything a read-only command must leave alone: git status, HEAD and the bytes of Metrics/. */
export function snapshot(v: TestVault): string {
  const files = v.git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter(Boolean).sort();
  return [v.git(["status", "--porcelain"]), v.git(["rev-parse", "HEAD"]), ...files.map((f) => `${f}\n${v.read(f)}`)].join("\n--\n");
}
