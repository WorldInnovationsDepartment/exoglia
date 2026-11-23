// The single write path for JSONL files: one O_APPEND write per batch.
//
// - The batch text must be one or more complete lines: non-empty, ending with "\n", with no
//   blank (empty or whitespace-only) line. Anything else is rejected and nothing is written.
// - If the file exists, is non-empty and does not end with "\n", a "\n" is prefixed to the
//   batch, so the repair and the batch land in the same write and no two records share a line.
// - Exactly one write() call on a descriptor opened with O_APPEND; a short write is reported
//   as an error, never silently continued. fsync before close.
//
// It is meant to run under the clone lock, but it is also safe without it: concurrent
// appenders never tear or interleave lines because each batch is one O_APPEND write.
// (Without the lock, the newline repair itself is racy only for a file that is already
// missing its final newline; well-formed files never need it.)

import { closeSync, constants, fstatSync, fsyncSync, mkdirSync, openSync, readSync, writeSync } from "node:fs";
import { dirname } from "node:path";

export class AppendError extends Error {
  override readonly name = "AppendError";
}

export interface AppendResult {
  /** Bytes written by the single write call (including a repair newline). */
  bytes: number;
  /** True when a missing final newline was restored. */
  repairedNewline: boolean;
}

/** Throws AppendError unless `text` is one or more complete, non-blank lines. */
export function validateBatchText(text: string): void {
  if (typeof text !== "string" || text.length === 0) throw new AppendError("batch text is empty");
  if (!text.endsWith("\n")) throw new AppendError("batch text must end with a newline");
  const lines = text.slice(0, -1).split("\n");
  lines.forEach((line, i) => {
    if (line.trim() === "") throw new AppendError(`batch text has a blank line (line ${i + 1})`);
    if (line.includes("\r")) throw new AppendError(`batch text has a carriage return (line ${i + 1})`);
  });
}

/** Appends `text` to `filePath` with one O_APPEND write. See the module comment. */
export function appendBatch(filePath: string, text: string): AppendResult {
  validateBatchText(text);
  mkdirSync(dirname(filePath), { recursive: true });
  const fd = openSync(filePath, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT, 0o644);
  try {
    let repairedNewline = false;
    const size = fstatSync(fd).size;
    if (size > 0) {
      const last = Buffer.alloc(1);
      const n = readSync(fd, last, 0, 1, size - 1);
      if (n === 1 && last[0] !== 0x0a) repairedNewline = true;
    }
    const buf = Buffer.from(repairedNewline ? `\n${text}` : text, "utf8");
    const written = writeSync(fd, buf, 0, buf.length);
    if (written !== buf.length) {
      throw new AppendError(
        `short write to ${filePath}: ${written} of ${buf.length} bytes written; the file may end with a partial line`,
      );
    }
    fsyncSync(fd);
    return { bytes: written, repairedNewline };
  } finally {
    closeSync(fd);
  }
}
