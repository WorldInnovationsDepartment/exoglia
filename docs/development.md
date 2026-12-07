# Development

Work on exoglia itself: the repository, the examples, installing on a clone and releasing.

<sub>[Docs](README.md) · [Development](development.md) · [Obsidian plugin](plugin.md) · [Data format](format.md) · [Commands](commands.md) · [Plan](plan.md) · [Operations](operations.md)</sub>

## Repository layout

```
packages/core/     @exoglia/core: format, reader, resolver, registry, sql.js views.
                   Pure TypeScript. No fs, no git, no process, no Bun or Node APIs, because the
                   Obsidian plugin (iOS web view) reuses it. Inputs are strings and bytes.
packages/cli/      @exoglia/cli: the `exo` program. Bun-only: files, git, lock, arguments.
packages/plugin/   @exoglia/plugin: the Obsidian plugin exo-dashboards (macOS and the iPhone app),
                   which renders `exo` blocks as panels through core's runPanel.
skills/            The agent skills (metrics, plan, plan-week, plan-month, plan-quarter, plan-year, d, w),
                   released into the vault; Hive takes them as a submodule.
scripts/           release.ts (bundle and copy into the vault), make-fixtures.ts (sample vault),
                   wetware-export.sql (the query behind the Wetware export file).
fixtures/vault/    A small synthetic vault (six metric notes, events and registry of two writers,
                   `mac` and `relay`, two dashboard notes in Metrics/dashboards/) used by the
                   examples in docs/.
fixtures/vault-plan/ A synthetic plan vault (root, goals, projects, twelve weekly notes, task files,
                   a tracker log) built by scripts/make-plan-fixtures.ts, used by the plan examples.
test/sync-sh/      sync.sh, the tested copy of the vault's sync script, and its test harness.
docs/              This reference. Every `sh example` block in it and in README.md is a test.
design/            The logo kit (design/logo/, with GUIDELINES.md) and the README screenshots.
```

Development: `bun install`, `bun test`, `bun run typecheck`. Run the CLI from source with
`bun packages/cli/src/main.ts <command>`. In a vault it runs as `bun Metrics/tools/exo.js <command>`.

### Running the examples

In examples, `exo` stands for the CLI. From a checkout, `alias exo='bun packages/cli/src/main.ts'`
makes them runnable as written from the repository root. The examples assume

```sh
export EXO_NOW=2026-11-23T10:00:00.000Z EXO_NO_SYNC=1
```

`EXO_NOW` fixes the clock (the sample vault ends in the ISO week of Monday 2026-11-23) and
`EXO_NO_SYNC=1` keeps writes local.

- Reading examples run in place: `exo --vault fixtures/vault …`. `fixtures/vault` is a plain
  directory inside this repository, not a git repository of its own; the surrounding repository
  gives it a git work tree, which is all the reading commands (`query`, `status`, `check`,
  `metrics`, `entities`, `panel`, `panels fill --dry-run`) need. They write nothing: `git status`
  stays clean.
- Never run a writing command (`log`, `confirm`, `undo`, `fix`, `import`, `hooks install`,
  `panels fill`) against
  `fixtures/vault`. Make a writable copy instead:

  ```sh
  bun run scripts/make-fixtures.ts --demo /tmp/exo-demo
  ```

  It copies the fixtures into a fresh git repository at that path (which must not exist or be
  empty), sets `exo.writer` to `demo` and `exo.tz` to `Europe/Kyiv`, and commits the files. Writing
  examples are marked `sh example writes` and use `--vault /tmp/exo-demo`; the test makes a new copy
  for every block.
- `bun run scripts/make-fixtures.ts` without arguments regenerates `fixtures/vault/Metrics/events/`
  and `registry/` by running the real CLI in a temporary vault; ids differ between runs.
- A writing command prints `Stored locally; push pending (no-sync).` as its last line under
  `EXO_NO_SYNC=1`. Without it, in the demo repository (which has no upstream), the reason is
  `no-upstream`.
- In a block, `<proposal-id>`, `<capture-id>` and `<event-id>` stand for the id of that kind printed
  by an earlier command of the same block. Expected output marked `text normalized` has every
  26-character id replaced by `<id>`.

## Install on a clone

A machine that uses the tool from a vault needs `bun` (developed and tested with 1.3.11) and `git`
(2.38 or later for the index-preserving merge described under [Locking and sync](operations.md#locking-and-sync);
tested with 2.46). The vault must be the root of its git repository: writing commands refuse otherwise. The
bundle `Metrics/tools/exo.js` is committed to the vault, so nothing else is installed.

```sh
git config --local exo.writer mac          # a writer id of your choice, unique per clone
git config --local exo.tz Europe/Kyiv      # optional; matters on a server whose system zone is UTC
bun Metrics/tools/exo.js hooks install     # pre-commit check of staged metrics files
bun Metrics/tools/exo.js check             # must print "ok: 0 errors, ..."
```

The writer id decides which files the clone appends to; two clones must not share one. `exo.tz` is
the zone for events without a `tz` and for "today" in `exo status`; without it the system zone is
used. Reading commands need neither setting.

## Release

`bun run release` bundles the CLI into one file, `dist/exo.js` (about 1.5 MB, the sql.js wasm
inlined), smoke-tests it from a temporary directory (`--version` and a self-test that loads SQLite
and checks that 2026-12-31 is in `2026-W53`), and copies it and the skill into place. It does not
commit or push anything; the copy in the vault becomes part of the vault's next commit.

| option | meaning |
|---|---|
| `--vault <path>` | vault root (env `EXO_VAULT`, default `~/knowledge_base`); must contain `Metrics/` |
| `--no-vault` | build and smoke-test only; copy nothing |
| `--no-skill` | do not copy the skill folders |
| `--dry-run` | build and smoke-test, print what would be copied, write only under `dist/` |
| `--help`, `-h` | print the usage |

It writes `dist/exo.js` and `packages/cli/src/generated/sql-wasm.ts` (both git-ignored), then
`<vault>/Metrics/tools/exo.js`, and every folder of `skills/` (`skills/metrics/`, `skills/plan/`, …) to
`<vault>/.claude/skills/<name>/` and `<vault>/.agents/skills/<name>/`. Each destination folder is made
identical to the source.
Hive is not a release target: it holds this repository as the submodule
`vendor/exoglia`, so Relay reads `skills/*/SKILL.md` straight from a
checkout, and the host's daily `agent-sync.sh` moves that checkout to the tip of `main`. Exit code 1 for bad options or a missing vault, 2 when the smoke test
fails.

Make releases deliberately: git keeps every version of the bundle, so each release adds about 1.5 MB
to the vault's history. The vault's pre-commit hook runs `Metrics/tools/exo.js`, so a clone
cannot commit event or registry files until it has pulled a vault that contains a released bundle.
