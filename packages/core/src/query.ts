// Validation and execution of user SQL. Two layers protect the data: this validator (a tokenizer,
// not regexes over raw text) and `PRAGMA query_only = ON` set when the database is built.

import type { Database, SqlValue } from "sql.js";
import type { Problem, Result } from "./types.ts";

export const DEFAULT_ROW_LIMIT = 1000;

type TokenKind = "word" | "string" | "ident" | "comment" | "space" | "param" | "punct";
type Token = { kind: TokenKind; text: string; start: number; end: number };

const FORBIDDEN = new Set([
  "INSERT", "UPDATE", "DELETE", "DROP", "CREATE", "ALTER", "ATTACH", "DETACH", "PRAGMA", "VACUUM",
  "REINDEX", "ANALYZE", "BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE",
]);

function problem(code: string, message: string): Result<never> {
  const p: Problem = { severity: "error", code, message };
  return { ok: false, problems: [p] };
}

function isWordChar(c: string): boolean {
  return /[A-Za-z0-9_$]/.test(c) || c.charCodeAt(0) > 127;
}

/** Splits SQL into tokens. Returns an error message for an unterminated string, identifier or comment. */
function tokenize(sql: string): { tokens: Token[] } | { error: string } {
  const tokens: Token[] = [];
  let i = 0;
  const n = sql.length;
  const push = (kind: TokenKind, start: number, end: number): void => {
    tokens.push({ kind, text: sql.slice(start, end), start, end });
  };
  while (i < n) {
    const c = sql[i]!;
    const start = i;
    if (/\s/.test(c)) {
      while (i < n && /\s/.test(sql[i]!)) i++;
      push("space", start, i);
    } else if (c === "-" && sql[i + 1] === "-") {
      while (i < n && sql[i] !== "\n") i++;
      push("comment", start, i);
    } else if (c === "/" && sql[i + 1] === "*") {
      const close = sql.indexOf("*/", i + 2);
      if (close < 0) return { error: "unterminated /* comment" };
      i = close + 2;
      push("comment", start, i);
    } else if (c === "'" || c === '"' || c === "`" || c === "[") {
      const closer = c === "[" ? "]" : c;
      i++;
      for (;;) {
        if (i >= n) return { error: `unterminated ${c === "'" ? "string literal" : "quoted identifier"}` };
        if (sql[i] === closer) {
          // Doubled quote is an escape; brackets have no escape.
          if (closer !== "]" && sql[i + 1] === closer) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      push(c === "'" ? "string" : "ident", start, i);
    } else if ((c === ":" || c === "@" || c === "$") && i + 1 < n && isWordChar(sql[i + 1]!)) {
      i++;
      while (i < n && isWordChar(sql[i]!)) i++;
      push("param", start, i);
    } else if (isWordChar(c)) {
      while (i < n && isWordChar(sql[i]!)) i++;
      push("word", start, i);
    } else {
      i++;
      push("punct", start, i);
    }
  }
  return { tokens };
}

/**
 * Accepts exactly one `SELECT` or `WITH … SELECT` statement and returns it cleaned (leading and
 * trailing whitespace, comments and one trailing semicolon removed). Otherwise returns a problem
 * naming what was refused.
 */
export function validateQuery(sql: string): Result<string> {
  const lexed = tokenize(sql);
  if ("error" in lexed) return problem("bad-sql", `cannot read the query: ${lexed.error}`);
  const sig = lexed.tokens.filter((t) => t.kind !== "space" && t.kind !== "comment");
  if (sig.length === 0) return problem("empty-query", "the query is empty");

  const last = sig[sig.length - 1]!;
  const body = last.kind === "punct" && last.text === ";" ? sig.slice(0, -1) : sig;
  if (body.length === 0) return problem("empty-query", "the query is empty");
  if (body.some((t) => t.kind === "punct" && t.text === ";"))
    return problem("multiple-statements", "only one statement is allowed (found a second one after ';')");

  const first = body[0]!;
  const firstWord = first.kind === "word" ? first.text.toUpperCase() : "";
  if (firstWord !== "SELECT" && firstWord !== "WITH")
    return problem("not-select", `only SELECT or WITH … SELECT is allowed, found ${JSON.stringify(first.text)}`);

  for (let i = 0; i < body.length; i++) {
    const t = body[i]!;
    if (t.kind !== "word") continue;
    const w = t.text.toUpperCase();
    if (FORBIDDEN.has(w)) return problem("forbidden-keyword", `keyword ${w} is not allowed in a read-only query`);
    if (w === "REPLACE") {
      const next = body[i + 1];
      if (!(next && next.kind === "punct" && next.text === "("))
        return problem("forbidden-keyword", "keyword REPLACE is not allowed as a statement (the replace() function is fine)");
    }
  }
  return { ok: true, value: sql.slice(first.start, body[body.length - 1]!.end) };
}

/**
 * The named parameters `sql` uses (`:name`, `@name`, `$name`, prefix included), in order of first
 * use, ignoring strings, quoted identifiers and comments. Empty when the SQL cannot be tokenized
 * (the validator reports that).
 */
export function queryParameters(sql: string): string[] {
  const lexed = tokenize(sql);
  if ("error" in lexed) return [];
  const seen = new Set<string>();
  for (const t of lexed.tokens) if (t.kind === "param") seen.add(t.text);
  return [...seen];
}

export type QueryParams = Record<string, string | number | boolean | null | undefined>;

export type QueryResult = { columns: string[]; rows: unknown[][]; truncated: boolean };

/**
 * Validates and runs `sql` on `db` with at most `limit` rows (default 1000). Named parameters bind
 * as `:name` (a key without a `:`, `@` or `$` prefix is bound as `:key`); nothing is spliced into
 * the SQL. Fetches limit + 1 rows to know whether the result was truncated. SQLite errors come back
 * as a problem.
 */
export function runQuery(
  db: Database,
  sql: string,
  opts: { limit?: number; params?: QueryParams } = {},
): Result<QueryResult> {
  const limit = opts.limit ?? DEFAULT_ROW_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) return problem("bad-limit", `limit must be a positive integer, got ${limit}`);
  const valid = validateQuery(sql);
  if (!valid.ok) return valid;

  let stmt: ReturnType<Database["prepare"]> | undefined;
  try {
    stmt = db.prepare(valid.value);
    if (opts.params) {
      const bound: Record<string, SqlValue> = {};
      for (const [k, v] of Object.entries(opts.params)) {
        const key = /^[:@$]/.test(k) ? k : `:${k}`;
        bound[key] = typeof v === "boolean" ? (v ? 1 : 0) : (v ?? null);
      }
      stmt.bind(bound);
    }
    const columns = stmt.getColumnNames();
    const rows: unknown[][] = [];
    let truncated = false;
    while (stmt.step()) {
      if (rows.length >= limit) {
        truncated = true;
        break;
      }
      rows.push(stmt.get());
    }
    return { ok: true, value: { columns, rows, truncated } };
  } catch (e) {
    return problem("sql-error", e instanceof Error ? e.message : String(e));
  } finally {
    stmt?.free();
  }
}
