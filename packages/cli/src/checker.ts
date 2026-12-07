// The logic of `exo check`: functions that take file contents (or a loaded vault) and return
// findings. No git, no process, no printing; commands/check.ts gathers the inputs and prints.
//
// Rules (docs/commands.md "exo check"):
//   file level   path shape (location, writer id in the name, iCloud artefacts), reader
//                problems, `src` equals the writer id of the file name, every `metric` is declared
//   whole log    dangling targets, duplicate ids, registry conflicts (merges included), events
//                whose entity name resolves to no entity: warnings only

import {
  parseEventFile,
  parseMetricNote,
  parseRegistryFile,
  parseTrackerLog,
  type AnyRecord,
  type Located,
  type Problem,
} from "@exoglia/core";
import { WRITER_ID_RE } from "./context.ts";
import { MONTH_DIR_RE } from "./files.ts";
import type { Vault } from "./store.ts";

export interface Finding {
  severity: "error" | "warning";
  /** Vault-relative POSIX path. */
  file?: string;
  /** 1-based line, when the finding concerns one. */
  line?: number;
  /** Short stable kebab-case identifier. */
  code: string;
  /** Human text WITHOUT the `file:line:` prefix. */
  message: string;
}

export interface Report {
  status: "ok" | "failed";
  /** Number of files looked at. */
  files: number;
  errors: Finding[];
  warnings: Finding[];
}

// ---------------------------------------------------------------------------------------------
// Findings

/** Removes the `file:line: ` / `file: ` prefix the core puts in front of its messages. */
export function stripLocation(message: string, file?: string, line?: number): string {
  if (file === undefined) return message;
  for (const prefix of [line === undefined ? undefined : `${file}:${line}: `, `${file}: `]) {
    if (prefix !== undefined && message.startsWith(prefix)) return message.slice(prefix.length);
  }
  return message;
}

/** A core `Problem` as a finding (severity can be overridden). */
export function fromProblem(p: Problem, severity: Finding["severity"] = p.severity): Finding {
  const f: Finding = { severity, code: p.code, message: stripLocation(p.message, p.file, p.line) };
  if (p.file !== undefined) f.file = p.file;
  if (p.line !== undefined) f.line = p.line;
  return f;
}

