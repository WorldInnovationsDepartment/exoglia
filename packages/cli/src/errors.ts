// Error classes shared by every module. The exit code is part of the error so that
// main.ts can map any thrown error without knowing where it came from.
//
//   UsageError        exit 1  invalid input, invalid arguments, failed validation or check
//   EnvironmentError  exit 2  no writer id, not a vault, lock timeout, git unusable, ...
//
// Anything else that escapes a command is a bug; main.ts reports it as an internal error
// with exit 2.

export const EXIT_OK = 0;
export const EXIT_USAGE = 1;
export const EXIT_ENV = 2;

export type ErrorKind = "usage" | "environment" | "internal";

export abstract class ExoError extends Error {
  abstract readonly exitCode: number;
  abstract readonly kind: ErrorKind;
  /** Machine-readable code (e.g. "no-writer", "lock-timeout"); optional. */
  readonly code: string | undefined;
  /** Extra structured data printed with `--json`. */
  readonly details: Record<string, unknown> | undefined;

  constructor(message: string, opts?: { code?: string; details?: Record<string, unknown>; cause?: unknown }) {
    super(message, opts?.cause === undefined ? undefined : { cause: opts.cause });
    this.code = opts?.code;
    this.details = opts?.details;
  }
}

/** Invalid input or a failed check. Exit code 1. */
export class UsageError extends ExoError {
  override readonly name = "UsageError";
  readonly exitCode = EXIT_USAGE;
  readonly kind = "usage" as const;
}

/** Environment problem: no writer id, not a vault, lock timeout, git failure. Exit code 2. */
export class EnvironmentError extends ExoError {
  override readonly name = "EnvironmentError";
  readonly exitCode = EXIT_ENV;
  readonly kind = "environment" as const;
}

/** Maps any thrown value to its exit code and printable form. */
export function describeError(err: unknown): {
  exitCode: number;
  kind: ErrorKind;
  message: string;
  code?: string;
  details?: Record<string, unknown>;
} {
  if (err instanceof ExoError) {
    return {
      exitCode: err.exitCode,
      kind: err.kind,
      message: err.message,
      ...(err.code === undefined ? {} : { code: err.code }),
      ...(err.details === undefined ? {} : { details: err.details }),
    };
  }
  const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
  return { exitCode: EXIT_ENV, kind: "internal", message: `internal error: ${message}` };
}
