// Parked batches waiting for `exo confirm`: `<git-dir>/exo/pending/<proposal-id>.json`.
// Machine-local (inside the git dir, never committed), valid 24 h. Callers hold the clone lock
// while they read or write here. Expired files are deleted whenever the directory is touched.
//
// A proposal goes through three states, all in the same file:
//   parked       a question nobody has answered yet
//   in progress  `applying` is set: an `exo confirm` started writing it (set durably before the
//                first write). Only such a proposal is completed by an `exo log` of the same
//                request (see commands/log.ts).
//   done         the file is replaced by `<proposal-id>.done.json`, a small record {proposal,
//                done: true, capture, events, completed_at, expires_at, dedupe} kept until the
//                proposal's original expiry, so a repeated `exo confirm` answers "already
//                logged" instead of "unknown".

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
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
  /**
   * Set (to the instant) by `exo confirm` when it starts applying the proposal, before its first
   * write: the proposal is "in progress" from then on.
   */
  applying?: string;
}

/** What is left of a completed proposal until its original expiry. */
export interface DoneProposal {
  version: number;
  proposal: string;
  done: true;
  /** The capture its events are logged under. */
  capture: string;
  /** Number of events of that capture. */
  events: number;
  dedupe: string | null;
  completed_at: string;
  expires_at: string;
}

export function pendingDir(gitDir: string): string {
  return join(gitDir, "exo", "pending");
}

export function pendingPath(gitDir: string, proposal: string): string {
  return join(pendingDir(gitDir), `${proposal}.json`);
}

/** The record of a completed proposal. */
export function donePath(gitDir: string, proposal: string): string {
  return join(pendingDir(gitDir), `${proposal}.done.json`);
}

function parseAny(text: string): PendingBatch | DoneProposal | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown>;
    if (typeof v !== "object" || v === null || typeof v.proposal !== "string" || !isUlid(v.proposal) || typeof v.expires_at !== "string") return null;
    if (v.done === true) return typeof v.capture === "string" ? (v as unknown as DoneProposal) : null;
    return Array.isArray(v.decisions) ? (v as unknown as PendingBatch) : null;
  } catch {
    return null;
  }
}

function parsePending(text: string): PendingBatch | null {
  const p = parseAny(text);
  return p === null || "done" in p ? null : p;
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
    let p: PendingBatch | DoneProposal | null = null;
    try {
      p = parseAny(readFileSync(path, "utf8"));
    } catch {
      p = null;
    }
    if (p === null || expired(p, now)) {
      rmSync(path, { force: true });
      removed.push(f.replace(/(\.done)?\.json$/, ""));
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

/** Writes text to the proposal's file atomically and durably (temp file, fsync, rename). */
function writeDurably(path: string, text: string): string {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  try {
    const dfd = openSync(dir, "r");
    try {
      fsyncSync(dfd);
    } finally {
      closeSync(dfd);
    }
  } catch {
    /* directory fsync is best effort */
  }
  return path;
}

/** Writes a pending file atomically and durably, creating the directory. */
export function writePending(gitDir: string, p: PendingBatch): string {
  return writeDurably(pendingPath(gitDir, p.proposal), `${JSON.stringify(p, null, 2)}\n`);
}

/** Replaces a proposal's file by its "done" record (kept until the proposal's original expiry). */
export function markDone(gitDir: string, p: PendingBatch, capture: string, events: number, now: Date): void {
  const d: DoneProposal = {
    version: PENDING_VERSION,
    proposal: p.proposal,
    done: true,
    capture,
    events,
    dedupe: p.dedupe,
    completed_at: now.toISOString(),
    expires_at: p.expires_at,
  };
  writeDurably(donePath(gitDir, p.proposal), `${JSON.stringify(d, null, 2)}\n`);
  rmSync(pendingPath(gitDir, p.proposal), { force: true });
}

/**
 * Reads a proposal for `exo confirm`: a pending batch, or the record of a completed one. Throws
 * UsageError (exit 1) for a malformed id, an unknown id or an expired proposal (the expired file
 * is deleted).
 */
export function readProposal(gitDir: string, proposal: string, now: Date): PendingBatch | DoneProposal {
  if (!isUlid(proposal))
    throw new UsageError(`"${proposal}" is not a proposal id (expected the 26-character id printed by exo log); nothing written`, {
      code: "bad-proposal-id",
    });
  let path = pendingPath(gitDir, proposal);
  let text: string;
  try {
    if (!existsSync(path) && existsSync(donePath(gitDir, proposal))) path = donePath(gitDir, proposal);
    text = readFileSync(path, "utf8");
  } catch {
    purgeExpired(gitDir, now);
    throw new UsageError(
      `no pending proposal ${proposal} in this clone (it was never made here, was already confirmed, or expired); nothing written. Resend the batch with exo log`,
      { code: "unknown-proposal" },
    );
  }
  const p = parseAny(text);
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

/** A pending batch for `exo confirm` (a completed proposal counts as unknown here). */
export function readPending(gitDir: string, proposal: string, now: Date): PendingBatch {
  const p = readProposal(gitDir, proposal, now);
  if ("done" in p)
    throw new UsageError(`proposal ${proposal} was already applied (capture ${p.capture}); nothing written`, { code: "unknown-proposal" });
  return p;
}

export function isDone(p: PendingBatch | DoneProposal): p is DoneProposal {
  return "done" in p && p.done === true;
}

export function removePending(gitDir: string, proposal: string): void {
  rmSync(pendingPath(gitDir, proposal), { force: true });
}
