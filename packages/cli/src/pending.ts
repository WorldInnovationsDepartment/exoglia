// Parked batches waiting for `exo confirm`: `<git-dir>/exo/pending/<proposal-id>.json`.
// Machine-local (inside the git dir, never committed), valid 24 h. Callers hold the clone lock
// while they read or write here. Expired files are deleted whenever the directory is touched.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isUlid } from "@exoglia/core";
import type { Batch, Decision } from "./batch.ts";
import { UsageError } from "./errors.ts";

export const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
export const PENDING_VERSION = 1;

export interface PendingBatch {
  version: number;
  /** The proposal id (a ULID); also the file name. */
  proposal: string;
  /** Canonical instants. */
  created_at: string;
  expires_at: string;
  writer: string;
  /** Zone the events were planned in (batch `tz` or the clone default at log time). */
  tz: string;
  /** Instant used for events without `at` (the log time, so a late confirm keeps it). */
  event_now: string;
  /** The batch's `dedupe`, or null. */
  dedupe: string | null;
  /** The batch as validated by `parseBatch`. */
  batch: Batch;
  /** The questions and proposals the user is asked to confirm. */
  decisions: Decision[];
  /**
   * The capture id every `exo confirm` attempt of this proposal uses (minted by `exo log`), so an
   * interrupted confirm can be resumed without logging twice. Absent in files written by older
   * versions; `exo confirm` then mints one and writes it back before anything else.
   */
  capture?: string;
}

export function pendingDir(gitDir: string): string {
  return join(gitDir, "exo", "pending");
}

export function pendingPath(gitDir: string, proposal: string): string {
  return join(pendingDir(gitDir), `${proposal}.json`);
}

function parsePending(text: string): PendingBatch | null {
  try {
    const v = JSON.parse(text) as PendingBatch;
    if (typeof v !== "object" || v === null || !isUlid(v.proposal) || typeof v.expires_at !== "string" || !Array.isArray(v.decisions)) return null;
    return v;
  } catch {
    return null;
  }
}

function expired(p: Pick<PendingBatch, "expires_at">, now: Date): boolean {
  const t = Date.parse(p.expires_at);
  return !Number.isFinite(t) || t <= now.getTime();
}

/** Deletes expired (and unreadable) pending files; returns the proposal ids removed. */
export function purgeExpired(gitDir: string, now: Date): string[] {
  const dir = pendingDir(gitDir);
  if (!existsSync(dir)) return [];
  const removed: string[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    const path = join(dir, f);
    let p: PendingBatch | null = null;
    try {
      p = parsePending(readFileSync(path, "utf8"));
    } catch {
      p = null;
    }
    if (p === null || expired(p, now)) {
      rmSync(path, { force: true });
      removed.push(f.slice(0, -5));
    }
  }
  return removed;
}

/** All live pending batches (after purging expired ones). */
export function listPending(gitDir: string, now: Date): PendingBatch[] {
  purgeExpired(gitDir, now);
  const dir = pendingDir(gitDir);
  if (!existsSync(dir)) return [];
  const out: PendingBatch[] = [];
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith(".json")) continue;
    const p = parsePending(readFileSync(join(dir, f), "utf8"));
    if (p) out.push(p);
  }
  return out;
}

/** The live pending batches with this `dedupe` (oldest first). */
export function findByDedupe(gitDir: string, dedupe: string, now: Date): PendingBatch[] {
  return listPending(gitDir, now).filter((p) => p.dedupe === dedupe);
}

/**
 * The live pending batches parked for this same batch (oldest first): the same `dedupe` when the
 * batch has one, otherwise a batch without `dedupe` and with identical content. Logging the batch
 * completes them (`exo log`), and a resend of it is the same proposal.
 */
export function findMatching(gitDir: string, batch: Batch, now: Date): PendingBatch[] {
  if (batch.dedupe !== undefined) return findByDedupe(gitDir, batch.dedupe, now);
  const json = JSON.stringify(batch);
  return listPending(gitDir, now).filter((p) => p.dedupe === null && JSON.stringify(p.batch) === json);
}

/** Writes a pending file atomically (temp file + rename), creating the directory. */
export function writePending(gitDir: string, p: PendingBatch): string {
  const dir = pendingDir(gitDir);
  mkdirSync(dir, { recursive: true });
  const path = pendingPath(gitDir, p.proposal);
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(p, null, 2)}\n`);
  renameSync(tmp, path);
  return path;
}

/**
 * Reads a pending batch for `exo confirm`. Throws UsageError (exit 1) for a malformed id, an
 * unknown id or an expired proposal (the expired file is deleted).
 */
export function readPending(gitDir: string, proposal: string, now: Date): PendingBatch {
  if (!isUlid(proposal))
    throw new UsageError(`"${proposal}" is not a proposal id (expected the 26-character id printed by exo log); nothing written`, {
      code: "bad-proposal-id",
    });
  const path = pendingPath(gitDir, proposal);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    purgeExpired(gitDir, now);
    throw new UsageError(
      `no pending proposal ${proposal} in this clone (it was never made here, was already confirmed, or expired); nothing written. Resend the batch with exo log`,
      { code: "unknown-proposal" },
    );
  }
  const p = parsePending(text);
  if (p === null || p.proposal !== proposal) {
    rmSync(path, { force: true });
    throw new UsageError(`pending proposal ${proposal} is unreadable and was removed; nothing written. Resend the batch with exo log`, {
      code: "unknown-proposal",
    });
  }
  if (expired(p, now)) {
    purgeExpired(gitDir, now);
    throw new UsageError(`proposal ${proposal} expired at ${p.expires_at}; nothing written. Resend the batch with exo log`, {
      code: "expired-proposal",
    });
  }
  purgeExpired(gitDir, now);
  return p;
}

export function removePending(gitDir: string, proposal: string): void {
  rmSync(pendingPath(gitDir, proposal), { force: true });
}
