// The registry: metric notes + registry records merged into metrics and entities, with
// deterministic name resolution, conflict reports and creation proposals
// (README "Registry files", "Metric notes", "Name resolution").

import { canonicalEntityName, compareRatio, fold, hasLetterOrDigit, meetsCloseThreshold, type Ratio, similarityRatio, mixedScriptWord, skeleton } from "./fold.ts";
import { metricNotePath, parseMetricNote, validateMetricProperties } from "./frontmatter.ts";
import { isMetricId } from "./records.ts";
import type {
  AliasRecord,
  AliasRemovedRecord,
  EntityDef,
  EntityRecord,
  Located,
  MetricDef,
  Problem,
  RegistryRecord,
  Result,
  ValueType,
} from "./types.ts";
import { CANONICAL_UNIT, DEFAULT_AGG, isDimensioned, isValueType, unitDimension } from "./units.ts";

// ---------------------------------------------------------------------------------------------
// Public types

export type MetricNoteInput = { path: string; text: string };

export type RegistryInput = {
  /** Every top-level `Metrics/*.md` note (path as it should appear in problems and `MetricDef.path`). */
  notes: readonly MetricNoteInput[];
  /** The located records of every registry file (`parseRegistryFile(...).records`). */
  records: readonly Located<RegistryRecord>[];
};

/** A learned alias currently in effect, with the record that taught it. */
export type LearnedAlias = {
  alias: string;
  metric: string;
  /** Present when the alias targets an entity. */
  entity_kind?: string;
  name?: string;
  /** Capture that taught it (from the record), when recorded. */
  capture?: string;
  /** Id of the `alias` record in effect (the greatest one for this alias and target). */
  id: string;
  src: string;
  file: string;
  line: number;
};

/** One candidate target of a name, with its score and the candidate string that scored best. */
export type NameCandidate<T> = { target: T; score: number; matched: string };

export type NameResolution<T> =
  /**
   * The folded name equals a folded id, name, title or alias of exactly one target at the best
   * rank, or of several of which exactly one has a learned alias in effect for that very name
   * (the user's confirmed answer wins).
   */
  | { kind: "exact"; target: T; matched: string }
  /**
   * A question: `best` is the candidate to ask about, `others` the remaining candidates at or above
   * 0.8 (best first, ties by canonical name). `ambiguous` is true when the name matched several
   * targets exactly (an alias conflict); then every score is 1.
   */
  | { kind: "close"; best: NameCandidate<T>; others: NameCandidate<T>[]; ambiguous: boolean }
  | { kind: "none" };

/** An entity declaration as the importer and proposals see it. */
export type EntityDeclaration = { metric: string; entity_kind: string; name: string; tags: string[]; aliases: string[] };

export interface Registry {
  /** Merged metrics, sorted by metric id. Aliases = note aliases + learned aliases in effect. */
  readonly metrics: readonly MetricDef[];
  /** Merged entities, sorted by metric, kind, name. Aliases = declared + learned in effect. */
  readonly entities: readonly EntityDef[];
  /** Learned aliases in effect, sorted by record id. */
  readonly learnedAliases: readonly LearnedAlias[];
  /** Every problem, severity `warning`, sorted by file, line, code. */
  readonly problems: readonly Problem[];
  metric(id: string): MetricDef | undefined;
  /** The merged entity for (metric, kind, name), the name matched folded. */
  entity(metric: string, kind: string, name: string): EntityDef | undefined;
  /** Entities of a metric (of one kind when given). */
  entitiesOf(metric: string, kind?: string): EntityDef[];
  /** Resolves a free-form metric name against every metric id, title and alias. */
  resolveMetric(name: string): NameResolution<MetricDef>;
  /**
   * Resolves an entity name under a metric against every entity name and alias of that metric
   * (only entities of `kind` when given). An undeclared metric yields `none`.
   */
  resolveEntity(metric: string, name: string, kind?: string): NameResolution<EntityDef>;
  /** Learned aliases in effect that were taught by this capture (for `exo undo`). */
  aliasesLearnedBy(capture: string): LearnedAlias[];
  /**
   * True when the winning declaration for (metric, entity_kind, name) has the same canonical name
   * and the same tag set (and, when `aliases` is given, the same declared alias set).
   */
  hasEntityDeclaration(decl: { metric: string; entity_kind: string; name: string; tags: readonly string[]; aliases?: readonly string[] }): boolean;
}

// ---------------------------------------------------------------------------------------------
// Internals