function finding(severity: Finding["severity"], code: string, file: string, line: number | undefined, message: string): Finding {
  const f: Finding = { severity, code, message };
  f.file = file;
  if (line !== undefined) f.line = line;
  return f;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Sorted by file, then line (no line first), then errors before warnings, then code. */
export function sortFindings(list: readonly Finding[]): Finding[] {
  return [...list].sort(
    (a, b) =>
      cmp(a.file ?? "", b.file ?? "") ||
      (a.line ?? 0) - (b.line ?? 0) ||
      cmp(a.severity, b.severity) ||
      cmp(a.code, b.code) ||
      cmp(a.message, b.message),
  );
}

// ---------------------------------------------------------------------------------------------
// Paths

/**
 * The finding for a path that is not an allowed metrics file. A name with a space is an iCloud
 * conflict copy (`mac 2.jsonl`), a `.<name>.icloud` file is an iCloud placeholder, anything else
 * is just unexpected. `reason` is the structural explanation for the third case.
 */
export function unexpectedFinding(path: string, reason: string): Finding {
  const clean = path.endsWith("/") ? path.slice(0, -1) : path;
  const base = clean.slice(clean.lastIndexOf("/") + 1);
  const inMetrics = clean.split("/").slice(2); // below Metrics/events or Metrics/registry
  if (inMetrics.some((s) => s.includes(" "))) {
    return finding(
      "error",
      "icloud-conflict-copy",
      path,
      undefined,
      `iCloud conflict copy (the name contains a space): "${base}". Compare it with the original, merge by hand if needed, then delete it`,
    );
  }
  if (base.endsWith(".icloud")) {
    return finding(
      "error",
      "icloud-placeholder",
      path,
      undefined,
      `iCloud placeholder (the file is not downloaded on this machine): "${base}". Let iCloud finish downloading, then run again`,
    );
  }
  return finding("error", "unexpected-file", path, undefined, `unexpected path: ${reason}`);
}

export type PathClass =
  | { kind: "events"; writer: string; month: string }
  /** `Plan/tracker/<YYYY-MM>/<writer>.jsonl`, the tracker log. */
  | { kind: "tracker"; writer: string; month: string }
  | { kind: "registry"; writer: string }
  /** `.gitkeep`: allowed and ignored. */
  | { kind: "keep" }
  /** Not under Metrics/events or Metrics/registry. */
  | { kind: "outside" }
  | { kind: "unexpected"; finding: Finding };

function writerOf(name: string): string | undefined {
  const m = /^(.+)\.jsonl$/.exec(name);
  return m && WRITER_ID_RE.test(m[1]!) ? m[1] : undefined;
}

function badName(name: string): string {
  return /\.jsonl$/.test(name) ? "file name is not a valid writer id" : "not a .jsonl file";
}

/** Classifies a vault-relative POSIX path by the layout rules. */
export function classifyPath(path: string): PathClass {
  const s = path.split("/");
  const bad = (reason: string): PathClass => ({ kind: "unexpected", finding: unexpectedFinding(path, reason) });
  if (s[0] === "Plan" && s[1] === "tracker" && s.length >= 3) {
    if (s.length === 3) return s[2] === ".gitkeep" ? { kind: "keep" } : bad("expected a YYYY-MM directory");
    if (!MONTH_DIR_RE.test(s[2]!)) return bad("directory name is not YYYY-MM");
    if (s.length > 4) return bad("nested too deep");
    const name = s[3]!;
    if (name === ".gitkeep") return { kind: "keep" };
    const writer = writerOf(name);
    return writer === undefined ? bad(badName(name)) : { kind: "tracker", writer, month: s[2]! };
  }
  if (s[0] !== "Metrics") return { kind: "outside" };
  if (s[1] === "events" && s.length >= 3) {
    if (s.length === 3) return s[2] === ".gitkeep" ? { kind: "keep" } : bad("expected a YYYY-MM directory");
    if (!MONTH_DIR_RE.test(s[2]!)) return bad("directory name is not YYYY-MM");
    if (s.length > 4) return bad("nested too deep");
    const name = s[3]!;
    if (name === ".gitkeep") return { kind: "keep" };
    const writer = writerOf(name);
    return writer === undefined ? bad(badName(name)) : { kind: "events", writer, month: s[2]! };
  }
  if (s[1] === "registry" && s.length >= 3) {
    if (s.length > 3) return bad("nested too deep");
    const name = s[2]!;
    if (name === ".gitkeep") return { kind: "keep" };
    const writer = writerOf(name);
    return writer === undefined ? bad(badName(name)) : { kind: "registry", writer };
  }
  return { kind: "outside" };
}

// ---------------------------------------------------------------------------------------------
// Records

/**
 * The per-record rules the reader cannot know: `src` equals the writer id of the file name (for a
 * supersede the OUTER record; the corrected event inside keeps the original event's `src`), and
 * every `metric` (also the one inside a supersede) is declared by a metric note.
 */
export function checkRecords(
  file: string,
  writer: string,
  records: readonly Located<AnyRecord>[],
  declared: ReadonlySet<string>,
): Finding[] {
  const out: Finding[] = [];
  const undeclared = (what: string, metric: string, line: number) =>
    out.push(finding("error", "undeclared-metric", file, line, `${what} uses metric "${metric}", which no note in Metrics/ declares`));
  for (const { record: r, line } of records) {
    if (r.src !== writer) {
      out.push(finding("error", "src-mismatch", file, line, `${r.kind} ${r.id} has src "${r.src}" but the file belongs to writer "${writer}"`));
    }
    switch (r.kind) {
      case "event":
        if (!declared.has(r.metric)) undeclared(`event ${r.id}`, r.metric, line);
        break;
      case "supersede":
        if (!declared.has(r.event.metric)) undeclared(`supersede ${r.id} (corrected event ${r.event.id})`, r.event.metric, line);
        break;
      case "capture":
      case "delete":
        break;
      default:
        if (!declared.has(r.metric)) undeclared(`${r.kind} record ${r.id}`, r.metric, line);
    }
  }
  return out;
}

/** The writer id of every expected file path, for a list of located records. */
function checkLocated(
  records: readonly Located<AnyRecord>[],
  writers: ReadonlyMap<string, string>,
  declared: ReadonlySet<string>,
): Finding[] {
  const byFile = new Map<string, Located<AnyRecord>[]>();
  for (const l of records) {
    const list = byFile.get(l.file);
    if (list) list.push(l);
    else byFile.set(l.file, [l]);
  }
  const out: Finding[] = [];
  for (const [file, list] of byFile) {
    const writer = writers.get(file);
    if (writer !== undefined) out.push(...checkRecords(file, writer, list, declared));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Metric notes

export interface NotesCheck {
  /** Metric ids declared by valid notes. */
  declared: Set<string>;
  /** Problems of invalid metric notes (severity error). */
  problems: Finding[];
}

/** Which metrics the notes declare, and which metric notes are invalid. */
export function checkNotes(notes: readonly { path: string; text: string }[]): NotesCheck {
  const declared = new Set<string>();
  const problems: Finding[] = [];
  for (const n of notes) {
    const r = parseMetricNote(n.path, n.text);
    if (r.kind === "metric") declared.add(r.def.metric);
    else if (r.kind === "invalid") for (const p of r.problems) problems.push(fromProblem(p, "error"));
  }
  return { declared, problems };
}

// ---------------------------------------------------------------------------------------------
// One file

/**
 * Checks one file given its path and its bytes (or text): the path rules, the reader problems,
 * `src` against the file name and declared metrics. Used for staged files, where the content is
 * read from the index. `.gitkeep` and paths outside Metrics/events and Metrics/registry yield
 * nothing.
 */
export function checkFileContent(path: string, content: string | Uint8Array, declared: ReadonlySet<string>): Finding[] {
  const c = classifyPath(path);
  if (c.kind === "unexpected") return [c.finding];
  if (c.kind === "keep" || c.kind === "outside") return [];
  if (c.kind === "tracker") return trackerFindings(path, c.writer, content, 0);
  const parsed = c.kind === "events" ? parseEventFile(content, path) : parseRegistryFile(content, path);
  return [
    ...parsed.problems.map((p) => fromProblem(p)),
    ...checkRecords(path, c.writer, parsed.records as Located<AnyRecord>[], declared),
  ];
}

// ---------------------------------------------------------------------------------------------
// CRLF

/** An error for every line of `text` that ends in a carriage return; `firstLine` numbers the first line. */
export function crlfFindings(file: string, content: string | Uint8Array, firstLine = 1): Finding[] {
  const text = typeof content === "string" ? content : new TextDecoder().decode(content);
  const out: Finding[] = [];
  const lines = text.split("\n");
  // The segment after the last newline is not a line that ended.
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i]!.endsWith("\r")) {
      out.push(finding("error", "crlf-line-ending", file, firstLine + i, "line ends with a carriage return (CRLF); write LF line endings only"));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Staged change (what a commit adds to one file)

const NL = 0x0a;

function startsWith(a: Uint8Array, prefix: Uint8Array): boolean {
  if (prefix.length > a.length) return false;
  for (let i = 0; i < prefix.length; i++) if (a[i] !== prefix[i]) return false;
  return true;
}

function countNewlines(b: Uint8Array, end = b.length): number {
  let n = 0;
  for (let i = 0; i < end; i++) if (b[i] === NL) n++;
  return n;
}

/** Number of lines of a log file's bytes (a final line without newline counts). */
function lineCount(b: Uint8Array): number {
  return countNewlines(b) + (b.length > 0 && b[b.length - 1] !== NL ? 1 : 0);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && startsWith(a, b);
}

/** Findings of one file's full content, with the missing-final-newline problem optionally left out. */
/** Reader problems of tracker log lines and `src` against the file's writer; lines numbered from `offset` + 1. */
function trackerFindings(path: string, writer: string, content: string | Uint8Array, offset: number): Finding[] {
  const text = typeof content === "string" ? content : new TextDecoder().decode(content);
  const r = parseTrackerLog(text, path);
  const out: Finding[] = [];
  for (const p of r.problems) {
    const f = fromProblem(p);
    if (f.line !== undefined) f.line += offset;
    out.push(f);
  }
  for (const l of r.records)
    if (l.record.src !== writer)
      out.push(finding("error", "src-mismatch", path, l.line + offset, `${l.record.kind} ${l.record.id} has src "${l.record.src}" but the file belongs to writer "${writer}"`));
  return out;
}

function wholeFileFindings(path: string, c: Extract<PathClass, { kind: "events" | "registry" | "tracker" }>, bytes: Uint8Array, declared: ReadonlySet<string>): Finding[] {
  return [...checkFileContent(path, bytes, declared), ...crlfFindings(path, bytes)];
}

/**
 * What one staged path adds. `head` is the bytes in HEAD (undefined: the path is new in this
 * commit), `staged` the bytes in the index (undefined: the path is deleted by this commit).
 *
 * - deleted: error `file-deleted` for a valid event/registry file name; deleting an invalid path
 *   (conflict copy, placeholder, stray file) is allowed
 * - new: every line is checked
 * - HEAD is a prefix of the index (or equal): only the appended lines are checked, with their
 *   real line numbers; one warning counts the problems that sit in the committed part
 * - otherwise: error `not-append-only` naming the first line that differs
 * Nothing is reported for `.gitkeep` and paths outside Metrics/events and Metrics/registry.
 */
export function checkStagedChange(
  path: string,
  head: Uint8Array | undefined,
  staged: Uint8Array | undefined,
  declared: ReadonlySet<string>,
): Finding[] {
  const c = classifyPath(path);
  if (c.kind === "keep" || c.kind === "outside") return [];
  if (staged === undefined) {
    if (c.kind === "unexpected") return [];
    return [
      finding(
        "error",
        "file-deleted",
        path,
        undefined,
        "committed log files are never deleted; the log only grows. Restore the file (git restore --staged --worktree) and correct entries with `exo fix` and `exo undo`",
      ),
    ];
  }
  if (c.kind === "unexpected") return [c.finding];
  if (head === undefined) return wholeFileFindings(path, c, staged, declared);

  // Unchanged bytes (for example only the file mode is staged): the commit adds nothing.
  if (sameBytes(head, staged)) return [];

  // The tool repairs a missing final newline before appending: HEAD bytes, "\n", new lines.
  const tornHead = head.length > 0 && head[head.length - 1] !== NL;
  const appendFrom = tornHead ? head.length + 1 : head.length;
  const isAppend = startsWith(staged, head) && (!tornHead || staged[head.length] === NL);
  if (!isAppend) {
    let i = 0;
    while (i < head.length && i < staged.length && head[i] === staged[i]) i++;
    const line = countNewlines(head, i) + 1;
    return [
      finding(
        "error",
        "not-append-only",
        path,
        line,
        `committed line ${line} was changed or removed; committed lines are never edited or removed, the log only grows. Undo this change, and correct entries with \`exo fix\` and \`exo undo\``,
      ),
    ];
  }

  const out: Finding[] = [];
  const offset = lineCount(head); // appended text starts at line offset + 1
  const appended = staged.subarray(appendFrom);
  if (c.kind === "tracker") {
    const out = [...trackerFindings(path, c.writer, appended, lineCount(head)), ...crlfFindings(path, appended, lineCount(head) + 1)];
    const old = wholeFileFindings(path, c, head, declared).filter((f) => f.severity === "error" && f.code !== "missing-final-newline");
    if (old.length > 0)
      out.push(finding("warning", "older-problems", path, undefined, `${old.length} older problem${old.length === 1 ? "" : "s"} in the already committed part of this file; run \`exo check\` to see them`));
    return out;
  }
  const parsed = c.kind === "events" ? parseEventFile(appended, path) : parseRegistryFile(appended, path);
  for (const p of parsed.problems) {
    const f = fromProblem(p);
    if (f.line !== undefined) f.line += offset;
    out.push(f);
  }
  const located = (parsed.records as Located<AnyRecord>[]).map((r) => ({ ...r, line: r.line + offset }));
  out.push(...checkRecords(path, c.writer, located, declared));
  out.push(...crlfFindings(path, appended, offset + 1));

  // Problems that were already committed are not errors here; full mode shows them.
  const old = wholeFileFindings(path, c, head, declared).filter((f) => f.severity === "error" && f.code !== "missing-final-newline");
  if (old.length > 0) {
    out.push(
      finding(
        "warning",
        "older-problems",
        path,
        undefined,
        `${old.length} older problem${old.length === 1 ? "" : "s"} in the already committed part of this file; run \`exo check\` to see them`,
      ),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Whole log

/**
 * The warnings that need the whole log: dangling `supersede`/`delete` targets, duplicate ids,
 * registry conflicts and every other registry warning. Problems of invalid metric notes are
 * errors, not warnings (see `checkNotes`), and undeclared metrics are reported per record, so
 * both are left out here.
 */
export function wholeLogWarnings(vault: Vault, noteProblems: readonly Finding[]): Finding[] {
  const isNoteProblem = (p: Problem) => noteProblems.some((n) => n.file === p.file && n.code === p.code && p.message.endsWith(n.message));
  const out: Finding[] = [];
  for (const p of vault.log.warnings) out.push(fromProblem(p, "warning"));
  for (const p of vault.registry.problems) {
    if (p.code === "undeclared-metric" || isNoteProblem(p)) continue;
    out.push(fromProblem(p, "warning"));
  }
  out.push(...entityNameWarnings(vault));
  return out;
}

/**
 * `unresolved-entity`: a live event of a metric that declares an entity names one that no
 * canonical name, alias or merged name resolves to exactly (or that names several). Located at
 * the line that holds the event's live version (the event, or the supersede that corrected it).
 */
export function entityNameWarnings(vault: Vault): Finding[] {
  const out: Finding[] = [];
  const reg = vault.registry;
  const where = new Map<string, { file: string; line: number; id: string }>();
  for (const l of vault.eventRecords) {
    const r = l.record;
    const target = r.kind === "event" ? r.id : r.kind === "supersede" ? r.target : undefined;
    if (target === undefined) continue;
    const prev = where.get(target);
    if (prev === undefined || r.kind === "supersede" && r.id > prev.id) where.set(target, { file: l.file, line: l.line, id: r.id });
  }
  for (const e of vault.log.events) {
    const def = reg.metric(e.metric);
    if (def === undefined || def.entity === null) continue;
    const name = e.attrs[def.entity];
    if (typeof name !== "string") continue;
    const r = reg.resolveEntity(e.metric, name, def.entity);
    if (r.kind === "exact") continue;
    const at = where.get(e.id);
    const why = r.kind === "close" && r.ambiguous ? `names more than one ${def.entity}` : `matches no ${def.entity} or alias`;
    out.push(
      finding(
        "warning",
        "unresolved-entity",
        at?.file ?? "",
        at?.line,
        `event ${e.id} of ${e.metric} names ${def.entity} ${JSON.stringify(name)}, which ${why}; declare it, add an alias (exo alias add) or correct the event (exo fix)`,
      ),
    );
  }
  return out;
}

/** Everything `exo check` (full mode) finds in a loaded vault, errors and warnings together. */
export function checkVault(vault: Vault): { findings: Finding[]; files: number } {
  const { declared, problems: noteProblems } = checkNotes(vault.files.notes);
  const findings: Finding[] = [];

  for (const p of vault.problems) findings.push(fromProblem(p));
  const unexpected = vault.files.unexpected;
  for (const u of unexpected) findings.push(unexpectedFinding(u.path, u.reason));
  findings.push(...noteProblems);

  const writers = new Map<string, string>();
  for (const f of vault.files.events) writers.set(f.path, f.writer);
  for (const f of vault.files.registry) writers.set(f.path, f.writer);
  findings.push(...checkLocated([...vault.eventRecords, ...vault.registryRecords] as Located<AnyRecord>[], writers, declared));

  findings.push(...wholeLogWarnings(vault, noteProblems));

  const files = vault.files.events.length + vault.files.registry.length + unexpected.filter((u) => u.kind !== "directory").length;
  return { findings, files };
}

// ---------------------------------------------------------------------------------------------
// Report

/** Splits findings into errors and warnings (each sorted) and decides the status. */
export function buildReport(findings: readonly Finding[], files: number, strict: boolean): Report {
  const sorted = sortFindings(findings);
  const errors = sorted.filter((f) => f.severity === "error");
  const warnings = sorted.filter((f) => f.severity === "warning");
  const failed = errors.length > 0 || (strict && warnings.length > 0);
  return { status: failed ? "failed" : "ok", files, errors, warnings };
}

/** One line per finding, in file/line order. */
export function formatFinding(f: Finding): string {
  const loc = f.file === undefined ? "" : f.line === undefined ? f.file : `${f.file}:${f.line}`;
  return [f.severity.padEnd(7), loc, f.code, f.message].filter((s) => s !== "").join(" ");
}

/** Text output: the findings (errors and warnings interleaved by position), then a summary line. */
export function formatReport(report: Report): string[] {
  const lines = sortFindings([...report.errors, ...report.warnings]).map(formatFinding);
  const n = (c: number, w: string) => `${c} ${w}${c === 1 ? "" : "s"}`;
  const checked = `${report.files} file${report.files === 1 ? "" : "s"} checked`;
  const verdict = report.status === "ok" ? "ok" : "failed";
  lines.push(`${verdict}: ${n(report.errors.length, "error")}, ${n(report.warnings.length, "warning")}, ${checked}`);
  return lines;
}

/** The `--json` object. */
export function reportJson(report: Report): Record<string, unknown> {
  return { status: report.status, files: report.files, errors: report.errors.map(plain), warnings: report.warnings.map(plain) };
}

function plain(f: Finding): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (f.file !== undefined) o.file = f.file;
  if (f.line !== undefined) o.line = f.line;
  o.code = f.code;
  o.message = f.message;
  return o;
}
