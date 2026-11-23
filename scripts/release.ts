#!/usr/bin/env bun
// bun run release: bundle the CLI into one self-contained dist/exo.js (sql.js wasm inlined),
// smoke-test it, then copy it and the agent skill to the places they are used.

import { spawnSync } from "node:child_process";
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const CLI = join(ROOT, "packages", "cli");
const DIST = join(ROOT, "dist");
const BUNDLE = join(DIST, "exo.js");
const SKILL_SRC = join(ROOT, "skills", "metrics");

const USAGE = `Usage: bun run release [options]

Bundles the CLI into dist/exo.js (sql.js wasm inlined), smoke-tests it, and copies it to
<vault>/Metrics/tools/exo.js and the skill folder skills/metrics/ to three places.

Options:
  --vault <path>   vault root (env EXO_VAULT; default ~/knowledge_base); must contain Metrics/
  --brain <path>   Hive repository (env EXO_BRAIN; default ~/my/projects/agent-os/Hive);
                   the skill copy to <brain>/vendor/skills/metrics is skipped with a
                   warning when <brain>/vendor/skills does not exist
  --no-vault       build and smoke-test only; copy nothing
  --no-skill       do not copy the skill folder
  --dry-run        build and smoke-test, print what would be copied, write only under dist/
  --help, -h       this text`;

interface Opts { vault: string; brain: string; noVault: boolean; noSkill: boolean; dryRun: boolean }

function fail(msg: string, code = 1): never {
  process.stderr.write(`release: ${msg}\n`);
  process.exit(code);
}

function parseArgs(argv: string[]): Opts {
  const env = process.env;
  const o: Opts = {
    vault: env.EXO_VAULT || join(homedir(), "knowledge_base"),
    brain: env.EXO_BRAIN || join(homedir(), "my", "projects", "agent-os", "Hive"),
    noVault: false, noSkill: false, dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = (name: string): string => {
      if (a === name) {
        const v = argv[++i];
        if (v === undefined || v === "" ) fail(`${name} needs a path`);
        return v;
      }
      const v = a.slice(name.length + 1);
      if (!v) fail(`${name} needs a path`);
      return v;
    };
    if (a === "--help" || a === "-h") { process.stdout.write(`${USAGE}\n`); process.exit(0); }
    else if (a === "--vault" || a.startsWith("--vault=")) o.vault = value("--vault");
    else if (a === "--brain" || a.startsWith("--brain=")) o.brain = value("--brain");
    else if (a === "--no-vault") o.noVault = true;
    else if (a === "--no-skill") o.noSkill = true;
    else if (a === "--dry-run") o.dryRun = true;
    else fail(`unknown option ${a}\n\n${USAGE}`);
  }
  o.vault = resolve(o.vault);
  o.brain = resolve(o.brain);
  return o;
}

const isDir = (p: string): boolean => { try { return statSync(p).isDirectory(); } catch { return false; } };

/** Every file under `dir`, as paths relative to it, sorted. */
function listFiles(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, r));
    else if (e.isFile()) out.push(r);
  }
  return out.sort();
}