/** Candidate tiers for exact matches: id/name > title > declared alias > learned alias. */
const TIER_ID = 0;
const TIER_TITLE = 1;
const TIER_ALIAS = 2;
const TIER_LEARNED = 3;

type Origin = { file: string; line?: number; what: string; /** learned alias record id */ id?: string };
type CandString = { text: string; folded: string; tier: number; origin: Origin };
/** `learned`: folded learned alias -> the alias text and the id of the record in effect. */
type Target<T> = { value: T; canonical: string; strings: CandString[]; learned: Map<string, { text: string; id: string }> };

type EntityGroup = {
  key: string;
  metric: string;
  kind: string;
  folded: string;
  records: Located<EntityRecord>[];
  winner: Located<EntityRecord>;
  learned: LearnedAlias[];
};

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function warn(code: string, message: string, file?: string, line?: number): Problem {
  const loc = file === undefined ? "" : line === undefined ? `${file}: ` : `${file}:${line}: `;
  const p: Problem = { severity: "warning", code, message: `${loc}${message}` };
  if (file !== undefined) p.file = file;
  if (line !== undefined) p.line = line;
  return p;
}

function where(o: Origin): string {
  return o.line === undefined ? o.file : `${o.file}:${o.line}`;
}

function baseNameIs(path: string, name: string): boolean {
  return path === name || path.endsWith(`/${name}`) || path.endsWith(`\\${name}`);
}

function entityKey(metric: string, kind: string, name: string): string {
  return `${metric}\u0000${kind}\u0000${fold(name)}`;
}

function sortedSet(xs: readonly string[]): string {
  return JSON.stringify([...new Set(xs)].sort(cmp));
}

function addString(t: Target<unknown>, text: string, tier: number, origin: Origin): void {
  const folded = fold(text);
  if (folded === "") return;
  if (tier === TIER_LEARNED && origin.id !== undefined) {
    const prev = t.learned.get(folded);
    if (!prev || prev.id < origin.id) t.learned.set(folded, { text, id: origin.id });
  }
  const existing = t.strings.find((s) => s.folded === folded);
  if (existing) {
    if (tier < existing.tier) Object.assign(existing, { text, tier, origin });
    return;
  }
  t.strings.push({ text, folded, tier, origin });
}

/** Merges alias texts into a list, skipping ones that fold like an existing entry or `skip`. */
function mergeAliases(base: readonly string[], extra: readonly string[], skip: readonly string[] = []): string[] {
  const seen = new Set([...skip.map(fold)]);
  const out: string[] = [];
  for (const a of [...base, ...extra]) {
    const f = fold(a);
    if (f === "" || seen.has(f)) continue;
    seen.add(f);
    out.push(a);
  }
  return out;
}

function resolveIn<T>(targets: readonly Target<T>[], name: string): NameResolution<T> {
  const q = fold(name);
  if (q === "") return { kind: "none" };

  // Exact.
  const exact: { t: Target<T>; s: CandString }[] = [];
  for (const t of targets) {
    const s = t.strings.filter((x) => x.folded === q).sort((a, b) => a.tier - b.tier)[0];
    if (s) exact.push({ t, s });
  }
  if (exact.length > 0) {
    const top = Math.min(...exact.map((e) => e.s.tier));
    const best = exact.filter((e) => e.s.tier === top).sort((a, b) => cmp(a.t.canonical, b.t.canonical));
    const first = best[0];
    if (best.length === 1 && first) return { kind: "exact", target: first.t.value, matched: first.s.text };
    // Several targets at the best rank: an answer the user confirmed before (a learned alias in
    // effect for exactly this name) decides, when exactly one of the matching targets has one.
    const taught = exact.filter((e) => e.t.learned.has(q));
    const only = taught.length === 1 ? taught[0] : undefined;
    const l = only?.t.learned.get(q);
    if (only && l) return { kind: "exact", target: only.t.value, matched: l.text };
    const all = exact
      .sort((a, b) => a.s.tier - b.s.tier || cmp(a.t.canonical, b.t.canonical))
      .map((e) => ({ target: e.t.value, score: 1, matched: e.s.text }));
    const [head, ...rest] = all;
    if (head) return { kind: "close", best: head, others: rest, ambiguous: true };
  }

  // Close.
  const scored: { t: Target<T>; r: Ratio; s: CandString }[] = [];
  for (const t of targets) {
    let bestR: Ratio | null = null;
    let bestS: CandString | null = null;
    for (const s of t.strings) {
      const r = similarityRatio(q, s.folded);
      if (bestR === null || compareRatio(r, bestR) > 0) {
        bestR = r;
        bestS = s;
      }
    }
    if (bestR && bestS && meetsCloseThreshold(bestR)) scored.push({ t, r: bestR, s: bestS });
  }
  scored.sort((a, b) => -compareRatio(a.r, b.r) || cmp(a.t.canonical, b.t.canonical));
  const cands = scored.map((x) => ({ target: x.t.value, score: x.r.num / x.r.den, matched: x.s.text }));
  const [head, ...rest] = cands;
  if (head) return { kind: "close", best: head, others: rest, ambiguous: false };
  return { kind: "none" };
}