function atomicWrite(dest: string, copyFrom: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp-${process.pid}`;
  copyFileSync(copyFrom, tmp);
  chmodSync(tmp, 0o644);
  renameSync(tmp, dest);
}

/** Makes `dest` identical to `src`: copies every file, removes anything else. Plain copies. */
function syncDir(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  const want = new Set(listFiles(src));
  // A symlink or foreign entry at the destination is removed, not followed.
  for (const e of readdirSync(dest, { withFileTypes: true })) {
    if (e.isSymbolicLink()) rmSync(join(dest, e.name), { force: true });
  }
  for (const f of listFiles(dest)) if (!want.has(f)) rmSync(join(dest, f), { force: true });
  pruneEmptyDirs(dest);
  for (const f of want) atomicWrite(join(dest, f), join(src, f));
}

function pruneEmptyDirs(dir: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const p = join(dir, e.name);
    pruneEmptyDirs(p);
    if (readdirSync(p).length === 0) rmSync(p, { recursive: true });
  }
}

function run(cmd: string[], cwd: string, env: Record<string, string | undefined> = {}) {
  const r = spawnSync(cmd[0]!, cmd.slice(1), { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  return { code: r.status ?? -1, out: r.stdout ?? "", err: r.stderr ?? "" };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const copying = !opts.noVault && !opts.dryRun;

  if (!opts.noVault) {
    if (!isDir(opts.vault)) fail(`vault ${opts.vault} is not an existing directory (use --vault or EXO_VAULT)`);
    if (!isDir(join(opts.vault, "Metrics"))) fail(`vault ${opts.vault} has no Metrics/ folder`);
  }
  const version = (JSON.parse(readFileSync(join(CLI, "package.json"), "utf8")) as { version: string }).version;
  const warnings: string[] = [];
  const t0 = Date.now();

  // 1. Generate the inlined wasm module.
  const wasmPath = Bun.resolveSync("sql.js/dist/sql-wasm.wasm", CLI);
  const genDir = join(CLI, "src", "generated");
  mkdirSync(genDir, { recursive: true });
  const b64 = readFileSync(wasmPath).toString("base64");
  writeFileSync(
    join(genDir, "sql-wasm.ts"),
    `// Generated by scripts/release.ts from sql.js/dist/sql-wasm.wasm. Do not edit or commit.\nexport const SQL_WASM_BASE64: string = "${b64}";\n`,
  );

  // 2. Bundle.
  mkdirSync(DIST, { recursive: true });
  rmSync(BUNDLE, { force: true });
  const res = await Bun.build({
    entrypoints: [join(CLI, "src", "bundle.ts")],
    target: "bun",
    format: "esm",
    splitting: false,
    minify: false,
    outdir: DIST,
    naming: "exo.js",
  });
  if (!res.success) {
    for (const l of res.logs) process.stderr.write(`${String(l)}\n`);
    fail("bundling failed");
  }
  const body = readFileSync(BUNDLE, "utf8");
  writeFileSync(BUNDLE, body.startsWith("#!") ? body.replace(/^#![^\n]*/, "#!/usr/bin/env bun") : `#!/usr/bin/env bun\n${body}`);
  chmodSync(BUNDLE, 0o644);
  const size = statSync(BUNDLE).size;

  // 3. Smoke test from a temp directory outside the repository, with the bundle copied there too.
  const tmp = mkdtempSync(join(tmpdir(), "exo-release-smoke-"));
  let sqliteVersion = "";
  try {
    const iso = join(tmp, "iso");
    mkdirSync(iso);
    const copy = join(iso, "exo.js");
    copyFileSync(BUNDLE, copy);
    const v = run(["bun", copy, "--version"], iso);
    if (v.code !== 0 || v.out.trim() !== `exo ${version}`) {
      fail(`smoke test failed: "bun exo.js --version" gave exit ${v.code}, stdout "${v.out.trim()}", stderr "${v.err.trim()}"; expected "exo ${version}"`, 2);
    }
    const s = run(["bun", copy], iso, { EXO_SELFTEST: "1" });
    const m = /^selftest ok (\S+)$/m.exec(s.out);
    if (s.code !== 0 || !m) fail(`smoke test failed: self-test exit ${s.code}, stdout "${s.out.trim()}", stderr "${s.err.trim()}"`, 2);
    sqliteVersion = m[1]!;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // 4 and 5. Copy.
  const written: string[] = [];
  const verb = copying ? "wrote" : "would write";
  if (!opts.noVault) {
    const dest = join(opts.vault, "Metrics", "tools", "exo.js");
    if (copying) atomicWrite(dest, BUNDLE);
    written.push(`${verb} ${dest}`);
    if (!opts.noSkill) {
      const targets = [
        join(opts.vault, ".claude", "skills", "metrics"),
        join(opts.vault, ".agents", "skills", "metrics"),
      ];
      if (isDir(join(opts.brain, "packs", "personal", "skills"))) {
        targets.push(join(opts.brain, "packs", "personal", "skills", "metrics"));
      } else {
        warnings.push(`brain skills directory ${join(opts.brain, "packs", "personal", "skills")} not found; skipped the Hive skill copy`);
      }
      for (const t of targets) {
        if (copying) syncDir(SKILL_SRC, t);
        written.push(`${verb} ${t}/ (${listFiles(SKILL_SRC).length} files)`);
      }
    }
  }

  const out = [
    `exo ${version}${copying ? "" : opts.dryRun ? " (dry run)" : " (build only)"}`,
    `bundle: ${BUNDLE} (${size} bytes)`,
    `sqlite: ${sqliteVersion} (self-test ok)`,
    ...written,
    ...warnings.map((w) => `warning: ${w}`),
    `done in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  ];
  process.stdout.write(`${out.join("\n")}\n`);
}

await main();