/** Reports folded strings shared by two different targets of one scope. */
function reportConflicts(scope: string, targets: readonly Target<unknown>[], problems: Problem[]): void {
  const byFolded = new Map<string, { canonical: string; s: CandString }[]>();
  for (const t of targets)
    for (const s of t.strings) {
      const list = byFolded.get(s.folded) ?? [];
      list.push({ canonical: t.canonical, s });
      byFolded.set(s.folded, list);
    }
  for (const [folded, list] of [...byFolded].sort((a, b) => cmp(a[0], b[0]))) {
    if (list.length < 2) continue;
    // Targets that share a canonical name (one entity under two kinds) are entity-conflicts.
    if (new Set(list.map((x) => fold(x.canonical))).size < 2) continue;
    list.sort((a, b) => cmp(a.canonical, b.canonical));
    // Blame the weakest (most likely accidental) declaration: highest tier, then last target.
    const blame = [...list].sort((a, b) => b.s.tier - a.s.tier || cmp(b.canonical, a.canonical))[0];
    const parts = list.map((x) => `${x.canonical} (${x.s.origin.what} at ${where(x.s.origin)})`).join(", ");
    problems.push(
      warn(
        "alias-conflict",
        `${JSON.stringify(folded)} names more than one ${scope}: ${parts}; the name asks instead of resolving`,
        blame?.s.origin.file,
        blame?.s.origin.line,
      ),
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Build

/**
 * Builds the registry. Never throws; every problem (invalid notes included) is returned as a
 * `warning` in `problems`. Problem codes: `alias-conflict`, `duplicate-metric`, `entity-conflict`,
 * `undeclared-metric`, `unknown-entity`, `entity-kind-mismatch`, `file-name-mismatch`, and the
 * note validation codes (`bad-front-matter`, `unclosed-front-matter`, `bad-metric`,
 * `bad-value-type`, `bad-agg`, `bad-unit`, `bad-type`, `bad-goal`, `bad-entity`).
 */
export function buildRegistry(input: RegistryInput): Registry {
  const problems: Problem[] = [];

  // --- Notes --------------------------------------------------------------------------------
  const notes = [...input.notes].sort((a, b) => cmp(a.path, b.path));
  const noteDefs = new Map<string, MetricDef>();
  for (const n of notes) {
    const r = parseMetricNote(n.path, n.text);
    if (r.kind === "not-metric") continue;
    if (r.kind === "invalid") {
      for (const p of r.problems) problems.push({ ...p, severity: "warning" });
      continue;
    }
    for (const p of r.warnings) problems.push({ ...p, severity: "warning" });
    const prev = noteDefs.get(r.def.metric);
    if (prev) {
      // Keep the note whose file is named <metric>.md, otherwise the first path; report the other.
      const keepNew = r.warnings.length === 0 && baseNameIs(prev.path, `${prev.metric}.md`) === false;
      const [kept, dropped] = keepNew ? [r.def, prev] : [prev, r.def];
      problems.push(
        warn("duplicate-metric", `metric ${kept.metric} is also declared in ${kept.path}; ${kept.path} is used`, dropped.path),
      );
      noteDefs.set(kept.metric, kept);
      continue;
    }
    noteDefs.set(r.def.metric, r.def);
  }

  // --- Records ------------------------------------------------------------------------------
  const records = [...input.records].sort((a, b) => cmp(a.record.id, b.record.id) || cmp(a.file, b.file) || a.line - b.line);
  for (const l of records)
    if (!noteDefs.has(l.record.metric))
      problems.push(
        warn("undeclared-metric", `${l.record.kind} record ${l.record.id} names metric ${l.record.metric}, which no note declares`, l.file, l.line),
      );

  // Entities: group by (metric, kind, folded name); the greatest id wins.
  const groups = new Map<string, EntityGroup>();
  for (const l of records) {
    if (l.record.kind !== "entity" || !noteDefs.has(l.record.metric)) continue;
    const rec = l.record;
    const key = entityKey(rec.metric, rec.entity_kind, rec.name);
    const loc = l as Located<EntityRecord>;
    const g = groups.get(key);
    if (g) {
      g.records.push(loc);
      g.winner = loc; // records are in id order
    } else
      groups.set(key, { key, metric: rec.metric, kind: rec.entity_kind, folded: fold(rec.name), records: [loc], winner: loc, learned: [] });
  }

  for (const g of groups.values()) {
    const def = noteDefs.get(g.metric);
    if (def && def.entity !== g.kind) {
      const w = g.winner;
      problems.push(
        warn(
          "entity-kind-mismatch",
          `entity ${JSON.stringify(w.record.name)} has kind ${g.kind}, but metric ${g.metric} declares ${def.entity === null ? "no entity" : `entity ${def.entity}`}`,
          w.file,
          w.line,
        ),
      );
    }
    // Different writers, different tags.
    const w = g.winner;
    const wTags = sortedSet(w.record.tags);
    const other = g.records.find((r) => r.record.src !== w.record.src && sortedSet(r.record.tags) !== wTags);
    if (other)
      problems.push(
        warn(
          "entity-conflict",
          `entity ${JSON.stringify(w.record.name)} (${g.metric} ${g.kind}) is declared by ${w.record.src} with tags ${wTags} and by ${other.record.src} at ${other.file}:${other.line} with tags ${sortedSet(other.record.tags)}; the later declaration ${w.record.id} wins`,
          w.file,
          w.line,
        ),
      );
  }
  // Same name under different kinds of one metric, from different writers.
  const byName = new Map<string, EntityGroup[]>();
  for (const g of groups.values()) {
    const k = `${g.metric}\u0000${g.folded}`;
    byName.set(k, [...(byName.get(k) ?? []), g]);
  }
  for (const list of byName.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => cmp(a.winner.record.id, b.winner.record.id));
    const last = list[list.length - 1];
    if (!last) continue;
    const srcs = new Set(list.flatMap((g) => g.records.map((r) => r.record.src)));
    if (srcs.size < 2) continue;
    problems.push(
      warn(
        "entity-conflict",
        `entity ${JSON.stringify(last.winner.record.name)} of ${last.metric} is declared under different kinds: ${list
          .map((g) => `${g.kind} (${g.winner.file}:${g.winner.line})`)
          .join(", ")}`,
        last.winner.file,
        last.winner.line,
      ),
    );
  }

  // Learned aliases: per (target, folded alias), in effect when the greatest alias id is greater
  // than the greatest alias-removed id.
  type AliasState = { add?: Located<AliasRecord>; removed?: string };
  const aliasStates = new Map<string, AliasState>();
  for (const l of records) {
    const r = l.record;
    if (r.kind !== "alias" && r.kind !== "alias-removed") continue;
    const k = `${r.metric}\u0000${r.entity_kind ?? ""}\u0000${r.name === undefined ? "" : fold(r.name)}\u0000${fold(r.alias)}`;
    const st = aliasStates.get(k) ?? {};
    // Greatest id wins on both sides; records arrive in file order, which is not id order
    // once two writers have recorded the same alias.
    if (r.kind === "alias") {
      if (!st.add || r.id > st.add.record.id) st.add = l as Located<AliasRecord>;
    } else {
      const id = (l as Located<AliasRemovedRecord>).record.id;
      if (st.removed === undefined || id > st.removed) st.removed = id;
    }
    aliasStates.set(k, st);
  }
  const learned: LearnedAlias[] = [];
  const metricLearned = new Map<string, LearnedAlias[]>();
  for (const st of aliasStates.values()) {
    const a = st.add;
    if (!a || (st.removed !== undefined && st.removed > a.record.id)) continue;
    const r = a.record;
    if (!noteDefs.has(r.metric)) continue; // reported as undeclared-metric
    const la: LearnedAlias = { alias: r.alias, metric: r.metric, id: r.id, src: r.src, file: a.file, line: a.line };
    if (r.entity_kind !== undefined && r.name !== undefined) {
      la.entity_kind = r.entity_kind;
      la.name = r.name;
    }
    if (r.capture !== undefined) la.capture = r.capture;
    if (la.entity_kind !== undefined && la.name !== undefined) {
      const g = groups.get(entityKey(la.metric, la.entity_kind, la.name));
      if (!g) {
        problems.push(
          warn(
            "unknown-entity",
            `alias ${JSON.stringify(la.alias)} targets entity ${JSON.stringify(la.name)} (${la.metric} ${la.entity_kind}), which is not declared`,
            a.file,
            a.line,
          ),
        );
        continue;
      }
      g.learned.push(la);
    } else metricLearned.set(la.metric, [...(metricLearned.get(la.metric) ?? []), la]);
    learned.push(la);
  }
  learned.sort((a, b) => cmp(a.id, b.id));
  for (const list of metricLearned.values()) list.sort((a, b) => cmp(a.id, b.id));
  for (const g of groups.values()) g.learned.sort((a, b) => cmp(a.id, b.id));

  // --- Merged metrics -----------------------------------------------------------------------
  const metrics: MetricDef[] = [];
  const metricTargets: Target<MetricDef>[] = [];
  for (const id of [...noteDefs.keys()].sort(cmp)) {
    const d = noteDefs.get(id);
    if (!d) continue;
    const ls = metricLearned.get(id) ?? [];
    const merged: MetricDef = { ...d, aliases: mergeAliases(d.aliases, ls.map((l) => l.alias)), tags: [...d.tags] };
    metrics.push(merged);
    const t: Target<MetricDef> = { value: merged, canonical: id, strings: [], learned: new Map() };
    addString(t, id, TIER_ID, { file: d.path, what: "metric id" });
    addString(t, d.title, TIER_TITLE, { file: d.path, what: "title" });
    for (const a of d.aliases) addString(t, a, TIER_ALIAS, { file: d.path, what: `alias ${JSON.stringify(a)}` });
    for (const l of ls) addString(t, l.alias, TIER_LEARNED, { file: l.file, line: l.line, what: `learned alias ${JSON.stringify(l.alias)}`, id: l.id });
    metricTargets.push(t);
  }
  reportConflicts("metric", metricTargets, problems);

  // --- Merged entities ----------------------------------------------------------------------
  const entities: EntityDef[] = [];
  const entityTargets = new Map<string, Target<EntityDef>[]>(); // by metric
  const entityByKey = new Map<string, { def: EntityDef; group: EntityGroup }>();
  const sortedGroups = [...groups.values()].sort(
    (a, b) => cmp(a.metric, b.metric) || cmp(a.kind, b.kind) || cmp(a.winner.record.name, b.winner.record.name),
  );
  for (const g of sortedGroups) {
    const w = g.winner;
    const def: EntityDef = {
      metric: g.metric,
      kind: g.kind,
      name: w.record.name,
      tags: [...w.record.tags],
      aliases: mergeAliases(w.record.aliases, g.learned.map((l) => l.alias), [w.record.name]),
      src: w.record.src,
      recorded_at: w.record.recorded_at,
    };
    entities.push(def);
    entityByKey.set(g.key, { def, group: g });
    const t: Target<EntityDef> = { value: def, canonical: `${def.name}\u0000${def.kind}`, strings: [], learned: new Map() };
    addString(t, def.name, TIER_ID, { file: w.file, line: w.line, what: "entity name" });
    for (const a of w.record.aliases) addString(t, a, TIER_ALIAS, { file: w.file, line: w.line, what: `alias ${JSON.stringify(a)}` });
    for (const l of g.learned) addString(t, l.alias, TIER_LEARNED, { file: l.file, line: l.line, what: `learned alias ${JSON.stringify(l.alias)}`, id: l.id });
    entityTargets.set(g.metric, [...(entityTargets.get(g.metric) ?? []), t]);
  }
  for (const [metric, targets] of [...entityTargets].sort((a, b) => cmp(a[0], b[0])))
    reportConflicts(`entity of ${metric}`, targets.map((t) => ({ ...t, canonical: t.canonical.split("\u0000")[0] ?? t.canonical })), problems);

  problems.sort(
    (a, b) => cmp(a.file ?? "", b.file ?? "") || (a.line ?? 0) - (b.line ?? 0) || cmp(a.code, b.code) || cmp(a.message, b.message),
  );

  const metricById = new Map(metrics.map((m) => [m.metric, m]));

  return {
    metrics,
    entities,
    learnedAliases: learned,
    problems,
    metric: (id) => metricById.get(id),
    entity: (metric, kind, name) => entityByKey.get(entityKey(metric, kind, name))?.def,
    entitiesOf: (metric, kind) => entities.filter((e) => e.metric === metric && (kind === undefined || e.kind === kind)),
    resolveMetric: (name) => resolveIn(metricTargets, name),
    resolveEntity: (metric, name, kind) =>
      resolveIn((entityTargets.get(metric) ?? []).filter((t) => kind === undefined || t.value.kind === kind), name),
    aliasesLearnedBy: (capture) => learned.filter((l) => l.capture === capture),
    hasEntityDeclaration: (decl) => {
      const hit = entityByKey.get(entityKey(decl.metric, decl.entity_kind, decl.name));
      if (!hit) return false;
      const w = hit.group.winner.record;
      if (canonicalEntityName(w.name) !== canonicalEntityName(decl.name)) return false;
      if (sortedSet(w.tags) !== sortedSet(decl.tags)) return false;
      if (decl.aliases !== undefined && sortedSet(w.aliases) !== sortedSet(decl.aliases)) return false;
      return true;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Proposals

export type MetricSuggestion = {
  metric?: string;
  title?: string;
  value_type?: string;
  unit?: string;
  agg?: string;
  entity?: string;
  aliases?: string[];
};

export type MetricProposalInput = {
  /** The free-form name that resolved to none. */
  name: string;
  /** The event's value and unit, used to infer the value type when not suggested. */
  value?: unknown;
  unit?: unknown;
  suggest?: MetricSuggestion;
};

function perr(code: string, message: string, field?: string): Problem {
  const p: Problem = { severity: "error", code, message };
  if (field !== undefined) p.field = field;
  return p;
}

/** The slug of a name for `misc.<slug>`: folded, runs of non-[a-z0-9] turned into `-`. */
export function metricSlug(name: string): string {
  return fold(name)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function upperFirst(s: string): string {
  const chars = Array.from(s);
  const [h, ...rest] = chars;
  return h === undefined ? s : h.toUpperCase() + rest.join("");
}

/**
 * Proposes a new metric for a name that resolved to none. The caller's `suggest` wins field by
 * field; otherwise the value type and canonical unit are inferred from the unit (`min`/`h`/`s` →
 * duration/min, `kg`/`g`/`lb` → mass/kg, `kcal`/`kj` → energy/kcal, Ukrainian spellings too; a
 * value with no unit or another unit → number with that unit as its label; no value → boolean),
 * `agg` defaults by type, the id defaults to `misc.<slug>`, the title to the name with a capital
 * first letter, and the original name is always among the aliases. The result is validated like a
 * note and rejected when its id, title or an alias collides with an existing metric.
 * Problem codes (severity error): `metric-id-required`, `metric-exists`, `alias-conflict`, and the
 * note validation codes.
 */
export function proposeMetric(registry: Registry, input: MetricProposalInput): Result<MetricDef> {
  const s = input.suggest ?? {};
  const name = input.name.trim();
  if (fold(name) === "") return { ok: false, problems: [perr("bad-name", "the name to create a metric for is empty", "name")] };
  if (!hasLetterOrDigit(name))
    return { ok: false, problems: [perr("bad-name", `the name ${JSON.stringify(name)} has no letter or digit`, "name")] };

  let id = s.metric;
  if (id === undefined) {
    const slug = metricSlug(name);
    if (slug === "")
      return {
        ok: false,
        problems: [
          perr(
            "metric-id-required",
            `cannot derive a metric id from ${JSON.stringify(name)} (no Latin letters or digits); supply suggest.metric, e.g. "sport.<name>"`,
            "suggest.metric",
          ),
        ],
      };
    id = `misc.${slug}`;
  }

  // Value type and unit.
  const rawUnit = typeof input.unit === "string" && input.unit.trim() !== "" ? input.unit.trim() : undefined;
  const dim = rawUnit === undefined ? null : unitDimension(rawUnit);
  const hasValue = input.value !== undefined && input.value !== null;
  let vt: string;
  if (s.value_type !== undefined) vt = s.value_type;
  else if (dim) vt = dim.value_type;
  else if (hasValue) vt = "number";
  else vt = "boolean";

  let unit: string | undefined = s.unit;
  if (unit === undefined && isValueType(vt)) {
    if (isDimensioned(vt)) unit = CANONICAL_UNIT[vt];
    else if ((vt === "number" || vt === "count") && rawUnit !== undefined && !dim) unit = rawUnit;
  }
  const agg = s.agg ?? (isValueType(vt) ? DEFAULT_AGG[vt as ValueType] : undefined);

  const props: Record<string, unknown> = {
    type: "metric",
    metric: id,
    title: s.title ?? upperFirst(name),
    value_type: vt,
    unit,
    agg,
    aliases: mergeAliases(s.aliases ?? [], [name]),
    tags: ["metric", id.split(".")[0] ?? id],
    entity: s.entity,
  };
  if (!isMetricId(id))
    return { ok: false, problems: [perr("bad-metric", `suggest.metric ${JSON.stringify(id)} is not a valid metric id`, "suggest.metric")] };
  const v = validateMetricProperties(props, metricNotePath(id));
  if (!v.ok) return { ok: false, problems: v.problems.map((p) => ({ ...p, message: p.message.replace(/^[^:]+\.md: /, "proposed metric: ") })) };
  const def = v.value;
  // Keep the alias order (original name included) as computed.
  def.aliases = props.aliases as string[];

  const problems: Problem[] = [];
  if (registry.metric(def.metric))
    problems.push(perr("metric-exists", `metric ${def.metric} already exists (${registry.metric(def.metric)?.path})`, "metric"));
  const taken = new Map<string, string>();
  for (const m of registry.metrics)
    for (const str of [m.metric, m.title, ...m.aliases]) {
      const f = fold(str);
      if (!taken.has(f)) taken.set(f, m.metric);
    }
  const check: [string, string][] = [
    ["metric", def.metric],
    ["title", def.title],
    ...def.aliases.map((a): [string, string] => ["aliases", a]),
  ];
  for (const [field, str] of check) {
    const owner = taken.get(fold(str));
    if (owner !== undefined && owner !== def.metric)
      problems.push(perr("alias-conflict", `${field === "aliases" ? "alias" : field} ${JSON.stringify(str)} already names metric ${owner}`, field));
  }
  if (problems.length === 0) {
    const look = lookAlike(
      name,
      registry.metrics.flatMap((m) => [m.metric, m.title, ...m.aliases].map((str) => ({ str, owner: m.metric }))),
    );
    if (look)
      problems.push(
        perr(
          "look-alike-name",
          `${JSON.stringify(name)} looks like ${JSON.stringify(look.str)}${look.str === look.owner ? "" : ` (metric ${look.owner})`} but is not the same name; ` +
            `if it is the same thing, send "same_as": ${JSON.stringify(look.str)}; if not, use a visibly different name`,
          "name",
        ),
      );
  }
  if (problems.length === 0) {
    const mixed = mixedProblem(name);
    if (mixed) problems.push(mixed);
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: def };
}

export type EntityProposalInput = {
  metric: string;
  /** Defaults to the metric's `entity`. */
  entity_kind?: string;
  name: string;
  suggest?: { tags?: string[]; aliases?: string[] };
};

/**
 * Proposes a new entity declaration under a metric: canonical name via `canonicalEntityName`,
 * tags and aliases from `suggest` (trimmed, de-duplicated; aliases folding like the name are
 * dropped). Rejected when the metric is not declared or declares no entity kind, when the kind
 * differs from the metric's, or when the name or an alias already names an entity of the metric.
 * Problem codes (severity error): `undeclared-metric`, `no-entity-kind`, `entity-kind-mismatch`,
 * `bad-name`, `entity-exists`, `alias-conflict`.
 */
export function proposeEntity(registry: Registry, input: EntityProposalInput): Result<EntityDeclaration> {
  const m = registry.metric(input.metric);
  if (!m) return { ok: false, problems: [perr("undeclared-metric", `metric ${input.metric} is not declared`, "metric")] };
  const kind = input.entity_kind ?? m.entity;
  if (kind === null) return { ok: false, problems: [perr("no-entity-kind", `metric ${m.metric} declares no entity`, "entity_kind")] };
  if (m.entity !== null && kind !== m.entity)
    return {
      ok: false,
      problems: [perr("entity-kind-mismatch", `metric ${m.metric} names its entities by ${m.entity}, not ${kind}`, "entity_kind")],
    };
  const name = canonicalEntityName(input.name);
  if (fold(name) === "") return { ok: false, problems: [perr("bad-name", "the entity name is empty", "name")] };
  if (!hasLetterOrDigit(name)) return { ok: false, problems: [perr("bad-name", `the entity name ${JSON.stringify(name)} has no letter or digit`, "name")] };

  const tags = [...new Set((input.suggest?.tags ?? []).map((t) => t.trim()).filter((t) => t !== ""))];
  const aliases = mergeAliases((input.suggest?.aliases ?? []).map((a) => a.trim()), [], [name]);

  const problems: Problem[] = [];
  const existing = registry.entity(m.metric, kind, name);
  if (existing) problems.push(perr("entity-exists", `entity ${JSON.stringify(existing.name)} (${m.metric} ${kind}) already exists`, "name"));
  const taken = new Map<string, string>();
  for (const e of registry.entitiesOf(m.metric))
    for (const str of [e.name, ...e.aliases]) {
      const f = fold(str);
      if (!taken.has(f)) taken.set(f, e.name);
    }
  if (!existing) {
    const owner = taken.get(fold(name));
    if (owner !== undefined) problems.push(perr("alias-conflict", `name ${JSON.stringify(name)} already names entity ${JSON.stringify(owner)}`, "name"));
  }
  for (const a of aliases) {
    const owner = taken.get(fold(a));
    if (owner !== undefined && fold(owner) !== fold(name))
      problems.push(perr("alias-conflict", `alias ${JSON.stringify(a)} already names entity ${JSON.stringify(owner)}`, "aliases"));
  }
  if (problems.length === 0) {
    const look = lookAlike(
      name,
      registry.entitiesOf(m.metric).flatMap((e) => [e.name, ...e.aliases].map((str) => ({ str, owner: e.name }))),
    );
    if (look)
      problems.push(
        perr(
          "look-alike-name",
          `${JSON.stringify(input.name.trim())} looks like the existing ${kind} ${JSON.stringify(look.str)}${fold(look.str) === fold(look.owner) ? "" : ` (an alias of ${JSON.stringify(look.owner)})`} but is not the same name; ` +
            `if it is the same thing, send "same_as": ${JSON.stringify(look.str)}; if not, use a visibly different name`,
          "name",
        ),
      );
  }
  if (problems.length === 0) {
    const mixed = mixedProblem(input.name.trim());
    if (mixed) problems.push(mixed);
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, value: { metric: m.metric, entity_kind: kind, name, tags, aliases } };
}

/** `mixed-script-name` when a word of a new name mixes Latin with Cyrillic or Greek letters. */
function mixedProblem(name: string): Problem | undefined {
  const m = mixedScriptWord(name);
  if (!m) return undefined;
  return perr(
    "mixed-script-name",
    `the word ${JSON.stringify(m.word)} in ${JSON.stringify(name)} mixes Latin with Cyrillic or Greek letters (the letter ${JSON.stringify(m.letter)} is ${m.script}); retype the word in one alphabet`,
    "name",
  );
}

/**
 * The first existing string whose skeleton equals the skeleton of `name` while its folded form
 * differs (a name that only LOOKS like an existing one), else undefined. Used only by the
 * creation proposals.
 */
function lookAlike(name: string, existing: readonly { str: string; owner: string }[]): { str: string; owner: string } | undefined {
  const sk = skeleton(name);
  if (sk === "") return undefined;
  const f = fold(name);
  return existing.find((e) => fold(e.str) !== f && skeleton(e.str) === sk);
}

// ---------------------------------------------------------------------------------------------
// Ids of records a new record must sort after

/**
 * Ids of every `alias` and `alias-removed` record for the same alias and target as `a` (alias
 * and entity name compared folded). A new `alias` record is in effect only when its id is greater
 * than all of them.
 */
export function aliasRecordIds(
  records: readonly Located<RegistryRecord>[],
  a: { alias: string; metric: string; entity_kind?: string | undefined; name?: string | undefined },
): string[] {
  const key = (r: { alias: string; metric: string; entity_kind?: string | undefined; name?: string | undefined }) =>
    `${r.metric}\u0000${r.entity_kind ?? ""}\u0000${r.name === undefined ? "" : fold(r.name)}\u0000${fold(r.alias)}`;
  const k = key(a);
  const out: string[] = [];
  for (const l of records) {
    const r = l.record;
    if ((r.kind === "alias" || r.kind === "alias-removed") && key(r) === k) out.push(r.id);
  }
  return out;
}

/**
 * Ids of every `entity` declaration of the same entity (metric, kind, name folded). A new
 * declaration wins only when its id is greater than all of them.
 */
export function entityRecordIds(records: readonly Located<RegistryRecord>[], e: { metric: string; entity_kind: string; name: string }): string[] {
  const k = entityKey(e.metric, e.entity_kind, e.name);
  const out: string[] = [];
  for (const l of records) {
    const r = l.record;
    if (r.kind === "entity" && entityKey(r.metric, r.entity_kind, r.name) === k) out.push(r.id);
  }
  return out;
}
